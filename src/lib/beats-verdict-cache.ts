/**
 * 浏览器端判定缓存：命中则本地秒回，减少一次 /api/beats 往返。
 * 版本号统一来自 beats-version.ts，避免与服务端 DO 缓存版本脱节。
 */

import type { Lang } from './beats-rules'
import { BEATS_VERDICT_STORAGE_KEY } from './beats-version'
import { normItem } from './beats-words'

export interface CachedVerdict {
  verdict: 'win' | 'lose'
  reason: string
  emoji?: string
  spice?: number
}

const VERDICT_MAX = 300

export function verdictKey(lang: Lang, prev: string, next: string, criteria: string): string {
  return `${lang}|${normItem(prev)}|${normItem(next)}|${criteria.slice(0, 60)}`
}

export function readVerdicts(): Record<string, CachedVerdict> {
  try {
    const raw = localStorage.getItem(BEATS_VERDICT_STORAGE_KEY)
    const data = raw ? (JSON.parse(raw) as unknown) : null
    return data && typeof data === 'object' ? (data as Record<string, CachedVerdict>) : {}
  } catch {
    return {}
  }
}

export function getCachedVerdict(lang: Lang, prev: string, next: string, criteria: string): CachedVerdict | null {
  const hit = readVerdicts()[verdictKey(lang, prev, next, criteria)]
  return hit && (hit.verdict === 'win' || hit.verdict === 'lose') ? hit : null
}

export function setCachedVerdict(
  lang: Lang,
  prev: string,
  next: string,
  criteria: string,
  data: CachedVerdict,
): void {
  try {
    const map = readVerdicts()
    map[verdictKey(lang, prev, next, criteria)] = data
    const keys = Object.keys(map)
    for (const k of keys.slice(0, Math.max(0, keys.length - VERDICT_MAX))) delete map[k]
    localStorage.setItem(BEATS_VERDICT_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // 隐私模式/配额满：忽略
  }
}
