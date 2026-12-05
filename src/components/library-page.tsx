import * as React from 'react'
import { ArrowUpRight, BookOpen, FileText, GraduationCap, Play } from 'lucide-react'

import openLibraryData from '../../content/open-library.json'
import { useT } from '@/lib/i18n'
import { formatBytes } from '@/lib/utils'
import { PdfViewer } from '@/components/pdf-viewer'

// ──────────────────────────────────────────────
// 开放资料库（/library）：公开课程视频、PDF 电子书、课程网页与在线笔记。
// 视频与资料均直连 OSCA 静态直链，不经过 Worker 代理；
// 课程网页部署在 Cloudflare Pages（web.json 的 previewUrl）。
// 布局沿用课程中心的「左侧列表 / 右侧内容」。
// ──────────────────────────────────────────────

type OpenLibraryVideo = {
  num: string
  title: string
  size?: string
  url: string
  vtt?: string
  filename?: string
}

type OpenLibraryCourse = {
  id: string
  category?: string
  name: string
  short?: string
  videos: OpenLibraryVideo[]
}

const LIBRARY = openLibraryData as {
  stats: { courses: number; videos: number; materials: number; sizeLabel: string }
  courses: OpenLibraryCourse[]
}

type LibraryIndex = {
  totals: {
    pdfs: number
    pdfSizeLabel: string
    notebooks: number
    notebookSizeLabel: string
    webSites: number
    webPages: number
  }
  categories: { id: number; name: string; count: number; sizeLabel: string; file: string }[]
  notebookFile: string
  webFile: string
}

type LibraryFile = { t: string; p: string; s?: number; u: string }
type BookCollection = { name: string; files: LibraryFile[] }
type BooksPayload = { v: number; category: string; collections: BookCollection[] }
type NotebooksPayload = { v: number; files: LibraryFile[] }
type WebSite = {
  name: string
  dir: string
  category: string
  pages: number
  files: number
  sizeLabel: string
  entry: string
  previewUrl?: string
}
type WebPayload = { v: number; sites: WebSite[] }

type Reader = { kind: 'pdf' | 'site' | 'notebook'; title: string; url: string }
type Tab = 'videos' | 'books' | 'sites' | 'notebooks'
type SortMode = 'default' | 'title' | 'size'
type GlobalState = 'idle' | 'loading' | 'done' | 'partial'
type BookEntry = { file: LibraryFile; collection: string; category: string }

const MAX_RESULTS = 300
const PAGE_STEP = 300
const TABS: Tab[] = ['videos', 'books', 'sites', 'notebooks']
const PREFETCH_DELAY = 600

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as T
}

const subtitles = (n: number) => (n >= 10000 ? `${Math.round(n / 1000)}k` : String(n))

// 搜索归一化：兼容带组合符的拉丁字母与俄语 ё/е，空格分词后逐词 AND 匹配。
// 参考 Open Library / Anna's Archive 的检索体验：多词逐步收窄。
function fold(value: string) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ё/g, 'е')
}

function tokenize(value: string) {
  const folded = fold(value)
  return folded.split(/\s+/).filter(Boolean)
}

function matchesAll(text: string, tokens: string[]) {
  if (tokens.length === 0) return true
  const folded = fold(text)
  return tokens.every((token) => folded.includes(token))
}

function readInitialUrlState() {
  if (typeof window === 'undefined') return { tab: 'videos' as Tab, cat: '', q: '' }
  const params = new URLSearchParams(window.location.search)
  const rawTab = params.get('tab')
  const tab: Tab = TABS.includes(rawTab as Tab) ? (rawTab as Tab) : 'videos'
  return { tab, cat: params.get('cat') ?? '', q: params.get('q') ?? '' }
}

