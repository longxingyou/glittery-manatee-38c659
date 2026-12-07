/**
 * 小游戏 API 的公共边界处理：匿名 clientId 校验与按 IP 限流。
 * 只被服务端路由引用。
 */

import { z } from 'zod'
import { CLIENT_ID_PATTERN } from './beats-rules'
import type { ServerEnv } from './server-env'

/** 浏览器生成的匿名标识：不绑定账号，只用于周榜去重与一次 runId */
export const clientIdSchema = z.string().regex(CLIENT_ID_PATTERN)

export function clientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip') || 'unknown'
}

/**
 * 统一限流。绑定缺失（本地/未配置）或限流器异常时放行，
 * 保证限流故障不会中断游戏。
 */
export async function beatsRateLimited(env: Partial<ServerEnv>, request: Request): Promise<boolean> {
  const limiter = env.BEATS_JUDGE_LIMITER
  if (!limiter) return false
  try {
    const { success } = await limiter.limit({ key: clientIp(request) })
    return !success
  } catch {
    return false
  }
}
