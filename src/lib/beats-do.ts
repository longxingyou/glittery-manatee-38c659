/**
 * Durable Object 访问层：所有 DO 请求都从这里发起，方便统一兜底。
 * 任何 DO 不可用（本地未配置 binding / 部署未生效）时返回 null，
 * 调用方自动回退到 isolate 内存或纯本地逻辑，游戏不会因为 DO 故障中断。
 */

import { normalizeItem, type Lang } from './beats-rules.js'
import type { DurableObjectNamespace, ServerEnv } from './server-env.js'

const CACHE_SHARDS = 64

function fnv(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function cacheShardName(lang: Lang, prev: string): string {
  return `s${fnv(`${lang}|${normalizeItem(prev)}`) % CACHE_SHARDS}`
}

function stubFor(ns: DurableObjectNamespace | undefined, name: string) {
  if (!ns) return null
  try {
    return ns.get(ns.idFromName(name))
  } catch {
    return null
  }
}

function cacheStub(env: Partial<ServerEnv>, lang: Lang, prev: string) {
  return stubFor(env.BEATS_CACHE, cacheShardName(lang, prev))
}

export interface CachedVerdict {
  verdict: 'win' | 'lose'
  reason: string
  emoji: string
  spice: number
  /** 含本次在内的命中次数 */
  hits: number
  /** 1 = 全网首个发现者 */
  ordinal: number
}

async function jsonOf<T>(res: Response): Promise<T | null> {
  if (!res.ok) return null
  try {
    return (await res.json()) as T
  } catch {
    return null
  }
}

/** 查缓存并累加命中次数；未命中返回 null */
export async function doLookupVerdict(
  env: Partial<ServerEnv>,
  lang: Lang,
  prev: string,
  key: string,
): Promise<CachedVerdict | null> {
  const stub = cacheStub(env, lang, prev)
  if (!stub) return null
  try {
    const url = new URL('https://beats-do/verdict')
    url.searchParams.set('key', key)
    const data = await jsonOf<{ ok?: boolean; hit?: CachedVerdict }>(await stub.fetch(url.toString()))
    return data?.ok && data.hit ? data.hit : null
  } catch {
    return null
  }
}

/** 写入判定（已存在则累加命中并返回当前计数） */
export async function doRecordVerdict(
  env: Partial<ServerEnv>,
  lang: Lang,
  prev: string,
  input: { key: string; next: string; verdict: 'win' | 'lose'; reason: string; emoji?: string; spice?: number },
): Promise<CachedVerdict | null> {
  const stub = cacheStub(env, lang, prev)
  if (!stub) return null
  try {
    const res = await stub.fetch('https://beats-do/verdict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, lang, prev }),
    })
    const data = await jsonOf<{ ok?: boolean; hit?: CachedVerdict }>(res)
    return data?.ok && data.hit ? data.hit : null
  } catch {
    return null
  }
}

export interface HintRow {
  word: string
  count: number
}

/** 从缓存里找同一 prev 下被判定为赢的词（按玩家使用次数排序） */
export async function doHints(
  env: Partial<ServerEnv>,
  lang: Lang,
  prev: string,
  used: string[],
  limit = 3,
): Promise<HintRow[]> {
  const stub = cacheStub(env, lang, prev)
  if (!stub) return []
  try {
    const url = new URL('https://beats-do/hints')
    url.searchParams.set('lang', lang)
    url.searchParams.set('prev', prev)
    url.searchParams.set('limit', String(limit))
    const data = await jsonOf<{ ok?: boolean; rows?: HintRow[] }>(await stub.fetch(url.toString()))
    if (!data?.ok || !Array.isArray(data.rows)) return []
    const usedSet = new Set(used.map((u) => normalizeItem(u)))
    return data.rows.filter((r) => r && typeof r.word === 'string' && !usedSet.has(normalizeItem(r.word))).slice(0, limit)
  } catch {
    return []
  }
}

// ── 每周排行榜 ─────────────────────────────────────────────

export interface BoardEntry {
  rank: number
  player: string
  score: number
  updatedAt: number
}

export interface BoardData {
  week: string
  entries: BoardEntry[]
}

function boardStub(env: Partial<ServerEnv>) {
  return stubFor(env.BEATS_BOARD, 'global')
}

