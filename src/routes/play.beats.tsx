import { createFileRoute } from '@tanstack/react-router'
import { ArrowLeft, Download, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLang, useT, type Lang, type TFn } from '@/lib/i18n'
import { emojiFor } from '@/lib/beats-rules'

/**
 * /play/beats —— 小游戏中心内嵌的第一方游戏「什么打败什么」。
 *
 * - 被 /components/games-menu.tsx 以同源 iframe 内嵌；也可直接开新标签玩；
 * - 回合链与已判定的理由只存在浏览器里（localStorage），判定走 /api/beats（不落库）；
 * - 战绩图用 canvas 本地生成，不占服务端资源。
 * 路由在 __root 里不套 SiteShell（见 pathname.startsWith('/play/') 分支）。
 */

const START_ITEM: Record<Lang, string> = { zh: '石头', en: 'rock', ru: 'камень' }

/**
 * 分享图按连击数换的吐槽：0–30 各一档，31+ 是传说档。
 * 语气从嘲讽 → 挑衅 → 惊叹 → 封神；除“五连”外不在文案里重复具体连击数。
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
const VERDICT_KEY = 'sg-beats-verdicts-v7'
const VERDICT_MAX = 300

type CachedVerdict = { verdict: 'win' | 'lose'; reason: string; emoji?: string; spice?: number }

function normItem(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase()
}

function verdictKey(lang: Lang, prev: string, next: string): string {
  return `${lang}|${normItem(prev)}|${normItem(next)}`
}

/**
 * 判定结果的本地固定库（localStorage）：
 * 同一组词第二次遇到时直接复用上次的理由与配图，不再请求服务端。
 * 不依赖 Neon / KV，代价仅是本机约几十 KB；跨设备不共享（会重新判定）。
 */
function readVerdicts(): Record<string, CachedVerdict> {
  try {
    const raw = localStorage.getItem(VERDICT_KEY)
    const data = raw ? (JSON.parse(raw) as unknown) : null
    return data && typeof data === 'object' ? (data as Record<string, CachedVerdict>) : {}
  } catch {
    return {}
  }
}

function getCachedVerdict(lang: Lang, prev: string, next: string): CachedVerdict | null {
  const hit = readVerdicts()[verdictKey(lang, prev, next)]
  return hit && (hit.verdict === 'win' || hit.verdict === 'lose') ? hit : null
}

function setCachedVerdict(lang: Lang, prev: string, next: string, data: CachedVerdict): void {
  try {
    const map = readVerdicts()
    map[verdictKey(lang, prev, next)] = data
    const keys = Object.keys(map)
    // 超出上限按插入顺序淘汰最早的一批，避免 localStorage 无限膨胀
    for (const k of keys.slice(0, Math.max(0, keys.length - VERDICT_MAX))) delete map[k]
    localStorage.setItem(VERDICT_KEY, JSON.stringify(map))
  } catch {
    // 隐私模式/配额满：忽略，退回每次都问服务端
  }
}

export const Route = createFileRoute('/play/beats')({
  head: () => ({ meta: [{ title: '什么打败什么 · 小游戏' }, { name: 'robots', content: 'noindex' }] }),
  component: BeatsGame,
})

interface VerdictResponse {
  ok?: boolean
  verdict?: 'win' | 'lose' | 'unknown' | 'duplicate'
  emoji?: string
  reason?: string
  spice?: number
  source?: 'ai' | 'rule' | 'offline' | 'timeout' | 'unparsed'
  error?: string
}

