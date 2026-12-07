import { describe, expect, it } from 'vitest'

import type { DailyMark } from '../beats-types'
import { DAILY_STARTS, THEME_IDS } from '../beats-words'
import {
  dailyStart,
  gridOf,
  pruneDailyHistory,
  utcDateKey,
  utcWeekKey,
  weeklyThemeId,
} from '../beats-daily'

describe('每日挑战时间逻辑', () => {
  it('UTC 日期键与周键稳定', () => {
    expect(utcDateKey(new Date('2026-12-07T23:59:59Z'))).toBe('2026-12-07')
    // 2026-12-07 是周一
    expect(utcWeekKey(new Date('2026-12-07T12:00:00Z'))).toBe('2026-12-07')
    expect(utcWeekKey(new Date('2026-12-13T12:00:00Z'))).toBe('2026-12-07')
    expect(utcWeekKey(new Date('2026-12-14T12:00:00Z'))).toBe('2026-12-14')
  })

  it('同一天同语言起始词固定，且来自池内', () => {
    for (const lang of ['zh', 'en', 'ru'] as const) {
      const a = dailyStart(lang, '2026-12-07')
      const b = dailyStart(lang, '2026-12-07')
      expect(a).toBe(b)
      expect(DAILY_STARTS[lang]).toContain(a)
    }
  })

  it('每周主题落在合法 id 内', () => {
    expect(THEME_IDS).toContain(weeklyThemeId(new Date('2026-12-07T12:00:00Z')))
    expect(weeklyThemeId(new Date('2026-12-07T12:00:00Z'))).toBe(
      weeklyThemeId(new Date('2026-12-13T12:00:00Z')),
    )
    expect(THEME_IDS).toContain(weeklyThemeId(new Date('2026-12-14T12:00:00Z')))
  })

  it('网格与历史裁剪', () => {
    expect(gridOf(['win', 'lose'])).toBe('🟩🟥⬜⬜⬜')
    const history: Record<string, DailyMark> = Object.fromEntries(
      Array.from({ length: 100 }, (_, i) => [`2026-01-${String((i % 28) + 1).padStart(2, '0')}-${i}`, 'win']),
    )
    // key 不合法时只按排序裁剪，不校验格式；这里验证数量上限
    expect(Object.keys(pruneDailyHistory(history, 90)).length).toBe(90)
  })
})
