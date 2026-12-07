import { describe, expect, it } from 'vitest'

import {
  MAX_SCORE,
  MAX_TURNS_PER_SEC,
  RUN_TTL_MS,
  clampScore,
  isPlausibleScore,
  maxPlausibleScore,
} from '../beats-score'

describe('周榜分数边界', () => {
  it('clampScore 只接受有限数字并夹到 0..MAX', () => {
    expect(clampScore(0)).toBe(0)
    expect(clampScore(12.4)).toBe(12)
    expect(clampScore(-3)).toBe(0)
    expect(clampScore(MAX_SCORE + 10)).toBe(MAX_SCORE)
    expect(clampScore('12')).toBe(-1)
    expect(clampScore(Number.NaN)).toBe(-1)
    expect(clampScore(Number.POSITIVE_INFINITY)).toBe(-1)
  })

  it('合理性上限按服务端计时增长', () => {
    expect(maxPlausibleScore(0)).toBe(3)
    expect(maxPlausibleScore(10_000)).toBe(10 * MAX_TURNS_PER_SEC + 3)
    expect(isPlausibleScore(10, 0)).toBe(false)
    expect(isPlausibleScore(3, 0)).toBe(true)
    expect(isPlausibleScore(100, 60_000)).toBe(true)
    expect(RUN_TTL_MS).toBe(2 * 60 * 60 * 1000)
  })
})
