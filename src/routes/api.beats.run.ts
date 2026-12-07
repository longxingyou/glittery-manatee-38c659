import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { getEnv } from '../lib/server-env.js'
import { beatsRateLimited, clientIdSchema } from '../lib/beats-guard.js'
import { boardStartRun } from '../lib/beats-do.js'

/**
 * /api/beats/run —— 开局时签发一次性周榜 runId。
 *
 * 只做三件事：限流、校验匿名 clientId、交给 BEATS_BOARD 记录服务端开始时间。
 * 不存昵称、不存词内容；DO 不可用时返回 ok:false，客户端静默降级为「本局不计榜」。
 */

const bodySchema = z.object({
  clientId: clientIdSchema,
})

export const Route = createFileRoute('/api/beats/run')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const env = getEnv()
        if (await beatsRateLimited(env, request)) {
          return Response.json({ ok: false, error: 'rate' }, { status: 429 })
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
