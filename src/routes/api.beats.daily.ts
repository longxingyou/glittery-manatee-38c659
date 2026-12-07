import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { getEnv } from '../lib/server-env.js'
import { dailyComplete, dailyStats } from '../lib/beats-do.js'

/**
 * /api/beats/daily —— 每日挑战全球对照。
 *
 * 成本控制：只在「一局完成」时写一次聚合（天 + 语言一行），不存个人数据、不按回合写。
 * GET 返回今日完成数/全对数/胜场/回合，用于展示「今天多少人全对」。
 */

const postSchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  lang: z.enum(['zh', 'en', 'ru']),
  win: z.number().int().min(0).max(5),
  perfect: z.boolean(),
  rounds: z.number().int().min(0).max(5),
})

export const Route = createFileRoute('/api/beats/daily')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url)
        const day = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('day') || '')
          ? String(url.searchParams.get('day'))
          : new Date().toISOString().slice(0, 10)
        const lang = url.searchParams.get('lang') === 'en' || url.searchParams.get('lang') === 'ru'
          ? url.searchParams.get('lang') as 'en' | 'ru'
          : 'zh'
        const stats = await dailyStats(getEnv(), day, lang)
        return Response.json(
          { ok: true, day, lang, stats },
          { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } },
        )
      },
      POST: async ({ request }) => {
        const env = getEnv()
        const limiter = env.BEATS_JUDGE_LIMITER
        if (limiter) {
          const ip = request.headers.get('cf-connecting-ip') || 'unknown'
          try {
            const { success } = await limiter.limit({ key: ip })
            if (!success) return Response.json({ ok: false, error: 'rate' }, { status: 429 })
          } catch {
            // ignore
          }
        }
        let body: unknown
        try {
          body = await request.json()
        } catch {
          return Response.json({ ok: false }, { status: 400 })
        }
        const parsed = postSchema.safeParse(body)
        if (!parsed.success) return Response.json({ ok: false }, { status: 400 })
        const stats = await dailyComplete(env, parsed.data)
        return Response.json(
          { ok: true, stats },
          { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } },
        )
      },
    },
  },
})
