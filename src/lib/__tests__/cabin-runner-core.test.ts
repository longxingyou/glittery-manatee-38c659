import { describe, expect, it } from 'vitest'

import {
  RUNNER_CONTRACT_BONUS,
  RUNNER_PATTERNS,
  checkRunnerContract,
  createRunnerContracts,
  createRunnerRng,
  nextRunnerFishDelay,
  pickRunnerGap,
  pickRunnerPattern,
  runnerContractsDone,
  runnerDailySeed,
  runnerSeedForMode,
} from '../cabin-runner-core'

describe('cabin runner seed and patterns', () => {
  it('produces deterministic daily layouts and different free seeds', () => {
    const a = createRunnerRng(runnerSeedForMode('daily', '2026-12-18'))
    const b = createRunnerRng(runnerSeedForMode('daily', '2026-12-18'))
    const c = createRunnerRng(runnerSeedForMode('daily', '2026-12-19'))
    expect([a(), a(), a()]).toEqual([b(), b(), b()])
    expect([c(), c(), c()]).not.toEqual([b(), b(), b()])
    expect(runnerDailySeed('2026-12-18')).toBe(runnerDailySeed('2026-12-18'))
    expect(runnerDailySeed('2026-12-18')).not.toBe(0)

    let n = 0
    const free = runnerSeedForMode('free', '2026-12-18', () => (n++ + 1) / 10)
    expect(free).not.toBe(0)
  })

  it('keeps the first seconds to the tutorial-safe solo pattern', () => {
    for (let i = 0; i < 20; i++) {
      const rng = createRunnerRng(100 + i)
      const pattern = pickRunnerPattern(0, 0, [], rng)
      expect(pattern.id).toBe('solo')
      expect(pattern.steps).toHaveLength(1)
      expect(pattern.steps[0]?.delay).toBe(0)
    }
  })

  it('unlocks patterns over time without repeating the last one', () => {
    const rng = createRunnerRng(42)
    const seen = new Set<string>()
    let last: string[] = []
    for (let i = 0; i < 200; i++) {
      const pattern = pickRunnerPattern(40, 0.8, last, rng)
      seen.add(pattern.id)
      expect(last.includes(pattern.id)).toBe(false)
      last = [pattern.id]
    }
    expect(seen.has('solo')).toBe(true)
    expect([...seen].every((id) => RUNNER_PATTERNS.some((p) => p.id === id))).toBe(true)
    expect(seen.size).toBe(RUNNER_PATTERNS.length)
  })

  it('gives every multi-step pattern enough reaction time between steps', () => {
    for (const pattern of RUNNER_PATTERNS) {
      for (let i = 1; i < pattern.steps.length; i++) {
        expect(pattern.steps[i]?.delay ?? 0).toBeGreaterThanOrEqual(0.9)
      }
    }
    const rng = createRunnerRng(7)
    for (let p = 0; p <= 1; p += 0.25) {
      expect(pickRunnerGap(p, rng)).toBeGreaterThanOrEqual(0.8)
      expect(pickRunnerGap(p, rng)).toBeLessThanOrEqual(1.5)
    }
    expect(nextRunnerFishDelay(0, () => 0)).toBeGreaterThanOrEqual(11.5)
    expect(nextRunnerFishDelay(1, () => 1)).toBeLessThanOrEqual(13.4)
  })

  it('tracks the three contracts independently and only once each', () => {
    const contracts = createRunnerContracts()
    expect(runnerContractsDone(contracts)).toBe(0)
    expect(checkRunnerContract(contracts, { score: 99, fish: 0, time: 24.9 })).toBeNull()
    const first = checkRunnerContract(contracts, { score: 100, fish: 0, time: 1 })
    expect(first).toBe('score100')
    if (first) contracts[first] = true
    expect(checkRunnerContract(contracts, { score: 150, fish: 0, time: 2 })).toBeNull()
    expect(checkRunnerContract(contracts, { score: 150, fish: 1, time: 5 })).toBe('fish1')
    contracts.fish1 = true
    expect(checkRunnerContract(contracts, { score: 150, fish: 2, time: 25 })).toBe('time25')
    contracts.time25 = true
    expect(runnerContractsDone(contracts)).toBe(3)
    expect(checkRunnerContract(contracts, { score: 999, fish: 9, time: 99 })).toBeNull()
    expect(RUNNER_CONTRACT_BONUS).toBeGreaterThan(0)
  })
})
