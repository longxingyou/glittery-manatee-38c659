import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { getEnv } from '../lib/server-env.js'
import { createRoom, normalizeRoomCode, roomStub } from '../lib/beats-do.js'
import { resolveJudgeConfig } from '../lib/beats-config.js'

/**
 * /api/beats/room —— 多人房间的入口。
 * - POST：创建房间（返回 4 位房间码）
 * - GET ?code=：查询房间是否可加入
 * - GET + Upgrade: websocket：转发到 BeatsRoomDO（一个房间码一个实例）
 */

const settingsSchema = z.object({
  wager: z.boolean().optional(),
  items: z.boolean().optional(),
  audience: z.boolean().optional(),
  botFill: z.boolean().optional(),
  timeoutSec: z.number().int().min(15).max(90).optional(),
})

const createSchema = z.object({
  mode: z.enum(['duel', 'elimination', 'team', 'buzzer', 'blind', 'audience']),
  lang: z.enum(['zh', 'en', 'ru']),
  theme: z.enum(['general', 'animals', 'food', 'tech', 'nature', 'chaos']).optional(),
  settings: settingsSchema.optional(),
})

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })
}

export const Route = createFileRoute('/api/beats/room')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const env = getEnv()
        if (!env.BEATS_ROOM) return json({ ok: false, error: 'unavailable' }, 503)
        let body: unknown
        try {
          body = await request.json()
        } catch {
          return json({ ok: false, error: 'bad-json' }, 400)
        }
        const parsed = createSchema.safeParse(body)
        if (!parsed.success) return json({ ok: false, error: 'bad-input' }, 400)
        // 把后台解析出的裁判配置随房间一起存进 DO（含 key，只留在 DO 内部）。
        // DO 无法读取 Neon 设置，这样多人房间与单人模式使用同一个裁判。
        const judge = await resolveJudgeConfig()
        const created = await createRoom(env, { ...parsed.data, judge })
        if (!created) return json({ ok: false, error: 'unavailable' }, 503)
        return json({ ok: true, code: created.code })
      },

      GET: async ({ request }) => {
        const env = getEnv()
        const url = new URL(request.url)
        const code = normalizeRoomCode(url.searchParams.get('code'))
        if (!code) return json({ ok: false, error: 'bad-code' }, 400)
        const stub = roomStub(env, code)
        if (!stub) return json({ ok: false, error: 'unavailable' }, 503)

        if (request.headers.get('upgrade') === 'websocket') {
          // 转发到 DO 的 /ws；保留查询串（name / id / spectate）
          const target = new URL('https://beats-do/ws')
          target.search = url.search
          try {
            return await stub.fetch(new Request(target.toString(), request))
          } catch {
            return json({ ok: false, error: 'unavailable' }, 503)
          }
        }

        const doUrl = new URL('https://beats-do/info')
        doUrl.searchParams.set('code', code)
        try {
          return await stub.fetch(doUrl.toString())
        } catch {
          return json({ ok: false, error: 'unavailable' }, 503)
        }
      },
    },
  },
})