type Status = 'playing' | 'judging' | 'over'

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
  // 背景装饰：避免大片死白/死黑
  g.globalAlpha = 0.07
  g.fillStyle = accent
  g.beginPath(); g.arc(W - 110, 120, 220, 0, Math.PI * 2); g.fill()
  g.fillStyle = amber
  g.beginPath(); g.arc(90, H - 90, 180, 0, Math.PI * 2); g.fill()
  g.globalAlpha = 1

  // 卡片
  g.fillStyle = panel
  g.strokeStyle = line
  g.lineWidth = 2
  rr(pad, pad, W - pad * 2, H - pad * 2, 28)
  g.fill()
  g.stroke()

  // 标题
  g.textBaseline = 'alphabetic'
  g.fillStyle = accent
  g.font = '600 34px "Segoe UI", system-ui, sans-serif'
  g.fillText(t('beats.name'), x, pad + 96)
  g.fillStyle = sub
  g.font = '400 26px "Segoe UI", system-ui, sans-serif'
  g.fillText(t('beats.share.subtitle'), x, pad + 140)

  // 离谱指数：有 AI 自评就用各跳的平均值；没有（规则/离线）才退回内容哈希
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

  // 分数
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

  // 按分数换一句吐槽（0–23 各一档，24+ 传说档）
  const caption = captions[Math.min(score, captions.length - 1)] ?? ''
  g.fillStyle = accent
  g.font = '500 26px "Segoe UI", system-ui, sans-serif'
  g.fillText(caption, x, pad + 424)

  // 分隔线
  g.strokeStyle = line
  g.lineWidth = 2
  g.beginPath(); g.moveTo(x, pad + 458); g.lineTo(right, pad + 458); g.stroke()

  // 回合链：时间顺序从上到下，箭头表示「上面这个打不过下面这个」
  const hasReason = chain.slice(1).some((w) => !!noteOf(w)?.reason)
  const maxItems = hasReason ? 5 : 6
  const items = chain.slice(-maxItems)
  let rowY = pad + 522
  // 链条短时自动拉开行距，避免下半张卡空荡荡
  const step = items.length > 1
    ? Math.min(140, Math.max(88, Math.floor(470 / (items.length - 1))))
    : 88
  const textX = x + 76
  const lastIdx = items.length - 1
  // 「最离谱一跳」= AI 自评 spice 最高的那一跳；没有 spice 才退回最后一跳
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
    // emoji 圆底
    g.fillStyle = panel2
    g.beginPath(); g.arc(x + 26, rowY - 12, 26, 0, Math.PI * 2); g.fill()
    g.font = `34px ${emojiFont}`
    g.textAlign = 'center'
    g.fillText(emojiOf(label) || '❔', x + 26, rowY + 1)
    g.textAlign = 'left'
    // 词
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
    // 连接线 + 打败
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
  // 裁判锐评：引用「最离谱一跳」的理由，和贴纸指向同一行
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

  // 页脚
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

/** 按像素宽度折行；maxLines 之外的内容用省略号收掉 */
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

