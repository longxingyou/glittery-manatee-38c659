import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { getEnv } from '../lib/server-env.js'
import { beatsRateLimited } from '../lib/beats-guard.js'
import { isInjectionAttempt, normalizeItem, sanitizeText, type Lang } from '../lib/beats-rules.js'
import { judgePair, verdictCacheKey, type PairResult } from '../lib/beats-judge.js'
import { resolveJudgeConfig } from '../lib/beats-config.js'
import { doLookupVerdict, doRecordVerdict } from '../lib/beats-do.js'

/**
 * /api/beats —— 「什么打败什么」的裁判接口（小游戏中心 · /play/beats 专用）。
 *
 * 经济性设计（对应 AGENTS.md 的配额表）：
 * - 不落 Neon / D1：判定结果写 Durable Object（BEATS_CACHE，64 分片 SQLite），
 *   跨用户复用同一组词的 AI 判定，并统计「全网第 N 人」；
 * - 后台设置读 Neon 的 10s 短缓存，只用于取模型配置，不写任何游戏数据；
 * - 模型不可用时返回具体失败状态（不判胜负），不报 5xx；
 * - 自定义判定标准（criteria）作为不可信附加规则塞进提示词，参与缓存键。
 *
 * env 兜底（可选，后台配了就以后台为准）：
 *   BEATS_LLM_PROVIDER  openai | openai-completions | openai-responses | openai-azure | gemini | anthropic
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
  // 玩家自定义判定标准（最多 200 字），作为不可信附加规则
  criteria: z.string().trim().max(200).optional(),
})

/** 判定结果只在 isolate 内存里做一层 30 分钟热缓存，长期复用交给 DO / 浏览器 */
const MEM_TTL_MS = 30 * 60 * 1000
const mem = new Map<string, { at: number; data: PairResult }>()

function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
  })
}

function readMem(key: string): PairResult | null {
  const hot = mem.get(key)
  if (hot && Date.now() - hot.at < MEM_TTL_MS) return hot.data
  return null
}

function writeMem(key: string, data: PairResult): void {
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
        if (await beatsRateLimited(env, request)) return json({ ok: false, error: 'rate' }, 429)

        let body: unknown
        try {
          body = await request.json()
        } catch {
          return json({ ok: false, error: 'bad-json' }, 400)
        }
        const parsed = bodySchema.safeParse(body)
        if (!parsed.success) return json({ ok: false, error: 'bad-input' }, 400)

        const { lang } = parsed.data
        // 送进模型/缓存前统一清洗：控制字符与零宽字符会伪造提示词结构
        const prev = sanitizeText(parsed.data.prev, 500)
        const next = sanitizeText(parsed.data.next, 500)
        if (!prev || !next) return json({ ok: false, error: 'bad-input' }, 400)
        const criteria = sanitizeText(parsed.data.criteria || '', 200)

        // 明显的提示词注入：不花钱调模型，直接判负
        if (isInjectionAttempt(next)) {
          return json({ ok: true, verdict: 'lose', reason: '', source: 'rule' })
        }
        // 后输入的词不能和之前任何一轮重复（前端也拦一次，这里防绕过）
        const nextNorm = normalizeItem(next)
        const repeated = (parsed.data.used ?? []).some((u) => normalizeItem(sanitizeText(u, 500)) === nextNorm)
        if (repeated || normalizeItem(prev) === nextNorm) {
          return json({ ok: true, verdict: 'duplicate', reason: '', source: 'rule' })
        }

        const cfg = await resolveJudgeConfig()
        const key = verdictCacheKey(lang as Lang, prev, next, cfg.search, cfg.searchEngines, criteria)

        // L1：跨用户 DO 缓存（命中即计一次「被使用」，并返回全网序号）
        const doHit = await doLookupVerdict(env, lang as Lang, prev, key)
        if (doHit) {
          const result: PairResult = {
            verdict: doHit.verdict,
            reason: doHit.reason,
            emoji: doHit.emoji,
            spice: doHit.spice,
            source: 'ai',
          }
          return json({ ok: true, ...result, hits: doHit.hits, ordinal: doHit.ordinal, cached: true })
        }

        // L2：本 isolate 内存（DO 未配置 / 冷启动时兜底）
        const cached = readMem(key)
        if (cached) return json({ ok: true, ...cached, cached: true })

        const result = await judgePair({
          config: cfg,
          env,
          lang: lang as Lang,
          prev,
          next,
          used: parsed.data.used,
          criteria,
        })

        if (result.verdict === 'win' || result.verdict === 'lose') {
          writeMem(key, result)
          const rec = await doRecordVerdict(env, lang as Lang, prev, {
            key,
            next,
            verdict: result.verdict,
            reason: result.reason,
            emoji: result.emoji,
            spice: result.spice,
          })
          return json({
            ok: true,
            ...result,
            hits: rec?.hits,
            ordinal: rec?.ordinal,
          })
        }
        if (result.verdict === 'duplicate') {
          return json({ ok: true, verdict: 'duplicate', reason: '', source: 'rule' })
        }

        // 低置信度 / AI 不可用：保留模型给出的犹豫理由与置信度，前端才能展示
        // 「裁判犹豫了一下：…… · 把握 N%」，而不是退化成通用的“裁判也没想好”。
        return json({
          ok: true,
          verdict: 'unknown',
          reason: result.reason,
          emoji: result.emoji,
          spice: result.spice,
          confidence: result.confidence,
          source: result.source,
        })
      },
    },
  },
})
