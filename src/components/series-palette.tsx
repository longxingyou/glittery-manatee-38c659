import { Poline } from 'poline'
import { useMemo } from 'react'
import { nearestColorName } from '@/lib/color-names'

type Hsl = [number, number, number]

/**
 * 色带是 7–8px 的小色块，必须同时适配深浅主题。
 * 这里按 design-book 的「约束生成」思路，把 Poline 插值过的颜色
 * 夹到可读区间（不复制其 AGPL 代码，只借规则）：
 * - 亮度 0.42–0.60：深色背景上不糊、浅色背景上不飘
 * - 饱和度 0.38–0.72：避免灰扑扑或荧光刺眼
 */
const SATURATION_RANGE: readonly [number, number] = [0.38, 0.72]
const LIGHTNESS_RANGE: readonly [number, number] = [0.4, 0.62]

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function safeSwatch([hue, saturation, lightness]: Hsl): Hsl {
  return [
    ((hue % 360) + 360) % 360,
    clamp(saturation, SATURATION_RANGE[0], SATURATION_RANGE[1]),
    clamp(lightness, LIGHTNESS_RANGE[0], LIGHTNESS_RANGE[1]),
  ]
}

/** HSL(0–360, 0–1, 0–1) → RGB(0–255)，用于查颜色名 */
function hslToRgb([hue, saturation, lightness]: Hsl): [number, number, number] {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation
  const sector = hue / 60
  const second = chroma * (1 - Math.abs((sector % 2) - 1))
  let rgb: [number, number, number]
  if (sector < 1) rgb = [chroma, second, 0]
  else if (sector < 2) rgb = [second, chroma, 0]
  else if (sector < 3) rgb = [0, chroma, second]
  else if (sector < 4) rgb = [0, second, chroma]
  else if (sector < 5) rgb = [second, 0, chroma]
  else rgb = [chroma, 0, second]
  const offset = lightness - chroma / 2
  return rgb.map((value) => Math.round((value + offset) * 255)) as [number, number, number]
}

/** 用合集名生成稳定的 5 色（Poline，MIT）：同名同色，不同合集自然区分。 */
function hashName(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export interface SeriesSwatch {
  /** 可直接用于 background 的 CSS 颜色 */
  css: string
  /** color-name-list 中最接近的颜色名（tooltip 用） */
  name: string
}

export function swatchesForSeries(name: string): SeriesSwatch[] {
  const hash = hashName(name)
  const hue = hash % 360
  // 三个锚点大致相隔 120°：两段插值覆盖 240° 色相，色带不会只剩同一色系
  const mid = (hue + 120 + ((hash >>> 8) % 40)) % 360
  const last = (hue + 240 + ((hash >>> 16) % 40)) % 360
  const poline = new Poline({
    anchorColors: [
      safeSwatch([hue, 0.62, 0.58]),
      safeSwatch([mid, 0.6, 0.52]),
      safeSwatch([last, 0.62, 0.56]),
    ],
    numPoints: 5,
  })
  const points = poline.colors
  // 从整条色线上等距取 5 个点，避免默认取点都堆在锚点附近
  return Array.from({ length: 5 }, (_, index) => {
    const point = points[Math.round((index * (points.length - 1)) / 4)] ?? points[0]
    const hsl = safeSwatch(point)
    const [r, g, b] = hslToRgb(hsl)
    return {
      css: `hsl(${hsl[0].toFixed(1)} ${(hsl[1] * 100).toFixed(1)}% ${(hsl[2] * 100).toFixed(1)}%)`,
      name: nearestColorName(r, g, b),
    }
  })
}

export function SeriesPalette({ name, className = '' }: { name: string; className?: string }) {
  const swatches = useMemo(() => swatchesForSeries(name), [name])
  return (
    <span
      className={`series-palette ${className}`.trim()}
      role="img"
      aria-label={`配色：${swatches.map((swatch) => swatch.name).join('、')}`}
    >
      {swatches.map((swatch, index) => (
        <i key={`${swatch.name}-${index}`} style={{ background: swatch.css }} title={swatch.name} />
      ))}
    </span>
  )
}
