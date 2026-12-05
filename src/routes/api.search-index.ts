import { createFileRoute } from '@tanstack/react-router'

import { safeKvGet } from '../lib/cache'
import { withEdgeCache } from '../lib/edge-cache'
import { getEnv, runInBackground } from '../lib/server-env'

/**
 * GET /api/search-index
 *
 * 站内搜索索引（只含已发布文章）。搜索面板只读这份数据，不再在每次搜索时
 * 调用 includeContent=true 的 Server Function 直查 Neon。
 * 索引由 cron / 发文后后台刷新写入 KV；这里返回边缘缓存友好的 JSON。
 *
 * 冷启动保护：Neon 不可达时最多等 6s，然后回退到构建期静态索引，
 * 避免搜索面板首个请求被数据库超时拖到 60s。
 */
const SEARCH_INDEX_KEY = 'search:index:v1'
const SEARCH_INDEX_TTL_MS = 6 * 60 * 60 * 1000
const BUILD_TIMEOUT_MS = 6_000
const STATIC_FALLBACK_TIMEOUT_MS = 3_000

function jsonResponse(items: unknown[], extraHeaders: Record<string, string> = {}): Response {
  return Response.json(
    { ok: true, items },
    {
      headers: {
        'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400, stale-if-error=86400',
        'X-Robots-Tag': 'noindex, nofollow',
        ...extraHeaders,
      },
    },
  )
}

async function readStaticIndex(request: Request): Promise<unknown[]> {
  try {
    const res = await fetch(new URL('/search-index.json', request.url), {
      signal: AbortSignal.timeout(STATIC_FALLBACK_TIMEOUT_MS),
    })
    if (!res.ok) return []
    const data = (await res.json()) as { items?: unknown[] }
    return Array.isArray(data.items) ? data.items : []
  } catch {
    return []
  }
}

export const Route = createFileRoute('/api/search-index')({
  server: {
    handlers: {
      // 边缘缓存包一层：搜索面板每次打开都会请求，同 colo 命中后不再读 KV。
      // 响应自身声明 s-maxage=300，满足写回门槛；降级/静态兜底响应不会被长期锁死。
      GET: async ({ request }) =>
        withEdgeCache(request, {
          ttlSeconds: 300,
          swrSeconds: 86_400,
          key: '/api/search-index',
          produce: async () => {
            const kv = getEnv().SG_CACHE
            const raw = await safeKvGet(kv, SEARCH_INDEX_KEY, true)
            if (raw) {
              try {
                const parsed = JSON.parse(raw) as { at?: number; items?: unknown[] }
                if (Array.isArray(parsed.items) && parsed.items.length > 0) {
                  const stale = Date.now() - (parsed.at || 0) >= SEARCH_INDEX_TTL_MS
                  if (stale) {
                    runInBackground(
                      import('../../db/index.js')
                        .then((m) => m.refreshSearchIndex(true))
                        .then(() => undefined)
                        .catch(() => undefined),
                    )
                  }
                  return jsonResponse(parsed.items, {
                    'X-Index': stale ? 'STALE' : 'HIT',
                    'X-Cache-Status': stale ? 'STALE' : 'HIT',
                  })
                }
              } catch { /* 损坏则重建 */ }
            }

            // 冷缓存：先用构建期静态索引立即响应（13 篇静态文章全文），
            // 同时后台构建含 DB 动态文章的完整索引写入 KV；下一次搜索即为全量。
            const staticItems = await readStaticIndex(request)
            if (staticItems.length > 0) {
              runInBackground(
                import('../../db/index.js')
                  .then((m) => m.refreshSearchIndex(true, BUILD_TIMEOUT_MS))
                  .then(() => undefined)
                  .catch(() => undefined),
              )
              return jsonResponse(staticItems, { 'X-Index': 'STATIC', 'X-Cache-Status': 'MISS-STATIC' })
            }

            // 连静态索引都缺失（异常构建）时才同步等一次，最多 7s
            const fresh = await Promise.race([
              import('../../db/index.js')
                .then((m) => m.refreshSearchIndex(true, BUILD_TIMEOUT_MS))
                .catch(() => [] as unknown[]),
              new Promise<unknown[]>((resolve) => setTimeout(() => resolve([]), BUILD_TIMEOUT_MS + 1_000)),
            ])
            return jsonResponse(fresh, {
              'X-Index': fresh.length ? 'MISS' : 'ERROR',
              'X-Cache-Status': fresh.length ? 'MISS' : 'ERROR',
            })
          },
        }),
    },
  },
})
