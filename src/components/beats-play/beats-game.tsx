import '@/lib/i18n-messages/domains/beats'
import {
  ArrowLeft,
  BookOpen,
  Download,
  Fingerprint,
  Flag,
  HelpCircle,
  Link2,
  Lightbulb,
  ListOrdered,
  RotateCcw,
  Settings2,
  Share2,
  Snowflake,
  Sparkles,
  Trophy,
  Undo2,
  Users,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLang, useT } from '@/lib/i18n'
import { BeatsRoom } from '@/components/beats-room'
import { STARTER_ANSWERS, preJudge } from '@/lib/beats-precomputed'
import { getCachedVerdict, setCachedVerdict } from '@/lib/beats-verdict-cache'
import { ASSIST_RETENTION, GRADE_TIERS, gradeRun } from '@/lib/beats-grade'
import { beatClientId, trackBeat } from '@/lib/beats-analytics'
import {
  ACHIEVEMENTS,
  DAILY_ROUNDS,
  START_ITEM,
  addCodex,
  bumpStats,
  clearSaved,
  dailyStart,
  gridOf,
  markAchievement,
  normItem,
  pruneDailyHistory,
  readAchievements,
  readCodex,
  readCriteria,
  readDaily,
  readPlayerName,
  readSaved,
  readUrlParams,
  shareUrlFor,
  startEmoji,
  syncUrl,
  unlockAchievements,
  utcDateKey,
  writeCriteria,
  writeDaily,
  writePlayerName,
  writeSaved,
  type CodexEntry,
  type DailyCell,
  type DailyMark,
  type GameMode,
  type SavedGame,
} from '@/lib/beats-game'
import { drawShareCard } from './share-card'

// ── 单人 / 每日 / 练习 / 房间入口 ─────────────────────────
/**
 * /play/beats —— 小游戏中心内嵌的第一方游戏「什么打败什么」。
 *
 * 功能：
 * - 常规 / 每日挑战 / 练习 / 多人房间四种入口；
 * - 回合与判定理由存 localStorage（刷新可恢复），判定走 /api/beats（不落 Neon/D1）；
 * - 判定缓存与「全网第 N 人」来自 Durable Object（详见 worker/beats-cache-do.ts）；
 * - 战绩图用 canvas 本地生成；分享链接把整条链编码进 ?c=；
 * - 图鉴 / 成就 / 周榜 / 自定义判定标准全部在本地或 DO 完成。
 */

const BEST_KEY = 'sg-beats-best'
/** 分数说明弹窗：档位区间与辅助保留比例都从共享层读取，避免与计分逻辑脱节 */
const TIER_ROWS = GRADE_TIERS.map((entry, i) => {
  const upper = i === 0 ? null : GRADE_TIERS[i - 1]!.min - 1
  return {
    ...entry,
    range: upper === null ? `${entry.min}+` : upper === entry.min ? `${entry.min}` : `${entry.min}–${upper}`,
  }
})
const RETENTION_ROWS = [
  { key: 'beats.scoreHelp.retain.undo', rate: ASSIST_RETENTION.undo },
  { key: 'beats.scoreHelp.retain.hint', rate: ASSIST_RETENTION.hint },
  { key: 'beats.scoreHelp.retain.retry', rate: ASSIST_RETENTION.retry },
] as const
/** 图鉴稀有度：只用判定接口已返回的 ordinal/hits，不额外查服务端 */
function rarityOf(e: CodexEntry): { key: string; tone: 'first' | 'epic' | 'rare' | 'uncommon' } | null {
  if (e.ordinal === 1) return { key: 'beats.codex.rarity.first', tone: 'first' }
  if (e.ordinal && e.ordinal <= 10) return { key: 'beats.codex.rarity.epic', tone: 'epic' }
  if (e.ordinal && e.ordinal <= 100) return { key: 'beats.codex.rarity.rare', tone: 'rare' }
  if (e.hits && e.hits <= 5) return { key: 'beats.codex.rarity.uncommon', tone: 'uncommon' }
  return null
}


interface VerdictResponse {
  ok?: boolean
  verdict?: 'win' | 'lose' | 'unknown' | 'duplicate'
  emoji?: string
  reason?: string
  spice?: number
  confidence?: number
  source?: 'ai' | 'rule' | 'offline' | 'timeout' | 'unparsed' | 'uncertain'
  hits?: number
  ordinal?: number
  cached?: boolean
  error?: string
}

interface HintResponse {
  ok?: boolean
  hints?: Array<{ word: string; from: 'players' | 'ai'; count?: number }>
}

interface DailyStatsResponse {
  ok?: boolean
  stats?: { runs: number; perfect: number; wins: number; rounds: number } | null
}

interface BoardResponse {
  ok?: boolean
  board?: { week: string; entries: Array<{ rank: number; player: string; score: number; updatedAt: number }> } | null
}

type Status = 'playing' | 'judging' | 'over'
type Tab = GameMode | 'multi'
type Panel = 'none' | 'codex' | 'ach' | 'board' | 'rules'


function yesterdayKey(): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

