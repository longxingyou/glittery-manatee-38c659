import { createFileRoute } from '@tanstack/react-router'
import {
  ArrowLeft,
  BookOpen,
  Download,
  Fingerprint,
  Flag,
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
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLang, useT, type Lang, type TFn } from '@/lib/i18n'
import { BeatsRoom } from '@/components/beats-room'
import { STARTER_ANSWERS, preJudge } from '@/lib/beats-precomputed'
import { beatClientId, trackBeat } from '@/lib/beats-analytics'
import {
  ACHIEVEMENTS,
  DAILY_ROUNDS,
  START_EMOJI,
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

const SHARE_CAPTIONS: Record<Lang, string[]> = {
  zh: [
    '连石头都没打动，石头都替你尴尬。',
    '开局就翻车，这局主打一个重在参与。',
    '只赢一把就收手？胆量跟战绩一样小。',
    '刚热身就结束，观众还没坐稳。',
    '有点手感了，但离离谱还差十条街。',
    '五连而已，先别急着发朋友圈。',
    '开始有点样子了，继续，别飘。',
    '勉强算个入门级搅局者，别高兴太早。',
    '不错，牛顿的眉头开始皱了。',
    '物理老师已经在群里艾特你了。',
    '手感来了，可以稍微嚣张一下。',
    '常识开始跟不上你的脑洞。',
    '裁判翻书的速度快赶上你了。',
    '这已经不是运气能解释的了。',
    '围观群众开始记笔记。',
    '你成功让字典显得不够用。',
    'AI 裁判开始怀疑自己的常识库。',
    '这链条已经有点邪门了。',
    '建议给链条买个保险。',
    '离谱指数正在失去参考价值。',
    '你是在给万物重新排座次吗？',
    '物理定律申请退出群聊。',
    '宇宙开始给你让路。',
    '裁判已放弃抵抗，只剩敬佩。',
    '这已经不是游戏，是行为艺术。',
    '建议把这条链裱起来。',
    '常识在门外排队等叫号。',
    '你的脑洞已经申请独立主权。',
    '裁判开始怀疑人生，不是怀疑你。',
    '万物在你面前重新自我介绍。',
    '历史会记住这条不讲理的链。',
    '传说级链条，建议直接申遗。',
  ],
  en: [
    "You couldn't even budge a rock. The rock feels bad for you.",
    'Opening loss — the participation trophy is in the mail.',
    'One win and you retire? Bold strategy, tiny streak.',
    "Warm-up just ended. The audience hasn't sat down yet.",
    'Some rhythm, but still ten blocks away from unhinged.',
    "Five wins. Don't post it just yet.",
    "Now we're talking. Keep going, don't get cocky.",
    "A certified beginner troublemaker. Don't celebrate too early.",
    'Not bad. Newton just raised an eyebrow.',
    "Physics teacher has @'d you in the group chat.",
    'The rhythm is real. Feel free to get a little cocky.',
    'Common sense is losing track of your ideas.',
    'The referee is flipping the rulebook as fast as you type.',
    'Luck stopped explaining this a while ago.',
    'The crowd is taking notes now.',
    "You've officially outgrown the dictionary.",
    'The AI referee is questioning its own common sense.',
    'This chain is getting genuinely cursed.',
    'Someone should insure this chain.',
    'The chaos meter is losing credibility.',
    'Are you re-ranking all of existence?',
    'Physics has requested to leave the chat.',
    'The universe is stepping aside for you.',
    'The referee surrenders. Only respect remains.',
    "This is no longer a game. It's performance art.",
    'Frame this chain and put it on a wall.',
    'Common sense is waiting outside for its turn.',
    'Your imagination has applied for sovereignty.',
    'The referee is questioning life, not you.',
    'Everything is reintroducing itself to you.',
    'History will remember this unreasonable chain.',
    'Legendary chain. Consider UNESCO listing.',
  ],
  ru: [
    'Ты даже камень не сдвинул. Камню за тебя неловко.',
    'Сразу провал — медаль за участие уже в пути.',
    'Одна победа и на пенсию? Смело, но маловато.',
    'Разминка кончилась, зрители ещё не сели.',
    'Ритм появился, но до абсурда ещё десять шагов.',
    'Пять побед. В соцсети пока рано.',
    'Вот это уже разговор. Только не зазнавайся.',
    'Начинающий возмутитель спокойствия. Рано радоваться.',
    'Неплохо. Ньютон поднял бровь.',
    'Учитель физики уже тегнул тебя в чате.',
    'Появился ритм. Можно немного понаглеть.',
    'Здравый смысл перестаёт успевать за тобой.',
    'Судья листает правила почти с твоей скоростью.',
    'Удача перестала это объяснять уже давно.',
    'Публика уже записывает.',
    'Ты официально перерос словарь.',
    'ИИ-судья начал сомневаться в своей эрудиции.',
    'Цепочка становится по-настоящему жуткой.',
    'Кто-нибудь застрахуйте эту цепочку.',
    'Индекс абсурда теряет доверие.',
    'Ты что, переставляешь всё мироздание?',
    'Физика попросила выйти из чата.',
    'Вселенная уступает тебе дорогу.',
    'Судья сдался. Осталось только уважение.',
    'Это уже не игра, а перформанс.',
    'Эту цепочку пора вешать в раму.',
    'Здравый смысл ждёт своей очереди за дверью.',
    'Твоё воображение подало заявку на суверенитет.',
    'Судья сомневается в жизни, а не в тебе.',
    'Всё вокруг заново тебе представляется.',
    'История запомнит эту нелогичную цепочку.',
    'Легендарная цепочка. Пора в список наследия.',
  ],
}

const BEST_KEY = 'sg-beats-best'
// 判定缓存键：版本号用「主版本.两位小版本」（如 v1.10）递增
const VERDICT_KEY = 'sg-beats-verdicts-v1.10'
const VERDICT_MAX = 300

type CachedVerdict = { verdict: 'win' | 'lose'; reason: string; emoji?: string; spice?: number }

function verdictKey(lang: Lang, prev: string, next: string, criteria: string): string {
  return `${lang}|${normItem(prev)}|${normItem(next)}|${criteria.slice(0, 60)}`
}

/** 图鉴稀有度：只用判定接口已返回的 ordinal/hits，不额外查服务端 */
function rarityOf(e: CodexEntry): { key: string; tone: 'first' | 'epic' | 'rare' | 'uncommon' } | null {
  if (e.ordinal === 1) return { key: 'beats.codex.rarity.first', tone: 'first' }
  if (e.ordinal && e.ordinal <= 10) return { key: 'beats.codex.rarity.epic', tone: 'epic' }
  if (e.ordinal && e.ordinal <= 100) return { key: 'beats.codex.rarity.rare', tone: 'rare' }
  if (e.hits && e.hits <= 5) return { key: 'beats.codex.rarity.uncommon', tone: 'uncommon' }
  return null
}

function readVerdicts(): Record<string, CachedVerdict> {
  try {
    const raw = localStorage.getItem(VERDICT_KEY)
    const data = raw ? (JSON.parse(raw) as unknown) : null
    return data && typeof data === 'object' ? (data as Record<string, CachedVerdict>) : {}
  } catch {
    return {}
  }
}

function getCachedVerdict(lang: Lang, prev: string, next: string, criteria: string): CachedVerdict | null {
  const hit = readVerdicts()[verdictKey(lang, prev, next, criteria)]
  return hit && (hit.verdict === 'win' || hit.verdict === 'lose') ? hit : null
}

function setCachedVerdict(lang: Lang, prev: string, next: string, criteria: string, data: CachedVerdict): void {
  try {
    const map = readVerdicts()
    map[verdictKey(lang, prev, next, criteria)] = data
    const keys = Object.keys(map)
    for (const k of keys.slice(0, Math.max(0, keys.length - VERDICT_MAX))) delete map[k]
    localStorage.setItem(VERDICT_KEY, JSON.stringify(map))
  } catch {
    // 隐私模式/配额满：忽略
  }
}

export const Route = createFileRoute('/play/beats')({
  head: () => ({
    meta: [
      { title: '什么打败什么 · 小游戏' },
      { name: 'robots', content: 'noindex' },
      { name: 'description', content: '说出一个能打败前一个的东西，和 AI 裁判、全网玩家比脑洞。' },
      { property: 'og:title', content: '什么打败什么 · 小游戏' },
      { property: 'og:description', content: '说出一个能打败前一个的东西，和 AI 裁判、全网玩家比脑洞。' },
      { property: 'og:type', content: 'website' },
      { name: 'twitter:card', content: 'summary' },
    ],
  }),
  component: BeatsGame,
})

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

/** 画一张 1080×1350 的战绩图，纯本地，不请求任何服务 */
function drawShareCard(opts: {
  chain: string[]
  score: number
  best: number
  captions: string[]
  noteOf: (name: string) => { spice?: number; reason?: string } | undefined
  emojiOf: (name: string) => string
  t: TFn
}): HTMLCanvasElement {
  const { chain, score, best, captions, noteOf, emojiOf, t } = opts
  const W = 1080
  const H = 1350
  const pad = 64
  const x = pad + 56
  const right = W - pad - 56
  const dark = typeof document === 'undefined' || document.documentElement.getAttribute('data-theme') !== 'light'
  const bg = dark ? '#0d1117' : '#f4f6f8'
  const panel = dark ? '#151b23' : '#ffffff'
  const panel2 = dark ? '#1c2530' : '#f0f4f7'
  const fg = dark ? '#e6edf3' : '#1f2933'
  const sub = dark ? '#8b98a8' : '#5b6675'
  const accent = dark ? '#5de4c7' : '#087f6d'
  const amber = '#f5b83d'
  const line = dark ? '#2a3441' : '#d6dce4'
  const emojiFont = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif'

  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')
  if (!g) return c

  const rr = (rx: number, ry: number, rw: number, rh: number, r: number) => {
    g.beginPath()
    g.moveTo(rx + r, ry)
    g.arcTo(rx + rw, ry, rx + rw, ry + rh, r)
    g.arcTo(rx + rw, ry + rh, rx, ry + rh, r)
    g.arcTo(rx, ry + rh, rx, ry, r)
    g.arcTo(rx, ry, rx + rw, ry, r)
    g.closePath()
  }
  const sticker = (text: string, cx: number, cy: number, w: number, h: number, fill: string, color: string, angle: number) => {
    g.save()
    g.translate(cx, cy)
    g.rotate(angle)
    rr(-w / 2, -h / 2, w, h, h / 2)
    g.fillStyle = fill
    g.fill()
    g.fillStyle = color
    g.font = '800 21px "Segoe UI", system-ui, sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(text, 0, 0)
    g.restore()
    g.textAlign = 'left'
    g.textBaseline = 'alphabetic'
  }

  g.fillStyle = bg
  g.fillRect(0, 0, W, H)
  g.globalAlpha = 0.07
  g.fillStyle = accent
  g.beginPath(); g.arc(W - 110, 120, 220, 0, Math.PI * 2); g.fill()
  g.fillStyle = amber
  g.beginPath(); g.arc(90, H - 90, 180, 0, Math.PI * 2); g.fill()
  g.globalAlpha = 1

  g.fillStyle = panel
  g.strokeStyle = line
  g.lineWidth = 2
  rr(pad, pad, W - pad * 2, H - pad * 2, 28)
  g.fill()
  g.stroke()

  g.textBaseline = 'alphabetic'
  g.fillStyle = accent
  g.font = '600 34px "Segoe UI", system-ui, sans-serif'
  g.fillText(t('beats.name'), x, pad + 96)
  g.fillStyle = sub
  g.font = '400 26px "Segoe UI", system-ui, sans-serif'
  g.fillText(t('beats.share.subtitle'), x, pad + 140)

  let hash = 0
  for (const w of chain) for (let i = 0; i < w.length; i++) hash = (hash * 31 + w.charCodeAt(i)) >>> 0
  const jumpSpices = chain
    .slice(1)
    .map((w) => noteOf(w)?.spice)
    .filter((n): n is number => typeof n === 'number' && n > 0)
  const chaos = jumpSpices.length
    ? Math.round(jumpSpices.reduce((a, b) => a + b, 0) / jumpSpices.length)
    : 72 + (hash % 28)
  sticker(`${t('beats.share.chaos')} ${chaos}%`, right - 105, pad + 86, 210, 56, amber, '#20160a', -0.05)

  g.fillStyle = fg
  g.font = '700 140px "Segoe UI", system-ui, sans-serif'
  const scoreText = String(score)
  g.fillText(scoreText, x, pad + 320)
  const scoreW = g.measureText(scoreText).width
  g.fillStyle = sub
  g.font = '400 30px "Segoe UI", system-ui, sans-serif'
  g.fillText(t('beats.score'), x + scoreW + 24, pad + 320)
  g.font = '400 28px "Segoe UI", system-ui, sans-serif'
  g.fillText(`${t('beats.best')} · ${best}`, x, pad + 372)

  const caption = captions[Math.min(score, captions.length - 1)] ?? ''
  g.fillStyle = accent
  g.font = '500 26px "Segoe UI", system-ui, sans-serif'
  g.fillText(caption, x, pad + 424)

  g.strokeStyle = line
  g.lineWidth = 2
  g.beginPath(); g.moveTo(x, pad + 458); g.lineTo(right, pad + 458); g.stroke()

  const hasReason = chain.slice(1).some((w) => !!noteOf(w)?.reason)
  const maxItems = hasReason ? 5 : 6
  const items = chain.slice(-maxItems)
  let rowY = pad + 522
  const step = items.length > 1
    ? Math.min(140, Math.max(88, Math.floor(470 / (items.length - 1))))
    : 88
  const textX = x + 76
  const lastIdx = items.length - 1
  let topIdx = items.length > 1 ? lastIdx : -1
  let topSpice = -1
  for (let i = 1; i < items.length; i++) {
    const s = noteOf(items[i]!)?.spice ?? 0
    if (s > topSpice) {
      topSpice = s
      topIdx = i
    }
  }
  if (topSpice <= 0) topIdx = items.length > 1 ? lastIdx : -1
  if (chain.length > items.length) {
    g.fillStyle = sub
    g.font = '400 22px "Segoe UI", system-ui, sans-serif'
    g.fillText(t('beats.share.more', { n: chain.length - items.length }), x, rowY - 22)
  }
  for (let i = 0; i < items.length; i++) {
    const isLast = i === lastIdx
    const label = items[i]!
    const sp = i > 0 ? noteOf(label)?.spice ?? 0 : 0
    g.fillStyle = panel2
    g.beginPath(); g.arc(x + 26, rowY - 12, 26, 0, Math.PI * 2); g.fill()
    g.font = `34px ${emojiFont}`
    g.textAlign = 'center'
    g.fillText(emojiOf(label) || '❔', x + 26, rowY + 1)
    g.textAlign = 'left'
    g.fillStyle = isLast ? fg : sub
    g.font = `${isLast ? 700 : 500} 36px "Segoe UI", system-ui, sans-serif`
    const limit = right - textX - (i === topIdx ? 190 : sp > 0 ? 96 : 0)
    let text = label
    while (text.length > 2 && g.measureText(text).width > limit) text = `${text.slice(0, -2)}…`
    g.fillText(text, textX, rowY)
    if (sp > 0) {
      g.fillStyle = sub
      g.font = '700 20px "Segoe UI", system-ui, sans-serif'
      g.textAlign = 'right'
      g.fillText(`🔥 ${sp}`, right - (i === topIdx ? 190 : 8), rowY - 2)
      g.textAlign = 'left'
    }
    if (i === topIdx && topIdx >= 1) sticker(t('beats.share.top'), right - 85, rowY - 14, 170, 42, accent, dark ? '#06251f' : '#ffffff', 0.06)
    if (i < lastIdx) {
      const mid = rowY + step / 2 + 4
      g.strokeStyle = line
      g.lineWidth = 2
      g.beginPath(); g.moveTo(x + 26, rowY + 18); g.lineTo(x + 26, mid - 16); g.stroke()
      g.fillStyle = accent
      g.font = '700 22px "Segoe UI", system-ui, sans-serif'
      g.textAlign = 'center'
      g.fillText('⚔', x + 26, mid)
      g.textAlign = 'left'
      g.fillStyle = sub
      g.font = '400 21px "Segoe UI", system-ui, sans-serif'
      g.fillText(`${t('beats.share.lostTo')} ↓`, textX, mid + 4)
    }
    rowY += step
  }

  const lastRowY = rowY - step
  const bubbleReason = topIdx >= 1 ? noteOf(items[topIdx]!)?.reason ?? null : null
  if (bubbleReason) {
    const top = Math.min(lastRowY + 40, 1104)
    rr(x, top, right - x, 112, 20)
    g.fillStyle = panel2
    g.fill()
    g.fillStyle = accent
    g.font = '700 21px "Segoe UI", system-ui, sans-serif'
    g.fillText(t('beats.share.referee'), x + 24, top + 34)
    g.fillStyle = fg
    g.font = '400 27px "Segoe UI", system-ui, sans-serif'
    const lines = wrapText(g, bubbleReason, right - x - 48, 2)
    lines.forEach((ln, idx) => g.fillText(ln, x + 24, top + 72 + idx * 34))
  }

  const host = typeof location !== 'undefined' ? location.host : ''
  g.fillStyle = sub
  g.font = '400 24px "Segoe UI", system-ui, sans-serif'
  g.textAlign = 'right'
  g.fillText(`${host} · ${t('beats.share.footer')}`, right, H - pad - 44)
  g.textAlign = 'left'
  g.fillStyle = accent
  g.font = '600 26px "Segoe UI", system-ui, sans-serif'
  g.fillText(t('beats.share.next'), x, H - pad - 44)

  return c
}

function wrapText(g: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const lines: string[] = []
  let cur = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (g.measureText(cur + ch).width > maxW) {
      lines.push(cur)
      cur = ch
      if (lines.length === maxLines) {
        lines[maxLines - 1] = `${lines[maxLines - 1]!.replace(/…$/, '')}…`
        return lines
      }
    } else {
      cur += ch
    }
  }
  if (cur) lines.push(cur)
  return lines
}