export function LibraryPage() {
  const t = useT()
  // URL 状态在挂载后读取（SSR 首屏与客户端保持一致，避免 hydration 错位）
  const urlReady = React.useRef(false)
  const [tab, setTab] = React.useState<Tab>('videos')

  // 视频
  const [query, setQuery] = React.useState('')
  const [courseId, setCourseId] = React.useState('')
  const [playing, setPlaying] = React.useState<{ course: OpenLibraryCourse; video: OpenLibraryVideo } | null>(null)

  // 目录（挂载后预取一次）
  const [index, setIndex] = React.useState<LibraryIndex | null>(null)
  const [indexError, setIndexError] = React.useState(false)
  const [retryKey, setRetryKey] = React.useState(0)

  // PDF 电子书
  const [bookCat, setBookCat] = React.useState('')
  const [bookQuery, setBookQuery] = React.useState('')
  const [bookData, setBookData] = React.useState<Record<string, BooksPayload>>({})
  const [bookLoading, setBookLoading] = React.useState(false)
  const [bookError, setBookError] = React.useState(false)
  const [bookLimit, setBookLimit] = React.useState(PAGE_STEP)
  const [sortMode, setSortMode] = React.useState<SortMode>('default')
  const [globalState, setGlobalState] = React.useState<GlobalState>('idle')
  const pendingRef = React.useRef(new Set<string>())
  const failedRef = React.useRef(new Set<string>())
  const bookDataRef = React.useRef(bookData)
  React.useEffect(() => { bookDataRef.current = bookData }, [bookData])
  // 数据加载不随 effect 清理而丢弃（StrictMode 双挂载下仍能落地），仅在真正卸载后停止 setState
  const mountedRef = React.useRef(true)
  React.useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  // 在线笔记 / 课程网页
  const [notebooks, setNotebooks] = React.useState<NotebooksPayload | null>(null)
  const [notebooksError, setNotebooksError] = React.useState(false)
  const [web, setWeb] = React.useState<WebPayload | null>(null)
  const [webError, setWebError] = React.useState(false)

  const [reader, setReader] = React.useState<Reader | null>(null)

  // 弹层焦点管理
  const videoDialogRef = React.useRef<HTMLDivElement>(null)
  const readerDialogRef = React.useRef<HTMLDivElement>(null)
  const lastFocusRef = React.useRef<HTMLElement | null>(null)
  const tabRefs = React.useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({})

  const courses = LIBRARY.courses
  const active = courses.find((c) => c.id === courseId) ?? courses[0]
  const qTokens = React.useMemo(() => tokenize(query), [query])
  const hasVideoQuery = qTokens.length > 0

  const results = React.useMemo(() => {
    if (!hasVideoQuery) return active ? active.videos.map((video) => ({ course: active, video })) : []
    const out: { course: OpenLibraryCourse; video: OpenLibraryVideo }[] = []
    for (const course of courses) {
      for (const video of course.videos) {
        if (matchesAll(`${video.num} ${video.title} ${course.name} ${course.short ?? ''}`, qTokens)) {
          out.push({ course, video })
        }
        if (out.length >= MAX_RESULTS) break
      }
      if (out.length >= MAX_RESULTS) break
    }
    return out
  }, [hasVideoQuery, qTokens, active, courses])

  const activeCat = index?.categories.find((c) => String(c.id) === bookCat) ?? index?.categories[0]
  const activePayload = activeCat ? bookData[String(activeCat.id)] : undefined
  const bqTokens = React.useMemo(() => tokenize(bookQuery), [bookQuery])
  const hasBookQuery = bqTokens.length > 0

  // 搜索时跨全部分类检索（分片并行加载），否则只展示当前分类。
  const books = React.useMemo(() => {
    const out: BookEntry[] = []
    if (hasBookQuery) {
      for (const cat of index?.categories ?? []) {
        const payload = bookData[String(cat.id)]
        if (!payload) continue
        for (const collection of payload.collections) {
          for (const file of collection.files) {
            if (!matchesAll(`${file.t} ${file.p} ${collection.name} ${cat.name}`, bqTokens)) continue
            out.push({ file, collection: collection.name, category: cat.name })
          }
        }
      }
    } else if (activePayload && activeCat) {
      for (const collection of activePayload.collections) {
        for (const file of collection.files) {
          out.push({ file, collection: collection.name, category: activeCat.name })
        }
      }
    }
    if (sortMode === 'title') {
      out.sort((a, b) => a.file.t.localeCompare(b.file.t, undefined, { numeric: true, sensitivity: 'base' }))
    } else if (sortMode === 'size') {
      out.sort((a, b) => (b.file.s ?? 0) - (a.file.s ?? 0))
    }
    return out
  }, [hasBookQuery, bqTokens, index, bookData, activePayload, activeCat, sortMode])

  const notebookResults = React.useMemo(() => {
    const files = notebooks?.files ?? []
    if (!hasBookQuery) return files
    return files.filter((f) => matchesAll(`${f.t} ${f.p}`, bqTokens))
  }, [notebooks, hasBookQuery, bqTokens])

  const siteResults = React.useMemo(() => {
    const sites = web?.sites ?? []
    if (!hasBookQuery) return sites
    return sites.filter((s) => matchesAll(`${s.name} ${s.category} ${s.dir}`, bqTokens))
  }, [web, hasBookQuery, bqTokens])

  // ── 目录：挂载后延迟预取（避免与首屏视频资源争带宽），切到其他 Tab 时立即加载 ──
  React.useEffect(() => {
    if (index || indexError) return
    const load = () => {
      fetchJson<LibraryIndex>('/library/index.json')
        .then((data) => { if (mountedRef.current) setIndex(data) })
        .catch(() => { if (mountedRef.current) setIndexError(true) })
    }
    const timer = tab === 'videos' ? window.setTimeout(load, PREFETCH_DELAY) : (load(), undefined)
    return () => { if (timer) window.clearTimeout(timer) }
  }, [tab, index, indexError, retryKey])

  // 切到非视频 Tab 时自动重试上次失败的目录请求
  React.useEffect(() => {
    if (tab !== 'videos' && indexError) setIndexError(false)
  }, [tab, indexError])

  // 非搜索态：按当前分类加载单个分片
  React.useEffect(() => {
    if (tab !== 'books' || !activeCat || hasBookQuery) return
    const key = String(activeCat.id)
    if (bookData[key] || pendingRef.current.has(key)) return
    setBookLoading(true)
    setBookError(false)
    pendingRef.current.add(key)
    fetchJson<BooksPayload>(`/library/${activeCat.file}`)
      .then((data) => {
        if (mountedRef.current) setBookData((prev) => ({ ...prev, [key]: data }))
      })
      .catch(() => { if (mountedRef.current) setBookError(true) })
      .finally(() => {
        pendingRef.current.delete(key)
        if (mountedRef.current) setBookLoading(false)
      })
  }, [tab, activeCat, hasBookQuery, retryKey])

  // 搜索态：并行补齐所有分类分片（失败的分类记入 failedRef，等待手动重试）。
  // 依赖里不放 bookData：成功回填不应中断其余在途请求。
  React.useEffect(() => {
    if (tab !== 'books' || !index || !hasBookQuery) {
      if (!hasBookQuery) { setGlobalState('idle'); failedRef.current.clear() }
      return
    }
    const loaded = bookDataRef.current
    const missing = index.categories.filter((cat) => {
      const key = String(cat.id)
      return !loaded[key] && !pendingRef.current.has(key) && !failedRef.current.has(key)
    })
    if (missing.length === 0) {
      setGlobalState((prev) => (prev === 'partial' ? prev : 'done'))
      return
    }
    setGlobalState('loading')
    for (const cat of missing) pendingRef.current.add(String(cat.id))
    void Promise.allSettled(
      missing.map(async (cat) => {
        const key = String(cat.id)
        try {
          const data = await fetchJson<BooksPayload>(`/library/${cat.file}`)
          if (mountedRef.current) setBookData((prev) => ({ ...prev, [key]: data }))
        } catch (error) {
          failedRef.current.add(key)
          throw error
        } finally {
          pendingRef.current.delete(key)
        }
      }),
    ).then((settled) => {
      if (!mountedRef.current) return
      setGlobalState(settled.some((r) => r.status === 'rejected') ? 'partial' : 'done')
    })
  }, [tab, index, hasBookQuery, retryKey])

  React.useEffect(() => {
    if (tab !== 'notebooks' || notebooks || notebooksError) return
    fetchJson<NotebooksPayload>('/library/notebooks.json')
      .then((data) => { if (mountedRef.current) setNotebooks(data) })
      .catch(() => { if (mountedRef.current) setNotebooksError(true) })
  }, [tab, notebooks, notebooksError, retryKey])

  React.useEffect(() => {
    if (tab !== 'sites' || web || webError) return
    fetchJson<WebPayload>('/library/web.json')
      .then((data) => { if (mountedRef.current) setWeb(data) })
      .catch(() => { if (mountedRef.current) setWebError(true) })
  }, [tab, web, webError, retryKey])

  // 分类/搜索/排序变化时重置分页
  React.useEffect(() => { setBookLimit(PAGE_STEP) }, [bookCat, bookQuery, sortMode])

  // URL 状态：挂载后读取 ?tab / ?cat / ?q，后续变更用 replaceState 写回（可分享、可后退）。
  // urlReady 延后一帧置位，确保首轮 setState 已提交、写回不会覆盖刚读到的参数。
  React.useEffect(() => {
    const { tab: urlTab, cat, q } = readInitialUrlState()
    if (urlTab !== 'videos') setTab(urlTab)
    if (cat) setBookCat(cat)
    if (q) {
      if (urlTab === 'videos') setQuery(q)
      else setBookQuery(q)
    }
    const id = window.requestAnimationFrame(() => { urlReady.current = true })
    return () => window.cancelAnimationFrame(id)
  }, [])

  React.useEffect(() => {
    if (!urlReady.current) return
    const params = new URLSearchParams()
    if (tab !== 'videos') params.set('tab', tab)
    if (tab === 'books' && bookCat) params.set('cat', bookCat)
    const keyword = (tab === 'videos' ? query : bookQuery).trim()
    if (keyword) params.set('q', keyword)
    const search = params.toString()
    const next = `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`
    window.history.replaceState(window.history.state, '', next)
  }, [tab, bookCat, query, bookQuery])

  // 弹层：锁滚动、Esc 关闭、Tab 焦点陷阱、关闭后焦点归还
  const closeOverlay = playing !== null || reader !== null
  React.useEffect(() => {
    if (!closeOverlay) return
    const root = playing ? videoDialogRef.current : readerDialogRef.current
    lastFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    root?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setPlaying(null); setReader(null); return }
      if (event.key !== 'Tab' || !root) return
      const focusable = Array.from(root.querySelectorAll<HTMLElement>(
        'a[href],button:not([disabled]),input,select,textarea,iframe,video[controls],[tabindex]:not([tabindex="-1"])',
      )).filter((el) => el.getClientRects().length > 0)
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
      lastFocusRef.current?.focus()
    }
  }, [closeOverlay, playing, reader])

  const tabCounts: Record<Tab, number | null> = {
    videos: LIBRARY.stats.videos,
    books: index?.totals.pdfs ?? null,
    sites: index?.totals.webSites ?? null,
    notebooks: index?.totals.notebooks ?? null,
  }

  const tabs: { id: Tab; key: string; icon: React.ReactNode }[] = [
    { id: 'videos', key: 'lib.tab.videos', icon: <Play size={13} /> },
    { id: 'books', key: 'lib.tab.books', icon: <BookOpen size={13} /> },
    { id: 'sites', key: 'lib.tab.sites', icon: <GraduationCap size={13} /> },
    { id: 'notebooks', key: 'lib.tab.notebooks', icon: <FileText size={13} /> },
  ]

  // Tab 列表支持左右方向键 / Home / End（WAI-ARIA tablist 惯例）
  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const current = tabs.findIndex((item) => item.id === tab)
    let next = -1
    if (event.key === 'ArrowRight') next = (current + 1) % tabs.length
    else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    if (next < 0) return
    event.preventDefault()
    const nextTab = tabs[next].id
    setTab(nextTab)
    tabRefs.current[nextTab]?.focus()
  }

  const booksLoading = !index || (hasBookQuery
    ? globalState === 'idle' || (globalState === 'loading' && books.length === 0)
    : bookLoading)
  // 搜索时也保留分组：结果上限 300 条，按「分类 · 合集」分组更能说明来源
  const showGroups = sortMode === 'default'
  const showBookCategory = !showGroups

  const retryFailedBooks = () => {
    failedRef.current.clear()
    setGlobalState('idle')
    setRetryKey((n) => n + 1)
  }

  const liveCount = tab === 'videos'
    ? results.length
    : tab === 'books'
      ? books.length
      : tab === 'sites'
        ? siteResults.length
        : notebookResults.length

  return (
    <div className="les-hub lib-page">
      <header className="les-hub-head">
        <h1>{t('lib.title')}</h1>
        <p>{t('lib.sub')}</p>
        <p className="lib-stats">
          {t('lib.stats', {
            courses: LIBRARY.stats.courses,
            videos: LIBRARY.stats.videos,
            size: LIBRARY.stats.sizeLabel,
          })}
          {index && (
            <>
              {' · '}
              {t('lib.stats.more', {
                pdfs: index.totals.pdfs,
                size: index.totals.pdfSizeLabel,
                sites: index.totals.webSites,
                notes: index.totals.notebooks,
              })}
            </>
          )}
        </p>
      </header>

      <div className="lib-tabs" role="tablist" aria-label={t('lib.title')}>
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`lib-tab-${item.id}`}
            aria-controls={`lib-panel-${item.id}`}
            aria-selected={tab === item.id}
            tabIndex={tab === item.id ? 0 : -1}
            ref={(el) => { tabRefs.current[item.id] = el }}
            className={`lib-tab${tab === item.id ? ' active' : ''}`}
            onClick={() => setTab(item.id)}
            onKeyDown={onTabKeyDown}
          >
            {item.icon}
            <span>{t(item.key)}</span>
            {tabCounts[item.id] != null && <em>{subtitles(tabCounts[item.id]!)}</em>}
          </button>
        ))}
      </div>

      <p className="sr-only" role="status" aria-live="polite">{t('lib.live.results', { n: liveCount })}</p>

      {tab !== 'videos' && indexError && !index && (
        <p className="lib-empty">
          {t('lib.books.fail')}{' '}
          <button type="button" className="lib-retry" onClick={() => setIndexError(false)}>{t('lib.retry')}</button>
        </p>
      )}

      {tab === 'videos' && (
        <div id="lib-panel-videos" role="tabpanel" aria-labelledby="lib-tab-videos">
          <div className="lib-toolbar">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('lib.search')}
              aria-label={t('lib.search')}
              autoComplete="off"
              spellCheck={false}
            />
            <select
              className="les-book-select lib-course-select"
              value={active?.id ?? ''}
              aria-label={t('lib.course')}
              onChange={(event) => {
                setCourseId(event.target.value)
                setQuery('')
              }}
            >
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.short ?? course.name} ({course.videos.length})
                </option>
              ))}
            </select>
          </div>

          <div className="les-hub-grid">
            <aside className="les-books">
              <nav className="les-book-list" aria-label={t('lib.course')}>
                {courses.map((course) => (
                  <button
                    key={course.id}
                    type="button"
                    className={`les-book-row lib-course-btn${!hasVideoQuery && course.id === active?.id ? ' active' : ''}`}
                    onClick={() => {
                      setCourseId(course.id)
                      setQuery('')
                    }}
                  >
                    <span className="les-book-row-title">{course.short ?? course.name}</span>
                    <span className="les-book-row-meta">{t('lib.videos', { n: course.videos.length })}</span>
                  </button>
                ))}
              </nav>
            </aside>

            <section className="lib-main">
              <div className="les-cat-head">
                <div className="les-cat-head-text">
                  <h2>{hasVideoQuery ? t('lib.results', { n: results.length }) : (active?.short ?? active?.name ?? '')}</h2>
                  {!hasVideoQuery && <p>{active?.name}</p>}
                </div>
              </div>

              {results.length === 0 ? (
                <p className="lib-empty">{t('lib.empty')}</p>
              ) : (
                <ul className="lib-videos">
                  {results.map(({ course, video }) => (
                    <li key={`${course.id}-${video.num}`}>
                      <button type="button" className="les-row lib-video-row" onClick={() => setPlaying({ course, video })}>
                        <span className="les-row-main">
                          <span className="les-row-title">{video.num}</span>
                          <span className="les-row-hint">
                            {video.title}
                            {hasVideoQuery ? ` · ${course.short ?? course.name}` : ''}
                          </span>
                        </span>
                        <span className="lib-video-size">{video.size ?? ''}</span>
                        <span className="les-row-chev">
                          <Play size={13} />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {hasVideoQuery && results.length >= MAX_RESULTS && <p className="lib-note">{t('lib.limit')}</p>}
            </section>
          </div>
        </div>
      )}

      {tab === 'books' && (
        <div id="lib-panel-books" role="tabpanel" aria-labelledby="lib-tab-books">
          <div className="lib-toolbar">
            <input
              value={bookQuery}
              onChange={(event) => setBookQuery(event.target.value)}
              placeholder={t('lib.books.search')}
              aria-label={t('lib.books.search')}
              autoComplete="off"
              spellCheck={false}
            />
            <select
              className="lib-sort-select"
              value={sortMode}
              aria-label={t('lib.sort')}
              onChange={(event) => setSortMode(event.target.value as SortMode)}
            >
              <option value="default">{t('lib.sort.default')}</option>
              <option value="title">{t('lib.sort.title')}</option>
              <option value="size">{t('lib.sort.size')}</option>
            </select>
            <select
              className="les-book-select lib-course-select"
              value={activeCat ? String(activeCat.id) : ''}
              aria-label={t('lib.books.category')}
              onChange={(event) => setBookCat(event.target.value)}
            >
              {(index?.categories ?? []).map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name} ({cat.count})
                </option>
              ))}
            </select>
          </div>

          <div className="les-hub-grid">
            <aside className="les-books">
              <nav className="les-book-list" aria-label={t('lib.books.category')}>
                {(index?.categories ?? []).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className={`les-book-row lib-course-btn${cat.id === activeCat?.id && !hasBookQuery ? ' active' : ''}`}
                    onClick={() => setBookCat(String(cat.id))}
                  >
                    <span className="les-book-row-title">{cat.name}</span>
                    <span className="les-book-row-meta">{t('lib.books.count', { n: cat.count })} · {cat.sizeLabel}</span>
                  </button>
                ))}
              </nav>
            </aside>

            <section className="lib-main">
              <div className="les-cat-head">
                <div className="les-cat-head-text">
                  <h2>{hasBookQuery ? t('lib.results.books', { n: books.length }) : (activeCat?.name ?? t('lib.tab.books'))}</h2>
                  {!hasBookQuery && activeCat && <p>{t('lib.books.count', { n: activeCat.count })} · {activeCat.sizeLabel}</p>}
                </div>
              </div>

              {booksLoading ? (
                <p className="lib-empty">{t('lib.books.loading')}</p>
              ) : !hasBookQuery && bookError ? (
                <p className="lib-empty">
                  {t('lib.books.fail')}{' '}
                  <button
                    type="button"
                    className="lib-retry"
                    onClick={() => { setBookError(false); setRetryKey((n) => n + 1) }}
                  >{t('lib.retry')}</button>
                </p>
              ) : books.length === 0 ? (
                <p className="lib-empty">{t('lib.books.empty')}</p>
              ) : (
                <>
                  <ul className="lib-videos">
                    {books.slice(0, bookLimit).map(({ file, collection, category }, i) => {
                      const prev = books[i - 1]
                      const newGroup = !prev || prev.collection !== collection || prev.category !== category
                      return (
                        <React.Fragment key={`${category}-${collection}-${file.p}`}>
                          {showGroups && newGroup && (
                            <li className="lib-book-group">
                              {hasBookQuery ? `${category} · ${collection}` : collection}
                            </li>
                          )}
                          <li>
                            <button
                              type="button"
                              className="les-row lib-video-row"
                              onClick={() => setReader({ kind: 'pdf', title: file.t, url: file.u })}
                            >
                              <span className="les-row-main">
                                <span className="les-row-title">{file.t}</span>
                                <span className="les-row-hint">
                                  {file.p}
                                  {showBookCategory ? ` · ${category}` : ''}
                                </span>
                              </span>
                              <span className="lib-video-size">{file.s ? formatBytes(file.s) : ''}</span>
                              <span className="les-row-chev">
                                <FileText size={13} />
                              </span>
                            </button>
                          </li>
                        </React.Fragment>
                      )
                    })}
                  </ul>
                  {books.length > bookLimit && (
                    <button type="button" className="lib-more" onClick={() => setBookLimit((n) => n + PAGE_STEP)}>
                      {t('lib.books.more', { n: books.length - bookLimit })}
                    </button>
                  )}
                </>
              )}

              {hasBookQuery && globalState !== 'done' && globalState !== 'idle' && (
                <p className="lib-note" role="status" aria-live="polite">
                  {globalState === 'loading' ? t('lib.search.global') : t('lib.search.partial')}
                  {globalState === 'partial' && (
                    <>
                      {' '}
                      <button type="button" className="lib-retry" onClick={retryFailedBooks}>{t('lib.retry')}</button>
                    </>
                  )}
                </p>
              )}
            </section>
          </div>
        </div>
      )}

      {tab === 'sites' && (
        <div id="lib-panel-sites" role="tabpanel" aria-labelledby="lib-tab-sites">
          <div className="lib-toolbar">
            <input
              value={bookQuery}
              onChange={(event) => setBookQuery(event.target.value)}
              placeholder={t('lib.sites.search')}
              aria-label={t('lib.sites.search')}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <section className="lib-main lib-flat">
            <div className="les-cat-head">
              <div className="les-cat-head-text">
                <h2>{t('lib.tab.sites')}</h2>
                <p>{t('lib.sites.sub', { n: web?.sites.length ?? 0, pages: index?.totals.webPages ?? 0 })}</p>
              </div>
            </div>
            {!index || (!web && !webError) ? (
              <p className="lib-empty">{t('lib.books.loading')}</p>
            ) : webError ? (
              <p className="lib-empty">
                {t('lib.books.fail')}{' '}
                <button type="button" className="lib-retry" onClick={() => setWebError(false)}>{t('lib.retry')}</button>
              </p>
            ) : siteResults.length === 0 ? (
              <p className="lib-empty">{t('lib.sites.empty')}</p>
            ) : (
              <ul className="lib-videos">
                {siteResults.map((site) => (
                  <li key={site.dir}>
                    <button
                      type="button"
                      className={`les-row lib-video-row${site.previewUrl ? '' : ' is-muted'}`}
                      onClick={() => {
                        if (site.previewUrl) setReader({ kind: 'site', title: site.name, url: site.previewUrl })
                      }}
                      disabled={!site.previewUrl}
                    >
                      <span className="les-row-main">
                        <span className="les-row-title">{site.name}</span>
                        <span className="les-row-hint">
                          {site.category}
                          {site.previewUrl ? '' : ` · ${t('lib.sites.pending')}`}
                        </span>
                      </span>
                      <span className="lib-video-size">
                        {t('lib.sites.pages', { n: site.pages })} · {site.sizeLabel}
                      </span>
                      <span className="les-row-chev">
                        <ArrowUpRight size={13} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {tab === 'notebooks' && (
        <div id="lib-panel-notebooks" role="tabpanel" aria-labelledby="lib-tab-notebooks">
          <div className="lib-toolbar">
            <input
              value={bookQuery}
              onChange={(event) => setBookQuery(event.target.value)}
              placeholder={t('lib.notebooks.search')}
              aria-label={t('lib.notebooks.search')}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <section className="lib-main lib-flat">
            <div className="les-cat-head">
              <div className="les-cat-head-text">
                <h2>{t('lib.tab.notebooks')}</h2>
                <p>{t('lib.notebooks.sub', { n: notebooks?.files.length ?? 0 })}</p>
              </div>
            </div>
            {!index || (!notebooks && !notebooksError) ? (
              <p className="lib-empty">{t('lib.books.loading')}</p>
            ) : notebooksError ? (
              <p className="lib-empty">
                {t('lib.books.fail')}{' '}
                <button type="button" className="lib-retry" onClick={() => setNotebooksError(false)}>{t('lib.retry')}</button>
              </p>
            ) : notebookResults.length === 0 ? (
              <p className="lib-empty">{t('lib.notebooks.empty')}</p>
            ) : (
              <ul className="lib-videos">
                {notebookResults.map((file) => (
                  <li key={file.p}>
                    <button
                      type="button"
                      className="les-row lib-video-row"
                      onClick={() => setReader({ kind: 'notebook', title: file.t, url: file.u })}
                    >
                      <span className="les-row-main">
                        <span className="les-row-title">{file.t}</span>
                        <span className="les-row-hint">{file.p}</span>
                      </span>
                      <span className="lib-video-size">{file.s ? formatBytes(file.s) : ''}</span>
                      <span className="les-row-chev">
                        <FileText size={13} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {playing && (
        <div className="lib-video-backdrop" onClick={() => setPlaying(null)} role="presentation">
          <div
            ref={videoDialogRef}
            className="lib-video-modal"
            role="dialog"
            aria-modal="true"
            aria-label={playing.video.title}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="lib-video-head">
              <span>
                {playing.course.short ?? playing.course.name} · {playing.video.num}
              </span>
              <button type="button" data-autofocus onClick={() => setPlaying(null)} aria-label={t('lib.close')}>
                ×
              </button>
            </div>
            <video
              key={playing.video.url}
              controls
              autoPlay
              playsInline
              preload="metadata"
              crossOrigin="anonymous"
              src={playing.video.url}
            >
              {playing.video.vtt && (
                <track kind="subtitles" src={playing.video.vtt} srcLang="en" label="English" />
              )}
            </video>
            <div className="lib-video-foot">
              <span>{playing.video.title}</span>
              <a href={playing.video.url} target="_blank" rel="noreferrer">
                {t('lib.direct')} <ArrowUpRight size={11} />
              </a>
            </div>
          </div>
        </div>
      )}

      {reader && (
        <div className="lib-video-backdrop" onClick={() => setReader(null)} role="presentation">
          <div
            ref={readerDialogRef}
            className={`lib-reader-modal${reader.kind === 'pdf' ? ' is-pdf' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-label={reader.title}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="lib-video-head">
              <span className="lib-reader-title">{reader.title}</span>
              <span className="lib-reader-actions">
                <a href={reader.url} target="_blank" rel="noreferrer" className="lib-reader-link">
                  {t('lib.reader.newtab')} <ArrowUpRight size={11} />
                </a>
                <button type="button" data-autofocus onClick={() => setReader(null)} aria-label={t('lib.reader.close')}>
                  ×
                </button>
              </span>
            </div>
            <div className="lib-reader-body">
              {reader.kind === 'pdf' ? (
                <PdfViewer url={reader.url} filename={reader.title} />
              ) : (
                <iframe
                  src={reader.url}
                  title={reader.title}
                  loading="lazy"
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
