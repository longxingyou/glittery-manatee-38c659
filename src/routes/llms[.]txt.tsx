import { createFileRoute } from '@tanstack/react-router'
import { allPosts } from 'content-collections'

import { localizedOrigin } from '@/lib/locale'
import { getPublicOrigin } from '@/lib/server-env'

/**
 * /llms.txt：面向 LLM / 抓取器的纯文本站点索引。
 *
 * 只读构建期静态文章，不查 Neon，避免抓取器把免费数据库额度打满；
 * 动态发布的文章仍可通过 /sitemap.xml 与 /rss.xml 发现。
 */
function handleLlms(request: Request): Response {
  const origin = getPublicOrigin(request)
  const base = origin || new URL(request.url).origin
  const url = (path: string) => `${base}${path}`
  const posts = (allPosts as Array<{
    slug: string
    title: string
    summary?: string
    date?: string
    language?: string
    status?: string
  }>)
    .filter((post) => post.status !== 'draft')
    .slice()
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))

  const lines = [
    '# Syntax Garden',
    '',
    '> 三语个人笔记站：中文（loong.me.uk）、English（en.loong.me.uk）、Русский（ru.loong.me.uk）。',
    '',
    '## Languages',
    `- Chinese: ${url('/')}`,
    `- English: ${localizedOrigin(base, 'en')}/`,
    `- Russian: ${localizedOrigin(base, 'ru')}/`,
    '',
    '## Sections',
    `- [Tools](${url('/tools')}): index of every public tool and topic page`,
    `- [Archive](${url('/archive')}): all posts in chronological order`,
    `- [Series](${url('/series')}): posts grouped by topic`,
    `- [Reading shelf](${url('/reading')}): browser-local bookmarks, history, and reading progress`,
    `- [Periodic table](${url('/periodic-table')}): 118 elements with electron configurations`,
    `- [Russian toolkit](${url('/russian')}): vocabulary cards, declension, and pronunciation`,
    `- [Course library](${url('/lessons')}): lesson notes organized by textbook`,
    `- [Chemical nomenclature](${url('/chem-nomenclature')}): IUPAC, Chinese, and Russian naming`,
    `- [Chemistry lab](${url('/chem-lab')}): interactive titration and reaction demos`,
    `- [RSS](${url('/rss.xml')}): syndication feeds in three languages`,
    `- [JSON Feed](${url('/feed.json')}): machine-readable feed for agents and readers`,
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
      'Cache-Control': 'public, max-age=3600, s-maxage=86400',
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
