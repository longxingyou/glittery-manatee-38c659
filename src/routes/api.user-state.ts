import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

/**
 * 用户本地状态跨设备同步（阅读笔记 / CET 错题本等）。
 *
 * 设计原则（借鉴 101movies 的本地优先同步，但复用本站账号体系，不做 4 位码）：
 * - 客户端本地写入立即生效，随后按 updatedAt 合并上传；
 * - 服务端 last-write-wins，旧设备不会回滚新内容；
 * - 只允许白名单形状的 key 与有界大小，避免把接口当网盘。
 */
const KEY_RE = /^[a-z0-9][a-z0-9:._-]{0,63}$/i
const MAX_ITEMS = 20
const MAX_VALUE_BYTES = 256 * 1024

const ItemSchema = z.object({
  key: z.string().regex(KEY_RE),
  value: z.string().max(MAX_VALUE_BYTES),
  updatedAt: z.number().int().nonnegative().optional(),
})

const PushSchema = z.object({
  items: z.array(ItemSchema).max(MAX_ITEMS),
})

const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store, must-revalidate',
  'X-Robots-Tag': 'noindex, nofollow',
} as const

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: PRIVATE_HEADERS })
}

export const Route = createFileRoute('/api/user-state')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const db = await import('../../db/index.js')
          const me = await db.getCurrentUser()
          if (!me) return json({ ok: false, error: '请先登录。' }, 401)

          const url = new URL(request.url)
          const keys = (url.searchParams.get('keys') || '')
            .split(',')
            .map((key) => key.trim())
            .filter(Boolean)
          if (keys.length > MAX_ITEMS || keys.some((key) => !KEY_RE.test(key))) {
            return json({ ok: false, error: '非法的 key。' }, 400)
          }
          const since = Number(url.searchParams.get('since') || 0)
          const items = await db.listUserState(
            me.id,
            keys.length > 0 ? keys : undefined,
            Number.isFinite(since) && since > 0 ? since : 0,
          )
          return json({ ok: true, items })
        } catch {
          return json({ ok: false, error: '同步服务暂时不可用。' }, 503)
        }
      },

      POST: async ({ request }) => {
        try {
          const db = await import('../../db/index.js')
          const me = await db.getCurrentUser()
          if (!me) return json({ ok: false, error: '请先登录。' }, 401)

          let body: z.infer<typeof PushSchema>
          try {
            body = PushSchema.parse(await request.json())
          } catch {
            return json({ ok: false, error: '请求格式错误。' }, 400)
          }
          if (body.items.length === 0) return json({ ok: true, items: [] })

          const items = await db.upsertUserState(
            me.id,
            body.items.map((item) => ({
              key: item.key,
              value: item.value,
              updatedAt: item.updatedAt ?? Date.now(),
            })),
          )
          return json({ ok: true, items })
        } catch {
          return json({ ok: false, error: '同步服务暂时不可用。' }, 503)
        }
      },
    },
  },
})
