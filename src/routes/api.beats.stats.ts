import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import * as dbApi from '../../db/index.js'
import { getEnv } from '../lib/server-env.js'
import { boardBlocked, boardModerate, boardTop, clearBeatReports, readBeatStats } from '../lib/beats-do.js'

/**
 * /api/beats/stats —— 管理员查看小游戏匿名聚合与周榜举报（只读 + 处理）。
 *
 * GET：按 UTC 日期返回事件聚合、举报列表、本周周榜与封禁昵称。
 * POST：remove（移除本周成绩）/ block（封禁昵称并清成绩）/ unblock / clear（清除举报计数）。
 * 仅管理员可访问；数据来自 BEATS_CACHE / BEATS_BOARD，不写 Neon/D1。
 */

const actionSchema = z.object({
  action: z.enum(['remove', 'block', 'unblock', 'clear']),
  player: z.string().trim().min(1).max(24),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
})

function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' },
  })
}

export const Route = createFileRoute('/api/beats/stats')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          await dbApi.requireAdmin()
        } catch {
          return json({ ok: false, error: 'forbidden' }, 403)
        }
        const env = getEnv()
        const url = new URL(request.url)
        const day = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('day') || '')
          ? String(url.searchParams.get('day'))
          : new Date().toISOString().slice(0, 10)
        const [data, board, blocked] = await Promise.all([
          readBeatStats(env, day),
          boardTop(env, 20),
          boardBlocked(env),
        ])
        return json({ ok: true, day, ...data, board, blocked })
      },

      POST: async ({ request }) => {
        try {
          await dbApi.requireAdmin()
        } catch {
          return json({ ok: false, error: 'forbidden' }, 403)
        }
        let body: unknown
        try {
          body = await request.json()
        } catch {
          return json({ ok: false, error: 'bad-json' }, 400)
        }
        const parsed = actionSchema.safeParse(body)
        if (!parsed.success) return json({ ok: false, error: 'bad-input' }, 400)

        const env = getEnv()
        const { action, player } = parsed.data
        if (action === 'clear') {
          const day = parsed.data.day || new Date().toISOString().slice(0, 10)
          const ok = await clearBeatReports(env, day, player)
          return json({ ok })
        }

        const result = await boardModerate(env, { action, player, week: parsed.data.week })
        if (!result) return json({ ok: false, error: 'unavailable' }, 503)
        return json({ ok: true, board: result.board, blocked: result.blocked })
      },
    },
  },
})
