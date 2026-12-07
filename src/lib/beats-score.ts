/**
 * 周榜分数边界：服务端计时与合理性校验的纯函数，方便单测。
 */

export const MAX_SCORE = 200
/** 单局最长有效期：超过后 run 作废（防止挂机攒时间） */
export const RUN_TTL_MS = 2 * 60 * 60 * 1000
/** 合理性上限：每秒最多 2 回合，另给 3 回合容差（预生成/规则判定会很快） */
export const MAX_TURNS_PER_SEC = 2

/** 根据服务端计时得到的本局理论最高分 */
export function maxPlausibleScore(elapsedMs: number): number {
  return Math.floor(Math.max(0, elapsedMs) / 1000) * MAX_TURNS_PER_SEC + 3
}

/** 归一化提交分数；非法值返回 -1 */
export function clampScore(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return -1
  return Math.max(0, Math.min(MAX_SCORE, Math.round(raw)))
}

export function isPlausibleScore(score: number, elapsedMs: number): boolean {
  return score <= maxPlausibleScore(elapsedMs)
}
