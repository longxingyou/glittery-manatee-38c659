import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { Highlight } from '@/components/search-highlight'
import { tFor, useCatName, useLang, useT } from '@/lib/i18n'
import { langFor } from '@/lib/seo'
import { searchPosts, type NormCache } from '@/lib/post-search'
import { foldPostsForLang, type PostData } from '@/lib/utils'

type SearchParams = { q?: string; category?: string }

const EMPTY_RESULTS = { hits: [], regexError: false } as const

export const Route = createFileRoute('/search')({
  validateSearch: (search: Record<string, unknown>): SearchParams => ({
    q: typeof search.q === 'string' ? search.q : undefined,
    category: typeof search.category === 'string' ? search.category : undefined,
  }),
  head: ({ matches }) => {
    const lang = langFor(matches)
    const title = tFor(lang, 'search.page.title')
    const description = tFor(lang, 'search.page.desc')
    return {
      meta: [
        { title },
        { name: 'description', content: description },
        { name: 'robots', content: 'noindex, nofollow' },
      ],
    }
  },
  component: SearchPage,
})

function SearchPage() {
  const t = useT()
  const lang = useLang()
  const catName = useCatName()
  const navigate = useNavigate()
  const { q = '', category = '' } = Route.useSearch()
  const [posts, setPosts] = useState<PostData[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const cacheRef = useRef<NormCache>(new Map())

  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const res = await fetch('/api/search-index', { credentials: 'same-origin', signal: AbortSignal.timeout(9_000) })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as { items?: PostData[] }
        if (!Array.isArray(data.items) || data.items.length === 0) throw new Error('empty')
        if (alive) setPosts(data.items)
      } catch {
        try {
          const res = await fetch('/search-index.json', { signal: AbortSignal.timeout(5_000) })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const data = (await res.json()) as { items?: PostData[] }
          if (alive) setPosts(Array.isArray(data.items) ? data.items : [])
        } catch (error) {
          if (alive) setLoadError(error instanceof Error ? error.message : 'load failed')
        }
      }
    }
    void load()
    return () => { alive = false }
  }, [])

  const visiblePosts = useMemo(() => (posts ? foldPostsForLang(posts, lang) : null), [posts, lang])

  const categoryOptions = useMemo(() => {
    if (!visiblePosts) return []
    const set = new Set<string>()
    for (const post of visiblePosts) for (const item of post.categories) set.add(item)
    return [...set].sort((a, b) => catName(a).localeCompare(catName(b)))
  }, [visiblePosts, catName])

  const results = useMemo(() => {
    if (!visiblePosts || !q.trim()) return EMPTY_RESULTS
    const pool = category
      ? visiblePosts.filter((post) => post.categories.includes(category))
      : visiblePosts
    return searchPosts(pool, q, 'text', { cache: cacheRef.current })
  }, [visiblePosts, q, category])

  const updateSearch = (next: SearchParams) => {
    void navigate({
      to: '/search',
      search: {
        q: next.q?.trim() ? next.q : undefined,
        category: next.category || undefined,
      },
      replace: true,
    })
  }

  return (
    <div className="page-view">
      <div className="tabs-row">
        <div className="editor-tab active"><span className="md-icon">⌕</span>search.md<span className="tab-dot" /></div>
      </div>
      <div className="article-scroll">
        <article className="article-page">
          <header className="article-header">
            <h1>{t('search.page.title')}</h1>
            <p className="article-meta"><Search size={14} />{t('search.page.desc')}</p>
          </header>

          <div className="search-page-controls">
            <input
              value={q}
              onChange={(event) => updateSearch({ q: event.target.value, category })}
              placeholder={t('search.page.ph')}
              aria-label={t('search.page.aria')}
              autoFocus
            />
            <select
              value={category}
              onChange={(event) => updateSearch({ q, category: event.target.value })}
              aria-label={t('search.page.category')}
            >
              <option value="">{t('search.page.all')}</option>
              {categoryOptions.map((item) => (
                <option key={item} value={item}>{catName(item)}</option>
              ))}
            </select>
          </div>

          {loadError ? <div className="banner error small">{loadError}</div> : null}
          {!posts ? (
            <p className="search-empty">{t('common.loading')}</p>
          ) : !q.trim() ? (
            <p className="search-empty">{t('search.page.desc')}</p>
          ) : results.hits.length === 0 ? (
            <p className="search-empty">{t('search.page.empty')}</p>
          ) : (
            <ul className="search-results search-page-results">
              {results.hits.map((hit) => (
                <li key={hit.post.slug}>
                  <Link to="/posts/$slug" params={{ slug: hit.post.slug }}>
                    <strong><Highlight text={hit.post.title} terms={hit.terms} /></strong>
                    <span className="search-hit-meta">
                      {hit.post.date}
                      <b className="search-hit-field">
                        {hit.field === 'title' ? t('search.field.title') : hit.field === 'summary' ? t('search.field.summary') : t('search.field.content')}
                      </b>
                      {hit.snippet && <em><Highlight text={hit.snippet} terms={hit.terms} /></em>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </article>
      </div>
    </div>
  )
}
