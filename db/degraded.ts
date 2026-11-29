/**
 * Neon 降级库客户端（Level 2）。
 *
 * 背景：Neon 免费计算额度耗尽时，所有 SQL 都会失败。前台已由 KV 快照兜底，
 * 但管理员无法发文/改设置。这里把 VPS 网关（deploy/botapi-gateway）上的
 * JSON 文档存储当作降级数据库：
 *   - 后台在降级模式下读写同一组文档（posts / categories / settings / comments）；
 *   - 恢复后可手动「回灌到 Neon」；
 *   - 模式开关存 KV：auto（自动熔断）/ degraded（强制降级）/ neon（强制 Neon）。
 *
 * 该模块不导入 db/index.ts，避免循环依赖。
 */
import { getEnv, runInBackground } from '../src/lib/server-env.js'
import { safeKvGet, safeKvPut } from '../src/lib/cache.js'

export type DegradedMode = 'auto' | 'degraded' | 'neon'

const MODE_KEY = 'db:mode:v1'
const NEON_DOWN_KEY = 'db:neon-down:v1'
const NEON_DOWN_TTL = 10 * 60
const MODE_MEM_TTL = 15_000

let modeCache: { at: number; forced: DegradedMode; down: boolean } | null = null

/** 与 db/index.ts 的 isDbUnavailableError 保持同一判定口径（避免循环导入） */
export function isNeonUnavailableError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e ?? '')
  return /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|socket hang up|connection (terminated|closed|refused)|Failed query|NeonDbError|too many (connections|requests)|quota|exceeded|数据库|超时/i.test(
    msg,
  )
}

function degradedBase(): string {
  return (getEnv().DEGRADED_DB_URL || '').trim().replace(/\/+$/, '')
}

function degradedSecret(): string {
  return getEnv().DEGRADED_DB_SECRET || ''
}

export function degradedConfigured(): boolean {
  return !!(degradedBase() && degradedSecret())
}

async function readModeState(): Promise<{ forced: DegradedMode; down: boolean }> {
  if (modeCache && Date.now() - modeCache.at < MODE_MEM_TTL) {
    return { forced: modeCache.forced, down: modeCache.down }
  }
  const kv = getEnv().SG_CACHE
  const [rawMode, rawDown] = await Promise.all([
    safeKvGet(kv, MODE_KEY, true),
    safeKvGet(kv, NEON_DOWN_KEY, true),
  ])
  const forced: DegradedMode = rawMode === 'degraded' || rawMode === 'neon' ? rawMode : 'auto'
  const down = rawDown === '1'
  modeCache = { at: Date.now(), forced, down }
  return { forced, down }
}

export async function getForcedMode(): Promise<DegradedMode> {
  return (await readModeState()).forced
}

export async function setForcedMode(mode: DegradedMode): Promise<void> {
  modeCache = null
  await safeKvPut(getEnv().SG_CACHE, MODE_KEY, mode, 365 * 24 * 60 * 60)
}

/** 当前是否应直接走降级库（强制降级，或自动模式且 Neon 已被标记不可用） */
export async function isDegradedActive(): Promise<boolean> {
  if (!degradedConfigured()) return false
  const { forced, down } = await readModeState()
  if (forced === 'degraded') return true
  if (forced === 'neon') return false
  return down
}

export async function markNeonDown(): Promise<void> {
  modeCache = null
  await safeKvPut(getEnv().SG_CACHE, NEON_DOWN_KEY, '1', NEON_DOWN_TTL)
}

export async function clearNeonDown(): Promise<void> {
  modeCache = null
  await safeKvPut(getEnv().SG_CACHE, NEON_DOWN_KEY, '0', NEON_DOWN_TTL)
}

async function request(method: 'GET' | 'PUT', path: string, body?: string): Promise<Response> {
  const res = await fetch(`${degradedBase()}${path}`, {
    method,
    headers: {
      'x-sg-degraded': degradedSecret(),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body,
    signal: AbortSignal.timeout(12_000),
  })
  return res
}

// 短 TTL 进程缓存：降级期页面反复读文章列表/设置时避免每次都走 VPS 隧道
const GET_CACHE_TTL = 15_000
const getCache = new Map<string, { at: number; value: unknown }>()

export async function degradedGet<T>(ns: string, fallback: T): Promise<T> {
  if (!degradedConfigured()) return fallback
  const hit = getCache.get(ns)
  if (hit && Date.now() - hit.at < GET_CACHE_TTL) return hit.value as T
  try {
    const res = await request('GET', `/degraded/get?ns=${encodeURIComponent(ns)}`)
    if (res.status === 404) {
      getCache.set(ns, { at: Date.now(), value: fallback })
      return fallback
    }
    if (!res.ok) return fallback
    const value = (await res.json()) as T
    getCache.set(ns, { at: Date.now(), value })
    return value
  } catch {
    return fallback
  }
}

export async function degradedPut(ns: string, value: unknown): Promise<boolean> {
  if (!degradedConfigured()) return false
  try {
    const res = await request('PUT', `/degraded/put?ns=${encodeURIComponent(ns)}`, JSON.stringify(value))
    if (res.ok) getCache.set(ns, { at: Date.now(), value })
    return res.ok
  } catch {
    return false
  }
}

export async function degradedHealth(): Promise<boolean> {
  if (!degradedConfigured()) return false
  try {
    const res = await request('GET', '/degraded/healthz')
    return res.ok
  } catch {
    return false
  }
}

/** 读路径：Neon 优先；不可达时自动切降级库（并记熔断标记，后续请求直接走降级） */
export async function withDegradedRead<T>(neon: () => Promise<T>, degraded: () => Promise<T>): Promise<T> {
  if (await isDegradedActive()) return degraded()
  try {
    const value = await neon()
    runInBackground(clearNeonDown())
    return value
  } catch (e) {
    if (!degradedConfigured() || !isNeonUnavailableError(e)) throw e
    runInBackground(markNeonDown())
    return degraded()
  }
}

/** 写路径：Neon 优先；不可达时写入降级库并记熔断标记 */
export async function withDegradedWrite<T>(neon: () => Promise<T>, degraded: () => Promise<T>): Promise<T> {
  if (await isDegradedActive()) return degraded()
  try {
    const value = await neon()
    runInBackground(clearNeonDown())
    return value
  } catch (e) {
    if (!degradedConfigured() || !isNeonUnavailableError(e)) throw e
    runInBackground(markNeonDown())
    return degraded()
  }
}
