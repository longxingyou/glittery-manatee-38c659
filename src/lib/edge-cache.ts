/**
 * 公开 GET API 的通用边缘缓存包装（Cloudflare Cache API）。
 *
 * 设计取自 101movies 的 API 中间件，但只保留对我们有用的部分：
 * - 归一化缓存键：查询参数排序 + 构建版本，部署后旧缓存自然失效；
 * - 自实现 SWR：过期先返回旧响应，后台单飞重验证；
 * - 单飞锁：同一 isolate 内并发 miss/stale 只回源一次；
 * - 不覆盖好缓存：降级/短缓存/私有响应绝不写回边缘；
 * - `X-Cache-Status` 诊断头（HIT / STALE / MISS / BYPASS）；
 * - `_r` 查询参数强制回源（排障用）。
 *
 * 仅用于无个人化、可公开缓存的 GET 接口；带登录态或 no-store 的接口不要接。
 */
import { runInBackground } from './server-env'

declare const __BUILD_ID__: string | undefined
const CACHE_VERSION = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev'

const edgeCache: Cache | null = (() => {
  try {
    return (caches as unknown as CacheStorage & { default: Cache }).default
  } catch {
    return null
  }
})()

const inflight = new Map<string, Promise<Response>>()
const revalidating = new Set<string>()
const CACHE_OP_TIMEOUT_MS = 2_500

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`edge-cache-timeout>${ms}ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

/** 查询参数排序 + 构建版本，避免参数顺序不同造成的缓存碎片。 */
function normalizeCacheKey(requestUrl: string, customPath?: string): string {
  const url = new URL(requestUrl)
  const params = Array.from(url.searchParams.entries())
    .filter(([key]) => key !== '_r')
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1))
  const search = new URLSearchParams()
  for (const [key, value] of params) search.append(key, value)
  search.set('__cv', CACHE_VERSION)
  const path = customPath || url.pathname
  const qs = search.toString()
  return `https://sg-edge.internal${path}${qs ? `?${qs}` : ''}`
}

function parseFreshSeconds(cacheControl: string): number {
  const sMax = cacheControl.match(/(?:^|,)\s*s-maxage=(\d+)/i)
  const max = cacheControl.match(/(?:^|,)\s*max-age=(\d+)/i)
  const n = Number(sMax?.[1] ?? max?.[1] ?? 0)
  return Number.isFinite(n) ? n : 0
}

function cloneWithStatus(res: Response, status: string): Response {
  const headers = new Headers(res.headers)
  headers.set('X-Cache-Status', status)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

/** 只缓存 200、非降级、非私有、且自身声明了足够新鲜期的响应。 */
function shouldStore(res: Response, minFreshSeconds: number): boolean {
  if (res.status !== 200) return false
  if (res.headers.get('X-DB-Degraded') === '1') return false
  const cc = res.headers.get('Cache-Control') || ''
  if (/no-store|private/i.test(cc)) return false
  return parseFreshSeconds(cc) >= minFreshSeconds
}

async function store(cacheKey: string, res: Response, ttlSeconds: number, swrSeconds: number): Promise<void> {
  if (!edgeCache) return
  try {
    const headers = new Headers(res.headers)
    headers.delete('X-Cache-Status')
    headers.set('X-SG-Cached-At', String(Date.now()))
    headers.set('X-SG-Fresh-Ttl', String(ttlSeconds))
    // 保留响应原本给浏览器的缓存策略，读缓存时原样还原；
    // 存储期用并入 SWR 的 max-age 让 Cache API 保留足够久。
    headers.set('X-SG-Client-CC', res.headers.get('Cache-Control') || '')
    headers.set('Cache-Control', `public, max-age=${ttlSeconds + swrSeconds}`)
    const toStore = new Response(res.body, { status: res.status, statusText: res.statusText, headers })
    await withTimeout(edgeCache.put(new Request(cacheKey), toStore), CACHE_OP_TIMEOUT_MS)
  } catch {
    /* 缓存写入失败不影响主响应 */
  }
}

function singleFlight(cacheKey: string, produce: () => Promise<Response>): Promise<Response> {
  const running = inflight.get(cacheKey)
  if (running) return running
  const task = (async () => {
    try {
      return await produce()
    } finally {
      inflight.delete(cacheKey)
    }
  })()
  inflight.set(cacheKey, task)
  return task
}

function revalidate(
  cacheKey: string,
  produce: () => Promise<Response>,
  ttlSeconds: number,
  swrSeconds: number,
  minFreshSeconds: number,
): Promise<void> {
  if (revalidating.has(cacheKey)) return Promise.resolve()
  revalidating.add(cacheKey)
  const task = (async () => {
    try {
      const fresh = await produce()
      if (shouldStore(fresh, minFreshSeconds)) await store(cacheKey, fresh.clone(), ttlSeconds, swrSeconds)
    } catch {
      /* 后台刷新失败时保留旧缓存 */
    } finally {
      revalidating.delete(cacheKey)
    }
  })()
  return task
}

export interface EdgeCacheOptions {
  /** 新鲜期（秒）。默认 300；低于 minFreshSeconds 的响应不会被写回。 */
  ttlSeconds?: number
  /** 过期后仍可返回旧值的窗口（秒）。默认 3600。 */
  swrSeconds?: number
  /** 响应自身 Cache-Control 的新鲜期低于该值时拒绝写回。默认 300。 */
  minFreshSeconds?: number
  /** 自定义键路径（默认 request.pathname）。 */
  key?: string
  produce: () => Promise<Response>
}

export async function withEdgeCache(request: Request, opts: EdgeCacheOptions): Promise<Response> {
  const ttlSeconds = opts.ttlSeconds ?? 300
  const swrSeconds = opts.swrSeconds ?? 3600
  const minFreshSeconds = opts.minFreshSeconds ?? 300
  const bypass = new URL(request.url).searchParams.has('_r')

  if (!edgeCache || request.method !== 'GET' || bypass) {
    return cloneWithStatus(await opts.produce(), 'BYPASS')
  }

  const cacheKey = normalizeCacheKey(request.url, opts.key)

  // 命中：新鲜直接返回；过期立即返回旧值并后台单飞刷新。
  try {
    const cached = await withTimeout(edgeCache.match(new Request(cacheKey)), CACHE_OP_TIMEOUT_MS)
    if (cached) {
      const cachedAt = Number(cached.headers.get('X-SG-Cached-At') || 0)
      const freshTtl = Number(cached.headers.get('X-SG-Fresh-Ttl') || 0)
      const stale = freshTtl > 0 && cachedAt > 0 && Date.now() - cachedAt > freshTtl * 1000
      const headers = new Headers(cached.headers)
      const clientCacheControl = headers.get('X-SG-Client-CC')
      if (clientCacheControl) headers.set('Cache-Control', clientCacheControl)
      headers.delete('X-SG-Cached-At')
      headers.delete('X-SG-Fresh-Ttl')
      headers.delete('X-SG-Client-CC')
      headers.set('X-Cache-Status', stale ? 'STALE' : 'HIT')
      if (stale) {
        runInBackground(revalidate(cacheKey, opts.produce, ttlSeconds, swrSeconds, minFreshSeconds))
      }
      return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers })
    }
  } catch {
    /* Cache API 不可用时按 miss 处理 */
  }

  // miss：并发请求共享同一次回源。
  const res = await singleFlight(cacheKey, opts.produce)
  if (shouldStore(res, minFreshSeconds)) {
    runInBackground(store(cacheKey, res.clone(), ttlSeconds, swrSeconds))
  }
  return cloneWithStatus(res, 'MISS')
}
