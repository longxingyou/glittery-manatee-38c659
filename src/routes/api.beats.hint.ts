import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { getEnv } from '../lib/server-env.js'
import { sanitizeText } from '../lib/beats-rules.js'
import { resolveJudgeConfig } from '../lib/beats-config.js'
import { hintCacheKey, suggestPairs } from '../lib/beats-judge.js'
import { doCachedHints, doHints, doStoreHints } from '../lib/beats-do.js'

/**
 * /api/beats/hint —— 提示按钮。
 *
 * 先查 Durable Object 里「同一目标词被玩家验证过的赢法」（免费、即时），
 * 不足 3 个再让模型补；模型不可用时只返回玩家数据。限流与判定共用。
 */

const bodySchema = z.object({
  lang: z.enum(['zh', 'en', 'ru']),
  prev: z.string().trim().min(1).max(500),
  used: z.array(z.string().trim().max(500)).max(200).optional(),
  criteria: z.string().trim().max(200).optional(),
})

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })
}

export const Route = createFileRoute('/api/beats/hint')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const env = getEnv()
        const limiter = env.BEATS_JUDGE_LIMITER
        if (limiter) {
          const ip = request.headers.get('cf-connecting-ip') || 'unknown'
          try {
            const { success } = await limiter.limit({ key: ip })
            if (!success) return json({ ok: false, error: 'rate' }, 429)
          } catch {
            // ignore
          }
        }

        let body: unknown
        try {
          body = await request.json()
        } catch {
          return json({ ok: false, error: 'bad-json' }, 400)
        }
        const parsed = bodySchema.safeParse(body)
        if (!parsed.success) return json({ ok: false, error: 'bad-input' }, 400)

        const lang = parsed.data.lang
        const prev = sanitizeText(parsed.data.prev, 500)
        const criteria = sanitizeText(parsed.data.criteria || '', 200)
        const used = (parsed.data.used ?? []).map((u) => sanitizeText(u, 500)).filter(Boolean)
        if (!prev) return json({ ok: false, error: 'bad-input' }, 400)

        const hints: Array<{ word: string; from: 'players' | 'ai'; count?: number }> = []
        const seen = new Set(used.map((u) => u.toLowerCase()))

        // 1) 玩家验证过的赢法（最可信，免费）
        const rows = await doHints(env, lang, prev, used, 3)
        for (const r of rows) {
          const key = r.word.toLowerCase()
          if (seen.has(key)) continue
          seen.add(key)
          hints.push({ word: r.word, from: 'players', count: r.count })
          if (hints.length >= 3) break
        }

        // 2) 之前缓存过的 AI 提示（同一目标词只向模型要一次）
        const cacheKey = hintCacheKey(lang, prev, criteria)
        if (hints.length < 3) {
          const cached = await doCachedHints(env, lang, prev, cacheKey)
          for (const word of cached) {
            const clean = sanitizeText(word, 48)
            const key = clean.toLowerCase()
            if (!clean || seen.has(key)) continue
            seen.add(key)
            hints.push({ word: clean, from: 'ai' })
            if (hints.length >= 3) break
          }
        }

        // 3) 仍不足 3 个才让模型补，并把结果写回提示缓存
        if (hints.length < 3) {
          const cfg = await resolveJudgeConfig()
          const ai = await suggestPairs({ config: cfg, prev, lang, criteria })
          const fresh: string[] = []
          for (const word of ai) {
            const clean = sanitizeText(word, 48)
            const key = clean.toLowerCase()
            if (!clean || seen.has(key)) continue
            seen.add(key)
            hints.push({ word: clean, from: 'ai' })
            fresh.push(clean)
            if (hints.length >= 3) break
          }
          if (fresh.length) void doStoreHints(env, lang, prev, cacheKey, criteria, fresh)
        }

        return json({ ok: true, hints })
      },
    },
  },
})
