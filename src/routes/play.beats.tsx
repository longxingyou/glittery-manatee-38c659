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
const BEST_KEY = 'sg-beats-best'
const VERDICT_KEY = 'sg-beats-verdicts'
const VERDICT_MAX = 300

type CachedVerdict = { verdict: 'win' | 'lose'; reason: string; emoji?: string }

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
  source?: 'ai' | 'rule' | 'offline' | 'unparsed'
  error?: string
}

type Status = 'playing' | 'judging' | 'over'

/** 画一张 1080×1350 的战绩图，纯本地，不请求任何服务 */
function drawShareCard(opts: {
  chain: string[]
  score: number
  best: number
  t: TFn
}): HTMLCanvasElement {
  const { chain, score, best, t } = opts
  const W = 1080
  const H = 1350
  const dark = typeof document === 'undefined' || document.documentElement.getAttribute('data-theme') !== 'light'
  const bg = dark ? '#0d1117' : '#f4f6f8'
  const panel = dark ? '#151b23' : '#ffffff'
  const fg = dark ? '#e6edf3' : '#1f2933'
  const sub = dark ? '#8b98a8' : '#5b6675'
  const accent = dark ? '#5de4c7' : '#087f6d'
  const line = dark ? '#2a3441' : '#d6dce4'

  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')
  if (!g) return c

  g.fillStyle = bg
  g.fillRect(0, 0, W, H)

  // 卡片
  const pad = 64
  g.fillStyle = panel
  g.strokeStyle = line
  g.lineWidth = 2
  const r = 28
  g.beginPath()
  g.moveTo(pad + r, pad)
  g.arcTo(W - pad, pad, W - pad, H - pad, r)
  g.arcTo(W - pad, H - pad, pad, H - pad, r)
  g.arcTo(pad, H - pad, pad, pad, r)
  g.arcTo(pad, pad, W - pad, pad, r)
  g.closePath()
  g.fill()
  g.stroke()

  g.textBaseline = 'alphabetic'
  g.fillStyle = accent
  g.font = '600 34px "Segoe UI", system-ui, sans-serif'
  g.fillText(t('beats.name'), pad + 56, pad + 96)

  g.fillStyle = sub
  g.font = '400 26px "Segoe UI", system-ui, sans-serif'
  g.fillText(t('beats.share.subtitle'), pad + 56, pad + 140)

  g.fillStyle = fg
  g.font = '700 150px "Segoe UI", system-ui, sans-serif'
  const scoreText = String(score)
  g.fillText(scoreText, pad + 56, pad + 320)
  const scoreW = g.measureText(scoreText).width

  g.fillStyle = sub
  g.font = '400 30px "Segoe UI", system-ui, sans-serif'
  g.fillText(t('beats.score'), pad + 56 + scoreW + 24, pad + 320)

  // 最佳
  g.font = '400 28px "Segoe UI", system-ui, sans-serif'
  g.fillText(`${t('beats.best')} · ${best}`, pad + 56, pad + 380)

  // 分隔线
  g.strokeStyle = line
  g.lineWidth = 2
  g.beginPath()
  g.moveTo(pad + 56, pad + 424)
  g.lineTo(W - pad - 56, pad + 424)
  g.stroke()

  // 回合链：从后往前最多 8 项，自动换行
  const items = chain.slice(-8)
  let y = pad + 500
  const maxW = W - (pad + 56) * 2
  g.font = '500 34px "Segoe UI", system-ui, sans-serif'
  for (let i = items.length - 1; i >= 0; i--) {
    const label = `${i === items.length - 1 ? '▸ ' : '· '}${items[i]}`
    g.fillStyle = i === items.length - 1 ? fg : sub
    // 超长项截断
    let text = label
    while (g.measureText(text).width > maxW && text.length > 4) text = `${text.slice(0, -2)}…`
    g.fillText(text, pad + 56, y)
    y += 58
    if (y > H - 260) break
  }

  // 页脚
  g.fillStyle = sub
  g.font = '400 24px "Segoe UI", system-ui, sans-serif'
  const host = typeof location !== 'undefined' ? location.host : ''
  g.fillText(`${host} · ${t('beats.share.footer')}`, pad + 56, H - pad - 48)

  return c
}

function BeatsGame() {
  const t = useT()
  const lang = useLang()
  const [chain, setChain] = useState<string[]>([START_ITEM[lang]])
  const [input, setInput] = useState('')
  const [status, setStatus] = useState<Status>('playing')
  const [reason, setReason] = useState<{ kind: 'win' | 'lose'; text: string } | null>(null)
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
    setError(null)
    setEmojis({})
    inputRef.current?.focus()
  }, [lang])

  /** 落地一次判定：win 追加回合链并记分，lose 结束本局 */
  const settle = useCallback(
    (data: { verdict: 'win' | 'lose'; reason?: string; emoji?: string }, next: string) => {
      if (data.verdict === 'win') {
        const nextScore = score + 1
        setChain((c) => [...c, next])
        setInput('')
        setEmojis((m) => ({ ...m, [normItem(next)]: data.emoji || emojiFor(next) || '' }))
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
        // 只固定真正的判定结果；规则/离线兜底也一并记住，体验一致
        setCachedVerdict(lang, current, next, {
          verdict: data.verdict,
          reason: data.reason || '',
          emoji: data.emoji,
        })
        settle({ verdict: data.verdict, reason: data.reason, emoji: data.emoji }, next)
      } else {
        // unknown：区分「模型没给出判定」与「裁判离线/未配置」
        setError(
          data.source === 'unparsed'
            ? t('beats.err.unparsed')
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
    const canvas = drawShareCard({ chain, score, best, t })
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
