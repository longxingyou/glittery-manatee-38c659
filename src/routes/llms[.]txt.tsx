import { createFileRoute } from '@tanstack/react-router'
import { allPosts } from 'content-collections'

import { safeKvGet } from '@/lib/cache'
import { localizedOrigin } from '@/lib/locale'
import { PUBLIC_FEEDS, PUBLIC_SECTIONS } from '@/lib/public-sections'
import { getEnv, getPublicOrigin } from '@/lib/server-env'

type LlmsPost = {
  slug: string
  title: string
  summary?: string
  date?: string
  language?: string
  status?: string
}

/**
 * /llms.txt：面向 LLM / 抓取器的纯文本站点索引。
 *
 * 优先读 KV 里的 search:index:v1（静态 + 后台动态文章，发文后自动刷新），
 * 这样不会漏掉 DB 文章；KV 不可用时回退到构建期静态文章。
 * 整个过程不查 Neon，避免抓取器把免费数据库额度打满。
 */
async function loadPosts(): Promise<{ posts: LlmsPost[]; indexedAt: number | null }> {
  try {
    const raw = await safeKvGet(getEnv().SG_CACHE, 'search:index:v1', true)
    if (raw) {
      const parsed = JSON.parse(raw) as { at?: number; items?: LlmsPost[] }
      if (Array.isArray(parsed.items) && parsed.items.length > 0) {
        return {
          posts: parsed.items,
          indexedAt: typeof parsed.at === 'number' ? parsed.at : null,
        }
      }
    }
  } catch {
    /* KV 熔断/未配置时走静态兜底 */
  }
  return { posts: allPosts as LlmsPost[], indexedAt: null }
}

async function handleLlms(request: Request): Promise<Response> {
  const origin = getPublicOrigin(request)
  const base = origin || new URL(request.url).origin
  const url = (path: string) => `${base}${path}`
  const { posts: rawPosts, indexedAt } = await loadPosts()

  const seen = new Set<string>()
  const posts = rawPosts
    .filter((post) => post.status !== 'draft' && post.slug && post.title)
    .filter((post) => {
      const key = `${post.language || 'zh'}:${post.slug}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice()
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))

  const sectionLines = PUBLIC_SECTIONS
    .filter((section) => section.inLlms !== false)
    .map((section) => `- [${section.label}](${url(section.path)}): ${section.description}`)
  const feedLines = PUBLIC_FEEDS.map((feed) => `- [${feed.label}](${url(feed.path)}): ${feed.description}`)

  const lines = [
    '# Syntax Garden',
    '',
    '> 三语个人笔记站：中文（loong.me.uk）、English（en.loong.me.uk）、Русский（ru.loong.me.uk）。',
    ...(indexedAt
      ? ['', `Last indexed: ${new Date(indexedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC`]
      : []),
    '',
    '## Languages',
    `- Chinese: ${url('/')}`,
    `- English: ${localizedOrigin(base, 'en')}/`,
    `- Russian: ${localizedOrigin(base, 'ru')}/`,
    '',
    '## Sections',
    ...sectionLines,
    ...feedLines,
    '',
    '## Posts',
    ...posts.map((post) => {
      const lang = post.language === 'en' || post.language === 'ru' ? post.language : 'zh'
      const summary = (post.summary || '').replace(/\s+/g, ' ').trim()
      return `- [${post.title}](${localizedOrigin(base, lang)}/posts/${encodeURIComponent(post.slug)})${summary ? `: ${summary}` : ''}`
    }),
    '',
  ]

  return new Response(lines.join('\n'), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=600, s-maxage=3600, stale-while-revalidate=86400',
      'X-Robots-Tag': 'noindex',
    },
  })
}

export const Route = createFileRoute('/llms.txt')({
  server: {
    handlers: {
      GET: ({ request }) => handleLlms(request),
    },
  },
})