/** 相对今天的 UTC 昨天，用于连续打卡 */
function yesterdayKey(): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

function BeatsGame() {
  const t = useT()
  const lang = useLang()

  const [tab, setTab] = useState<Tab>('solo')
  const [roomCode, setRoomCode] = useState<string | null>(null)
  const [chain, setChain] = useState<string[]>([START_ITEM[lang]])
  const [input, setInput] = useState('')
  const [status, setStatus] = useState<Status>('playing')
  const [reason, setReason] = useState<{ kind: 'win' | 'lose' | 'uncertain'; text: string } | null>(null)
  const [notes, setNotes] = useState<Record<string, { spice?: number; reason?: string }>>({})
  const [emojis, setEmojis] = useState<Record<string, string>>(() => ({ [normItem(START_ITEM[lang])]: START_EMOJI }))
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
  const [discovery, setDiscovery] = useState<{ ordinal: number; hits: number } | null>(null)

  const [dailyCells, setDailyCells] = useState<DailyCell[]>([])
  const [dailyKey, setDailyKey] = useState('')
  const [dailyStreak, setDailyStreak] = useState(0)
  const [dailyHistory, setDailyHistory] = useState<Record<string, DailyMark>>({})
  const [dailyFreezes, setDailyFreezes] = useState(0)
  const [dailyLastKey, setDailyLastKey] = useState('')
  const [dailyStats, setDailyStats] = useState<{ runs: number; perfect: number; wins: number; rounds: number } | null>(null)

  const [panel, setPanel] = useState<Panel>('none')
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
      setEmojis({ [normItem(start)]: START_EMOJI })
      setNotes({})
      setStatus('playing')
      setReason(null)
      setSharedView(true)
      setGhost({ chain: params.chain, score: params.chain.length - 1 })
      setBoardLocked(true)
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
      setEmojis({ [normItem(base)]: START_EMOJI })
      setNotes({})
      setStatus('playing')
      setReason(null)
      setDailyCells([])
      setDailyKey(today)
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
    setEmojis({ [normItem(base)]: START_EMOJI })
    setNotes({})
    setInput('')
    setStatus('playing')
    setReason(null)
    setError(null)
    setHints([])
    setHintsLeft(3)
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
      updatedAt: Date.now(),
    }
    writeSaved(game)
  }, [hydrated, roomCode, sharedView, lang, tab, chain, notes, emojis, status, reason, criteria, dailyKey, dailyCells])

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
    setEmojis({ [normItem(base)]: START_EMOJI })
    setNotes({})
    setInput('')
    setStatus('playing')
    setReason(null)
    setError(null)
    setHints([])
    setHintsLeft(3)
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
      ? `${t('beats.daily.title')} ${day} ${gridOf(dailyCells)}`
      : `${t('beats.name')} ${score} ${t('beats.score')}`
    const line = isDaily ? '' : chain.slice(-12).map((w) => emojis[normItem(w)] || w.slice(0, 1)).join('→')
    const ghostLine = ghost ? `\n${t('beats.ghost.challenge', { n: score })}` : ''
    return `${head}${line ? `\n${line}` : ''}${ghostLine}\n${shareUrlFor(chain)}`
  }, [isDaily, dailyKey, dailyCells, chain, score, t, ghost, emojis])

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
    const canvas = drawShareCard({ chain, score, best, captions: SHARE_CAPTIONS[lang], noteOf, emojiOf, t })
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
        body: JSON.stringify({ player: name, score, runId, clientId: beatClientId() }),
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
                <h2>{t('beats.over.title')}</h2>
                {reason?.text ? <p className={`beats-reason ${reason.kind}`} role="status" aria-live="polite">{reason.text}</p> : null}
                <p className="beats-over-desc">{t('beats.over.desc', { n: score })}</p>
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
    </div>
  )
}
