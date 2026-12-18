import * as React from 'react'

import { useT } from '@/lib/i18n'

/**
 * miso 的像素形态（原创，罗小黑风格的黑猫面包卷）。
 *
 * 借鉴 NB3 Pixel Character Craft 的工艺要点，但没有使用它的 CC0 人形骨架素材：
 * - 固定 160×100 逻辑像素网格与有限调色板（墨黑、炭灰、冷绿大眼），CSS 整数感放大；
 * - 剪影 + 1px 描边 + 顶/左侧冷色轮廓光，保证在深色终端背景上仍然干净；
 * - 程序化骨架：耳朵可压/竖/抖、尾巴用三次贝塞尔 + 两段渐细笔触（类似 2-bone 求解的视觉思路）、
 *   呼吸/眨眼/瞳孔跟随指针，全部由状态驱动而不是堆三维资源；
 * - 状态覆盖 idle / walk / sleep / purr / owo / poke / cry / sad，以及喂鱼、喝茶、点击爱心。
 */

const W = 160
const H = 100

type Mask = Uint8Array

const INK = '#06080c'
const FUR_DEEP = '#0d121a'
const FUR_BODY = '#151a25'
const FUR_HEAD = '#171c28'
const RIM = '#2a3548'
const RIM_SOFT = '#243044'
const EYE_GREEN = '#8fdd62'
const EYE_GREEN_DARK = '#5fae4e'
const EYE_GREEN_LIGHT = '#b5ef7c'
const EYE_CLOSED = '#a8e87d'
const EYE_SLEEP = '#76c06a'
const PUPIL = '#070b0f'
const NOSE = '#a27f8c'
const NOSE_HI = '#b994a0'
const MOUTH = '#64738b'
const WHISKER = '#52627a'
const INNER_EAR = '#3b3045'
const FISH_ORANGE = '#ffb86b'
const FISH_SHADE = '#e08a44'
const FISH_LIGHT = '#ffd39d'
const STEAM = '#9fb6c9'
const CYAN = '#7fc4ff'
const AMBER = '#ffd166'
const HEART_PINK = '#ff9ecb'

const newMask = (): Mask => new Uint8Array(W * H)

function fillSpan(mask: Mask, y: number, x0: number, x1: number) {
  if (y < 0 || y >= H) return
  const a = Math.max(0, Math.ceil(x0))
  const b = Math.min(W - 1, Math.floor(x1))
  for (let x = a; x <= b; x += 1) mask[y * W + x] = 1
}

function rectMask(x: number, y: number, w: number, h: number): Mask {
  const mask = newMask()
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  for (let yy = y0; yy < y0 + h; yy += 1) fillSpan(mask, yy, x0, x0 + w - 1)
  return mask
}

function ellipseMask(cx: number, cy: number, rx: number, ry: number): Mask {
  const mask = newMask()
  if (rx <= 0 || ry <= 0) return mask
  const y0 = Math.floor(cy - ry)
  const y1 = Math.ceil(cy + ry)
  for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y += 1) {
    const dy = (y + 0.5 - cy) / ry
    if (Math.abs(dy) >= 1) continue
    const half = rx * Math.sqrt(1 - dy * dy)
    fillSpan(mask, y, cx - half, cx + half - 0.001)
  }
  return mask
}

type Pt = { x: number; y: number }

function triMask(a: Pt, b: Pt, c: Pt): Mask {
  const mask = newMask()
  const minX = Math.floor(Math.min(a.x, b.x, c.x))
  const maxX = Math.ceil(Math.max(a.x, b.x, c.x))
  const minY = Math.floor(Math.min(a.y, b.y, c.y))
  const maxY = Math.ceil(Math.max(a.y, b.y, c.y))
  const sign = (p: Pt, q: Pt, r: Pt) => (p.x - r.x) * (q.y - r.y) - (q.x - r.x) * (p.y - r.y)
  for (let y = Math.max(0, minY); y <= Math.min(H - 1, maxY); y += 1) {
    for (let x = Math.max(0, minX); x <= Math.min(W - 1, maxX); x += 1) {
      const p = { x: x + 0.5, y: y + 0.5 }
      const d1 = sign(a, b, p)
      const d2 = sign(b, c, p)
      const d3 = sign(c, a, p)
      const hasNeg = d1 < 0 || d2 < 0 || d3 < 0
      const hasPos = d1 > 0 || d2 > 0 || d3 > 0
      if (!(hasNeg && hasPos)) mask[y * W + x] = 1
    }
  }
  return mask
}

function unionInto(dst: Mask, src: Mask) {
  for (let i = 0; i < dst.length; i += 1) if (src[i]) dst[i] = 1
}

function orMasks(...masks: Mask[]): Mask {
  const out = newMask()
  for (const m of masks) unionInto(out, m)
  return out
}

function andMask(a: Mask, b: Mask): Mask {
  const out = newMask()
  for (let i = 0; i < out.length; i += 1) if (a[i] && b[i]) out[i] = 1
  return out
}

function subMask(a: Mask, b: Mask): Mask {
  const out = newMask()
  for (let i = 0; i < out.length; i += 1) if (a[i] && !b[i]) out[i] = 1
  return out
}

function shiftMask(m: Mask, dx: number, dy: number): Mask {
  const out = newMask()
  for (let y = 0; y < H; y += 1) {
    const sy = y - dy
    if (sy < 0 || sy >= H) continue
    for (let x = 0; x < W; x += 1) {
      const sx = x - dx
      if (sx < 0 || sx >= W) continue
      if (m[sy * W + sx]) out[y * W + x] = 1
    }
  }
  return out
}

