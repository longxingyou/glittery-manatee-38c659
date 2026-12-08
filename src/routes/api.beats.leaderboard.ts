import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { getEnv } from '../lib/server-env.js'
import { beatsRateLimited, clientIdSchema } from '../lib/beats-guard.js'
import { boardSubmit, boardTop, type BoardData } from '../lib/beats-do.js'

/**
 * /api/beats/leaderboard —— 每周排行榜（Durable Object 单实例）。
 * 只存昵称与最高分；按周一 UTC 换周。不写 D1 / Neon。
 * GET 在 isolate 内做 30 秒热缓存，避免每次打开面板都读 DO。
 */

/** 榜单热缓存：只缓存成功结果，提交成功后立即刷新 */
const MEM_TTL_MS = 30_000
let memBoard: { at: number; board: BoardData } | null = null

const assistsSchema = z
  .object({
    hints: z.number().int().min(0).max(99).optional(),
    undos: z.number().int().min(0).max(99).optional(),
    retries: z.number().int().min(0).max(99).optional(),
  })
  .optional()

const submitSchema = z.object({
  player: z.string().trim().min(1).max(24),
  score: z.number().int().min(0).max(200),
  assists: assistsSchema,
  runId: z.string().min(8).max(80),
  clientId: clientIdSchema,
})

function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  })
}

export const Route = createFileRoute('/api/beats/leaderboard')({
  server: {
    handlers: {
      GET: async () => {
        if (memBoard && Date.now() - memBoard.at < MEM_TTL_MS) {
          return json({ ok: true, board: memBoard.board, cached: true })
        }
        const env = getEnv()
        const board = await boardTop(env, 20)
        if (!board) return json({ ok: false, error: 'unavailable', board: null })
        memBoard = { at: Date.now(), board }
        return json({ ok: true, board })
      },

      POST: async ({ request }) => {
        const env = getEnv()
        if (await beatsRateLimited(env, request)) return json({ ok: false, error: 'rate' }, 429)

        let body: unknown
        try {
          body = await request.json()
        } catch {
          return json({ ok: false, error: 'bad-json' }, 400)
        }
        const parsed = submitSchema.safeParse(body)
        if (!parsed.success) return json({ ok: false, error: 'bad-input' }, 400)

        const board = await boardSubmit(env, parsed.data)
        if (!board) return json({ ok: false, error: 'rejected' }, 422)
        memBoard = { at: Date.now(), board }
        return json({ ok: true, board })
      },
    },
  },
})
