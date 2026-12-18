/**
 * LOAF RUN 的纯规则层：种子随机、节奏关卡编排与副本契约。
 *
 * 借鉴 Game-Anything 的「种子可复现 / 公平性 / 明确目标」六维验证思路：
 * - 所有障碍按时间轴编排成可读的节奏型，而不是独立掷骰；
 * - 每日种子固定，同一天所有访客面对同一套关卡布局；
 * - 契约把一局游戏拆成可理解的小目标；
 * - 不依赖 React / DOM，便于单元测试验证公平性与确定性。
 */

export type RunnerMode = 'free' | 'daily'

export type RunnerSpawnKind = 'ground' | 'low' | 'high'
export type RunnerTokenPath = 'arc' | 'line' | 'none'

export type RunnerSpawnStep = {
  kind: RunnerSpawnKind
  /** 与上一步之间的时间间隔（秒）；第一步为 0 */
  delay: number
  tokens?: RunnerTokenPath
}

export type RunnerPattern = {
  id: string
  /** 解锁时间（秒） */
  minTime: number
  steps: RunnerSpawnStep[]
}

export const RUNNER_PATTERNS: RunnerPattern[] = [
  { id: 'solo', minTime: 0, steps: [{ kind: 'ground', delay: 0, tokens: 'arc' }] },
  { id: 'duck', minTime: 7, steps: [{ kind: 'low', delay: 0, tokens: 'line' }] },
  { id: 'high', minTime: 11, steps: [{ kind: 'high', delay: 0, tokens: 'line' }] },
  {
    id: 'rhythm',
    minTime: 16,
    steps: [
      { kind: 'ground', delay: 0, tokens: 'arc' },
      { kind: 'ground', delay: 0.95, tokens: 'arc' },
    ],
  },
  {
    id: 'mix',
    minTime: 22,
    steps: [
      { kind: 'ground', delay: 0, tokens: 'arc' },
      { kind: 'low', delay: 1.05, tokens: 'line' },
    ],
  },
  {
    id: 'duck-high',
    minTime: 30,
    steps: [
      { kind: 'low', delay: 0, tokens: 'line' },
      { kind: 'high', delay: 1.05, tokens: 'line' },
    ],
  },
]

export const RUNNER_CONTRACT_IDS = ['score100', 'fish1', 'time25'] as const
export type RunnerContractId = typeof RUNNER_CONTRACT_IDS[number]
export const RUNNER_CONTRACT_BONUS = 50
export const RUNNER_FISH_ZOOMIES_SECONDS = 4.6
export const RUNNER_FISH_GOAL = 3

/** 用日期字符串生成每日种子。 */
export function runnerDailySeed(day: string): number {
  let hash = 2166136261
  for (let i = 0; i < day.length; i++) {
    hash ^= day.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  hash ^= 0x9e3779b9
  return (hash >>> 0) || 1
}

export function runnerFreeSeed(random: () => number = Math.random): number {
  const value = Math.floor(random() * 0xffffffff) >>> 0
  return value || 1
}

export function runnerSeedForMode(mode: RunnerMode, day: string, random: () => number = Math.random): number {
  return mode === 'daily' ? runnerDailySeed(day) : runnerFreeSeed(random)
}

/** 确定性 PRNG（mulberry32），同一种子产生同一串 0..1。 */
export function createRunnerRng(seed: number): () => number {
  let state = (seed >>> 0) || 1
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 按时间解锁模式并做加权抽取；不会连续重复同一个非 solo 模式。 */
export function pickRunnerPattern(
  time: number,
  progress: number,
  lastIds: string[],
  rng: () => number,
): RunnerPattern {
  const unlocked = RUNNER_PATTERNS.filter((pattern) => time >= pattern.minTime)
  const fresh = unlocked.filter((pattern) => !lastIds.includes(pattern.id))
  const pool = fresh.length > 0 ? fresh : unlocked
  const weighted = pool.map((pattern) => {
    let weight = 1
    if (pattern.id === 'solo') weight = time < 12 ? 3 : time < 24 ? 2 : 0.8
    else if (pattern.id === 'duck' || pattern.id === 'high') weight = 1.7
    else if (pattern.id === 'rhythm') weight = 1.9
    else if (pattern.id === 'mix') weight = 1.8
    else if (pattern.id === 'duck-high') weight = 1.6
    // 收尾阶段稍微偏向多步组合，同时保留 solo 作为呼吸位。
    if (progress > 0.65 && pattern.steps.length > 1) weight *= 1.3
    return { pattern, weight }
  })
  const total = weighted.reduce((sum, item) => sum + item.weight, 0)
  let roll = rng() * total
  for (const item of weighted) {
    roll -= item.weight
    if (roll <= 0) return item.pattern
  }
  return weighted[weighted.length - 1]?.pattern ?? RUNNER_PATTERNS[0]!
}

/** 两个节奏型之间留出的落地缓冲（秒），随速度略收紧但不低于 0.8s。 */
export function pickRunnerGap(progress: number, rng: () => number): number {
  const clamped = Math.min(1, Math.max(0, progress))
  return Math.max(0.8, 1.08 - clamped * 0.14 + rng() * 0.36)
}

/** 鱼的出现间隔（秒）：前期让新玩家很快见到一次，之后保持低频。 */
export function nextRunnerFishDelay(progress: number, rng: () => number): number {
  const clamped = Math.min(1, Math.max(0, progress))
  return 11.5 - clamped * 2.2 + rng() * 3.5
}

export type RunnerContracts = Record<RunnerContractId, boolean>

export function createRunnerContracts(): RunnerContracts {
  return { score100: false, fish1: false, time25: false }
}

export function runnerContractsDone(contracts: RunnerContracts): number {
  return RUNNER_CONTRACT_IDS.reduce((sum, id) => sum + (contracts[id] ? 1 : 0), 0)
}

/** 某条契约是否刚刚达成；返回 id 或 null。score 为计入契约奖励之前的值。 */
export function checkRunnerContract(
  contracts: RunnerContracts,
  state: { score: number; fish: number; time: number },
): RunnerContractId | null {
  if (!contracts.score100 && state.score >= 100) return 'score100'
  if (!contracts.fish1 && state.fish >= 1) return 'fish1'
  if (!contracts.time25 && state.time >= 25) return 'time25'
  return null
}