export async function boardTop(env: Partial<ServerEnv>, limit = 20): Promise<BoardData | null> {
  const stub = boardStub(env)
  if (!stub) return null
  try {
    const data = await jsonOf<{ ok?: boolean; board?: BoardData }>(
      await stub.fetch(`https://beats-do/top?limit=${limit}`),
    )
    return data?.ok && data.board ? data.board : null
  } catch {
    return null
  }
}

export async function boardSubmit(
  env: Partial<ServerEnv>,
  input: {
    player: string
    score: number
    /** 本局辅助次数：榜单按有效分排名 */
    assists?: { hints?: number; undos?: number; retries?: number }
    runId: string
    clientId: string
    week?: string
  },
): Promise<BoardData | null> {
  const stub = boardStub(env)
  if (!stub) return null
  try {
    const res = await stub.fetch('https://beats-do/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    const data = await jsonOf<{ ok?: boolean; board?: BoardData }>(res)
    return data?.ok && data.board ? data.board : null
  } catch {
    return null
  }
}

export interface BoardModeration {
  board: BoardData
  blocked: string[]
}

/** 管理员操作：移除本周成绩 / 封禁昵称 / 解封 */
export async function boardModerate(
  env: Partial<ServerEnv>,
  input: { action: 'remove' | 'block' | 'unblock'; player: string; week?: string },
): Promise<BoardModeration | null> {
  const stub = boardStub(env)
  if (!stub) return null
  try {
    const res = await stub.fetch('https://beats-do/moderate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    const data = await jsonOf<{ ok?: boolean; board?: BoardData; blocked?: string[] }>(res)
    if (!data?.ok || !data.board) return null
    return {
      board: data.board,
      blocked: Array.isArray(data.blocked) ? data.blocked.filter((v): v is string => typeof v === 'string') : [],
    }
  } catch {
    return null
  }
}

/** 已封禁昵称列表 */
export async function boardBlocked(env: Partial<ServerEnv>): Promise<string[]> {
  const stub = boardStub(env)
  if (!stub) return []
  try {
    const data = await jsonOf<{ ok?: boolean; blocked?: string[] }>(
      await stub.fetch('https://beats-do/moderate'),
    )
    return data?.ok && Array.isArray(data.blocked)
      ? data.blocked.filter((v): v is string => typeof v === 'string')
      : []
  } catch {
    return []
  }
}

/** 清除某天某昵称的举报计数（判定缓存 analytics 实例） */
export async function clearBeatReports(
  env: Partial<ServerEnv>,
  day: string,
  player: string,
): Promise<boolean> {
  const stub = analyticsStub(env)
  if (!stub) return false
  try {
    const res = await stub.fetch('https://beats-do/report-clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ day, player }),
    })
    const data = await jsonOf<{ ok?: boolean }>(res)
    return Boolean(data?.ok)
  } catch {
    return false
  }
}

/** 开局签发一次性 runId；DO 不可用时返回 null，本局不计榜 */
export async function boardStartRun(
  env: Partial<ServerEnv>,
  clientId: string,
): Promise<{ runId: string; startedAt: number } | null> {
  const stub = boardStub(env)
  if (!stub) return null
  try {
    const res = await stub.fetch('https://beats-do/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId }),
    })
    const data = await jsonOf<{ ok?: boolean; runId?: string; startedAt?: number }>(res)
    return data?.ok && data.runId && data.startedAt ? { runId: data.runId, startedAt: data.startedAt } : null
  } catch {
    return null
  }
}

export interface DailyStats {
  runs: number
  perfect: number
  wins: number
  rounds: number
}