function dilate(m: Mask): Mask {
  return orMasks(m, shiftMask(m, 1, 0), shiftMask(m, -1, 0), shiftMask(m, 0, 1), shiftMask(m, 0, -1))
}

function outlineOf(m: Mask): Mask {
  return subMask(dilate(m), m)
}

function topEdge(m: Mask): Mask {
  return subMask(m, shiftMask(m, 0, 1))
}

function leftEdge(m: Mask): Mask {
  return subMask(m, shiftMask(m, 1, 0))
}

function paintMask(ctx: CanvasRenderingContext2D, mask: Mask, color: string) {
  ctx.fillStyle = color
  for (let y = 0; y < H; y += 1) {
    const row = y * W
    let x = 0
    while (x < W) {
      if (!mask[row + x]) { x += 1; continue }
      const start = x
      while (x < W && mask[row + x]) x += 1
      ctx.fillRect(start, y, x - start, 1)
    }
  }
}

function px(ctx: CanvasRenderingContext2D, x: number, y: number, color: string) {
  ctx.fillStyle = color
  ctx.fillRect(Math.round(x), Math.round(y), 1, 1)
}

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, width = 1) {
  ctx.fillStyle = color
  let x = Math.round(x0)
  let y = Math.round(y0)
  const tx = Math.round(x1)
  const ty = Math.round(y1)
  const dx = Math.abs(tx - x)
  const dy = Math.abs(ty - y)
  const sx = x < tx ? 1 : -1
  const sy = y < ty ? 1 : -1
  let err = dx - dy
  for (let guard = 0; guard < 400; guard += 1) {
    ctx.fillRect(x, y, width, width)
    if (x === tx && y === ty) break
    const e2 = err * 2
    if (e2 > -dy) { err -= dy; x += sx }
    if (e2 < dx) { err += dx; y += sy }
  }
}

/** ∩ 形像素弧线；curve 为负时变成 ∪ 形。 */
function drawCurve(ctx: CanvasRenderingContext2D, cx: number, cy: number, half: number, curve: number, color: string, thick = 1) {
  ctx.fillStyle = color
  for (let dx = -half; dx <= half; dx += 1) {
    const k = 1 - (dx / half) ** 2
    const y = Math.round(cy - k * curve)
    ctx.fillRect(Math.round(cx + dx), y, 1, thick)
  }
}

function stampPattern(ctx: CanvasRenderingContext2D, rows: string[], x: number, y: number, color: string, alpha = 1) {
  const prev = ctx.globalAlpha
  ctx.globalAlpha = alpha
  ctx.fillStyle = color
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r]!
    for (let c = 0; c < row.length; c += 1) {
      if (row[c] === '1') ctx.fillRect(Math.round(x) + c, Math.round(y) + r, 1, 1)
    }
  }
  ctx.globalAlpha = prev
}

function speck(ctx: CanvasRenderingContext2D, mask: Mask, x: number, y: number, w: number, h: number, color: string) {
  const ix = Math.round(x)
  const iy = Math.round(y)
  if (ix < 0 || iy < 0 || ix >= W || iy >= H) return
  if (!mask[iy * W + ix]) return
  ctx.fillStyle = color
  ctx.fillRect(ix, iy, w, h)
}

function stampDisc(mask: Mask, cx: number, cy: number, r: number) {
  const y0 = Math.max(0, Math.floor(cy - r))
  const y1 = Math.min(H - 1, Math.ceil(cy + r))
  for (let y = y0; y <= y1; y += 1) {
    const dy = y + 0.5 - cy
    const span = r * r - dy * dy
    if (span <= 0) continue
    const half = Math.sqrt(span)
    fillSpan(mask, y, cx - half, cx + half - 0.001)
  }
}

function cubicAt(p0: Pt, p1: Pt, p2: Pt, p3: Pt, u: number): Pt {
  const v = 1 - u
  return {
    x: v * v * v * p0.x + 3 * v * v * u * p1.x + 3 * v * u * u * p2.x + u * u * u * p3.x,
    y: v * v * v * p0.y + 3 * v * v * u * p1.y + 3 * v * u * u * p2.y + u * u * u * p3.y,
  }
}

// 像素小图案
const HEART = ['0110110', '1111111', '1111111', '0111110', '0011100', '0001000']
const Z_BIG = ['11111', '00010', '00100', '01000', '11111']
const Z_SMALL = ['111', '001', '010', '111']
const BANG = ['111', '111', '111', '111', '000', '111']
const SPARKLE = ['00100', '01110', '11111', '01110', '00100']

