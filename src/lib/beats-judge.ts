/**
 * 裁判调用流水线（路由与 Durable Object 共用）。
 *
 * 只做纯判定：清洗输入 → 防注入/去重 → （可选）联网检索 → 调用模型。
 * 缓存、计分、首位发现统计由调用方（/api/beats 与 BeatsCacheDO）负责。
 */

import { isInjectionAttempt, normalizeItem, sanitizeText, type Lang } from './beats-rules.js'
import { BEATS_SERVER_CACHE_TAG } from './beats-version.js'
import { preJudge } from './beats-precomputed.js'
import { judgeWithLlm, suggestBeats, type LlmConfig, type LlmProtocol } from './beats-llm.js'
import { searchContext } from './beats-search.js'
import type { ServerEnv } from './server-env.js'

export interface JudgeConfig extends LlmConfig {
  search: boolean
  searchEngines: string
}

export type JudgeSource = 'ai' | 'rule' | 'offline' | 'timeout' | 'unparsed' | 'uncertain'

export interface PairResult {
  verdict: 'win' | 'lose' | 'unknown' | 'duplicate'
  reason: string
  emoji?: string
  spice?: number
  /** 模型自评置信度；规则/预生成结果不填 */
  confidence?: number
  source: JudgeSource
}

export function asProtocol(v: string | undefined): LlmProtocol {
  return v === 'gemini' || v === 'anthropic' || v === 'openai-responses' || v === 'openai-completions' || v === 'openai-azure'
    ? v
    : 'openai'
}

/** 仅读 Worker 环境变量（DO 内没有后台设置缓存，走这条） */
export function configFromEnv(env: Partial<ServerEnv>): JudgeConfig {
  return {
    provider: asProtocol(env.BEATS_LLM_PROVIDER),
    baseUrl: (env.BEATS_LLM_BASE_URL || '').trim(),
    model: (env.BEATS_LLM_MODEL || '').trim(),
    apiKey: (env.BEATS_LLM_API_KEY || '').trim(),
    search: false,
    searchEngines: '',
  }
}

/** 缓存键：语言 + 前后词 + 搜索开关/引擎 + 自定义标准，压成 64 位哈希（DO 存储键要短） */
export function verdictCacheKey(
  lang: Lang,
  prev: string,
  next: string,
  search: boolean,
  engines: string,
  criteria: string,
): string {
  return `${BEATS_SERVER_CACHE_TAG}|${lang}|${hash64(
    `${normalizeItem(prev)}\u0000${normalizeItem(next)}\u0000${search ? 1 : 0}\u0000${engines}\u0000${criteria}`,
  )}`
}

/** 提示缓存键：不含 next，按目标词 + 语言 + 自定义标准复用 */
export function hintCacheKey(lang: Lang, prev: string, criteria: string): string {
  return `${BEATS_SERVER_CACHE_TAG}|hint|${lang}|${hash64(`${normalizeItem(prev)}\u0000${criteria}`)}`
}

function hash64(s: string): string {
  let h1 = 2166136261
  let h2 = 0x9e3779b9
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 16777619)
    h2 = Math.imul(h2 ^ c, 2246822519)
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')
}

export async function judgePair(opts: {
  config: JudgeConfig
  env?: Partial<ServerEnv>
  lang: Lang
  prev: string
  next: string
  used?: string[]
  criteria?: string
}): Promise<PairResult> {
  const { config } = opts
  const prev = sanitizeText(opts.prev, 500)
  const next = sanitizeText(opts.next, 500)
  if (!prev || !next) return { verdict: 'unknown', reason: '', source: 'offline' }

  if (isInjectionAttempt(next)) {
    return { verdict: 'lose', reason: '', source: 'rule' }
  }

  const nextNorm = normalizeItem(next)
  const repeated = (opts.used ?? []).some((u) => normalizeItem(sanitizeText(u, 500)) === nextNorm)
  if (repeated || normalizeItem(prev) === nextNorm) {
    return { verdict: 'duplicate', reason: '', source: 'rule' }
  }

  // 预生成表：经典对子直接给确定结论，不花模型钱
  const pre = preJudge(opts.lang, prev, next)
  if (pre) return { ...pre, source: 'rule' }

  const context = config.search
    ? await searchContext(next, opts.lang, config.searchEngines, opts.env)
    : null
  const outcome = await judgeWithLlm(config, prev, next, opts.lang, context, opts.criteria)
  if (outcome.status === 'ok') {
    // 置信度太低时不硬判：返回 unknown，但保留模型给出的犹豫理由，让这一回合仍然有趣
    if (outcome.confidence < 50) {
      return {
        verdict: 'unknown',
        reason: outcome.reason,
        emoji: outcome.emoji,
        spice: outcome.spice,
        confidence: outcome.confidence,
        source: 'uncertain',
      }
    }
    return {
      verdict: outcome.verdict,
      reason: outcome.reason,
      emoji: outcome.emoji,
      spice: outcome.spice,
      confidence: outcome.confidence,
      source: 'ai',
    }
  }
  return {
    verdict: 'unknown',
    reason: '',
    source: outcome.status === 'unparsed' ? 'unparsed' : outcome.status === 'timeout' ? 'timeout' : 'offline',
  }
}

export async function suggestPairs(opts: {
  config: JudgeConfig
  prev: string
  lang: Lang
  criteria?: string
}): Promise<string[]> {
  if (!opts.config.apiKey) return []
  const res = await suggestBeats(opts.config, sanitizeText(opts.prev, 500), opts.lang, opts.criteria)
  return res.status === 'ok' ? res.items : []
}