function BeatsGame() {
  const t = useT()
  const lang = useLang()
  const [chain, setChain] = useState<string[]>([START_ITEM[lang]])
  const [input, setInput] = useState('')
  const [status, setStatus] = useState<Status>('playing')
  const [reason, setReason] = useState<{ kind: 'win' | 'lose'; text: string } | null>(null)
  // 每一跳的 AI 备注（spice + 理由），分享图据此算离谱指数、挑「最离谱一跳」
  const [notes, setNotes] = useState<Record<string, { spice?: number; reason?: string }>>({})
  const [emojis, setEmojis] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [best, setBest] = useState(0)
  const [embedded, setEmbedded] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const current = chain[chain.length - 1]!
  const score = chain.length - 1
  // 上一回合的胜者（被打败的一方），用于「A ⚔ B」的对峙展示
  const prev = chain.length > 1 ? chain[chain.length - 2]! : ''
  const emojiOf = (name: string) => emojis[normItem(name)] || emojiFor(name) || name.slice(0, 1)
  const noteOf = (name: string) => notes[normItem(name)]

  useEffect(() => {
    setEmbedded(window.self !== window.top)
    try {
      const raw = localStorage.getItem(BEST_KEY)
      const n = raw ? Number.parseInt(raw, 10) : 0
      if (Number.isFinite(n) && n > 0) setBest(n)
    } catch {
      // localStorage 不可用：仅本次会话记录
    }
  }, [])

  // 语言切换：整局重开，避免中俄混排的回合链
  useEffect(() => {
    setChain([START_ITEM[lang]])
    setInput('')
    setStatus('playing')
    setReason(null)
    setNotes({})
    setError(null)
    setEmojis({})
  }, [lang])

  const saveBest = useCallback((n: number) => {
    setBest((prev) => {
      if (n <= prev) return prev
      try {
        localStorage.setItem(BEST_KEY, String(n))
      } catch {
        // 忽略
      }
      return n
    })
  }, [])

  const restart = useCallback(() => {
    setChain([START_ITEM[lang]])
    setInput('')
    setStatus('playing')
    setReason(null)
    setNotes({})
    setError(null)
    setEmojis({})
    inputRef.current?.focus()
  }, [lang])

  /** 落地一次判定：win 追加回合链并记分，lose 结束本局 */
  const settle = useCallback(
    (data: { verdict: 'win' | 'lose'; reason?: string; emoji?: string; spice?: number }, next: string) => {
      if (data.verdict === 'win') {
        const nextScore = score + 1
        setChain((c) => [...c, next])
        setInput('')
        setEmojis((m) => ({ ...m, [normItem(next)]: data.emoji || emojiFor(next) || '' }))
        setNotes((m) => ({ ...m, [normItem(next)]: { spice: data.spice, reason: data.reason } }))
        setReason({ kind: 'win', text: data.reason || t('beats.win.default') })
        setStatus('playing')
        saveBest(nextScore)
      } else {
        setReason({ kind: 'lose', text: data.reason || t('beats.lose.default') })
        setStatus('over')
        saveBest(score)
      }
    },
    [score, saveBest, t],
  )

  const submit = async () => {
    const next = input.trim()
    if (!next || status !== 'playing') return
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()
    // 同一个词不能重复用（前端先拦，省一次请求；服务端还会按 used 再校验一次）
    if (chain.some((c) => norm(c) === norm(next))) {
      setError(t('beats.err.duplicate'))
      return
    }
    // 本机判定过的组合直接复用（理由固定，也省一次模型调用）
    const hit = getCachedVerdict(lang, current, next)
    if (hit) {
      setError(null)
      settle(hit, next)
      return
    }
    setStatus('judging')
    setError(null)
    try {
      const res = await fetch('/api/beats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang, prev: current, next, used: chain }),
      })
      if (res.status === 429) {
        setError(t('beats.err.rate'))
        setStatus('playing')
        return
      }
      const data = (await res.json()) as VerdictResponse
      if (!data.ok || !data.verdict) {
        setError(t('beats.err.net'))
        setStatus('playing')
        return
      }

      if (data.verdict === 'duplicate') {
        setError(t('beats.err.duplicate'))
        setStatus('playing')
        return
      }
      if (data.verdict === 'win' || data.verdict === 'lose') {
        // 只固定 AI 判定：规则/离线兜底只是临时结果，下次仍让 AI 重判
        if (data.source === 'ai') {
          setCachedVerdict(lang, current, next, {
            verdict: data.verdict,
            reason: data.reason || '',
            emoji: data.emoji,
            spice: data.spice,
          })
        }
        settle({ verdict: data.verdict, reason: data.reason, emoji: data.emoji, spice: data.spice }, next)
      } else {
        // unknown：区分「模型没给出判定」与「裁判离线/未配置」
        setError(
          data.source === 'unparsed'
            ? t('beats.err.unparsed')
            : data.source === 'timeout'
              ? t('beats.err.timeout')
              : data.source === 'offline'
                ? t('beats.err.offline')
                : t('beats.err.unknown'),
        )
        setStatus('playing')
      }
    } catch {
      setError(t('beats.err.net'))
      setStatus('playing')
    }
  }

  const share = () => {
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

  return (
    <div className="beats-page">
      <div className="beats-inner">
        {!embedded && (
          <a className="beats-back" href="/">
            <ArrowLeft size={14} /> {t('beats.back')}
          </a>
        )}

        <header className="beats-head">
          <h1>{t('beats.name')}</h1>
          <p>{t('beats.tagline')}</p>
        </header>

        <div className="beats-stats">
          <div>
            <span>{t('beats.score')}</span>
            <strong key={`score-${score}`}>{score}</strong>
          </div>
          <div>
            <span>{t('beats.best')}</span>
            <strong>{best}</strong>
          </div>
        </div>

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
            {reason?.text ? <p className="beats-reason lose">{reason.text}</p> : null}
            <p className="beats-over-desc">{t('beats.over.desc', { n: score })}</p>
            <div className="beats-actions">
              <button type="button" className="primary-button" onClick={restart}>
                <RotateCcw size={15} /> {t('beats.restart')}
              </button>
              <button type="button" className="ghost-button" onClick={share}>
                <Download size={15} /> {t('beats.share')}
              </button>
            </div>
          </div>
        ) : (
          <form
            className="beats-form"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <label htmlFor="beats-input">{t('beats.prompt', { prev: current })}</label>
            <div className="beats-input-row">
              <input
                id="beats-input"
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                maxLength={500}
                disabled={status === 'judging'}
                placeholder={t('beats.placeholder')}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="send"
              />
              <button
                type="submit"
                className={`primary-button${status === 'judging' ? ' beats-judging' : ''}`}
                disabled={!input.trim() || status === 'judging'}
              >
                {status === 'judging' ? t('beats.judging') : t('beats.submit')}
              </button>
            </div>
          </form>
        )}

        {error ? <p className="beats-error">{error}</p> : null}
        {status !== 'over' && reason?.text ? (
          <p key={reason.text} className={`beats-reason ${reason.kind}`}>{reason.text}</p>
        ) : null}
        <p className="beats-tip">{t('beats.tip')}</p>
      </div>
    </div>
  )
}
