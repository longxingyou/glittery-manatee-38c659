import { seriesSlug, type PostData } from './utils'

/**
 * 文章互链与轻量“知识关联”。
 *
 * 这里刻意不引入“预备知识/知识点”这类重字段：站点里大量文章是日常记录、
 * 工具说明和测试稿，强制维护知识树只会变成负担。改用最自然的作者行为——
 * 在正文里写 `/posts/xxx` 链接——自动推导：
 *   · 本文引用：当前文章链出去的已发布文章
 *   · 被引用：哪些文章链到了当前文章
 *   · 相关：分类重合度最高的文章
 *   · 上一篇/下一篇：同一主分类内按日期排序的相邻文章
 *
 * 全部是纯函数，构建期、SSR、客户端都能用。
 */

export type PostLinkRef = {
  slug: string
  title: string
  summary: string
  categories: string[]
  date: string
  updatedAt: string | null
}

export type PostSeriesInfo = {
  name: string
  slug: string
  /** 当前文章在合集内的序号（从 1 开始） */
  position: number
  total: number
}

/** 后台显式合集的导航上下文（成员已按 position 排序） */
export type CollectionNav = {
  name: string
  slug: string
  slugs: string[]
}

export type PostConnections = {
  outgoing: PostLinkRef[]
  backlinks: PostLinkRef[]
  related: PostLinkRef[]
  prev: PostLinkRef | null
  next: PostLinkRef | null
  /** 显式合集信息；未加入合集时为 null */
  series: PostSeriesInfo | null
  /** 合集/系列内的全部文章（按顺序），用于文章页分段进度条 */
  seriesParts: PostLinkRef[]
}

const EMPTY: PostConnections = {
  outgoing: [],
  backlinks: [],
  related: [],
  prev: null,
  next: null,
  series: null,
  seriesParts: [],
}

/** 站内文章链接：/posts/<slug>，允许带 #锚点 或 ?query */
const POST_LINK_RE = /\/posts\/([^\s)#?"'<>]+)/g

/** 从 Markdown / HTML 正文里提取站内文章 slug（去重、保持出现顺序） */
export function extractPostSlugs(content: string): string[] {
  if (!content || !content.includes('/posts/')) return []
  const out = new Set<string>()
  for (const match of content.matchAll(POST_LINK_RE)) {
    let slug = match[1] || ''
    // 去掉可能粘上的句末标点（例如正文里直接写 URL 后接中文句号）
    slug = slug.replace(/[.,;:!?，。；：！？]+$/, '')
    if (!slug) continue
    try {
      slug = decodeURIComponent(slug)
    } catch {
      /* 非法转义按原样使用 */
    }
    out.add(slug)
  }
  return [...out]
}

function linksOf(post: PostData): string[] {
  // 索引里已有 links 时直接复用；旧索引没有该字段时才扫描正文兜底
  return post.links ?? extractPostSlugs(post.content || '')
}

function toRef(post: PostData): PostLinkRef {
  return {
    slug: post.slug,
    title: post.title,
    summary: post.summary,
    categories: post.categories,
    date: post.date,
    updatedAt: post.updatedAt,
  }
}

function uniqueRefs(items: PostData[]): PostLinkRef[] {
  const seen = new Set<string>()
  const out: PostLinkRef[] = []
  for (const item of items) {
    if (seen.has(item.slug)) continue
    seen.add(item.slug)
    out.push(toRef(item))
  }
  return out
}

/**
 * 计算某篇文章的连接关系。
 * @param posts 全部已发布文章（需包含 content 或 links）
 * @param currentSlug 当前文章 slug
 */
export function buildConnections(
  posts: PostData[],
  currentSlug: string,
  collection?: CollectionNav | null,
): PostConnections {
  const current = posts.find((post) => post.slug === currentSlug)
  if (!current) return EMPTY

  const bySlug = new Map(posts.map((post) => [post.slug, post]))
  const outgoingSlugs = linksOf(current)

  const outgoing = uniqueRefs(
    outgoingSlugs
      .map((slug) => bySlug.get(slug))
      .filter((post): post is PostData => !!post && post.slug !== currentSlug),
  )

  const backlinks = uniqueRefs(
    posts.filter((post) => post.slug !== currentSlug && linksOf(post).includes(currentSlug)),
  )

  const currentCategories = new Set(current.categories)
  // 相关推荐不与“引用/被引用”重复，避免同一篇文章在三个分组里各出现一次
  const excluded = new Set<string>([currentSlug, ...outgoingSlugs, ...backlinks.map((item) => item.slug)])
  const related = posts
    .filter((post) => !excluded.has(post.slug))
    .map((post) => ({
      post,
      score: post.categories.reduce((sum, category) => sum + (currentCategories.has(category) ? 1 : 0), 0),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.post.date.localeCompare(a.post.date))
    .slice(0, 4)
    .map((entry) => entry.post)

  // 上下篇：后台显式合集优先（成员已按 position 排好序）；
  // 其次兼容旧的 post.series 字段；最后退回同一主分类。
  let pool: PostData[] | null = null
  let seriesInfo: PostSeriesInfo | null = null

  if (collection) {
    const ordered = collection.slugs
      .map((slug) => bySlug.get(slug))
      .filter((post): post is PostData => !!post)
    if (ordered.length > 0) {
      pool = ordered
      const position = ordered.findIndex((post) => post.slug === currentSlug)
      seriesInfo = {
        name: collection.name,
        slug: collection.slug,
        position: position >= 0 ? position + 1 : 1,
        total: ordered.length,
      }
    }
  }

  if (!pool) {
    const seriesName = (current.series || '').trim()
    const currentSeriesSlug = seriesSlug(seriesName)
    const seriesPosts = currentSeriesSlug
      ? posts.filter((post) => seriesSlug(post.series) === currentSeriesSlug)
      : []
    const usingSeries = !!currentSeriesSlug && seriesPosts.length > 0
    pool = (usingSeries
      ? seriesPosts
      : current.categories[0]
        ? posts.filter((post) => post.categories.includes(current.categories[0]))
        : posts
    )
      .slice()
      .sort((a, b) => (
        usingSeries
          ? (Number(a.seriesOrder) || 0) - (Number(b.seriesOrder) || 0)
            || a.date.localeCompare(b.date)
            || a.slug.localeCompare(b.slug)
          : a.date.localeCompare(b.date) || a.slug.localeCompare(b.slug)
      ))
    seriesInfo = currentSeriesSlug
      ? {
          name: seriesName,
          slug: currentSeriesSlug,
          position: 1,
          total: Math.max(pool.length, 1),
        }
      : null
  }

  const index = pool.findIndex((post) => post.slug === currentSlug)
  if (seriesInfo) {
    seriesInfo = { ...seriesInfo, position: index >= 0 ? index + 1 : 1, total: Math.max(pool.length, 1) }
  }
  const prev = index > 0 ? pool[index - 1] : null
  const next = index >= 0 && index < pool.length - 1 ? pool[index + 1] : null

  return {
    outgoing,
    backlinks,
    related: uniqueRefs(related),
    prev: prev ? toRef(prev) : null,
    next: next ? toRef(next) : null,
    series: seriesInfo,
    seriesParts: seriesInfo ? pool.map(toRef) : [],
  }
}
