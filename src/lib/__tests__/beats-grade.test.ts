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
    expect(gradeRun(54).tier).toBe('cosmic')
    expect(gradeRun(55).tier).toBe('singularity')
  })

  it('扣分权重严格满足 反悔 > 提示 > 裁判重试', () => {
    const base = gradeRun(20)
    const retry = gradeRun(20, { retries: 1 })
    const hint = gradeRun(20, { hints: 1 })
    const undo = gradeRun(20, { undos: 1 })
    expect(base.effectiveScore).toBe(20)
    expect(retry.effectiveScore).toBe(19)
    expect(hint.effectiveScore).toBe(18)
    expect(undo.effectiveScore).toBe(17)
    expect(undo.penalty).toBeGreaterThan(hint.penalty)
    expect(hint.penalty).toBeGreaterThan(retry.penalty)
  })

  it('按原始分加权：分数越高，同一辅助损失的点数越多', () => {
    const low = gradeRun(10, { hints: 1 })
    const high = gradeRun(40, { hints: 1 })
    expect(low.effectiveScore).toBe(9)
    expect(high.effectiveScore).toBe(36)
    expect(high.penalty).toBeGreaterThan(low.penalty)
    expect(high.purity).toBe(90)
  })

  it('多次辅助逐次相乘，次数越多损失越大', () => {
    const one = gradeRun(40, { hints: 1 })
    const two = gradeRun(40, { hints: 2 })
    const three = gradeRun(40, { hints: 3 })
    expect(one.purity).toBe(90)
    expect(two.purity).toBe(80)
    expect(three.purity).toBe(73)
    expect(one.penalty).toBeLessThan(two.penalty)
    expect(two.penalty).toBeLessThan(three.penalty)
  })

  it('提示/反悔/犹豫混合时折算有效分与含金量', () => {
    const grade = gradeRun(20, { hints: 2, undos: 1, retries: 1 })
    expect(grade.effectiveScore).toBe(13)
    expect(grade.penalty).toBe(7)
    expect(grade.tier).toBe('sharp')
    expect(grade.purity).toBe(65)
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
