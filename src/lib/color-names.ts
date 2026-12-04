import { COLOR_NAMES, COLOR_RGB } from '@/lib/color-names.generated'

/**
 * 查最接近的颜色名（来自 color-name-list，MIT）。
 * 用加权 RGB 距离（人眼对绿色更敏感）近似感知距离；
 * 3099 条线性扫描成本可忽略，只用于合集色带的 tooltip。
 */
export function nearestColorName(r: number, g: number, b: number): string {
  let bestIndex = 0
  let bestDistance = Number.POSITIVE_INFINITY
  for (let index = 0; index < COLOR_RGB.length; index += 1) {
    const value = COLOR_RGB[index]
    const dr = r - ((value >> 16) & 0xff)
    const dg = g - ((value >> 8) & 0xff)
    const db = b - (value & 0xff)
    const distance = 2 * dr * dr + 4 * dg * dg + 3 * db * db
    if (distance < bestDistance) {
      bestDistance = distance
      bestIndex = index
    }
  }
  return COLOR_NAMES[bestIndex] ?? ''
}