function buildBackground(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  ctx.imageSmoothingEnabled = false

  // 墙面：三档很窄的冷色带，模拟终端房间的微光。
  ctx.fillStyle = '#090f17'
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = '#0a111a'
  ctx.fillRect(0, 18, W, 30)
  ctx.fillStyle = '#0b131d'
  ctx.fillRect(0, 48, W, 16)
  ctx.fillStyle = '#0e1722'
  for (let y = 12; y < 60; y += 12) {
    for (let x = 6; x < W; x += 12) ctx.fillRect(x, y, 1, 1)
  }

  // 小窗：夜空、月亮与窗框（不是壁炉）。
  ctx.fillStyle = '#1a283a'
  ctx.fillRect(7, 6, 33, 27)
  ctx.fillStyle = '#0b1a2c'
  ctx.fillRect(9, 8, 29, 23)
  for (const [sx, sy] of [[14, 12], [20, 22], [31, 12], [33, 24], [16, 26]] as const) {
    px(ctx, sx, sy, '#8fb3d4')
  }
  const moon = subMask(ellipseMask(29, 15.5, 5, 5), ellipseMask(31.2, 14, 5, 5))
  paintMask(ctx, moon, '#d9e6c4')
  ctx.fillStyle = '#1a283a'
  ctx.fillRect(23, 8, 1, 23)
  ctx.fillRect(9, 18, 29, 1)
  ctx.fillStyle = '#223449'
  ctx.fillRect(6, 33, 35, 2)
  ctx.fillStyle = '#34495f'
  ctx.fillRect(7, 33, 33, 1)

  // 地板与横向木纹。
  ctx.fillStyle = '#0c131d'
  ctx.fillRect(0, 64, W, 36)
  ctx.fillStyle = '#162130'
  ctx.fillRect(0, 64, W, 1)
  ctx.fillStyle = '#101924'
  ctx.fillRect(0, 76, W, 1)
  ctx.fillRect(0, 89, W, 1)
  for (let i = 0; i < 5; i += 1) {
    const x = 14 + i * 34
    ctx.fillRect(x, 65, 1, 11)
    ctx.fillRect((x + 17) % W, 77, 1, 12)
  }

  // 地毯：一圈像素椭圆与内侧细环。
  const rug = ellipseMask(78, 87, 59, 12)
  paintMask(ctx, rug, '#121d2b')
  paintMask(ctx, subMask(rug, ellipseMask(78, 87, 56, 10.5)), '#1e3246')
  paintMask(ctx, subMask(ellipseMask(78, 87, 47, 8.4), ellipseMask(78, 87, 44, 7.4)), '#193049')
  paintMask(ctx, ellipseMask(78, 87, 41, 6.2), '#101a27')

  // 左侧一摞书。
  const books: Array<[number, number, number, string, string]> = [
    [8, 79, 22, '#33465e', '#587391'],
    [11, 75, 17, '#4a3b5b', '#7b638f'],
    [10, 71, 19, '#3b574a', '#5f8a76'],
  ]
  for (const [x, y, w, spine, edge] of books) {
    ctx.fillStyle = spine
    ctx.fillRect(x, y, w, 4)
    ctx.fillStyle = edge
    ctx.fillRect(x, y, w, 1)
    ctx.fillStyle = '#0d141e'
    ctx.fillRect(x + w - 2, y + 1, 2, 3)
    ctx.fillStyle = '#8fa0b3'
    ctx.fillRect(x + 2, y + 2, 1, 1)
  }

  // 右侧角落的小盆栽。
  const pot = orMasks(rectMask(140, 80, 12, 9), ellipseMask(146, 89, 6.2, 2.2))
  paintMask(ctx, outlineOf(pot), '#070a0f')
  paintMask(ctx, pot, '#354052')
  paintMask(ctx, topEdge(pot), '#52627a')
  paintMask(ctx, rectMask(139, 79, 14, 2), '#46546a')
  ctx.fillStyle = '#2f6a52'
  ctx.fillRect(145, 66, 1, 13)
  ctx.fillRect(148, 70, 1, 9)
  ctx.fillStyle = '#3d8a68'
  for (const [lx, ly] of [[141, 68], [143, 65], [145, 65], [148, 68], [150, 67], [139, 72], [142, 72], [151, 72], [148, 73]] as const) {
    ctx.fillRect(lx, ly, 3, 2)
  }
  ctx.fillStyle = '#57a37f'
  ctx.fillRect(145, 65, 1, 1)
  ctx.fillRect(143, 65, 1, 1)
  ctx.fillRect(150, 67, 1, 1)

  // 猫背后的柔光，避免纯黑剪影融进墙里。
  const halo = ellipseMask(78, 61, 45, 27)
  const dither = newMask()
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (!halo[y * W + x]) continue
      if (((x + y) & 1) === 0 && ((x * 3 + y * 5) % 7) < 3) dither[y * W + x] = 1
    }
  }
  paintMask(ctx, dither, '#122031')

  // 窗光落在地板上的淡淡斜条。
  ctx.fillStyle = '#0f1a27'
  for (let i = 0; i < 16; i += 1) {
    ctx.fillRect(40 + i * 2, 66 + Math.floor(i * 0.65), 1, 5)
  }
  return canvas
}

type BurstHeart = { x: number; y: number; born: number; dx: number }

type DrawOpts = {
  t: number
  now: number
  mood: string
  pointerX: number
  pointerY: number
  pointerActive: boolean
  fish: { id: number } | null
  teaActive: boolean
  burst: BurstHeart[]
}

function drawTail(ctx: CanvasRenderingContext2D, mask: Mask) {
  paintMask(ctx, outlineOf(mask), INK)
  paintMask(ctx, mask, '#141a25')
  paintMask(ctx, topEdge(mask), '#273247')
}

