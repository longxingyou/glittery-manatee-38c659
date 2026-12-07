import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { getEnv } from '../lib/server-env.js'
import { boardStartRun } from '../lib/beats-do.js'

/**
 * /api/beats/run —— 开局时签发一次性周榜 runId。
 *
 * 只做三件事：限流、校验匿名 clientId、交给 BEATS_BOARD 记录服务端开始时间。
 * 不存昵称、不存词内容；DO 不可用时返回 ok:false，客户端静默降级为「本局不计榜」。
 */

const bodySchema = z.object({
  clientId: z.string().regex(/^[A-Za-z0-9_-]{6,40}$/),
})

export const Route = createFileRoute('/api/beats/run')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const env = getEnv()
        const limiter = env.BEATS_JUDGE_LIMITER
        if (limiter) {
          const ip = request.headers.get('cf-connecting-ip') || 'unknown'
          try {
            const { success } = await limiter.limit({ key: ip })
            if (!success) return Response.json({ ok: false, error: 'rate' }, { status: 429 })
          } catch {
            // 限流器异常不阻断开局
          }
        }
        let body: unknown
        try {
          body = await request.json()
        } catch {
          return Response.json({ ok: false, error: 'bad-json' }, { status: 400 })
        }
        const parsed = bodySchema.safeParse(body)
        if (!parsed.success) return Response.json({ ok: false, error: 'bad-input' }, { status: 400 })
        const run = await boardStartRun(env, parsed.data.clientId)
        if (!run) return Response.json({ ok: false, error: 'unavailable' })
        return Response.json(
          { ok: true, ...run },
          { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } },
        )
      },
    },
  },
})
