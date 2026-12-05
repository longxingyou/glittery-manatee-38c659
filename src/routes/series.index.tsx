import { createFileRoute, Link } from '@tanstack/react-router'
import { CalendarDays, Layers } from 'lucide-react'
import { useMemo } from 'react'
import { publicServerFns } from '@/components/public-fns'
import { useT } from '@/lib/i18n'
import { SeriesPalette } from '@/components/series-palette'
import { collectionsToGroups, groupSeries, mergeStaticPosts, type CollectionLike } from '@/lib/series'
import type { PostData } from '@/lib/utils'
import { pageHead } from '@/lib/seo'

export const Route = createFileRoute('/series/')({
  component: RouteComponent,
  loader: async () => {
    const [posts, staticPosts, collections] = await Promise.all([
      publicServerFns.publishedPostsFn(),
      publicServerFns.staticPostsFn(),
      publicServerFns.publicCollectionsFn(),
    ])
    return { posts: mergeStaticPosts(posts, staticPosts), collections }
  },
  head: ({ matches }) => pageHead(matches, '/series', 'meta.series.title', 'meta.series.desc'),
})

function RouteComponent() {
  const t = useT()
  const { posts, collections } = Route.useLoaderData() as {
    posts: PostData[]
    collections: CollectionLike[]
  }
  const groups = useMemo(() => {
    const explicit = collections.length > 0 ? collectionsToGroups(collections, posts) : []
    const explicitSlugs = new Set(collections.flatMap((item) => item.postSlugs))
    const legacy = groupSeries(posts)
      .filter((group) => !explicit.some((item) => item.slug === group.slug || item.name === group.name))
      .map((group) => ({ ...group, posts: group.posts.filter((post) => !explicitSlugs.has(post.slug)) }))
      .filter((group) => group.posts.length > 0)
    return [...explicit, ...legacy].sort((a, b) => b.latestDate.localeCompare(a.latestDate) || a.name.localeCompare(b.name))
  }, [posts, collections])

  return (
    <div className="page-view">
      <div className="tabs-row">
        <div className="editor-tab active"><span className="md-icon">M↓</span>series.md<span className="tab-dot" /></div>
      </div>
      <div className="article-scroll">
        <article className="article-page">
          <header className="article-header">
            <h1>{t('series.title')}</h1>
            <p className="article-meta"><Layers size={14} />{t('series.total', { n: groups.length })}</p>
          </header>

          {groups.length === 0 ? (
            <p className="reading-empty">{t('series.empty')}</p>
          ) : (
            <div className="series-grid">
              {groups.map((group) => (
                <Link key={group.slug} to="/series/$slug" params={{ slug: group.slug }} className="series-card">
                  <SeriesPalette name={group.name} className="series-card-palette" />
                  <div className="series-card-top">
                    <span className="file-kind">COLLECTION</span>
                    <span>{t('series.count', { n: group.posts.length })}</span>
                  </div>
                  <h2>{group.name}</h2>
                  <ul className="series-card-list">
                    {group.posts.slice(0, 3).map((post) => (
                      <li key={post.slug}>{post.title}</li>
                    ))}
                  </ul>
                  <div className="series-card-meta">
                    <CalendarDays size={13} />{group.latestDate}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </article>
      </div>
    </div>
  )
}