function drawFish(ctx: CanvasRenderingContext2D, t: number, elapsed: number) {
  const cx = 28
  const cy = 88 + Math.round(Math.sin(t * 4) * 1)
  const plate = ellipseMask(cx + 1, cy + 4, 14, 4)
  paintMask(ctx, shiftMask(plate, 0, 1), '#070b10')
  paintMask(ctx, plate, '#1b293b')
  paintMask(ctx, topEdge(plate), '#30465f')

  const bite = Math.max(0, Math.min(5, (elapsed - 2.4) * 4))
  const fx = cx + Math.round(bite * 0.6)
  const bodyRx = Math.max(2.4, 7 - bite)
  const body = ellipseMask(fx, cy - 1, bodyRx, 3.2)
  const tail = triMask({ x: fx - bodyRx, y: cy - 1 }, { x: fx - bodyRx - 5, y: cy - 6 }, { x: fx - bodyRx - 5, y: cy + 4 })
  const fin = triMask({ x: fx - 2, y: cy - 4 }, { x: fx + 2, y: cy - 4 }, { x: fx, y: cy - 7 })
  const fish = orMasks(body, tail, fin)
  paintMask(ctx, outlineOf(fish), '#261b12')
  paintMask(ctx, tail, FISH_SHADE)
  paintMask(ctx, body, FISH_ORANGE)
  paintMask(ctx, andMask(body, rectMask(0, 0, W, Math.round(cy - 2))), FISH_SHADE)
  paintMask(ctx, andMask(body, rectMask(0, Math.round(cy + 1), W, 3)), FISH_LIGHT)
  paintMask(ctx, fin, FISH_SHADE)
  if (bite < 4) {
    px(ctx, fx + Math.round(bodyRx * 0.45), cy - 2, '#20150d')
    px(ctx, fx + Math.round(bodyRx * 0.45) - 1, cy - 3, '#fff1d8')
  }

  if (bite > 0) {
    // 被咬掉的部分变成碎屑。
    const prev = ctx.globalAlpha
    ctx.globalAlpha = 0.9
    for (let i = 0; i < 5; i += 1) {
      const pxX = fx + bodyRx + 1 + ((i * 3) % 6)
      const pxY = cy - 2 + Math.round(Math.sin(t * 6 + i * 1.4) * 2) + (i % 2) * 2
      px(ctx, pxX, pxY, i % 2 === 0 ? FISH_ORANGE : FISH_LIGHT)
    }
    ctx.globalAlpha = prev
    stampPattern(ctx, SPARKLE, cx + 13, cy - 10 + Math.round(Math.sin(t * 3) * 1), AMBER, 0.45 + 0.35 * Math.sin(t * 5))
  }
}

function drawTea(ctx: CanvasRenderingContext2D, t: number, cx: number) {
  const cy = 86 + Math.round(Math.sin(t * 2) * 0.5)
  const saucer = ellipseMask(cx, cy + 4, 13, 3.3)
  paintMask(ctx, shiftMask(saucer, 0, 1), '#070b10')
  paintMask(ctx, saucer, '#1b293b')
  paintMask(ctx, topEdge(saucer), '#30465f')

  // 杯把先画，杯身盖在上面。
  const handleRing = subMask(ellipseMask(cx + 8, cy - 2, 3.4, 3.6), ellipseMask(cx + 8, cy - 2, 1.5, 1.9))
  paintMask(ctx, handleRing, '#b9c7d7')
  const cup = orMasks(rectMask(cx - 6, cy - 7, 12, 8), ellipseMask(cx, cy + 1, 6, 3))
  paintMask(ctx, outlineOf(cup), INK)
  paintMask(ctx, cup, '#d9e2ee')
  paintMask(ctx, andMask(cup, rectMask(cx + 1, 0, 8, H)), '#aebbc9')
  paintMask(ctx, andMask(cup, rectMask(cx - 5, cy - 6, 10, 1)), '#f2f7fc')
  const surface = ellipseMask(cx, cy - 5.5, 4.8, 1.6)
  paintMask(ctx, surface, '#6fd08a')
  paintMask(ctx, andMask(surface, rectMask(cx - 3, cy - 7, 4, 1)), '#a6edb8')

  // 热气：三缕像素蒸汽摆动上升。
  for (let i = 0; i < 3; i += 1) {
    for (let k = 0; k < 6; k += 1) {
      const x = cx - 4 + i * 4 + Math.round(Math.sin(t * 2.2 + k * 0.9 + i * 1.4))
      const y = cy - 10 - k * 2 - (k > 2 ? 1 : 0)
      const prev = ctx.globalAlpha
      ctx.globalAlpha = Math.max(0, 0.55 - k * 0.08)
      px(ctx, x, y, STEAM)
      ctx.globalAlpha = prev
    }
  }
}

