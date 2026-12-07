/**
 * 每日挑战与每周主题的纯时间逻辑。
 *
 * 不读写 localStorage、不依赖 DOM，客户端与 Worker 都能使用。
 */

import type { Lang } from './beats-rules'
import type { DailyCell, DailyMark, ThemeId } from './beats-types'
import { DAILY_ROUNDS } from './beats-types'
import { DAILY_STARTS, THEME_IDS } from './beats-words'

/** UTC 日期键（每日挑战与排行榜统一按 UTC 换日） */
export function utcDateKey(d = new Date()): string {
  return d.toISOString().slice(0, 10)
}

/** UTC 周一作为周键，用于每周主题轮换 */
export function utcWeekKey(d = new Date()): string {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() - day + 1)
  return date.toISOString().slice(0, 10)
}

/** 每周固定轮换一个主题词包：同一周内所有人看到同一个 */
export function weeklyThemeId(d = new Date()): ThemeId {
  return THEME_IDS[hash32(`${utcWeekKey(d)}|theme`) % THEME_IDS.length]!
}

export function hash32(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function dailyStart(lang: Lang, dateKey = utcDateKey()): string {
  const pool = DAILY_STARTS[lang]
  return pool[hash32(`${dateKey}|${lang}`) % pool.length]!
}

export function gridOf(cells: DailyCell[]): string {
  const map: Record<DailyCell, string> = { win: '🟩', lose: '🟥', pending: '⬜' }
  const filled = [...cells]
  while (filled.length < DAILY_ROUNDS) filled.push('pending')
  return filled.slice(0, DAILY_ROUNDS).map((c) => map[c]).join('')
}

/** 只保留最近 N 天的日历记录，避免 localStorage 无限增长 */
export function pruneDailyHistory(history: Record<string, DailyMark>, keep = 90): Record<string, DailyMark> {
  const keys = Object.keys(history).sort()
  if (keys.length <= keep) return history
  const out: Record<string, DailyMark> = {}
  for (const key of keys.slice(-keep)) out[key] = history[key]!
  return out
}
