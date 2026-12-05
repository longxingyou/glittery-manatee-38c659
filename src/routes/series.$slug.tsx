import { createFileRoute, Link } from '@tanstack/react-router'
import { ArrowLeft, Layers } from 'lucide-react'
import { useMemo } from 'react'
import { publicServerFns } from '@/components/public-fns'
import { useT, tFor } from '@/lib/i18n'
import { SeriesPalette } from '@/components/series-palette'
import { collectionsToGroups, findSeries, mergeStaticPosts, type CollectionLike } from '@/lib/series'
import { canonicalFor, langFor } from '@/lib/seo'
import type { PostData } from '@/lib/utils'

export const Route = createFileRoute('/series/$slug')({
  component: RouteComponent,
  loader: async ({ params }) => {
    const [posts, staticPosts, collections] = await Promise.all([
      publicServerFns.publishedPostsFn(),
      publicServerFns.staticPostsFn(),
      publicServerFns.publicCollectionsFn(),
    ])
    return { posts: mergeStaticPosts(posts, staticPosts), slug: params.slug, collections }
  },
  head: ({ loaderData, params, matches }) => {
    const group = loaderData
      ? collectionsToGroups(loaderData.collections, loaderData.posts).find((item) => item.slug === loaderData.slug)
        ?? findSeries(loaderData.posts, loaderData.slug)
      : null
    const lang = langFor(matches)
    const name = group?.name || tFor(lang, 'meta.series.fallback')
    const title = tFor(lang, 'meta.series.item.title', { name })
    const description = tFor(lang, 'meta.series.item.desc', { name })
    const canonical = canonicalFor(matches, `/series/${params.slug}`)
    return {
      meta: [
        { title },
        { name: 'description', content: description },
        { property: 'og:title', content: title },
        { property: 'og:description', content: description },
        { property: 'og:url', content: canonical },
        { name: 'twitter:title', content: title },
        { name: 'twitter:description', content: description },
      ],
      links: [{ rel: 'canonical', href: canonical }],
    }
  },
})

function RouteComponent() {
  const t = useT()
  const { posts, slug, collections } = Route.useLoaderData() as {
    posts: PostData[]
    slug: string
    collections: CollectionLike[]
  }
  const group = useMemo(() => (
    collectionsToGroups(collections, posts).find((item) => item.slug === slug)
    ?? findSeries(posts, slug)
  ), [posts, slug, collections])

  return (
    <div className="page-view">
      <div className="tabs-row">
        <div className="editor-tab active"><span className="md-icon">M↓</span>{group ? `${group.slug}.series` : 'series.md'}<span className="tab-dot" /></div>
      </div>
      <div className="article-scroll">
        <article className="article-page">
          <Link to="/series" className="back-link"><ArrowLeft size={15} />{t('series.back')}</Link>
          <header className="article-header">
            <h1>{group?.name ?? t('series.title')}</h1>
            {group && <SeriesPalette name={group.name} className="series-detail-palette" />}
            {group && (
              <p className="article-meta">
                <Layers size={14} />{t('series.count', { n: group.posts.length })}
              </p>
            )}
          </header>

          {!group ? (
            <p className="reading-empty">{t('series.empty')}</p>
          ) : (
            <ol className="series-list">
              {group.posts.map((post, index) => (
                <li key={post.slug}>
                  <Link to="/posts/$slug" params={{ slug: post.slug }} className="series-list-item">
                    <span className="series-list-index">{String(index + 1).padStart(2, '0')}</span>
                    <span className="series-list-body">
                      <strong>{post.title}</strong>
                      {post.summary && <small>{post.summary}</small>}
                    </span>
                    <span className="series-list-date">{post.date}</span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </article>
      </div>
    </div>
  )
}