function drawCat(ctx: CanvasRenderingContext2D, o: DrawOpts) {
  const t = o.t
  const mood = o.mood
  const sleeping = mood === 'sleep'
  const tea = o.teaActive
  const feeding = Boolean(o.fish)
  const feedElapsed = o.fish ? Math.max(0, (o.now - o.fish.id) / 1000) : -1
  const happy = mood === 'purr' || (feeding && feedElapsed > 2.3) || tea
  const poke = mood === 'poke'
  const wide = mood === 'owo' || poke
  const crying = mood === 'cry'
  const sad = mood === 'sad'
  const walking = mood === 'walk' && !sleeping && !feeding && !tea

  const stride = walking ? Math.round(Math.sin(t * 2.6) * 5) : 0
  const jumpY = poke ? -2 : 0
  const breath = sleeping ? Math.round(Math.sin(t * 1.5)) : Math.round(Math.sin(t * (happy ? 5 : 2.2)) * 0.8)

  let bodyCx = 80 + stride
  let bodyCy = 66 + jumpY
  let bodyRx = 31
  let bodyRy = 18
  let headCx = 54 + stride
  let headCy = 50 + jumpY
  let headRx = 22
  let headRy = 19

  if (walking) {
    bodyCx = 80 + stride
    bodyCy = 61
    bodyRx = 29
    bodyRy = 15
    headCx = 51 + stride
    headCy = 45 + Math.round(Math.sin(t * 10) * 1)
    headRx = 21
    headRy = 18
  } else {
    bodyCy -= breath
    bodyRy += breath
    if (sleeping) { bodyCy -= 1; bodyRy += 1 }
  }
  if (sleeping) { headCy += 4; headCx -= 2; headRy = 18 }
  if (sad) { headCy += 3; headCx -= 1 }
  if (crying) { headCy += 2 }
  if (wide) { headCy -= 1 }
  if (feeding || tea) { headCy += 1; headCx -= 1 }

  bodyCx = Math.round(bodyCx)
  bodyCy = Math.round(bodyCy)
  headCx = Math.round(headCx)
  headCy = Math.round(headCy)

  // 尾巴控制点：情绪决定卷在身前、竖起还是无力垂着。
  let p0: Pt, p1: Pt, p2: Pt, p3: Pt
  if (walking) {
    p0 = { x: 101 + stride, y: 62 }
    p1 = { x: 117 + stride, y: 48 + Math.sin(t * 1.9) * 2 }
    p2 = { x: 125 + stride, y: 36 }
    p3 = { x: 116 + stride + Math.sin(t * 2.4) * 4, y: 25 }
  } else if (poke) {
    p0 = { x: 102 + stride, y: 66 + jumpY }
    p1 = { x: 120 + stride, y: 54 + jumpY }
    p2 = { x: 128 + stride, y: 40 }
    p3 = { x: 117 + stride + Math.sin(t * 5) * 4, y: 29 }
  } else if (mood === 'owo') {
    p0 = { x: 103 + stride, y: 68 + jumpY }
    p1 = { x: 121 + stride, y: 63 + Math.sin(t * 1.9) * 2 }
    p2 = { x: 126 + stride, y: 51 }
    p3 = { x: 119 + stride + Math.sin(t * 2.6) * 3, y: 40 }
  } else if (sleeping) {
    p0 = { x: 101 + stride, y: 72 }
    p1 = { x: 117 + stride, y: 74 + Math.sin(t * 1.2) * 0.8 }
    p2 = { x: 111 + stride, y: 87 }
    p3 = { x: 57 + stride, y: 85 }
  } else if (sad || crying) {
    p0 = { x: 103 + stride, y: 76 }
    p1 = { x: 121 + stride, y: 84 + Math.sin(t * 1.2) * 0.8 }
    p2 = { x: 113 + stride, y: 90 }
    p3 = { x: 59 + stride, y: 88 }
  } else {
    const amp = happy ? 3.4 : 2.2
    const speed = happy ? 4.2 : 1.9
    const sw = Math.sin(t * speed)
    p0 = { x: 103 + stride, y: 71 + jumpY }
    p1 = { x: 122 + stride, y: 67 + jumpY + sw * amp }
    p2 = { x: 125 + stride, y: 86 + jumpY }
    p3 = {
      x: 50 + stride + Math.sin(t * speed + 0.7) * 2.2,
      y: 84 - Math.max(0, Math.sin(t * speed + 0.2)) * 1.8 + jumpY,
    }
  }
  const tailMask = newMask()
  for (let i = 0; i <= 38; i += 1) {
    const u = i / 38
    const pt = cubicAt(p0, p1, p2, p3, u)
    stampDisc(tailMask, pt.x, pt.y, 4.8 - u * 1.2)
  }
  const tailUp = walking || wide

  // ── 后层尾巴 / 身体 ──
  if (tailUp) drawTail(ctx, tailMask)

  const bodyMask = ellipseMask(bodyCx, bodyCy, bodyRx, bodyRy)
  if (walking) {
    const legOffsets = [-23, -14, 9, 18]
    for (let i = 0; i < legOffsets.length; i += 1) {
      const phase = Math.sin(t * 10 + (i === 0 || i === 3 ? 0 : Math.PI))
      const lift = Math.max(0, Math.round(phase * 1.8))
      unionInto(bodyMask, ellipseMask(bodyCx + legOffsets[i]! + 2.5, 76 - lift, 3.4, 8))
    }
  }
  paintMask(ctx, outlineOf(bodyMask), INK)
  paintMask(ctx, bodyMask, FUR_BODY)
  paintMask(ctx, topEdge(bodyMask), RIM)
  const bodyLeft = subMask(leftEdge(bodyMask), topEdge(bodyMask))
  paintMask(ctx, bodyLeft, RIM_SOFT)
  paintMask(ctx, andMask(bodyMask, ellipseMask(bodyCx, bodyCy + bodyRy * 0.72, bodyRx * 0.9, bodyRy * 0.5)), FUR_DEEP)
  speck(ctx, bodyMask, bodyCx + 12, bodyCy - 4, 3, 1, '#1f2839')
  speck(ctx, bodyMask, bodyCx + 20, bodyCy + 1, 2, 1, '#1f2839')
  speck(ctx, bodyMask, bodyCx + 3, bodyCy - 8, 4, 1, '#1f2839')
  speck(ctx, bodyMask, bodyCx + 16, bodyCy + 7, 2, 2, '#0f141d')
  speck(ctx, bodyMask, bodyCx - 2, bodyCy + 5, 3, 1, '#111722')

  // ── 耳朵与头 ──
  const earTwitch = t % 6.4
  let earDrop = 0
  let earSpread = 0
  if (sleeping) { earDrop = 3; earSpread = 2 }
  if (sad) { earDrop = 6; earSpread = 5 }
  if (crying) { earDrop = 8; earSpread = 6 }
  if (wide) { earDrop = -2; earSpread = -1 }
  if (happy) { earDrop = 1; earSpread = 1 }
  if (walking) { earDrop = -1 }

  const hx = headCx
  const hy = headCy
  const lTip: Pt = { x: hx - 17 - earSpread, y: hy - 31 + earDrop }
  const lA: Pt = { x: hx - 23 - Math.round(earSpread * 0.4), y: hy - 12 + Math.round(earDrop * 0.3) }
  const lB: Pt = { x: hx - 5, y: hy - 17 }
  const rTip: Pt = { x: hx + 15 + earSpread + (earTwitch < 0.12 ? 1 : 0), y: hy - 32 + earDrop + (earTwitch < 0.12 ? -1 : 0) }
  const rA: Pt = { x: hx + 5, y: hy - 17 }
  const rB: Pt = { x: hx + 23 + Math.round(earSpread * 0.4), y: hy - 12 + Math.round(earDrop * 0.3) }
  const earL = triMask(lTip, lA, lB)
  const earR = triMask(rTip, rA, rB)
  const headMask = orMasks(ellipseMask(hx, hy, headRx, headRy), earL, earR)
  paintMask(ctx, outlineOf(headMask), INK)
  paintMask(ctx, headMask, FUR_HEAD)
  paintMask(ctx, topEdge(headMask), RIM)
  const headLeft = subMask(leftEdge(headMask), topEdge(headMask))
  paintMask(ctx, headLeft, RIM_SOFT)
  paintMask(ctx, andMask(headMask, ellipseMask(hx, hy + headRy * 0.7, headRx * 0.85, headRy * 0.42)), '#10141d')

  const shrinkTri = (a: Pt, b: Pt, c: Pt, k: number) => {
    const gx = (a.x + b.x + c.x) / 3
    const gy = (a.y + b.y + c.y) / 3
    return triMask(
      { x: gx + (a.x - gx) * k, y: gy + (a.y - gy) * k },
      { x: gx + (b.x - gx) * k, y: gy + (b.y - gy) * k },
      { x: gx + (c.x - gx) * k, y: gy + (c.y - gy) * k },
    )
  }
  paintMask(ctx, shrinkTri(lTip, lA, lB, 0.5), INNER_EAR)
  paintMask(ctx, shrinkTri(rTip, rA, rB, 0.5), INNER_EAR)

  // ── 前爪（面包卷姿态）──
  if (!walking) {
    const pawL = ellipseMask(hx - 10, 81, 8, 4.6)
    const pawR = ellipseMask(hx + 10, 82, 8, 4.6)
    for (const paw of [pawL, pawR]) {
      paintMask(ctx, outlineOf(paw), INK)
      paintMask(ctx, paw, '#1a2131')
      paintMask(ctx, topEdge(paw), '#303c52')
    }
    ctx.fillStyle = '#0b0e15'
    for (const [cx, cy] of [[hx - 10, 81], [hx + 10, 82]] as const) {
      ctx.fillRect(cx - 4, cy + 2, 1, 2)
      ctx.fillRect(cx, cy + 3, 1, 2)
      ctx.fillRect(cx + 4, cy + 2, 1, 2)
    }
  }

  if (!tailUp) drawTail(ctx, tailMask)

  // ── 表情 ──
  const eyeLx = hx - 10
  const eyeRx = hx + 10
  const eyeY = hy + 1
  let lookDx = Math.round(clampVal(o.pointerActive ? o.pointerX * 2.2 : 0, -2, 2))
  let lookDy = Math.round(clampVal(o.pointerActive ? o.pointerY * 1.6 : 0, -1.5, 2))
  if (feeding || tea) { lookDx = -2; lookDy = 2 }
  if (sleeping || happy) { lookDx = 0; lookDy = 0 }
  const blinkPhase = t % 4.6
  const blink = !sleeping && !happy && !crying && !wide && blinkPhase > 4.38 && blinkPhase < 4.58

  const paintOpenEye = (ex: number, ey: number, rx: number, ry: number) => {
    paintMask(ctx, ellipseMask(ex, ey, rx + 1.1, ry + 1.1), PUPIL)
    const iris = ellipseMask(ex, ey, rx, ry)
    paintMask(ctx, iris, EYE_GREEN)
    paintMask(ctx, andMask(iris, rectMask(0, 0, W, Math.round(ey - ry * 0.18))), EYE_GREEN_DARK)
    paintMask(ctx, andMask(iris, rectMask(0, Math.round(ey + ry * 0.25), W, H)), EYE_GREEN_LIGHT)
    const widePupil = wide || poke
    paintMask(ctx, ellipseMask(ex + lookDx, ey + lookDy, rx * (widePupil ? 0.27 : 0.36), ry * (widePupil ? 0.42 : 0.72)), PUPIL)
    const gx = Math.round(ex + lookDx - rx * 0.42)
    const gy = Math.round(ey + lookDy - ry * 0.48)
    ctx.fillStyle = '#f0ffd8'
    ctx.fillRect(gx, gy, 2, 2)
    ctx.fillStyle = '#d6ffb0'
    ctx.fillRect(gx + Math.round(rx * 0.5), gy + Math.round(ry * 0.55), 1, 1)
  }

  const drawClosedHappy = (ex: number, ey: number) => {
    drawCurve(ctx, ex, ey + 2, 5, 4, EYE_CLOSED, 2)
  }
  const drawClosedSleep = (ex: number, ey: number) => {
    drawCurve(ctx, ex, ey, 5, 1.2, EYE_SLEEP, 2)
  }
  const drawSadEye = (ex: number, ey: number) => {
    const ey2 = ey + 2
    paintMask(ctx, ellipseMask(ex, ey2, 6, 5), PUPIL)
    const iris = ellipseMask(ex, ey2, 5, 4)
    paintMask(ctx, iris, '#7cc767')
    paintMask(ctx, andMask(iris, rectMask(0, 0, W, Math.round(ey2 - 1))), '#5a9c4a')
    paintMask(ctx, ellipseMask(ex + lookDx * 0.6, ey2 + 1, 1.7, 2.7), PUPIL)
    ctx.fillStyle = '#e2f7c2'
    ctx.fillRect(Math.round(ex + lookDx * 0.6 - 2), ey2 - 1, 1, 1)
    ctx.fillStyle = '#0a0d13'
    ctx.fillRect(Math.round(ex - 6), Math.round(ey - 1), 12, 2)
  }
  const drawCryEye = (ex: number, ey: number, flip: boolean) => {
    const dir = flip ? -1 : 1
    line(ctx, ex - 4 * dir, ey - 4, ex + 3 * dir, ey, EYE_CLOSED, 2)
    line(ctx, ex + 3 * dir, ey, ex - 4 * dir, ey + 4, EYE_CLOSED, 2)
  }

  for (const [ex, flip] of [[eyeLx, false], [eyeRx, true]] as const) {
    if (sleeping) drawClosedSleep(ex, eyeY)
    else if (happy) drawClosedHappy(ex, eyeY)
    else if (blink) drawClosedSleep(ex, eyeY)
    else if (crying) drawCryEye(ex, eyeY, flip)
    else if (sad) drawSadEye(ex, eyeY)
    else if (poke) paintOpenEye(ex, eyeY, 6.8, 8.2)
    else if (mood === 'owo') paintOpenEye(ex, eyeY, 6.5, 7.8)
    else paintOpenEye(ex, eyeY, 5.8, 6.9)
  }

  // 鼻头
  const ny = hy + 9
  px(ctx, hx - 1, ny, NOSE)
  px(ctx, hx + 1, ny, NOSE)
  px(ctx, hx, ny, NOSE_HI)
  px(ctx, hx, ny + 1, '#8d6c79')

  // 嘴
  const my = hy + 11
  if (feeding && feedElapsed < 2.9) {
    const open = Math.floor(t * 8) % 2 === 0
    if (open) {
      paintMask(ctx, ellipseMask(hx, my + 2, 3, 2.4), '#4a586d')
      paintMask(ctx, ellipseMask(hx, my + 2.2, 2, 1.6), PUPIL)
    } else {
      drawCurve(ctx, hx, my + 2, 3, 1.2, MOUTH, 1)
    }
  } else if (tea) {
    paintMask(ctx, ellipseMask(hx, my + 1.5, 1.8, 1.6), PUPIL)
    px(ctx, hx - 2, my + 1, MOUTH)
    px(ctx, hx + 2, my + 1, MOUTH)
  } else if (happy) {
    drawCurve(ctx, hx, my + 1, 4, -2, MOUTH, 1)
  } else if (poke) {
    paintMask(ctx, ellipseMask(hx, my + 2, 2.6, 2.3), '#4a586d')
    paintMask(ctx, ellipseMask(hx, my + 2.1, 1.6, 1.4), PUPIL)
  } else if (sad || crying) {
    drawCurve(ctx, hx, my + 3, 3, 1.5, MOUTH, 1)
  } else {
    px(ctx, hx, ny + 2, MOUTH)
    px(ctx, hx, ny + 3, MOUTH)
    px(ctx, hx - 1, ny + 4, MOUTH)
    px(ctx, hx - 2, ny + 5, MOUTH)
    px(ctx, hx - 3, ny + 4, MOUTH)
    px(ctx, hx + 1, ny + 4, MOUTH)
    px(ctx, hx + 2, ny + 5, MOUTH)
    px(ctx, hx + 3, ny + 4, MOUTH)
  }

  // 胡须
  const wy = hy + 8
  const tw = Math.round(Math.sin(t * 1.6) * 1)
  line(ctx, hx - 20, wy + tw, hx - 32, wy - 3 + tw, WHISKER)
  line(ctx, hx - 21, wy + 3, hx - 34, wy + 3, WHISKER)
  line(ctx, hx - 20, wy + 5, hx - 31, wy + 9, WHISKER)
  line(ctx, hx + 20, wy + tw, hx + 32, wy - 3 + tw, WHISKER)
  line(ctx, hx + 21, wy + 3, hx + 34, wy + 3, WHISKER)
  line(ctx, hx + 20, wy + 5, hx + 31, wy + 9, WHISKER)

  // ── 道具 ──
  if (tea) drawTea(ctx, t, feeding ? 118 : 29)
  if (feeding) drawFish(ctx, t, feedElapsed)

  // ── 情绪粒子 ──
  if (sleeping) {
    for (let i = 0; i < 3; i += 1) {
      const phase = (t * 0.32 + i / 3) % 1
      const x = hx + 16 + i * 3 + phase * 9
      const y = hy - 22 - phase * 28
      const alpha = Math.sin(Math.PI * phase) * 0.8
      stampPattern(ctx, phase < 0.34 ? Z_SMALL : Z_BIG, x, y, CYAN, alpha)
    }
  } else if (happy) {
    for (let i = 0; i < 3; i += 1) {
      const phase = (t * 0.5 + i / 3) % 1
      const x = hx + [-16, 13, 1][i]! + Math.sin(phase * 6 + i) * 4
      const y = hy - 18 - phase * 26
      const alpha = Math.sin(Math.PI * phase) * 0.85
      stampPattern(ctx, HEART, x, y, HEART_PINK, alpha)
    }
  } else if (poke) {
    stampPattern(ctx, BANG, hx + 5, hy - 39 + Math.round(Math.sin(t * 14) * 1), AMBER, 0.95)
  } else if (crying) {
    for (const [ex, dir] of [[eyeLx, -1], [eyeRx, 1]] as const) {
      for (let i = 0; i < 2; i += 1) {
        const phase = (t * 0.9 + i * 0.5) % 1
        const tx = ex + dir * 4 + Math.round(Math.sin(phase * 4) * 1)
        const ty = eyeY + 5 + Math.round(phase * 11)
        ctx.fillStyle = CYAN
        ctx.globalAlpha = 0.9 - phase * 0.5
        ctx.fillRect(tx, ty, 2, 2)
        ctx.globalAlpha = 1
      }
    }
  } else if (sad) {
    const prev = ctx.globalAlpha
    ctx.globalAlpha = 0.55 + 0.25 * Math.sin(t * 1.6)
    for (let i = 0; i < 3; i += 1) px(ctx, hx + 17 + i * 4, hy - 24 + Math.round(Math.sin(t * 1.4 + i) * 1), '#7d8ba3')
    ctx.globalAlpha = prev
  } else if (mood === 'owo') {
    const a = 0.45 + 0.35 * Math.sin(t * 2.4)
    stampPattern(ctx, SPARKLE, hx - 28, hy - 27 + Math.round(Math.sin(t * 2) * 1), '#8fd8ff', a)
    stampPattern(ctx, SPARKLE, hx + 26, hy - 18 + Math.round(Math.cos(t * 2.1) * 1), '#8fd8ff', a * 0.8)
  }

  // 点击时从头顶冒出的爱心。
  for (const heart of o.burst) {
    const age = (o.now - heart.born) / 1000
    if (age < 0 || age > 1.4) continue
    const x = hx + 10 + heart.dx * 18 + Math.sin(age * 3) * 3
    const y = hy - 18 - age * 28
    stampPattern(ctx, HEART, x, y, iColor(heart.dx), Math.max(0, 1 - age / 1.4))
  }
}

