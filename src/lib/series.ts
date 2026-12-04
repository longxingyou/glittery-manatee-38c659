import { seriesSlug, type PostData } from './utils'

export type SeriesGroup = {
  slug: string
  name: string
  description?: string | null
  posts: PostData[]
  latestDate: string
}

/** 与 db 层 PublicCollection 结构兼容；只取渲染需要的字段 */
export type CollectionLike = {
  slug: string
  name: string
  description?: string | null
  postSlugs: string[]
}

/** 后台显式合集 → 页面分组；按 collection.postSlugs 顺序映射文章 */
export function collectionsToGroups(collections: CollectionLike[], posts: PostData[]): SeriesGroup[] {
  const bySlug = new Map(posts.map((post) => [post.slug, post]))
  return collections
    .map((collection) => {
      const members = collection.postSlugs
        .map((slug) => bySlug.get(slug))
        .filter((post): post is PostData => !!post)
      return {
        slug: collection.slug,
        name: collection.name,
        description: collection.description || null,
        posts: members,
        latestDate: members.reduce((latest, post) => (post.date > latest ? post.date : latest), ''),
      }
    })
    .filter((group) => group.posts.length > 0)
    .sort((a, b) => b.latestDate.localeCompare(a.latestDate) || a.name.localeCompare(b.name))
}

/** 按显式 series 字段聚合；合集内按 seriesOrder 升序，其次日期升序 */
export function groupSeries(posts: PostData[]): SeriesGroup[] {
  const map = new Map<string, SeriesGroup>()
  for (const post of posts) {
    const slug = seriesSlug(post.series)
    if (!slug || !post.series) continue
    const existing = map.get(slug)
    if (existing) {
      existing.posts.push(post)
      if (post.date > existing.latestDate) existing.latestDate = post.date
    } else {
      map.set(slug, {
        slug,
        name: post.series,
        posts: [post],
        latestDate: post.date,
      })
    }
  }
  return [...map.values()]
    .map((group) => ({
      ...group,
      posts: group.posts.sort((a, b) => (
        (Number(a.seriesOrder) || 0) - (Number(b.seriesOrder) || 0)
        || a.date.localeCompare(b.date)
        || a.slug.localeCompare(b.slug)
      )),
    }))
    .sort((a, b) => b.latestDate.localeCompare(a.latestDate) || a.name.localeCompare(b.name))
}

/**
 * 用当前构建的静态文章覆盖缓存里的静态条目，并保留缓存中的 DB 文章。
 * 解决静态 frontmatter 改了 series 但 posts:published 还没过期的问题。
 */
export function mergeStaticPosts(cached: PostData[], staticPosts: PostData[]): PostData[] {
  const map = new Map(cached.filter((post) => post.source !== 'static').map((post) => [post.slug, post]))
  for (const post of staticPosts) map.set(post.slug, post)
  return [...map.values()].sort((a, b) => b.date.localeCompare(a.date))
}

export function findSeries(posts: PostData[], slug: string): SeriesGroup | null {
  let decoded = slug
  try {
    decoded = decodeURIComponent(slug)
  } catch {
    /* 保持原样 */
  }
  return groupSeries(posts).find((group) => group.slug === decoded) ?? null
}
