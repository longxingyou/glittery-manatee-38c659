import { describe, expect, it } from 'vitest'

import type { Lang } from '../beats-rules'
import {
  DAILY_STARTS,
  START_WORD_EMOJI,
  THEME_IDS,
  THEME_STARTS,
  startEmoji,
} from '../beats-words'

const LANGS: Lang[] = ['zh', 'en', 'ru']

describe('起始词包', () => {
  it('三语每日池等长且不重复', () => {
    const lengths = LANGS.map((lang) => DAILY_STARTS[lang].length)
    expect(new Set(lengths).size).toBe(1)
    for (const lang of LANGS) {
      const pool = DAILY_STARTS[lang]
      expect(pool.length).toBeGreaterThanOrEqual(30)
      expect(new Set(pool).size).toBe(pool.length)
    }
  })

  it('主题首词不重复、不与每日池重合', () => {
    for (const lang of LANGS) {
      const words = THEME_IDS.map((id) => THEME_STARTS[id][lang])
      expect(new Set(words).size).toBe(words.length)
      const daily = new Set(DAILY_STARTS[lang])
      expect(words.filter((w) => daily.has(w))).toEqual([])
    }
  })

  it('每个首词都有 emoji，且没有空值', () => {
    for (const lang of LANGS) {
      for (const word of [...DAILY_STARTS[lang], ...THEME_IDS.map((id) => THEME_STARTS[id][lang])]) {
        expect(startEmoji(word), `${lang}: ${word}`).not.toBe('')
      }
    }
    for (const emoji of Object.values(START_WORD_EMOJI)) expect(emoji.trim()).not.toBe('')
  })

  it('startEmoji 不会把对象原型属性当成 emoji', () => {
    expect(startEmoji('constructor')).toBe('')
    expect(startEmoji('__proto__')).toBe('')
  })

  it('主题 id 与首词表一一对应', () => {
    expect(Object.keys(THEME_STARTS).sort()).toEqual([...THEME_IDS].sort())
  })
})
