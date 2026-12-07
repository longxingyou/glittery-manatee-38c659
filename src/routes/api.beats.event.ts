import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { getEnv } from '../lib/server-env.js'
import { sendBeatEvents } from '../lib/beats-do.js'

/**
 * /api/beats/event —— 匿名聚合埋点。
 *
 * 只接受白名单事件名与标量数值，不接收词内容、昵称或账号。
 * 客户端按批发送；服务端按 UTC 日期聚合到 BEATS_CACHE 的 analytics 实例。
 */

const EVENT_NAMES = new Set([
  'session_start',
  'round',
  'run_end',
  'hint',
  'share',
  'room_create',
  'room_join',
  'judge_error',
  'board_submit',
  'daily_finish',
])

/** 埋点不占用裁判限流额度：isolate 内按 IP 做 120/分钟 的轻量限制 */
const memHits = new Map<string, { n: number; at: number }>()
function eventAllowed(ip: string): boolean {
  const now = Date.now()
  const cur = memHits.get(ip)
  if (!cur || now - cur.at > 60_000) {
    memHits.set(ip, { n: 1, at: now })
    if (memHits.size > 2000) memHits.clear()
    return true
  }
  cur.n += 1
  return cur.n <= 120
}

const bodySchema = z.object({
  clientId: z.string().regex(/^[A-Za-z0-9_-]{6,40}$/).optional(),
  events: z
    .array(
      z.object({
        name: z.string().max(24),
        props: z.record(z.string(), z.union([z.string().max(40), z.number(), z.boolean()])).optional(),
      }),
    )
    .max(20),
})

export const Route = createFileRoute('/api/beats/event')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const env = getEnv()
        const ip = request.headers.get('cf-connecting-ip') || 'unknown'
        if (!eventAllowed(ip)) return Response.json({ ok: false }, { status: 429 })
        let body: unknown
        try {
          body = await request.json()
        } catch {
          return Response.json({ ok: false }, { status: 400 })
        }
        const parsed = bodySchema.safeParse(body)
        if (!parsed.success) return Response.json({ ok: false }, { status: 400 })

        const events = parsed.data.events
          .filter((e) => EVENT_NAMES.has(e.name))
          .map((e) => {
            const ms = typeof e.props?.ms === 'number' ? e.props.ms : 0
            return { name: e.name, count: 1, ms }
          })
        if (!events.length) return Response.json({ ok: true })
        const day = new Date().toISOString().slice(0, 10)
        const ok = await sendBeatEvents(env, day, events)
        return Response.json({ ok }, { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })
      },
    },
  },
})