function iColor(dx: number): string {
  return dx > 0.35 ? AMBER : dx < -0.35 ? CYAN : HEART_PINK
}

function clampVal(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

type CabinCatPixelProps = {
  mood: string
  bubble?: string
  fish?: { id: number; x: number } | null
  teaSignal?: number
  onPet: () => void
  onHover?: (hovering: boolean) => void
}

export function CabinCatPixel({ mood, bubble, fish, teaSignal = 0, onPet, onHover }: CabinCatPixelProps) {
  const t = useT()
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null)
  const pointerRef = React.useRef({ x: 0, y: 0, active: false })
  const burstRef = React.useRef<BurstHeart[]>([])
  const teaUntilRef = React.useRef(0)
  const lastTeaRef = React.useRef(teaSignal)
  const propsRef = React.useRef<{ mood: string; fish: { id: number } | null }>({ mood, fish: fish ?? null })
  propsRef.current = { mood, fish: fish ?? null }

  React.useEffect(() => {
    if (teaSignal === lastTeaRef.current) return
    lastTeaRef.current = teaSignal
    if (teaSignal > 0) teaUntilRef.current = performance.now() + 3200
  }, [teaSignal])

  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.imageSmoothingEnabled = false
    const background = buildBackground()
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    let last = 0
    let signature = ''
    const start = performance.now()
    const frameMs = 1000 / 12

    const loop = (now: number) => {
      raf = window.requestAnimationFrame(loop)
      if (now - last < frameMs) return
      const current = propsRef.current
      const pointer = pointerRef.current
      const teaActive = teaUntilRef.current > now
      burstRef.current = burstRef.current.filter((heart) => now - heart.born < 1400)
      const sig = `${current.mood}|${current.fish?.id ?? 0}|${teaActive ? 1 : 0}|${pointer.x.toFixed(1)}|${pointer.y.toFixed(1)}|${pointer.active ? 1 : 0}|${burstRef.current.length}`
      if (reduced && sig === signature) return
      last = now
      signature = sig
      const clock = reduced ? 0.9 : (now - start) / 1000

      ctx.drawImage(background, 0, 0)

      // 空气里的微尘。
      if (!reduced) {
        for (let i = 0; i < 4; i += 1) {
          const x = 24 + i * 34 + Math.round(Math.sin(clock * 0.25 + i * 1.7) * 6)
          const y = 24 + i * 12 + Math.round(Math.cos(clock * 0.2 + i) * 3)
          ctx.globalAlpha = 0.18 + 0.1 * Math.sin(clock * 0.7 + i)
          px(ctx, x, y, '#8fb3d4')
        }
        ctx.globalAlpha = 1
      }

      drawCat(ctx, {
        t: clock,
        now,
        mood: current.mood,
        pointerX: pointer.x,
        pointerY: pointer.y,
        pointerActive: pointer.active,
        fish: current.fish,
        teaActive,
        burst: burstRef.current,
      })
    }

    raf = window.requestAnimationFrame(loop)
    return () => window.cancelAnimationFrame(raf)
  }, [])

  const pet = () => {
    onPet()
    const now = performance.now()
    const batch = [-0.6, 0.05, 0.65].map((dx) => ({
      x: 80 + dx * 22,
      y: 40,
      born: now,
      dx,
    }))
    burstRef.current = [...burstRef.current.slice(-4), ...batch]
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1
    pointerRef.current = { x: clampVal(nx, -1, 1), y: clampVal(ny, -1, 1), active: true }
  }

  return (
    <div
      className={`cabin-cat-pixel mood-${mood}`}
      role="button"
      tabIndex={0}
      aria-label={t('cabin.cat')}
      onClick={pet}
      onPointerEnter={() => onHover?.(true)}
      onPointerMove={onPointerMove}
      onPointerLeave={() => {
        pointerRef.current = { x: 0, y: 0, active: false }
        onHover?.(false)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          pet()
        }
      }}
    >
      <canvas ref={canvasRef} width={W} height={H} aria-hidden="true" />
      {bubble && <span className="cabin-cat-pixel-bubble" aria-live="polite">{bubble}</span>}
      <span className="cabin-cat-pixel-hint">{t('cabin.tui.pet.pixel.hint')}</span>
    </div>
  )
}
