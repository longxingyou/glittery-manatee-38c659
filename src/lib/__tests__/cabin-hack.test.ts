import { describe, expect, it } from 'vitest'

import {
  CABIN_HACK_STORAGE_KEY,
  HACK_RULE_IDS,
  clearHackState,
  createHackState,
  evaluateHack,
  readHackState,
  writeHackState,
  type HackLang,
} from '../cabin-hack'

const SOLUTIONS: Record<HackLang, string> = {
  zh: 'miso 小屋 鱼干 42 loaf aba !',
  en: 'miso fish 42 loaf aba cabin!',
  ru: 'miso дом рыба 42 loaf abba !',
}

function fakeStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value) },
    removeItem: (key: string) => { map.delete(key) },
    dump: () => map,
  }
}

describe('cabin-hack rule engine', () => {
  it('starts with only the first rule visible and unlocks one by one', () => {
    const initial = evaluateHack('', 'en')
    expect(initial.total).toBe(12)
    expect(HACK_RULE_IDS).toHaveLength(12)
    expect(initial.visibleCount).toBe(1)
    expect(initial.currentRuleId).toBe('len')
    expect(initial.complete).toBe(false)

    const afterLen = evaluateHack('12345678', 'en')
    expect(afterLen.solvedCount).toBe(1)
    expect(afterLen.visibleCount).toBe(2)
    expect(afterLen.currentRuleId).toBe('site')
  })

  it('accepts a full solution in all three locales', () => {
    for (const lang of ['zh', 'en', 'ru'] as HackLang[]) {
      const result = evaluateHack(SOLUTIONS[lang], lang)
      expect(result.complete, lang).toBe(true)
      expect(result.solvedCount).toBe(12)
      expect(result.visibleCount).toBe(12)
      expect(result.results.every((rule) => rule.satisfied && rule.visible)).toBe(true)
    }
  })

  it('pushes the player back when a newly unlocked rule is unmet', () => {
    // len / site / digit 通过，但还没有回文
    const beforePalindrome = evaluateHack('miso 123', 'en')
    expect(beforePalindrome.solvedCount).toBe(3)
    expect(beforePalindrome.currentRuleId).toBe('palindrome')

    // 补上 aba，同时凑满 4 的倍数，进入下一条 cabin 规则
    const afterPalindrome = evaluateHack('miso 123 aba', 'en')
    expect(afterPalindrome.solvedCount).toBe(6)
    expect(afterPalindrome.currentRuleId).toBe('cabin')

    // 满足 cabin 却没考虑顺序：fish 出现在 miso 前面，卡在 order
    const wrongOrder = evaluateHack('fish miso 42 loaf aba cabin!', 'en')
    expect(wrongOrder.currentRuleId).toBe('order')
    expect(wrongOrder.results.find((rule) => rule.id === 'order')?.satisfied).toBe(false)
  })

  it('enforces locale-specific forbidden cat words without rejecting ordinary words', () => {
    const zh = evaluateHack('miso 猫 小屋 鱼干 42 loaf aba!', 'zh')
    expect(zh.results.find((rule) => rule.id === 'miso')?.satisfied).toBe(false)

    const en = evaluateHack('miso cat fish 42 loaf aba!', 'en')
    expect(en.results.find((rule) => rule.id === 'miso')?.satisfied).toBe(false)

    // который 含 "кот" 子串，但并不是猫；不应被误伤
    const ru = evaluateHack('miso дом рыба 42 loaf abba который!', 'ru')
    expect(ru.results.find((rule) => rule.id === 'miso')?.satisfied).toBe(true)
  })

  it('requires symbols and ending punctuation and rejects triple repeats', () => {
    const noEnding = evaluateHack('miso fish 42 loaf aba cabi#x', 'en')
    expect(noEnding.currentRuleId).toBe('ending')

    const triple = evaluateHack('miso fish 42 loaf aaa cabin!', 'en')
    expect(triple.results.find((rule) => rule.id === 'symbol')?.satisfied).toBe(false)

    const question = evaluateHack('miso fish 42 loaf aba cabin?', 'en')
    expect(question.complete).toBe(true)
  })
})

describe('cabin-hack persistence', () => {
  it('round-trips state, clamps input length, and resets on locale mismatch', () => {
    const storage = fakeStorage()
    const now = 1_700_000_000_000
    const state = { ...createHackState('zh'), value: SOLUTIONS.zh, startedAt: now - 5000, completedAt: now }
    writeHackState(state, storage)
    expect(JSON.parse(storage.getItem(CABIN_HACK_STORAGE_KEY) ?? '{}').value).toBe(SOLUTIONS.zh)

    const restored = readHackState('zh', storage, now + 1000)
    expect(restored.value).toBe(SOLUTIONS.zh)
    expect(restored.completedAt).toBe(now)

    const otherLocale = readHackState('en', storage, now + 1000)
    expect(otherLocale.value).toBe('')
    expect(otherLocale.lang).toBe('en')
    expect(otherLocale.completedAt).toBeNull()

    const long = writeHackState({ ...state, value: 'x'.repeat(500) }, storage)
    expect(long).toBeUndefined()
    expect(readHackState('zh', storage).value.length).toBe(300)

    expect(clearHackState('zh', storage).value).toBe('')
    expect(readHackState('zh', storage).value).toBe('')
  })

  it('only restores completion when the saved value actually satisfies all rules', () => {
    const storage = fakeStorage()
    storage.setItem(CABIN_HACK_STORAGE_KEY, JSON.stringify({
      version: 1,
      lang: 'en',
      value: 'not solved',
      startedAt: 1,
      completedAt: 123,
    }))
    const state = readHackState('en', storage)
    expect(state.completedAt).toBeNull()
  })
})
