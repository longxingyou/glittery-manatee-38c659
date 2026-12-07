import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { getEnv } from '../lib/server-env.js'
import { sendBeatReport } from '../lib/beats-do.js'

/**
 * /api/beats/report —— 周榜昵称举报。
 *
 * 只记「昵称 + 次数」，不关联账号/IP；管理员通过 /api/beats/stats 查看。
 * 前端只允许举报一次同一昵称，服务端仍做轻量频率限制。
 */

const bodySchema = z.object({
  player: z.string().trim().min(1).max(24),
})

const memHits = new Map<string, { n: number; at: number }>()
function allowed(ip: string): boolean {
  const now = Date.now()
  const cur = memHits.get(ip)
  if (!cur || now - cur.at > 60_000) {
    memHits.set(ip, { n: 1, at: now })
    if (memHits.size > 2000) memHits.clear()
    return true
  }
  cur.n += 1
  return cur.n <= 10
}

export const Route = createFileRoute('/api/beats/report')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const ip = request.headers.get('cf-connecting-ip') || 'unknown'
        if (!allowed(ip)) return Response.json({ ok: false, error: 'rate' }, { status: 429 })
        let body: unknown
        try {
          body = await request.json()
        } catch {
          return Response.json({ ok: false }, { status: 400 })
        }
        const parsed = bodySchema.safeParse(body)
        if (!parsed.success) return Response.json({ ok: false }, { status: 400 })
        const ok = await sendBeatReport(getEnv(), parsed.data.player)
        return Response.json(
          { ok },
          { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } },
        )
      },
    },
  },
})
