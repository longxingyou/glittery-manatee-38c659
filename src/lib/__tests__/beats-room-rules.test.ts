import { describe, expect, it } from 'vitest'

import { CLIENT_ID_PATTERN, isClientId } from '../beats-rules'
import {
  BOT_FALLBACK,
  BOT_NAMES,
  MODE_CFG,
  chooseBotWord,
} from '../beats-room-rules'

describe('房间纯规则', () => {
  it('每个模式的人数范围合法', () => {
    for (const cfg of Object.values(MODE_CFG)) {
      expect(cfg.min).toBeGreaterThan(0)
      expect(cfg.max).toBeGreaterThanOrEqual(cfg.min)
      expect(cfg.timeout).toBeGreaterThan(0)
    }
  })

  it('AI 文案与兜底词覆盖三语', () => {
    for (const lang of ['zh', 'en', 'ru'] as const) {
      expect(BOT_NAMES[lang].length).toBeGreaterThanOrEqual(7)
      expect(BOT_FALLBACK[lang].length).toBeGreaterThanOrEqual(7)
    }
  })

  it('chooseBotWord 按人格稳定选择', () => {
    const pool = ['a', 'b', 'c']
    expect(chooseBotWord(pool, 'steady')).toBe('a')
    expect(chooseBotWord(pool, 'obscure')).toBe('c')
    expect(pool).toContain(chooseBotWord(pool, 'chaotic'))
    expect(chooseBotWord([], 'steady')).toBe('')
  })

  it('匿名 clientId 规则集中在一处', () => {
    expect(isClientId('abcdef')).toBe(true)
    expect(isClientId('abc')).toBe(false)
    expect(isClientId('abc def')).toBe(false)
    expect(CLIENT_ID_PATTERN.test('A1_b2')).toBe(false)
    expect(CLIENT_ID_PATTERN.test('A1_b-2!')).toBe(false)
  })
})
