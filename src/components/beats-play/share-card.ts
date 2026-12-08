import type { TFn } from '@/lib/i18n'

/** 画一张 1080×1350 的战绩图，纯本地，不请求任何服务 */
export function drawShareCard(opts: {
  chain: string[]
  score: number
  best: number
  /** 已按有效分选好的档位文案 */
  caption: string
  /** 档位标题，例如「传说级链条」 */
  gradeTitle: string
  /** 本局辅助说明，例如「提示 ×2 · 含金量 76%」 */
  assistLine: string
  noteOf: (name: string) => { spice?: number; reason?: string } | undefined
  emojiOf: (name: string) => string
  t: TFn
}): HTMLCanvasElement {
  const { chain, score, best, caption, gradeTitle, assistLine, noteOf, emojiOf, t } = opts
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
  g.fillText(gradeTitle, x, pad + 140)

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

  g.fillStyle = sub
  g.font = '400 22px "Segoe UI", system-ui, sans-serif'
  g.fillText(wrapText(g, assistLine, right - x, 1)[0] ?? '', x, pad + 404)

  g.fillStyle = accent
  g.font = '500 26px "Segoe UI", system-ui, sans-serif'
  g.fillText(wrapText(g, caption, right - x, 1)[0] ?? '', x, pad + 444)

  g.strokeStyle = line
  g.lineWidth = 2
  g.beginPath(); g.moveTo(x, pad + 478); g.lineTo(right, pad + 478); g.stroke()

  const hasReason = chain.slice(1).some((w) => !!noteOf(w)?.reason)
  const maxItems = hasReason ? 5 : 6
  const items = chain.slice(-maxItems)
  let rowY = pad + 542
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