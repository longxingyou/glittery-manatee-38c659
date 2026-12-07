import { createFileRoute } from '@tanstack/react-router'

import * as dbApi from '../../db/index.js'
import { getEnv } from '../lib/server-env.js'
import { readBeatStats } from '../lib/beats-do.js'

/**
 * /api/beats/stats —— 管理员查看小游戏匿名聚合（只读）。
 *
 * 数据来自 BEATS_CACHE 的 analytics 实例，按 UTC 日期聚合；
 * 不包含词内容、昵称或账号。仅管理员可访问。
 */

export const Route = createFileRoute('/api/beats/stats')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          await dbApi.requireAdmin()
        } catch {
          return Response.json({ ok: false, error: 'forbidden' }, { status: 403 })
        }
        const url = new URL(request.url)
        const day = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('day') || '')
          ? String(url.searchParams.get('day'))
          : new Date().toISOString().slice(0, 10)
        const data = await readBeatStats(getEnv(), day)
        return Response.json(
          { ok: true, day, ...data },
          { headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' } },
        )
      },
    },
  },
})
