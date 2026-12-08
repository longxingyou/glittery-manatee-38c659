/**
 * 单局评价：把原始连击、提示/反悔/裁判犹豫次数折算成「有效分 + 分级 + 含金量」。
 *
 * 早期分享文案默认一局只有一次机会，直接按连击取一句话；
 * 现在有提示、练习撤销和低置信度免费重试，评价需要把辅助也算进去，
 * 否则「用了三次提示打到 8 连」会被夸成纯手打。
 *
 * 分值按比例折算而不是固定扣点：无辅助 100% 保留，用一次辅助只损失一成左右，
 * 连用多次则逐次相乘、越用越贵。这样零道具的硬核玩家天然占优，
 * 偶尔用一次道具的轻量玩家也不会被一刀砍掉整档。
 *
 * 纯函数，客户端可用，也方便单测。
 */

export type GradeTier =
  | 'flop' | 'start' | 'warm' | 'solid' | 'sharp'
  | 'wild' | 'legend' | 'myth' | 'transcendent' | 'cosmic' | 'singularity'

/**
 * 每种辅助的分数保留系数（每次使用后剩下的比例）。
 * 反悔 85% < 提示 90% < 裁判犹豫重试 95%：反悔扣得最重，重试最轻。
 */
export const ASSIST_RETENTION = { undo: 0.85, hint: 0.9, retry: 0.95 } as const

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
  /** 含金量 0–100（= 有效分占原始分的比例） */
  purity: number
  /** 相对原始连击实际损失的点数 */
  penalty: number
  /** 同档内的文案变体 1–3 */
  variant: number
}

/** 从高到低匹配，第一个满足 min 的档位生效；导出给分数说明弹窗复用 */
export const GRADE_TIERS: ReadonlyArray<{ tier: GradeTier; min: number }> = [
  { tier: 'singularity', min: 55 },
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
  // 逐次相乘：每多用一个道具都在上一次的基础上再打折，堆得越多损失越陡
  const retention =
    Math.pow(ASSIST_RETENTION.undo, undos) *
    Math.pow(ASSIST_RETENTION.hint, hints) *
    Math.pow(ASSIST_RETENTION.retry, retries)
  const effectiveScore = Math.max(0, Math.floor(safeScore * retention + 1e-9))
  const penalty = safeScore - effectiveScore

  const matched = GRADE_TIERS.find((entry) => effectiveScore >= entry.min) ?? GRADE_TIERS[GRADE_TIERS.length - 1]!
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
