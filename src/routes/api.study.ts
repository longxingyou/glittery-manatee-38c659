import { createFileRoute } from '@tanstack/react-router'

/**
 * GET /api/study
 *   ?list=1           → 文档目录
 *   ?slug=<slug>      → 渲染后的 HTML（复用站点 Markdown/KaTeX 渲染器）
 *   ?slug=<slug>&raw=1→ 原始 Markdown 下载
 *
 * 仅管理员可访问；学习资料不进入公开路由与 sitemap。
 */
const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store, must-revalidate',
  'X-Robots-Tag': 'noindex, nofollow',
} as const

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: PRIVATE_HEADERS })
}

export const Route = createFileRoute('/api/study')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const db = await import('../../db/index.js')
          await db.requireAdmin()
        } catch {
          return json({ ok: false, error: '需要管理员登录。' }, 401)
        }

        const url = new URL(request.url)

        // 后台学习资料下载/内嵌：经管理员鉴权后从 ASSETS 读取，避免 public/study 被直接访问
        const file = (url.searchParams.get('file') || '').trim().replace(/^\/+/, '')
        if (file) {
          const allowed = /\.(?:apkg|tsv|csv|json|html|py|opml|md|txt)$/i
          if (!file.startsWith('study/') || file.includes('..') || !allowed.test(file)) {
            return json({ ok: false, error: '非法的文件路径。' }, 400)
          }
          const { getEnv } = await import('../lib/server-env.js')
          const assets = getEnv().ASSETS
          if (!assets) return json({ ok: false, error: '静态资源不可用。' }, 503)
          const asset = await assets.fetch(new Request(new URL(`/${file}`, request.url)))
          if (!asset.ok) return json({ ok: false, error: '文件不存在。' }, 404)
          const headers = new Headers(PRIVATE_HEADERS)
          headers.set('Content-Type', asset.headers.get('content-type') || 'application/octet-stream')
          // 鉴权下载仍走私有缓存：牌组/TSV 等内容基本随发布不变，可缓存一天；
          // HTML 工具需要发布后及时看到新版，保持短缓存。
          const isHtmlTool = /\.html?$/i.test(file)
          headers.set('Cache-Control', isHtmlTool ? 'private, max-age=300' : 'private, max-age=86400')
          if (url.searchParams.get('download') === '1') {
            const name = file.split('/').pop() || 'download'
            headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
          }
          return new Response(asset.body, { headers })
        }

        const content = await import('../lib/study-content.js')
        if (url.searchParams.get('list') === '1') {
          return json({
            ok: true,
            docs: content.studyDocs.map(({ slug, order, title, group }) => ({ slug, order, title, group })),
          })
        }

        const slug = (url.searchParams.get('slug') || '').trim()
        if (!slug) return json({ ok: false, error: '缺少 slug。' }, 400)
        const doc = content.getStudyDoc(slug)
        if (!doc) return json({ ok: false, error: '文档不存在。' }, 404)

        if (url.searchParams.get('raw') === '1') {
          return new Response(doc.body, {
            headers: {
              ...PRIVATE_HEADERS,
              'Cache-Control': 'private, max-age=3600',
              'Content-Type': 'text/markdown; charset=utf-8',
              'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(doc.file)}`,
            },
          })
        }

        const markdown = await import('../lib/markdown.js')
        const body = doc.body.replace(/^#\s+.+(?:\r?\n)+/, '')
        const html = markdown.renderMarkdown(body)
        return json({ ok: true, slug: doc.slug, title: doc.title, group: doc.group, html })
      },
    },
  },
})
