import { describe, expect, it } from 'vitest'

import { gradeRun } from '../beats-grade'

describe('单局评价分级', () => {
  it('按有效分落入正确档位', () => {
    expect(gradeRun(0).tier).toBe('flop')
    expect(gradeRun(1).tier).toBe('start')
    expect(gradeRun(5).tier).toBe('warm')
    expect(gradeRun(9).tier).toBe('solid')
    expect(gradeRun(14).tier).toBe('sharp')
    expect(gradeRun(20).tier).toBe('wild')
    expect(gradeRun(27).tier).toBe('legend')
    expect(gradeRun(28).tier).toBe('myth')
    expect(gradeRun(35).tier).toBe('myth')
    expect(gradeRun(36).tier).toBe('transcendent')
    expect(gradeRun(44).tier).toBe('transcendent')
    expect(gradeRun(45).tier).toBe('cosmic')
  })

  it('扣分权重严格满足 反悔 > 提示 > 裁判重试', () => {
    const base = gradeRun(10)
    const retry = gradeRun(10, { retries: 1 })
    const hint = gradeRun(10, { hints: 1 })
    const undo = gradeRun(10, { undos: 1 })
    expect(base.effectiveScore).toBe(10)
    expect(retry.effectiveScore).toBe(9)
    expect(hint.effectiveScore).toBe(8)
    expect(undo.effectiveScore).toBe(7)
    expect(undo.penalty).toBeGreaterThan(hint.penalty)
    expect(hint.penalty).toBeGreaterThan(retry.penalty)
  })

  it('提示/反悔/犹豫会按权重折算有效分与含金量', () => {
    const grade = gradeRun(10, { hints: 2, undos: 1, retries: 1 })
    expect(grade.penalty).toBe(8)
    expect(grade.effectiveScore).toBe(2)
    expect(grade.tier).toBe('start')
    expect(grade.purity).toBe(20)
  })

  it('有效分不会低于 0，含金量不会低于 0', () => {
    const grade = gradeRun(1, { hints: 3, undos: 3, retries: 3 })
    expect(grade.effectiveScore).toBe(0)
    expect(grade.tier).toBe('flop')
    expect(grade.purity).toBe(0)
  })

  it('同档内文案变体稳定在 1–3，且种子会带来变化', () => {
    const a = gradeRun(8, { hints: 1 }, '链A')
    const b = gradeRun(8, { hints: 1 }, '链A')
    const c = gradeRun(8, { hints: 1 }, '链B')
    expect(a.variant).toBe(b.variant)
    expect(a.variant).toBeGreaterThanOrEqual(1)
    expect(a.variant).toBeLessThanOrEqual(3)
    expect(a.captionKey).toBe(`beats.grade.caption.solid.${a.variant}`)
    expect([a.variant, c.variant].some((v) => v !== a.variant)).toBe(true)
  })

  it('没有辅助时含金量为 100', () => {
    expect(gradeRun(12).purity).toBe(100)
    expect(gradeRun(12).penalty).toBe(0)
  })
})