export function BeatsGame() {
  const t = useT()
  const lang = useLang()

  const [tab, setTab] = useState<Tab>('solo')
  const [roomCode, setRoomCode] = useState<string | null>(null)
  const [chain, setChain] = useState<string[]>([START_ITEM[lang]])
  const [input, setInput] = useState('')
  const [status, setStatus] = useState<Status>('playing')
  const [reason, setReason] = useState<{ kind: 'win' | 'lose' | 'uncertain'; text: string } | null>(null)
  const [notes, setNotes] = useState<Record<string, { spice?: number; reason?: string }>>({})
  const [emojis, setEmojis] = useState<Record<string, string>>(() => ({ [normItem(START_ITEM[lang])]: startEmoji(START_ITEM[lang]) }))
  const [error, setError] = useState<string | null>(null)
  const [best, setBest] = useState(0)
  const [embedded, setEmbedded] = useState(false)
  const [hydrated, setHydrated] = useState(false)
  const [restored, setRestored] = useState(false)
  const [sharedView, setSharedView] = useState(false)
  const [ghost, setGhost] = useState<{ chain: string[]; score: number } | null>(null)
  const [runReady, setRunReady] = useState(false)
  /** 恢复存档 / 分享链开局不计入周榜（计时从打开页面开始，分数不是本局挣的） */
  const [boardLocked, setBoardLocked] = useState(false)

  const [criteria, setCriteria] = useState('')
  const [criteriaDraft, setCriteriaDraft] = useState('')
  const [hints, setHints] = useState<Array<{ word: string; from: 'players' | 'ai'; count?: number }>>([])
  const [hintBusy, setHintBusy] = useState(false)
  const [hintsLeft, setHintsLeft] = useState(3)
  /** 本局辅助次数：分享评价折算有效分与含金量 */
  const [hintsUsed, setHintsUsed] = useState(0)
  const [undos, setUndos] = useState(0)
  const [retries, setRetries] = useState(0)
  const [discovery, setDiscovery] = useState<{ ordinal: number; hits: number } | null>(null)

  const [dailyCells, setDailyCells] = useState<DailyCell[]>([])
  const [dailyKey, setDailyKey] = useState('')
  const [dailyStreak, setDailyStreak] = useState(0)
  const [dailyHistory, setDailyHistory] = useState<Record<string, DailyMark>>({})
  const [dailyFreezes, setDailyFreezes] = useState(0)
  const [dailyLastKey, setDailyLastKey] = useState('')
  const [dailyStats, setDailyStats] = useState<{ runs: number; perfect: number; wins: number; rounds: number } | null>(null)

  const [panel, setPanel] = useState<Panel>('none')
  const [helpOpen, setHelpOpen] = useState(false)
  const [codex, setCodex] = useState<Record<string, CodexEntry>>({})
  const [ach, setAch] = useState<Record<string, number>>({})
  const [achToast, setAchToast] = useState<string | null>(null)

  const [board, setBoard] = useState<BoardResponse['board']>(null)
  const [boardBusy, setBoardBusy] = useState(false)
  const [boardName, setBoardName] = useState('')
  const [boardSubmitted, setBoardSubmitted] = useState(false)
  const [boardError, setBoardError] = useState<string | null>(null)
  const [reported, setReported] = useState<string | null>(null)

  const inputRef = useRef<HTMLInputElement | null>(null)
  const langRef = useRef(lang)
  const runEndedRef = useRef(false)
  const composingRef = useRef(false)
  const runRef = useRef<string | null>(null)

  const current = chain[chain.length - 1]!
  const score = chain.length - 1

  // 分享评价：原始连击扣掉提示/反悔/犹豫重试后，再分档选文案
  const grade = useMemo(
    () => gradeRun(score, { hints: hintsUsed, undos, retries }, chain.join('|')),
    [score, hintsUsed, undos, retries, chain],
  )
  const gradeTitle = t(grade.titleKey)
  const gradeCaption = t(grade.captionKey)
  const assistLine = useMemo(() => {
    const parts: string[] = []
    if (hintsUsed) parts.push(t('beats.grade.hints', { n: hintsUsed }))
    if (undos) parts.push(t('beats.grade.undos', { n: undos }))
    if (retries) parts.push(t('beats.grade.retries', { n: retries }))
    if (!parts.length) return t('beats.grade.pure')
    const counts = parts.join(' · ')
    // 0 连击不展示含金量，避免出现「0 连击 · 含金量 88%」的怪组合
    return score > 0 ? `${counts} · ${t('beats.grade.purity', { n: grade.purity })}` : counts
  }, [hintsUsed, undos, retries, grade.purity, score, t])
  const prev = chain.length > 1 ? chain[chain.length - 2]! : ''
  const emojiOf = (name: string) => emojis[normItem(name)] || name.slice(0, 1)
  const noteOf = (name: string) => notes[normItem(name)]
  const isDaily = tab === 'daily'
  const isPractice = tab === 'practice'
  const boardEligible = runReady && !boardLocked && !restored && !sharedView && !ghost && !isPractice && !roomCode

  /** 开局向周榜 DO 要一个一次性 runId（服务端计时）；失败则本局不计榜 */
  const beginRun = useCallback(async () => {
    setRunReady(false)
    runRef.current = null
    try {
      const res = await fetch('/api/beats/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: beatClientId() }),
      })
      const data = (await res.json()) as { ok?: boolean; runId?: string }
      if (data.ok && data.runId) {
        runRef.current = data.runId
        setRunReady(true)
      }
    } catch {
      // 本局不计榜，不影响游戏
    }
  }, [])

  // ── 初始化：恢复存档 / 分享链接 / 房间 ───────────────────
  useEffect(() => {
    setEmbedded(window.self !== window.top)
    try {
      const raw = localStorage.getItem(BEST_KEY)
      const n = raw ? Number.parseInt(raw, 10) : 0
      if (Number.isFinite(n) && n > 0) setBest(n)
    } catch {
      // ignore
    }
    const savedCriteria = readCriteria()
    setCriteria(savedCriteria)
    setCriteriaDraft(savedCriteria)
    setBoardName(readPlayerName())
    setCodex(readCodex())
    setAch(readAchievements())

    const daily = readDaily()
    if (daily) {
      setDailyStreak(daily.streak)
      setDailyHistory(daily.history)
      setDailyFreezes(daily.freezes)
      setDailyLastKey(daily.lastKey)
    }

    const params = readUrlParams()
    if (params.room) {
      setRoomCode(params.room)
      setTab('multi')
      setHydrated(true)
      trackBeat('session_start', { mode: 'room' })
      return
    }

    if (params.chain) {
      // 分享链接：直接展示并允许从链尾继续
      const start = params.chain[0]!
      setTab('solo')
      setChain(params.chain)
      setEmojis({ [normItem(start)]: startEmoji(start) })
      setNotes({})
      setStatus('playing')
      setReason(null)
      setSharedView(true)
      setGhost({ chain: params.chain, score: params.chain.length - 1 })
      setBoardLocked(true)
      setHintsUsed(0)
      setUndos(0)
      setRetries(0)
      setHydrated(true)
      void beginRun()
      trackBeat('session_start', { mode: 'ghost' })
      return
    }

    const saved = readSaved(lang)
    const today = utcDateKey()
    if (saved && saved.mode === 'daily' && saved.dailyKey && saved.dailyKey !== today) {
      // 跨天：每日挑战换新题，旧存档不再恢复
      const base = dailyStart(lang)
      setTab('daily')
      setChain([base])
      setEmojis({ [normItem(base)]: startEmoji(base) })
      setNotes({})
      setStatus('playing')
      setReason(null)
      setDailyCells([])
      setDailyKey(today)
      setHintsUsed(0)
      setUndos(0)
      setRetries(0)
    } else if (saved) {
      setTab(saved.mode)
      setChain(saved.chain)
      setNotes(saved.notes)
      setEmojis(saved.emojis)
      setStatus(saved.status)
      setReason(saved.reason)
      setCriteria(saved.criteria || savedCriteria)
      setCriteriaDraft(saved.criteria || savedCriteria)
      setDailyCells(saved.dailyResults ?? [])
      setDailyKey(saved.dailyKey ?? '')
      setRestored(true)
      setBoardLocked(true)
      setHintsUsed(saved.assists?.hints ?? 0)
      setUndos(saved.assists?.undos ?? 0)
      setRetries(saved.assists?.retries ?? 0)
    } else {
      setDailyKey(today)
    }
    setHydrated(true)
    void beginRun()
    trackBeat('session_start', { mode: saved?.mode ?? 'solo' })
    // 只在首次挂载恢复一次；语言切换由下面的 effect 单独处理
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 语言切换：整局重开（房间不受影响）
  useEffect(() => {
    if (langRef.current === lang) return
    langRef.current = lang
    if (roomCode) return
    const base = tab === 'daily' ? dailyStart(lang) : START_ITEM[lang]
    setChain([base])
    setEmojis({ [normItem(base)]: startEmoji(base) })
    setNotes({})
    setInput('')
    setStatus('playing')
    setReason(null)
    setError(null)
    setHints([])
    setHintsLeft(3)
    setHintsUsed(0)
    setUndos(0)
    setRetries(0)
    setGhost(null)
    setDiscovery(null)
    setDailyCells([])
    setDailyKey(utcDateKey())
    setSharedView(false)
    setRestored(false)
    setBoardLocked(false)
    setBoardSubmitted(false)
    setBoardError(null)
    setReported(null)
    runEndedRef.current = false
    clearSaved()
    void beginRun()
  }, [lang, tab, roomCode])

  // ── 每次状态变化写入本地存档 ─────────────────────────────
  useEffect(() => {
    if (!hydrated || roomCode || sharedView) return
    const game: SavedGame = {
      v: 1,
      lang,
      mode: tab === 'multi' ? 'solo' : tab,
      chain,
      notes,
      emojis,
      status,
      reason,
      criteria,
      dailyKey: tab === 'daily' ? dailyKey : undefined,
      dailyResults: tab === 'daily' ? dailyCells : undefined,
      assists: { hints: hintsUsed, undos, retries },
      updatedAt: Date.now(),
    }
    writeSaved(game)
  }, [hydrated, roomCode, sharedView, lang, tab, chain, notes, emojis, status, reason, criteria, dailyKey, dailyCells, hintsUsed, undos, retries])

  // 首屏直接把光标放进输入框，减少第一次出招的摩擦
  useEffect(() => {
    if (!hydrated || roomCode || sharedView) return
    if (status === 'playing') window.setTimeout(() => inputRef.current?.focus(), 60)
  }, [hydrated, roomCode, sharedView, tab, status])

  // 标题随连击变化（分享时更有信息量）
  useEffect(() => {
    if (typeof document === 'undefined' || roomCode) return
    document.title = `${t('beats.name')} · ${score} ${t('beats.score')}`
    const desc = document.querySelector('meta[name="description"]')
    if (desc) desc.setAttribute('content', `${t('beats.name')} · ${t('beats.over.desc', { n: score })}`)
  }, [score, t, roomCode])

  // 分数说明弹窗：Esc 关闭，便于键盘用户
  useEffect(() => {
    if (!helpOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHelpOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [helpOpen])

  const saveBest = useCallback((n: number) => {
    setBest((old) => {
      if (n <= old) return old
      try {
        localStorage.setItem(BEST_KEY, String(n))
      } catch {
        // ignore
      }
      return n
    })
  }, [])

  const showAch = useCallback(() => {
    const ids = unlockAchievements()
    setAch(readAchievements())
    if (ids.length) {
      const last = ids[ids.length - 1]!
      const def = ACHIEVEMENTS.find((a) => a.id === last)
      setAchToast(`${def?.icon ?? '🏆'} ${t(`beats.ach.${last}.name`)}`)
      window.setTimeout(() => setAchToast(null), 3200)
    }
  }, [t])

  const recordWin = useCallback((spice?: number) => {
    bumpStats({ wins: 1, maxSpice: spice ?? 0 })
    showAch()
  }, [showAch])

  const finishRun = useCallback((finalScore: number, mode: GameMode) => {
    if (runEndedRef.current) return
    runEndedRef.current = true
    bumpStats({ runs: 1, best: finalScore, mode })
    showAch()
    trackBeat('run_end', { mode, score: finalScore })
  }, [showAch])

  const finishDaily = useCallback((cells: DailyCell[]) => {
    const today = utcDateKey()
    const rec = readDaily()
    const win = cells.filter((c) => c === 'win').length
    const perfect = cells.length >= DAILY_ROUNDS && cells.every((c) => c === 'win')
    // 今天已经记录过：重玩不覆盖连续打卡与成绩，也不重复计入全球统计
    if (rec && rec.key === today) {
      finishRun(win, 'daily')
      showAch()
      return
    }
    const streak = rec && rec.lastKey === yesterdayKey() ? rec.streak + 1 : 1
    const bestStreak = Math.max(rec?.bestStreak ?? 0, streak)
    const freezes = Math.min(2, (rec?.freezes ?? 0) + (streak > 0 && streak % 7 === 0 ? 1 : 0))
    const mark: DailyMark = perfect ? 'perfect' : win === 0 ? 'lose' : 'win'
    const history = pruneDailyHistory({ ...(rec?.history ?? {}), [today]: mark })
    writeDaily({ lastKey: today, streak, bestStreak, key: today, cells, history, freezes })
    setDailyStreak(streak)
    setDailyHistory(history)
    setDailyFreezes(freezes)
    setDailyLastKey(today)
    if (perfect) bumpStats({ dailyPerfect: 1 })
    finishRun(win, 'daily')
    showAch()
    trackBeat('daily_finish', { win, perfect: perfect ? 1 : 0 })
    // 一局只写一次聚合；不存个人数据
    void fetch('/api/beats/daily', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ day: today, lang, win, perfect, rounds: cells.length }),
    })
      .then((res) => res.json() as Promise<DailyStatsResponse>)
      .then((data) => { if (data.ok && data.stats) setDailyStats(data.stats) })
      .catch(() => undefined)
  }, [finishRun, showAch, lang])

  /** 落地一次判定：win 追加回合链并记分，lose 结束本局 */
  const settle = useCallback(
    (
      data: { verdict: 'win' | 'lose'; reason?: string; emoji?: string; spice?: number },
      next: string,
      meta?: { hits?: number; ordinal?: number },
    ) => {
      if (data.verdict === 'win') {
        const nextScore = score + 1
        setChain((c) => [...c, next])
        setInput('')
        setHints([])
        setEmojis((m) => ({ ...m, [normItem(next)]: data.emoji || '' }))
        setNotes((m) => ({ ...m, [normItem(next)]: { spice: data.spice, reason: data.reason } }))
        setReason({ kind: 'win', text: data.reason || t('beats.win.default') })
        saveBest(nextScore)
        recordWin(data.spice)
        addCodex(lang, next, data.emoji || '', data.reason || '', meta)
        setCodex(readCodex())
        if (tab === 'daily') {
          const cells: DailyCell[] = [...dailyCells, 'win']
          setDailyCells(cells)
          if (cells.length >= DAILY_ROUNDS) {
            setStatus('over')
            setReason({ kind: 'win', text: t('beats.daily.perfect') })
            finishDaily(cells)
          } else {
            setStatus('playing')
          }
        } else {
          setStatus('playing')
        }
      } else {
        setReason({ kind: 'lose', text: data.reason || t('beats.lose.default') })
        setStatus('over')
        saveBest(score)
        if (tab === 'daily') {
          const cells: DailyCell[] = [...dailyCells, 'lose']
          setDailyCells(cells)
          finishDaily(cells)
        } else {
          finishRun(score, tab === 'multi' ? 'solo' : tab)
        }
      }
    },
    [score, saveBest, t, tab, dailyCells, lang, recordWin, finishRun, finishDaily],
  )

  const resetFor = useCallback((next: Tab) => {
    const base = next === 'daily' ? dailyStart(lang) : START_ITEM[lang]
    setChain([base])
    setEmojis({ [normItem(base)]: startEmoji(base) })
    setNotes({})
    setInput('')
    setStatus('playing')
    setReason(null)
    setError(null)
    setHints([])
    setHintsLeft(3)
    setHintsUsed(0)
    setUndos(0)
    setRetries(0)
    setGhost(null)
    setDiscovery(null)
    setDailyCells([])
    setDailyKey(utcDateKey())
    setSharedView(false)
    setRestored(false)
    setBoardLocked(false)
    setBoardSubmitted(false)
    setBoardError(null)
    setReported(null)
    runEndedRef.current = false
    clearSaved()
    void beginRun()
    window.setTimeout(() => inputRef.current?.focus(), 0)
  }, [lang, beginRun])

  const switchTab = useCallback((next: Tab) => {
    if (next === tab && !roomCode) return
    if (next === 'multi') {
      setTab('multi')
      return
    }
    setRoomCode(null)
    setTab(next)
    resetFor(next)
  }, [tab, roomCode, resetFor])

  const restart = useCallback(() => {
    resetFor(tab === 'multi' ? 'solo' : tab)
  }, [resetFor, tab])

  const submit = async () => {
    const next = input.trim()
    if (!next || status !== 'playing') return
    // 从分享链继续时，第一手开始就算自己的这一局
    if (sharedView) setSharedView(false)
    if (restored) setRestored(false)
    if (chain.some((c) => normItem(c) === normItem(next))) {
      setError(t('beats.err.duplicate'))
      return
    }
    const hit = getCachedVerdict(lang, current, next, criteria)
    if (hit) {
      setError(null)
      trackBeat('round', { mode: tab, source: 'local', cached: 1 })
      settle(hit, next)
      return
    }
    const pre = preJudge(lang, current, next)
    if (pre) {
      setError(null)
      trackBeat('round', { mode: tab, source: 'rule', cached: 0 })
      settle(pre, next)
      return
    }
    setStatus('judging')
    setError(null)
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    try {
      const res = await fetch('/api/beats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang, prev: current, next, used: chain, criteria: criteria || undefined }),
      })
      if (res.status === 429) {
        setError(t('beats.err.rate'))
        setStatus('playing')
        return
      }
      const data = (await res.json()) as VerdictResponse
      const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt)
      if (!data.ok || !data.verdict) {
        setError(t('beats.err.net'))
        setStatus('playing')
        return
      }
      if (data.ordinal && data.ordinal > 0) setDiscovery({ ordinal: data.ordinal, hits: data.hits ?? data.ordinal })
      trackBeat('round', {
        mode: tab,
        source: data.source ?? 'ai',
        cached: data.cached ? 1 : 0,
        ms,
        verdict: data.verdict,
      })

      if (data.verdict === 'duplicate') {
        setError(t('beats.err.duplicate'))
        setStatus('playing')
        return
      }
      if (data.verdict === 'win' || data.verdict === 'lose') {
        if (data.source === 'ai') {
          setCachedVerdict(lang, current, next, criteria, {
            verdict: data.verdict,
            reason: data.reason || '',
            emoji: data.emoji,
            spice: data.spice,
          })
        }
        settle(
          { verdict: data.verdict, reason: data.reason, emoji: data.emoji, spice: data.spice },
          next,
          { hits: data.hits, ordinal: data.ordinal },
        )
      } else {
        trackBeat('judge_error', { kind: data.source ?? 'unknown' })
        if (data.source === 'uncertain') {
          const conf = typeof data.confidence === 'number'
            ? ` · ${t('beats.uncertain.confidence', { n: Math.round(data.confidence) })}`
            : ''
          setReason({
            kind: 'uncertain',
            text: data.reason
              ? `${t('beats.uncertain.tag')}：${data.reason}${conf}`
              : t('beats.err.uncertain'),
          })
          setError(t('beats.uncertain.hint'))
          setRetries((n) => n + 1)
        } else {
          setError(
            data.source === 'unparsed'
              ? t('beats.err.unparsed')
              : data.source === 'timeout'
                ? t('beats.err.timeout')
                : data.source === 'offline'
                  ? t('beats.err.offline')
                  : t('beats.err.unknown'),
          )
        }
        setStatus('playing')
      }
    } catch {
      setError(t('beats.err.net'))
      setStatus('playing')
    }
  }

  const undo = () => {
    if (chain.length <= 1) return
    const dropped = chain[chain.length - 1]!
    const key = normItem(dropped)
    setChain((c) => c.slice(0, -1))
    setNotes((m) => {
      const next = { ...m }
      delete next[key]
      return next
    })
    setEmojis((m) => {
      const next = { ...m }
      delete next[key]
      return next
    })
    setStatus('playing')
    setReason(null)
    setError(null)
    setInput('')
    setHints([])
    setUndos((n) => n + 1)
    setDailyCells((cells) => cells.slice(0, -1))
  }

  const requestHint = async () => {
    if (hintBusy) return
    if (hintsLeft <= 0) {
      setError(t('beats.hint.quota'))
      return
    }
    setHintBusy(true)
    try {
      const res = await fetch('/api/beats/hint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang, prev: current, used: chain, criteria: criteria || undefined }),
      })
      if (res.status === 429) {
        setError(t('beats.err.rate'))
        return
      }
      const data = (await res.json()) as HintResponse
      if (data.ok && data.hints?.length) {
        setHints(data.hints.slice(0, 3))
        setHintsLeft((n) => Math.max(0, n - 1))
        setHintsUsed((n) => n + 1)
        bumpStats({ hintsUsed: 1 })
        trackBeat('hint', { from: data.hints[0]?.from ?? 'none' })
      } else {
        setHints([])
        setError(t('beats.hint.empty'))
      }
    } catch {
      setError(t('beats.err.net'))
    } finally {
      setHintBusy(false)
    }
  }

  const copyLink = async () => {
    const url = shareUrlFor(chain)
    try {
      await navigator.clipboard.writeText(url)
      trackBeat('share', { kind: 'link' })
      setAchToast(t('beats.link.copied'))
      window.setTimeout(() => setAchToast(null), 2000)
    } catch {
      setError(t('beats.link.failed'))
    }
  }

  const shareText = useCallback(() => {
    const day = dailyKey || utcDateKey()
    const head = isDaily
      ? `${t('beats.daily.title')} ${day} ${gridOf(dailyCells)} · ${gradeTitle}`
      : `${t('beats.name')} ${score} ${t('beats.score')} · ${gradeTitle}`
    const line = isDaily ? '' : chain.slice(-12).map((w) => emojis[normItem(w)] || w.slice(0, 1)).join('→')
    const assist = grade.penalty > 0 ? `\n${assistLine}` : ''
    const ghostLine = ghost ? `\n${t('beats.ghost.challenge', { n: score })}` : ''
    return `${head}${line ? `\n${line}` : ''}${assist}${ghostLine}\n${shareUrlFor(chain)}`
  }, [isDaily, dailyKey, dailyCells, chain, score, t, ghost, emojis, gradeTitle, assistLine, grade.penalty])

  /** 文本优先：移动端唤起系统分享，桌面端复制；图片另存是兜底 */
  const shareNative = async () => {
    const text = shareText()
    trackBeat('share', { kind: 'text' })
    const nav = navigator as Navigator & { share?: (data: { title?: string; text?: string; url?: string }) => Promise<void> }
    if (nav.share) {
      try {
        await nav.share({ title: t('beats.name'), text })
        return
      } catch {
        // 用户取消或系统分享不可用：回退到复制
      }
    }
    try {
      await navigator.clipboard.writeText(text)
      setAchToast(t('beats.share.copied'))
      window.setTimeout(() => setAchToast(null), 2200)
    } catch {
      setError(t('beats.link.failed'))
    }
  }

  const shareImage = () => {
    trackBeat('share', { kind: 'image' })
    const canvas = drawShareCard({
      chain,
      score,
      best,
      caption: gradeCaption,
      gradeTitle,
      assistLine,
      noteOf,
      emojiOf,
      t,
    })
    canvas.toBlob((blob) => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `beats-${score}.png`
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 4000)
    }, 'image/png')
  }

  const submitBoard = async () => {
    if (boardBusy) return
    const runId = runRef.current
    if (!runId) {
      setBoardError(t('beats.board.noRun'))
      return
    }
    const name = boardName.trim() || t('beats.board.anon')
    writePlayerName(name)
    setBoardBusy(true)
    setBoardError(null)
    try {
      const res = await fetch('/api/beats/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          player: name,
          score,
          assists: { hints: hintsUsed, undos, retries },
          runId,
          clientId: beatClientId(),
        }),
      })
      if (res.status === 422) {
        setBoardError(t('beats.board.rejected'))
        return
      }
      const data = (await res.json()) as BoardResponse
      if (data.ok && data.board) {
        setBoard(data.board)
        setBoardSubmitted(true)
        trackBeat('board_submit', { score })
      } else {
        setBoardError(t('beats.board.unavailable'))
      }
    } catch {
      setBoardError(t('beats.board.unavailable'))
    } finally {
      setBoardBusy(false)
    }
  }

  const loadBoard = async () => {
    if (boardBusy) return
    setBoardBusy(true)
    try {
      const res = await fetch('/api/beats/leaderboard')
      const data = (await res.json()) as BoardResponse
      setBoard(data.board ?? null)
    } catch {
      setBoard(null)
    } finally {
      setBoardBusy(false)
    }
  }

  useEffect(() => {
    if (panel === 'board' && !board) void loadBoard()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel])

  // 每日全球对照：只在进入每日页时读一次；一局完成时 POST 一次聚合
  useEffect(() => {
    if (!hydrated || !isDaily) return
    const day = utcDateKey()
    let alive = true
    void fetch(`/api/beats/daily?day=${day}&lang=${lang}`)
      .then((res) => res.json() as Promise<DailyStatsResponse>)
      .then((data) => { if (alive && data.ok) setDailyStats(data.stats ?? null) })
      .catch(() => undefined)
    return () => { alive = false }
  }, [hydrated, isDaily, lang])

  const calendar = useMemo(() => {
    const today = utcDateKey()
    const base = new Date(`${today}T00:00:00Z`)
    const out: Array<{ key: string; mark?: DailyMark; missed: boolean }> = []
    for (let i = 27; i >= 0; i--) {
      const d = new Date(base)
      d.setUTCDate(d.getUTCDate() - i)
      const key = d.toISOString().slice(0, 10)
      const mark = dailyHistory[key]
      out.push({ key, mark, missed: !mark && key < today })
    }
    return out
  }, [dailyHistory])

  const canRepair = useMemo(() => {
    if (dailyFreezes <= 0 || !dailyLastKey) return false
    const y = yesterdayKey()
    if (dailyLastKey >= y) return false
    const last = new Date(`${dailyLastKey}T00:00:00Z`).getTime()
    const target = new Date(`${y}T00:00:00Z`).getTime()
    return target - last === 24 * 60 * 60 * 1000
  }, [dailyFreezes, dailyLastKey])

  const consumeFreeze = () => {
    const rec = readDaily()
    if (!rec || rec.freezes <= 0) return
    const y = yesterdayKey()
    if (rec.lastKey >= y) return
    const last = new Date(`${rec.lastKey}T00:00:00Z`).getTime()
    const target = new Date(`${y}T00:00:00Z`).getTime()
    if (target - last !== 24 * 60 * 60 * 1000) return
    writeDaily({
      ...rec,
      lastKey: y,
      freezes: rec.freezes - 1,
      history: pruneDailyHistory({ ...rec.history, [y]: 'freeze' }),
    })
    setDailyFreezes(rec.freezes - 1)
    setDailyHistory((h) => ({ ...h, [y]: 'freeze' }))
    setDailyLastKey(y)
    setAchToast(t('beats.daily.freeze.used'))
    window.setTimeout(() => setAchToast(null), 2200)
  }

  const reportPlayer = async (player: string) => {
    if (reported) return
    try {
      await fetch('/api/beats/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player }),
      })
      setReported(player)
      setAchToast(t('beats.board.reported'))
      window.setTimeout(() => setAchToast(null), 2200)
    } catch {
      setBoardError(t('beats.board.unavailable'))
    }
  }

  const unlocked = useMemo(() => Object.keys(ach), [ach])
  const codexList = useMemo(
    () => Object.values(codex).sort((a, b) => b.count - a.count || b.at - a.at).slice(0, 60),
    [codex],
  )

  const tabs: Array<{ id: Tab; icon: ReactNode; label: string }> = [
    { id: 'solo', icon: <Fingerprint size={14} />, label: t('beats.tabs.solo') },
    { id: 'daily', icon: <Sparkles size={14} />, label: t('beats.tabs.daily') },
    { id: 'practice', icon: <Undo2 size={14} />, label: t('beats.tabs.practice') },
    { id: 'multi', icon: <Users size={14} />, label: t('beats.tabs.multi') },
  ]

  return (
    <div className="beats-page">
      <div className="beats-inner">
        {!embedded && (
          <div className="beats-back-row">
            <a className="beats-back" href="/">
              <ArrowLeft size={14} /> {t('beats.back')}
            </a>
            <a className="beats-back" href="/games/beats">
              {t('beats.landing.how.title')}
            </a>
          </div>
        )}

        <header className="beats-head">
          <h1>{t('beats.name')}</h1>
          <p>{t('beats.tagline')}</p>
        </header>

        <nav className="beats-tabs" aria-label={t('beats.name')}>
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`beats-tab${tab === item.id ? ' cur' : ''}`}
              onClick={() => switchTab(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        {achToast ? <div className="beats-ach-toast">{achToast}</div> : null}

        {tab === 'multi' ? (
          <BeatsRoom
            lang={lang}
            code={roomCode}
            onCodeChange={(code) => {
              setRoomCode(code)
              if (code) {
                markAchievement('multiplayer')
                setAch(readAchievements())
                syncUrl(code)
              } else {
                syncUrl()
              }
            }}
            onExit={() => switchTab('solo')}
          />
        ) : (
          <>
            <div className="beats-stats">
              <div>
                <span>{t('beats.score')}</span>
                <strong key={`score-${score}`}>{score}</strong>
              </div>
              <div>
                <span>{t('beats.best')}</span>
                <strong>{best}</strong>
              </div>
              <button
                type="button"
                className="beats-help-btn"
                onClick={() => setHelpOpen(true)}
                title={t('beats.scoreHelp.button')}
                aria-label={t('beats.scoreHelp.button')}
              >
                <HelpCircle size={15} />
                <span>{t('beats.scoreHelp.button')}</span>
              </button>
              {isDaily ? (
                <>
                  <div>
                    <span>{t('beats.daily.progress')}</span>
                    <strong>{Math.min(dailyCells.length, DAILY_ROUNDS)}/{DAILY_ROUNDS}</strong>
                  </div>
                  <div>
                    <span>{t('beats.daily.streak')}</span>
                    <strong>{dailyStreak}</strong>
                  </div>
                </>
              ) : null}
            </div>

            {restored && !sharedView ? (
              <div className="beats-banner">
                <span>{t('beats.restored')}</span>
                <button type="button" className="ghost-button" onClick={restart}>{t('beats.restored.discard')}</button>
              </div>
            ) : null}
            {sharedView ? (
              <div className="beats-banner">
                <span>{ghost ? t('beats.shared.ghost', { n: ghost.score }) : t('beats.shared.viewing')}</span>
                <button type="button" className="ghost-button" onClick={() => inputRef.current?.focus()}>
                  {t('beats.shared.continue')}
                </button>
                <button type="button" className="ghost-button" onClick={restart}>{t('beats.shared.restart')}</button>
              </div>
            ) : null}
            {isDaily ? (
              <div className="beats-daily-block">
                <p className="beats-daily-note">
                  {dailyCells.length >= DAILY_ROUNDS
                    ? `${t('beats.daily.done')} ${gridOf(dailyCells)}`
                    : t('beats.daily.desc', { n: DAILY_ROUNDS })}
                </p>
                {dailyStats && dailyStats.runs > 0 ? (
                  <p className="beats-daily-global">
                    {t('beats.daily.global', {
                      n: dailyStats.runs,
                      p: Math.round((dailyStats.perfect / dailyStats.runs) * 100),
                      avg: (dailyStats.wins / dailyStats.runs).toFixed(1),
                    })}
                  </p>
                ) : null}
                <div className="beats-calendar" role="img" aria-label={t('beats.daily.calendar')}>
                  {calendar.map((d) => (
                    <span
                      key={d.key}
                      className={`beats-cal beats-cal-${d.mark ?? (d.missed ? 'miss' : 'none')}`}
                      title={`${d.key} · ${t(`beats.daily.mark.${d.mark ?? (d.missed ? 'miss' : 'none')}`)}`}
                    />
                  ))}
                </div>
                <div className="beats-daily-extra">
                  <span className="beats-freeze"><Snowflake size={13} /> {dailyFreezes}</span>
                  {canRepair ? (
                    <button type="button" className="beats-tool" onClick={consumeFreeze}>
                      {t('beats.daily.freeze.use')}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
            {isPractice ? <p className="beats-daily-note">{t('beats.practice.desc')}</p> : null}

            <div className="beats-current" key={current}>
              <div className="beats-duel" aria-hidden="true">
                {prev ? (
                  <>
                    <span className="beats-emoji is-prev" title={prev}>{emojiOf(prev)}</span>
                    <span className="beats-vs">⚔</span>
                  </>
                ) : null}
                <span className="beats-emoji is-cur" title={current}>{emojiOf(current)}</span>
              </div>
              <div className="beats-current-text">
                <span className="beats-current-label">{t('beats.current')}</span>
                <strong title={current}>{current}</strong>
              </div>
              {discovery ? (
                <span className={`beats-discovery${discovery.ordinal === 1 ? ' first' : ''}`}>
                  {discovery.ordinal === 1 ? t('beats.discovery.first') : t('beats.discovery.nth', { n: discovery.ordinal })}
                </span>
              ) : null}
            </div>

            <div className="beats-chain" aria-live="polite">
              {chain.map((item, i) => (
                <span key={`${item}-${i}`} className={`beats-chip${i === chain.length - 1 ? ' cur' : ''}`}>
                  {item}
                </span>
              ))}
            </div>

            {status === 'over' ? (
              <div className="beats-over">
                <p className="beats-grade-label">{t('beats.over.title')}</p>
                <h2>{gradeTitle}</h2>
                {reason?.text ? <p className={`beats-reason ${reason.kind}`} role="status" aria-live="polite">{reason.text}</p> : null}
                <p className="beats-over-desc">{t('beats.over.desc', { n: score })}</p>
                <p className="beats-grade-caption">{gradeCaption}</p>
                <div className="beats-grade-meta">
                  <span>{assistLine}</span>
                  {grade.penalty > 0 && score > 0 ? <span>{t('beats.grade.effective', { n: grade.effectiveScore })}</span> : null}
                </div>
                {isDaily ? <p className="beats-daily-grid">{gridOf(dailyCells)}</p> : null}
                {ghost ? (
                  <p className={`beats-ghost-result ${score > ghost.score ? 'ahead' : score < ghost.score ? 'behind' : 'even'}`}>
                    {score === ghost.score
                      ? t('beats.ghost.even', { n: ghost.score })
                      : score > ghost.score
                        ? t('beats.ghost.ahead', { n: score - ghost.score })
                        : t('beats.ghost.behind', { n: ghost.score - score })}
                  </p>
                ) : null}
                <div className="beats-actions">
                  <button type="button" className="primary-button" onClick={restart}>
                    <RotateCcw size={15} /> {t('beats.restart')}
                  </button>
                  {boardEligible ? (
                    <button type="button" className="ghost-button" onClick={() => void submitBoard()} disabled={boardBusy || boardSubmitted}>
                      <Trophy size={15} /> {boardSubmitted ? t('beats.board.submitted') : t('beats.board.submit')}
                    </button>
                  ) : !isPractice ? (
                    <span className="beats-tip">{t('beats.board.requiresRun')}</span>
                  ) : null}
                  <button type="button" className="ghost-button" onClick={() => void shareNative()}>
                    <Share2 size={15} /> {t('beats.share.native')}
                  </button>
                  <button type="button" className="ghost-button" onClick={shareImage}>
                    <Download size={15} /> {t('beats.share')}
                  </button>
                </div>
                {boardError ? <p className="beats-error">{boardError}</p> : null}
                {boardEligible ? (
                  <div className="beats-board-name">
                    <input
                      value={boardName}
                      onChange={(e) => setBoardName(e.target.value)}
                      maxLength={24}
                      placeholder={t('beats.board.name.ph')}
                    />
                  </div>
                ) : null}
              </div>
            ) : (
              <form
                className="beats-form"
                aria-busy={status === 'judging'}
                onSubmit={(e) => {
                  e.preventDefault()
                  if (composingRef.current) return
                  void submit()
                }}
              >
                <label htmlFor="beats-input">{t('beats.prompt', { prev: current })}</label>
                {score === 0 && !isDaily && !isPractice ? (
                  <div className="beats-starters">
                    <span>{t('beats.starters')}</span>
                    {STARTER_ANSWERS[lang].map((word) => (
                      <button
                        key={word}
                        type="button"
                        className="beats-starter-chip"
                        onClick={() => {
                          setInput(word)
                          inputRef.current?.focus()
                        }}
                      >
                        {word}
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="beats-input-row">
                  <input
                    id="beats-input"
                    ref={inputRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onCompositionStart={() => { composingRef.current = true }}
                    onCompositionEnd={() => { composingRef.current = false }}
                    maxLength={500}
                    disabled={status === 'judging'}
                    placeholder={t('beats.placeholder')}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="send"
                    inputMode="text"
                  />
                  <button
                    type="submit"
                    className={`primary-button${status === 'judging' ? ' beats-judging' : ''}`}
                    disabled={!input.trim() || status === 'judging'}
                  >
                    {status === 'judging' ? t('beats.judging') : t('beats.submit')}
                  </button>
                </div>
                <div className="beats-tools">
                  <button type="button" className="beats-tool" onClick={() => void requestHint()} disabled={hintBusy || hintsLeft <= 0}>
                    <Lightbulb size={14} /> {hintBusy ? t('beats.hint.loading') : `${t('beats.hint')} (${hintsLeft})`}
                  </button>
                  <button type="button" className="beats-tool" onClick={() => void copyLink()}>
                    <Link2 size={14} /> {t('beats.share.link')}
                  </button>
                  {isPractice ? (
                    <>
                      <button type="button" className="beats-tool" onClick={undo} disabled={chain.length <= 1}>
                        <Undo2 size={14} /> {t('beats.practice.undo')}
                      </button>
                      <button type="button" className="beats-tool" onClick={() => { setStatus('playing'); setReason(null); setError(null) }}>
                        <RotateCcw size={14} /> {t('beats.practice.retry')}
                      </button>
                    </>
                  ) : null}
                </div>
                {hints.length ? (
                  <div className="beats-hints">
                    {hints.map((h) => (
                      <button
                        key={h.word}
                        type="button"
                        className="beats-hint-chip"
                        title={h.from === 'players' && h.count ? t('beats.hint.players', { n: h.count }) : t('beats.hint.ai')}
                        onClick={() => setInput(h.word)}
                      >
                        {h.word}
                        {h.from === 'players' && h.count ? <small>· {h.count}</small> : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </form>
            )}

            {error ? <p className="beats-error">{error}</p> : null}
            {status !== 'over' && reason?.text ? (
              <p key={reason.text} className={`beats-reason ${reason.kind}`} role="status" aria-live="polite">{reason.text}</p>
            ) : null}

            <div className="beats-panel-tabs">
              <button type="button" className={panel === 'codex' ? 'cur' : ''} onClick={() => setPanel(panel === 'codex' ? 'none' : 'codex')}>
                <BookOpen size={13} /> {t('beats.codex.title')}
              </button>
              <button type="button" className={panel === 'ach' ? 'cur' : ''} onClick={() => setPanel(panel === 'ach' ? 'none' : 'ach')}>
                <Trophy size={13} /> {t('beats.ach.title')}
              </button>
              <button type="button" className={panel === 'board' ? 'cur' : ''} onClick={() => setPanel(panel === 'board' ? 'none' : 'board')}>
                <ListOrdered size={13} /> {t('beats.board.title')}
              </button>
              <button type="button" className={panel === 'rules' ? 'cur' : ''} onClick={() => setPanel(panel === 'rules' ? 'none' : 'rules')}>
                <Settings2 size={13} /> {t('beats.criteria.title')}
              </button>
            </div>

            {panel === 'codex' ? (
              <div className="beats-panel">
                {codexList.length ? (
                  <div className="beats-codex">
                    {codexList.map((e) => (
                      <div key={`${e.lang}-${e.word}`} className="beats-codex-item">
                        <span className="beats-codex-emoji">{e.emoji || '❔'}</span>
                        <div>
                          <strong>{e.word}</strong>
                          <span className="beats-codex-count">×{e.count}</span>
                          {(() => {
                            const rarity = rarityOf(e)
                            return rarity ? <em className={`beats-codex-rarity ${rarity.tone}`}>{t(rarity.key)}</em> : null
                          })()}
                          {e.hits ? <small className="beats-codex-global">{t('beats.codex.global', { n: e.hits })}</small> : null}
                          {e.reason ? <p>{e.reason}</p> : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="beats-tip">{t('beats.codex.empty')}</p>
                )}
              </div>
            ) : null}

            {panel === 'ach' ? (
              <div className="beats-panel">
                <p className="beats-tip">{t('beats.ach.progress', { n: unlocked.length, total: ACHIEVEMENTS.length })}</p>
                <div className="beats-ach-grid">
                  {ACHIEVEMENTS.map((a) => {
                    const has = Boolean(ach[a.id])
                    return (
                      <div key={a.id} className={`beats-ach-item${has ? ' on' : ''}`} title={t(`beats.ach.${a.id}.desc`)}>
                        <span>{has ? a.icon : '🔒'}</span>
                        <strong>{t(`beats.ach.${a.id}.name`)}</strong>
                        <small>{t(`beats.ach.${a.id}.desc`)}</small>
                      </div>
                    )
                  })}
                </div>
              </div>
            ) : null}

            {panel === 'board' ? (
              <div className="beats-panel">
                {board ? (
                  <>
                    <p className="beats-tip">{t('beats.board.week', { week: board.week })}</p>
                    <p className="beats-tip">{t('beats.board.effective')}</p>
                    {board.entries.length ? (
                      <ol className="beats-board">
                        {board.entries.map((e) => (
                          <li key={`${e.rank}-${e.player}`}>
                            <span className="beats-board-rank">{e.rank}</span>
                            <span className="beats-board-name-cell">{e.player}</span>
                            <strong>{e.score}</strong>
                            <button
                              type="button"
                              className="beats-board-report"
                              title={t('beats.board.report')}
                              aria-label={t('beats.board.report')}
                              disabled={reported === e.player}
                              onClick={() => void reportPlayer(e.player)}
                            >
                              <Flag size={12} />
                            </button>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="beats-tip">{t('beats.board.empty')}</p>
                    )}
                  </>
                ) : (
                  <p className="beats-tip">{t('beats.board.unavailable')}</p>
                )}
              </div>
            ) : null}

            {panel === 'rules' ? (
              <div className="beats-panel">
                <p className="beats-tip">{t('beats.criteria.desc')}</p>
                <textarea
                  value={criteriaDraft}
                  onChange={(e) => setCriteriaDraft(e.target.value.slice(0, 200))}
                  maxLength={200}
                  rows={3}
                  placeholder={t('beats.criteria.ph')}
                />
                <div className="beats-actions">
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => {
                      writeCriteria(criteriaDraft)
                      setCriteria(criteriaDraft)
                      setAchToast(t('beats.criteria.saved'))
                      window.setTimeout(() => setAchToast(null), 1800)
                    }}
                  >
                    {t('beats.criteria.save')}
                  </button>
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={() => {
                      setCriteriaDraft('')
                      writeCriteria('')
                      setCriteria('')
                    }}
                  >
                    {t('beats.criteria.clear')}
                  </button>
                </div>
                <p className="beats-tip">{t('beats.criteria.warn')}</p>
              </div>
            ) : null}

            <p className="beats-tip">{t('beats.tip')}</p>
          </>
        )}
      </div>

      {helpOpen ? (
        <div className="beats-modal-backdrop" onClick={() => setHelpOpen(false)}>
          <div
            className="beats-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="beats-score-help-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="beats-modal-head">
              <h3 id="beats-score-help-title">{t('beats.scoreHelp.title')}</h3>
              <button
                type="button"
                className="beats-modal-close"
                onClick={() => setHelpOpen(false)}
                aria-label={t('beats.scoreHelp.gotit')}
              >
                <X size={17} />
              </button>
            </div>
            <div className="beats-modal-body">
              <p>{t('beats.scoreHelp.raw')}</p>
              <p>{t('beats.scoreHelp.effective')}</p>
              <ul className="beats-retention">
                {RETENTION_ROWS.map((row) => (
                  <li key={row.key}>
                    <span>{t(row.key)}</span>
                    <strong>{Math.round(row.rate * 100)}%</strong>
                  </li>
                ))}
              </ul>
              <p>
                {t('beats.scoreHelp.retentionNote', {
                  n: Math.round(ASSIST_RETENTION.hint ** 2 * 100),
                })}
              </p>
              <p>{t('beats.scoreHelp.purity')}</p>
              <h4>{t('beats.scoreHelp.tiers')}</h4>
              <ul className="beats-tiers">
                {TIER_ROWS.map((row) => (
                  <li key={row.tier} className={row.tier === grade.tier ? 'cur' : ''}>
                    <span>{t(`beats.grade.tier.${row.tier}`)}</span>
                    <strong>{row.range}</strong>
                  </li>
                ))}
              </ul>
              <p>{t('beats.scoreHelp.board')}</p>
            </div>
            <div className="beats-modal-foot">
              <button type="button" className="primary-button" onClick={() => setHelpOpen(false)}>
                {t('beats.scoreHelp.gotit')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
