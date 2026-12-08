/**
 * 单局评价：把原始连击、提示/反悔/裁判犹豫次数折算成「有效分 + 分级 + 含金量」。
 *
 * 早期分享文案默认一局只有一次机会，直接按连击取一句话；
 * 现在有提示、练习撤销和低置信度免费重试，评价需要把辅助也算进去，
 * 否则「用了三次提示打到 8 连」会被夸成纯手打。
 *
 * 纯函数，客户端可用，也方便单测。
 */

export type GradeTier =
  | 'flop' | 'start' | 'warm' | 'solid' | 'sharp'
  | 'wild' | 'legend' | 'myth' | 'transcendent' | 'cosmic'

/** 辅助扣分权重：反悔 > 提示 > 裁判犹豫重试 */
export const ASSIST_WEIGHTS = { undo: 3, hint: 2, retry: 1 } as const

export interface RunAssists {
  /** 本局用掉的提示次数 */
  hints?: number
  /** 练习模式撤销上一跳的次数 */
  undos?: number
  /** 裁判没想好导致的免费重试次数 */
  retries?: number
}

export interface RunGrade {
  tier: GradeTier
  /** i18n key：beats.grade.tier.<tier> */
  titleKey: string
  /** i18n key：beats.grade.caption.<tier>.<1..3> */
  captionKey: string
  /** 扣掉辅助后的有效连击，最低 0 */
  effectiveScore: number
  /** 含金量 0–100 */
  purity: number
  /** 扣分点数 = 提示 + 反悔 + 犹豫重试 */
  penalty: number
  /** 同档内的文案变体 1–3 */
  variant: number
}

/** 从高到低匹配，第一个满足 min 的档位生效 */
const TIERS: Array<{ tier: GradeTier; min: number }> = [
  { tier: 'cosmic', min: 45 },
  { tier: 'transcendent', min: 36 },
  { tier: 'myth', min: 28 },
  { tier: 'legend', min: 21 },
  { tier: 'wild', min: 15 },
  { tier: 'sharp', min: 10 },
  { tier: 'solid', min: 6 },
  { tier: 'warm', min: 3 },
  { tier: 'start', min: 1 },
  { tier: 'flop', min: 0 },
]

const CAPTION_VARIANTS = 3

function hash32(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function count(raw: unknown): number {
  const n = Math.floor(Number(raw) || 0)
  return Math.max(0, Math.min(99, n))
}

export function gradeRun(score: number, assists: RunAssists = {}, seed = ''): RunGrade {
  const safeScore = Math.max(0, Math.floor(Number(score) || 0))
  const hints = count(assists.hints)
  const undos = count(assists.undos)
  const retries = count(assists.retries)
  const penalty =
    hints * ASSIST_WEIGHTS.hint +
    undos * ASSIST_WEIGHTS.undo +
    retries * ASSIST_WEIGHTS.retry
  const effectiveScore = Math.max(0, safeScore - penalty)

  const matched = TIERS.find((entry) => effectiveScore >= entry.min) ?? TIERS[TIERS.length - 1]!
  const variant = ((hash32(`${seed}|${safeScore}|${penalty}`) % CAPTION_VARIANTS) + 1) as 1 | 2 | 3
  // 含金量 = 有效分占原始分的比例；0 连击没有“含金量”可言
  const purity = safeScore === 0 ? 0 : Math.max(0, Math.min(100, Math.round((effectiveScore / safeScore) * 100)))

  return {
    tier: matched.tier,
    titleKey: `beats.grade.tier.${matched.tier}`,
    captionKey: `beats.grade.caption.${matched.tier}.${variant}`,
    effectiveScore,
    purity,
    penalty,
    variant,
  }
}
