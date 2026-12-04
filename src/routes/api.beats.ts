import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import * as dbApi from '../../db/index.js'
import { getEnv } from '../lib/server-env.js'
import { isInjectionAttempt, normalizeItem, ruleJudge, sanitizeText, type Lang, type Verdict } from '../lib/beats-rules.js'
import { judgeWithLlm, type LlmConfig, type LlmProtocol } from '../lib/beats-llm.js'

/**
 * /api/beats —— 「什么打败什么」的裁判接口（小游戏中心 · /play/beats 专用）。
 *
 * 经济性设计（对应 AGENTS.md 的配额表）：
 * - 不落库：判定结果不写 Neon，也不写 KV / Cache API —— 游戏流量不碰任何共享额度；
 * - 判定结果只在 isolate 内存里短暂复用，长期复用交给浏览器 localStorage；
 * - 限流用 Cloudflare 原生 ratelimits binding（BEATS_JUDGE_LIMITER），零额外跳数；
 * - 裁判配置优先读后台「设置」（db.getBeatsLlmConfig，走 10s 短缓存），
 *   再回落到 env；都没有或上游失败时自动降级本地规则，不报 5xx。
 *
 * env 兜底（可选，后台配了就以后台为准）：
 *   BEATS_LLM_PROVIDER  openai | gemini | anthropic
 *   BEATS_LLM_API_KEY   模型 key
 *   BEATS_LLM_BASE_URL  自定义端点
 *   BEATS_LLM_MODEL     自定义模型
 */

const bodySchema = z.object({
  lang: z.enum(['zh', 'en', 'ru']),
  prev: z.string().trim().min(1).max(500),
  next: z.string().trim().min(1).max(500),
  // 已用过的词（客户端回合链）：服务端据此拦住重复，避免同一词反复刷
  used: z.array(z.string().trim().max(500)).max(200).optional(),
})

interface JudgeResult {
  verdict: Verdict
  reason: string
  /** 模型为答案选的配图 emoji（规则/离线结果没有） */
  emoji?: string
  source: 'ai' | 'rule' | 'offline' | 'unparsed'
}

/**
 * 判定缓存只放在本 isolate 的内存里（最多 500 条、30 分钟）：
 * 不写 Neon、不写 KV、也不用 Cache API —— 游戏流量不会消耗任何共享额度。
 * 跨 isolate / 跨用户重复的组合由浏览器本地缓存（localStorage）兜底。
 */
const MEM_TTL_MS = 30 * 60 * 1000
const mem = new Map<string, { at: number; data: JudgeResult }>()

function asProtocol(v: string | undefined): LlmProtocol {
  return v === 'gemini' || v === 'anthropic' ? v : 'openai'
}

/** 后台设置优先，env 兜底；两者都没有 key 时返回空配置（走规则） */
async function resolveConfig(): Promise<LlmConfig> {
  const env = getEnv()
  const fromEnv: LlmConfig = {
    provider: asProtocol(env.BEATS_LLM_PROVIDER),
    baseUrl: (env.BEATS_LLM_BASE_URL || '').trim(),
    model: (env.BEATS_LLM_MODEL || '').trim(),
    apiKey: (env.BEATS_LLM_API_KEY || '').trim(),
  }
  try {
    const db = await dbApi.getBeatsLlmConfig()
    if (db.apiKey) {
      return {
        provider: db.provider,
        baseUrl: db.baseUrl || fromEnv.baseUrl,
        model: db.model || fromEnv.model,
        apiKey: db.apiKey,
      }
    }
  } catch {
    // DB 不可用：直接用 env（可能为空 → 规则兜底）
  }
  return fromEnv
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
  })
}

/** 归一化后的 SHA-256：同一组词共用一个键，长度固定 */
async function cacheKeyFor(lang: Lang, prev: string, next: string): Promise<string> {
  const raw = new TextEncoder().encode(`${lang}\u0000${normalizeItem(prev)}\u0000${normalizeItem(next)}`)
  const digest = await crypto.subtle.digest('SHA-256', raw)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function readCache(key: string): JudgeResult | null {
  const hot = mem.get(key)
  if (hot && Date.now() - hot.at < MEM_TTL_MS) return hot.data
  return null
}

function writeCache(key: string, data: JudgeResult): void {
  if (data.verdict !== 'win' && data.verdict !== 'lose') return
  mem.set(key, { at: Date.now(), data })
  if (mem.size > 500) mem.delete(mem.keys().next().value as string)
}

export const Route = createFileRoute('/api/beats')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const env = getEnv()

        // 限流：按 CF 客户端 IP，绑定缺失时（本地/未配置）直接放行
        const limiter = env.BEATS_JUDGE_LIMITER
        if (limiter) {
          const ip = request.headers.get('cf-connecting-ip') || 'unknown'
          try {
            const { success } = await limiter.limit({ key: ip })
            if (!success) return json({ ok: false, error: 'rate' }, 429)
          } catch {
            // 限流器异常不阻断游戏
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

        const { lang } = parsed.data
        // 送进模型/规则/缓存前统一清洗：控制字符与零宽字符会伪造提示词结构
        const prev = sanitizeText(parsed.data.prev, 500)
        const next = sanitizeText(parsed.data.next, 500)
        if (!prev || !next) return json({ ok: false, error: 'bad-input' }, 400)

        // 明显的提示词注入：不花钱调模型，直接按规则判负
        if (isInjectionAttempt(next)) {
          return json({ ok: true, verdict: 'lose', reason: '', source: 'rule' })
        }
        // 后输入的词不能和之前任何一轮重复（前端也拦一次，这里防绕过）
        const nextNorm = normalizeItem(next)
        const repeated = (parsed.data.used ?? []).some((u) => normalizeItem(sanitizeText(u, 500)) === nextNorm)
        if (repeated || normalizeItem(prev) === nextNorm) {
          return json({ ok: true, verdict: 'duplicate', reason: '', source: 'rule' })
        }

        const key = await cacheKeyFor(lang, prev, next)
        const cached = readCache(key)
        if (cached) return json({ ok: true, ...cached, cached: true })

        const cfg = await resolveConfig()

        const outcome = await judgeWithLlm(cfg, prev, next, lang)
        if (outcome.status === 'ok') {
          const result: JudgeResult = {
            verdict: outcome.verdict,
            reason: outcome.reason,
            emoji: outcome.emoji,
            source: 'ai',
          }
          writeCache(key, result)
          return json({ ok: true, ...result })
        }

        // AI 不可用：能确定的规则先判，判不了交给前端提示重试
        const rule = ruleJudge(prev, next)
        if (rule.verdict !== 'unknown') {
          return json({ ok: true, ...rule, source: 'rule' })
        }
        // unparsed = 模型回了但给不出判定（与「没配 key / 网络失败」区分提示）
        return json({
          ok: true,
          verdict: 'unknown',
          reason: '',
          source: outcome.status === 'unparsed' ? 'unparsed' : 'offline',
        })
      },
    },
  },
})