export async function dailyComplete(
  env: Partial<ServerEnv>,
  input: { day: string; lang: Lang; win: number; perfect: boolean; rounds: number },
): Promise<DailyStats | null> {
  const stub = boardStub(env)
  if (!stub) return null
  try {
    const res = await stub.fetch('https://beats-do/daily', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    const data = await jsonOf<{ ok?: boolean; stats?: DailyStats }>(res)
    return data?.ok && data.stats ? data.stats : null
  } catch {
    return null
  }
}

export async function dailyStats(env: Partial<ServerEnv>, day: string, lang: Lang): Promise<DailyStats | null> {
  const stub = boardStub(env)
  if (!stub) return null
  try {
    const url = new URL('https://beats-do/daily')
    url.searchParams.set('day', day)
    url.searchParams.set('lang', lang)
    const data = await jsonOf<{ ok?: boolean; stats?: DailyStats }>(await stub.fetch(url.toString()))
    return data?.ok ? data.stats ?? null : null
  } catch {
    return null
  }
}

// ── 提示缓存（同一目标词只向模型要一次）────────────────────

function hintStub(env: Partial<ServerEnv>, lang: Lang, prev: string) {
  return cacheStub(env, lang, prev)
}

export async function doCachedHints(
  env: Partial<ServerEnv>,
  lang: Lang,
  prev: string,
  key: string,
): Promise<string[]> {
  const stub = hintStub(env, lang, prev)
  if (!stub) return []
  try {
    const url = new URL('https://beats-do/hintcache')
    url.searchParams.set('key', key)
    const data = await jsonOf<{ ok?: boolean; items?: string[] }>(await stub.fetch(url.toString()))
    return data?.ok && Array.isArray(data.items) ? data.items.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

export async function doStoreHints(
  env: Partial<ServerEnv>,
  lang: Lang,
  prev: string,
  key: string,
  criteria: string,
  items: string[],
): Promise<void> {
  const stub = hintStub(env, lang, prev)
  if (!stub || !items.length) return
  try {
    await stub.fetch('https://beats-do/hintcache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, lang, prev, criteria, items }),
    })
  } catch {
    // 缓存失败不影响本次返回
  }
}

// ── 匿名聚合事件（按天计数，不存个人数据）──────────────────

function analyticsStub(env: Partial<ServerEnv>) {
  return stubFor(env.BEATS_CACHE, 'analytics')
}

export async function sendBeatEvents(
  env: Partial<ServerEnv>,
  day: string,
  events: Array<{ name: string; count?: number; ms?: number }>,
): Promise<boolean> {
  const stub = analyticsStub(env)
  if (!stub || !events.length) return false
  try {
    const res = await stub.fetch('https://beats-do/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ day, events }),
    })
    const data = await jsonOf<{ ok?: boolean }>(res)
    return Boolean(data?.ok)
  } catch {
    return false
  }
}

export async function readBeatStats(
  env: Partial<ServerEnv>,
  day: string,
): Promise<{
  rows: Array<{ name: string; count: number; ms_sum: number; ms_max: number }>
  reports: Array<{ player: string; count: number }>
}> {
  const empty = { rows: [], reports: [] }
  const stub = analyticsStub(env)
  if (!stub) return empty
  try {
    const url = new URL('https://beats-do/stats')
    url.searchParams.set('day', day)
    const data = await jsonOf<{
      ok?: boolean
      rows?: Array<{ name: string; count: number; ms_sum: number; ms_max: number }>
      reports?: Array<{ player: string; count: number }>
    }>(await stub.fetch(url.toString()))
    return data?.ok
      ? { rows: Array.isArray(data.rows) ? data.rows : [], reports: Array.isArray(data.reports) ? data.reports : [] }
      : empty
  } catch {
    return empty
  }
}

export async function sendBeatReport(env: Partial<ServerEnv>, player: string): Promise<boolean> {
  const stub = analyticsStub(env)
  if (!stub) return false
  try {
    const res = await stub.fetch('https://beats-do/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player }),
    })
    const data = await jsonOf<{ ok?: boolean }>(res)
    return Boolean(data?.ok)
  } catch {
    return false
  }
}

// ── 多人房间 ─────────────────────────────────────────────

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function normalizeRoomCode(raw: string | null | undefined): string | null {
  const code = (raw || '').trim().toUpperCase()
  return /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/.test(code) ? code : null
}

export function newRoomCode(): string {
  let out = ''
  const buf = new Uint8Array(4)
  crypto.getRandomValues(buf)
  for (const b of buf) out += ROOM_ALPHABET[b % ROOM_ALPHABET.length]
  return out
}

export function roomStub(env: Partial<ServerEnv>, code: string) {
  return stubFor(env.BEATS_ROOM, `room:${code}`)
}

/** 创建房间：最多尝试 6 个码，撞到已存在且已开局的房间就换一个 */
export async function createRoom(
  env: Partial<ServerEnv>,
  payload: Record<string, unknown>,
): Promise<{ code: string } | null> {
  if (!env.BEATS_ROOM) return null
  for (let i = 0; i < 6; i++) {
    const code = newRoomCode()
    const stub = roomStub(env, code)
    if (!stub) return null
    try {
      const res = await stub.fetch('https://beats-do/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, code }),
      })
      const data = await jsonOf<{ ok?: boolean; code?: string }>(res)
      if (data?.ok && data.code) return { code: data.code }
    } catch {
      // 换一个码重试
    }
  }
  return null
}
