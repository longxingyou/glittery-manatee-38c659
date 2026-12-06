import * as React from 'react'
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Folder,
  GraduationCap,
  Globe2,
  Play,
} from 'lucide-react'

import { useT } from '@/lib/i18n'
import { formatBytes } from '@/lib/utils'
import { PdfViewer } from '@/components/pdf-viewer'
import { LibraryVideoPlayer } from '@/components/video-player'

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
  meta?: string
  videoCount: number
  file: string
}

type VideoManifest = {
  generatedAt: string
  stats: { courses: number; videos: number; materials: number; sizeLabel: string }
  courses: OpenLibraryCourse[]
}

type VideoCourseFile = { id: string; videos: OpenLibraryVideo[] }

type LibraryIndex = {
  generatedAt?: string
  totals: {
    pdfs: number
    pdfSizeLabel: string
    notebooks: number
    notebookSizeLabel: string
    webSites: number
    webPages: number
  }
  categories: { id: number; name: string; count: number; sizeLabel: string; file: string }[]
  folders?: LibraryFolder[]
  notebookFile: string
  webFile: string
}

type LibraryFolder = {
  id: number
  name: string
  count: number
  size: number
  sizeLabel: string
  file: string
  pdfs?: number
  notebooks?: number
  sites?: number
}

type LibraryFile = { t: string; p: string; s?: number; u: string }
type MaterialKind = 'pdf' | 'notebook' | 'site'
type DirFile = LibraryFile & { k?: 'pdf' | 'notebook'; m?: number }
type FolderSite = { name: string; pages: number; sizeLabel?: string; previewUrl?: string }
// 目录节点：n 名称 / c 子树资料数 / s 子树字节 / f 本层文件数 / i 分片 id / d 子目录
type FolderNode = { n: string; c: number; s: number; f: number; i: number; d?: FolderNode[]; site?: FolderSite }
type FolderTree = { v: number; category: string; base: string; count: number; size: number; root: FolderNode }
type DirPayload = { v: number; path: string; files: DirFile[] }
type BookCollection = { name: string; files: LibraryFile[] }
type BooksPayload = { v: number; category: string; collections: BookCollection[] }
type NotebooksPayload = { v: number; files: LibraryFile[] }
type WebSite = {
  name: string
  dir: string
  category: string
  pages: number
  files: number
  size?: number
  sizeLabel: string
  entry: string
  previewUrl?: string
}
type WebPayload = { v: number; sites: WebSite[] }

type Reader = { kind: 'pdf' | 'site' | 'notebook'; title: string; url: string; size?: number }
type Tab = 'videos' | 'books' | 'sites'
type SortMode = 'default' | 'title' | 'size'
type GlobalState = 'idle' | 'loading' | 'done' | 'partial'
type BookEntry = { file: DirFile; collection: string; category: string; kind: MaterialKind }

const MAX_RESULTS = 300
const PAGE_STEP = 300
const FOLDER_PAGE = 200
// 目录结构版本：带查询串避免浏览器继续用旧的 index.json（旧版没有 folders）
const LIB_VERSION = 2
const TABS: Tab[] = ['videos', 'books', 'sites']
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
  // 旧链接 ?tab=notebooks 已并入电子书目录
  const rawTab = params.get('tab') === 'notebooks' ? 'books' : params.get('tab')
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
  // 由「下一集 / 自动连播」触发时，新一集自动开始播放
  const [autoPlayNext, setAutoPlayNext] = React.useState(false)

  // 目录（挂载后预取一次）
  const [index, setIndex] = React.useState<LibraryIndex | null>(null)
  const [indexError, setIndexError] = React.useState(false)
  const [retryKey, setRetryKey] = React.useState(0)

  // 资料浏览（PDF + notebook + 课程站按文件夹合并）
  const [bookCat, setBookCat] = React.useState('')
  const [bookQuery, setBookQuery] = React.useState('')
  // 搜索范围与排序是两个独立控件：范围控制「全库 / 当前分类」，排序控制课程顺序/文件名/大小
  const [bookScope, setBookScope] = React.useState<'all' | 'current'>('all')
  const [bookData, setBookData] = React.useState<Record<string, BooksPayload>>({})
  const [bookLimit, setBookLimit] = React.useState(PAGE_STEP)
  const [sortMode, setSortMode] = React.useState<SortMode>('default')
  const [globalState, setGlobalState] = React.useState<GlobalState>('idle')
  const [folderPath, setFolderPath] = React.useState<string[]>([])
  const [trees, setTrees] = React.useState<Record<number, FolderTree>>({})
  const [treeLoading, setTreeLoading] = React.useState(false)
  const [treeError, setTreeError] = React.useState(false)
  const [dirData, setDirData] = React.useState<Record<string, DirPayload>>({})
  const [dirError, setDirError] = React.useState(false)
  const [dirLimit, setDirLimit] = React.useState(FOLDER_PAGE)
  const [copied, setCopied] = React.useState(false)
  const pendingRef = React.useRef(new Set<string>())
  const failedRef = React.useRef(new Set<string>())
  const treePendingRef = React.useRef(new Set<number>())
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

  // 课程视频按课程分片加载：清单 + 当前课程，避免首屏下载整份 470 KB 视频数据
  const [videoManifest, setVideoManifest] = React.useState<VideoManifest | null>(null)
  const [videoManifestError, setVideoManifestError] = React.useState(false)
  const [videoCourses, setVideoCourses] = React.useState<Record<string, OpenLibraryVideo[]>>({})
  const videoPendingRef = React.useRef(new Set<string>())

  // 当前播放视频的下一集（按课程内原始顺序）
  const nextVideo = React.useMemo(() => {
    if (!playing) return null
    const list = videoCourses[playing.course.id] ?? []
    const index = list.findIndex((item) => item.url === playing.video.url || item.num === playing.video.num)
    return index >= 0 ? (list[index + 1] ?? null) : null
  }, [playing, videoCourses])

  const [reader, setReader] = React.useState<Reader | null>(null)

  // 弹层焦点管理
  const videoDialogRef = React.useRef<HTMLDivElement>(null)
  const readerDialogRef = React.useRef<HTMLDivElement>(null)
  const lastFocusRef = React.useRef<HTMLElement | null>(null)
  const tabRefs = React.useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({})

  const courses = videoManifest?.courses ?? []
  const active = courses.find((c) => c.id === courseId) ?? courses[0]
  const activeVideos = active ? videoCourses[active.id] : undefined
  const qTokens = React.useMemo(() => tokenize(query), [query])
  const hasVideoQuery = qTokens.length > 0
  const videoSearchLoading = hasVideoQuery
    && Boolean(videoManifest)
    && courses.some((course) => !videoCourses[course.id])

  const results = React.useMemo(() => {
    if (!hasVideoQuery) {
      return active ? (activeVideos ?? []).map((video) => ({ course: active, video })) : []
    }
    const out: { course: OpenLibraryCourse; video: OpenLibraryVideo }[] = []
    for (const course of courses) {
      for (const video of videoCourses[course.id] ?? []) {
        if (matchesAll(`${video.num} ${video.title} ${course.name} ${course.short ?? ''}`, qTokens)) {
          out.push({ course, video })
        }
        if (out.length >= MAX_RESULTS) break
      }
      if (out.length >= MAX_RESULTS) break
    }
    return out
  }, [hasVideoQuery, qTokens, active, activeVideos, courses, videoCourses])

  const folders = index?.folders
  // 目录数据版本：每次重建 catalog 的 generatedAt 都不同，用它给分片加查询串，
  // 避免 Cloudflare 边缘继续返回上一次发布的分片（最长 1 小时）。
  const dataVersion = index?.generatedAt ?? String(LIB_VERSION)
  // 默认落在第一个有资料的分类（00_英语词表仓只有课程站，不作为默认）
  const activeFolder = folders?.find((folder) => String(folder.id) === bookCat)
    ?? folders?.find((folder) => folder.count > 0)
    ?? folders?.[0]
  const bqTokens = React.useMemo(() => tokenize(bookQuery), [bookQuery])
  const hasBookQuery = bqTokens.length > 0

  // 当前目录：用路径名逐层下钻；树更新后路径失效会自动回退到最近一层
  const tree = activeFolder ? trees[activeFolder.id] : undefined
  const currentFolder = React.useMemo(() => {
    if (!tree) return null
    let node = tree.root
    for (const name of folderPath) {
      const next = node.d?.find((child) => child.n === name)
      if (!next) break
      node = next
    }
    return node
  }, [tree, folderPath])
  const dirKey = activeFolder && currentFolder ? `${activeFolder.id}:${currentFolder.i}` : ''
  const dirPayload = dirKey ? dirData[dirKey] : undefined

  // 搜索：PDF 走完整分片，notebook / 课程站走各自的轻量清单（仅搜索时加载）。
  const books = React.useMemo(() => {
    if (!hasBookQuery) return []
    const out: BookEntry[] = []
    // 当前分类与 activeFolder 取法一致：URL/选择器指定优先，否则第一个有资料的分类
    const currentFolders = index?.folders ?? []
    const scoped = bookScope === 'current'
      ? (currentFolders.find((folder) => String(folder.id) === bookCat)?.name
        ?? currentFolders.find((folder) => folder.count > 0)?.name
        ?? currentFolders[0]?.name
        ?? null)
      : null
    for (const cat of index?.categories ?? []) {
      if (scoped && cat.name !== scoped) continue
      const payload = bookData[String(cat.id)]
      if (!payload) continue
      for (const collection of payload.collections) {
        for (const file of collection.files) {
          if (!matchesAll(`${file.t} ${file.p} ${collection.name} ${cat.name}`, bqTokens)) continue
          out.push({ file: { ...file, k: 'pdf' as const }, collection: collection.name, category: cat.name, kind: 'pdf' })
        }
      }
    }
    for (const file of notebooks?.files ?? []) {
      const parts = file.p.split('/')
      const category = parts[0] ?? ''
      if (scoped && category !== scoped) continue
      const collection = parts[1] ?? ''
      if (!matchesAll(`${file.t} ${file.p} ${collection} ${category}`, bqTokens)) continue
      out.push({ file: { ...file, k: 'notebook' as const }, collection, category, kind: 'notebook' })
    }
    for (const site of web?.sites ?? []) {
      if (scoped && site.category !== scoped) continue
      const parts = site.dir.split('/')
      const collection = parts[1] ?? ''
      if (!matchesAll(`${site.name} ${site.category} ${site.dir}`, bqTokens)) continue
      out.push({
        file: { t: site.name, p: site.dir, s: site.size, u: site.previewUrl ?? '' },
        collection,
        category: site.category,
        kind: 'site',
      })
    }
    if (sortMode === 'title') {
      out.sort((a, b) => a.file.t.localeCompare(b.file.t, undefined, { numeric: true, sensitivity: 'base' }))
    } else if (sortMode === 'size') {
      out.sort((a, b) => (b.file.s ?? 0) - (a.file.s ?? 0))
    }
    return out
  }, [hasBookQuery, bqTokens, index, bookData, notebooks, web, sortMode, bookScope, bookCat])

  // 目录内文件：默认按生成器排好的标题序（与文件管理器一致）
  const folderFiles = React.useMemo(() => {
    const files = dirPayload?.files ?? []
    if (sortMode === 'title') {
      return [...files].sort((a, b) => a.t.localeCompare(b.t, undefined, { numeric: true, sensitivity: 'base' }))
    }
    if (sortMode === 'size') return [...files].sort((a, b) => (b.s ?? 0) - (a.s ?? 0))
    return files
  }, [dirPayload, sortMode])

  const siteResults = React.useMemo(() => {
    const sites = web?.sites ?? []
    if (!hasBookQuery) return sites
    return sites.filter((s) => matchesAll(`${s.name} ${s.category} ${s.dir}`, bqTokens))
  }, [web, hasBookQuery, bqTokens])

  // ── 视频：先取课程清单，再按需取当前课程 / 搜索时补齐所有课程 ──
  React.useEffect(() => {
    let alive = true
    fetchJson<VideoManifest>(`/library/videos/index.json?t=${Date.now()}`)
      .then((data) => { if (alive && mountedRef.current) setVideoManifest(data) })
      .catch(() => { if (alive && mountedRef.current) setVideoManifestError(true) })
    return () => { alive = false }
  }, [retryKey])

  const loadVideoCourse = React.useCallback((course: OpenLibraryCourse) => {
    if (!videoManifest || videoCourses[course.id] || videoPendingRef.current.has(course.id)) return
    videoPendingRef.current.add(course.id)
    fetchJson<VideoCourseFile>(
      `/library/videos/${course.file}?v=${encodeURIComponent(videoManifest.generatedAt)}`,
    )
      .then((data) => {
        if (mountedRef.current) setVideoCourses((prev) => ({ ...prev, [course.id]: data.videos }))
      })
      .catch(() => { if (mountedRef.current) setVideoManifestError(true) })
      .finally(() => videoPendingRef.current.delete(course.id))
  }, [videoManifest, videoCourses, retryKey])

  React.useEffect(() => { if (active) loadVideoCourse(active) }, [active, loadVideoCourse])
  React.useEffect(() => {
    if (!hasVideoQuery || !videoManifest) return
    for (const course of videoManifest.courses) loadVideoCourse(course)
  }, [hasVideoQuery, videoManifest, loadVideoCourse])

  // ── 目录：挂载后延迟预取（避免与首屏视频资源争带宽），切到其他 Tab 时立即加载 ──
  React.useEffect(() => {
    if (index || indexError) return
    const load = () => {
      // 目录索引只有 1 KB：加时间戳保证拿到最新 generatedAt，其余分片再按它版本化
      fetchJson<LibraryIndex>(`/library/index.json?v=${LIB_VERSION}&t=${Date.now()}`)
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

  // 文件夹树：每个分类约 10 KB，只含目录结构与计数
  React.useEffect(() => {
    if (tab !== 'books' || !activeFolder) return
    const id = activeFolder.id
    if (trees[id] || treePendingRef.current.has(id)) return
    treePendingRef.current.add(id)
    setTreeLoading(true)
    setTreeError(false)
    fetchJson<FolderTree>(`/library/${activeFolder.file}?v=${encodeURIComponent(dataVersion)}`)
      .then((data) => { if (mountedRef.current) setTrees((prev) => ({ ...prev, [id]: data })) })
      .catch(() => { if (mountedRef.current) setTreeError(true) })
      .finally(() => {
        treePendingRef.current.delete(id)
        if (mountedRef.current) setTreeLoading(false)
      })
  }, [tab, activeFolder, trees, retryKey, dataVersion])

  // 切换分类 / 树更新后，把失效的路径退回最近一层
  React.useEffect(() => { setFolderPath([]) }, [activeFolder?.id])
  React.useEffect(() => {
    if (!tree) return
    setFolderPath((prev) => {
      let node = tree.root
      const valid: string[] = []
      for (const name of prev) {
        const next = node.d?.find((child) => child.n === name)
        if (!next) break
        valid.push(name)
        node = next
      }
      return valid.length === prev.length ? prev : valid
    })
  }, [tree])

  // 目录内文件：进入文件夹时只拉当前目录的清单（含直链），大目录约 0.5 MB 以内
  React.useEffect(() => {
    if (tab !== 'books' || !tree || !currentFolder || !dirKey) return
    if (currentFolder.f === 0 || dirData[dirKey]) return
    let alive = true
    setDirError(false)
    fetchJson<DirPayload>(`/library/${tree.base}/${currentFolder.i}.json?v=${encodeURIComponent(dataVersion)}`)
      .then((data) => {
        if (alive && mountedRef.current) setDirData((prev) => ({ ...prev, [dirKey]: data }))
      })
      .catch(() => { if (alive && mountedRef.current) setDirError(true) })
    return () => { alive = false }
  }, [tab, tree, currentFolder, dirKey, dirData, retryKey, dataVersion])

  // 搜索态：并行补齐所有分类分片（失败的分类记入 failedRef，等待手动重试）。
  // 依赖里不放 bookData：成功回填不应中断其余在途请求。
  React.useEffect(() => {
    if (tab !== 'books' || !index || !hasBookQuery) {
      if (!hasBookQuery) { setGlobalState('idle'); failedRef.current.clear() }
      return
    }
    const loaded = bookDataRef.current
    const scopeId = bookScope === 'current' ? activeFolder?.id : null
    const missing = index.categories.filter((cat) => {
      if (scopeId != null && cat.id !== scopeId) return false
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
          const data = await fetchJson<BooksPayload>(`/library/${cat.file}?v=${encodeURIComponent(dataVersion)}`)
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
  }, [tab, index, hasBookQuery, retryKey, dataVersion, bookScope, activeFolder])

  React.useEffect(() => {
    if (tab !== 'sites' || web || webError) return
    fetchJson<WebPayload>('/library/web.json')
      .then((data) => { if (mountedRef.current) setWeb(data) })
      .catch(() => { if (mountedRef.current) setWebError(true) })
  }, [tab, web, webError, retryKey])

  // 资料搜索也会命中 notebook 与课程站，进入搜索时顺带加载这两份轻量清单
  React.useEffect(() => {
    if (tab !== 'books' || !hasBookQuery) return
    if (!notebooks && !notebooksError) {
      fetchJson<NotebooksPayload>('/library/notebooks.json')
        .then((data) => { if (mountedRef.current) setNotebooks(data) })
        .catch(() => { if (mountedRef.current) setNotebooksError(true) })
    }
    if (!web && !webError) {
      fetchJson<WebPayload>('/library/web.json')
        .then((data) => { if (mountedRef.current) setWeb(data) })
        .catch(() => { if (mountedRef.current) setWebError(true) })
    }
  }, [tab, hasBookQuery, notebooks, notebooksError, web, webError, retryKey])

  // 分类/搜索/排序变化时重置分页
  React.useEffect(() => { setBookLimit(PAGE_STEP) }, [bookCat, bookQuery, sortMode, bookScope])
  React.useEffect(() => { setDirLimit(FOLDER_PAGE) }, [dirKey, sortMode])

  // 复制直链后短暂显示「已复制」；切换阅读对象时复位
  React.useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])
  React.useEffect(() => { setCopied(false) }, [reader?.url])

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
    videos: videoManifest?.stats.videos ?? null,
    books: index ? index.totals.pdfs + index.totals.notebooks : null,
    sites: index?.totals.webSites ?? null,
  }

  const tabs: { id: Tab; key: string; icon: React.ReactNode }[] = [
    { id: 'videos', key: 'lib.tab.videos', icon: <Play size={13} /> },
    { id: 'books', key: 'lib.tab.books', icon: <BookOpen size={13} /> },
    { id: 'sites', key: 'lib.tab.sites', icon: <GraduationCap size={13} /> },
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

  const booksLoading = hasBookQuery && (!index
    || globalState === 'idle'
    || (globalState === 'loading' && books.length === 0))
  // 搜索时也保留分组：结果上限 300 条，按「分类 · 合集」分组更能说明来源
  const showGroups = sortMode === 'default'
  const showBookCategory = !showGroups

  const retryFailedBooks = () => {
    failedRef.current.clear()
    setGlobalState('idle')
    setRetryKey((n) => n + 1)
  }

  const folderCountLabel = (count: number, sites?: number) => {
    const parts: string[] = []
    if (count) parts.push(t('lib.folder.items', { n: count }))
    if (sites) parts.push(t('lib.sites.count', { n: sites }))
    return parts.join(' · ')
  }

  const openBookEntry = (entry: BookEntry) => {
    if (entry.kind === 'site') {
      if (!entry.file.u) return
      setReader({ kind: 'site', title: entry.file.t, url: entry.file.u })
      return
    }
    setReader({ kind: entry.kind, title: entry.file.t, url: entry.file.u, size: entry.file.s })
  }

  const copyReaderLink = async () => {
    if (!reader) return
    try {
      await navigator.clipboard.writeText(reader.url)
      setCopied(true)
    } catch { /* 剪贴板不可用时保留「新标签页打开」入口 */ }
  }

  const liveCount = tab === 'videos'
    ? results.length
    : tab === 'books'
      ? (hasBookQuery ? books.length : (currentFolder?.c ?? 0))
      : siteResults.length

  return (
    <div className="les-hub lib-page">
      <header className="les-hub-head">
        <h1>{t('lib.title')}</h1>
        <p>{t('lib.sub')}</p>
        <p className="lib-stats">
          {t('lib.stats', {
            courses: videoManifest?.stats.courses ?? 0,
            videos: videoManifest?.stats.videos ?? 0,
            size: videoManifest?.stats.sizeLabel ?? '—',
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
                  {course.short ?? course.name} ({course.videoCount})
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
                    <span className="les-book-row-meta">{t('lib.videos', { n: course.videoCount })}</span>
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

              {!videoManifest && !videoManifestError ? (
                <p className="lib-empty">{t('lib.books.loading')}</p>
              ) : videoManifestError ? (
                <p className="lib-empty">
                  {t('lib.books.fail')}{' '}
                  <button type="button" className="lib-retry" onClick={() => { setVideoManifestError(false); setRetryKey((key) => key + 1) }}>
                    {t('lib.retry')}
                  </button>
                </p>
              ) : (!hasVideoQuery && active && !activeVideos) || videoSearchLoading ? (
                <p className="lib-empty">{t('lib.books.loading')}</p>
              ) : results.length === 0 ? (
                <p className="lib-empty">{t('lib.empty')}</p>
              ) : (
                <ul className="lib-videos">
                  {results.map(({ course, video }) => (
                    <li key={`${course.id}-${video.num}`}>
                      <button type="button" className="les-row lib-video-row" onClick={() => { setAutoPlayNext(false); setPlaying({ course, video }) }}>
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
          <div className="lib-toolbar lib-toolbar-books">
            <input
              className="lib-search-input"
              value={bookQuery}
              onChange={(event) => setBookQuery(event.target.value)}
              placeholder={t('lib.books.search')}
              aria-label={t('lib.books.search')}
              autoComplete="off"
              spellCheck={false}
            />
            <div className="lib-toolbar-controls">
              {hasBookQuery && (
                <label className="lib-control">
                  <span>{t('lib.scope.label')}</span>
                  <select
                    className="lib-sort-select"
                    value={bookScope}
                    onChange={(event) => setBookScope(event.target.value as 'all' | 'current')}
                  >
                    <option value="all">{t('lib.scope.all')}</option>
                    <option value="current">{t('lib.scope.current')}</option>
                  </select>
                </label>
              )}
              <label className="lib-control">
                <span>{t('lib.sort')}</span>
                <select
                  className="lib-sort-select"
                  value={sortMode}
                  onChange={(event) => setSortMode(event.target.value as SortMode)}
                >
                  <option value="default">{t('lib.sort.default')}</option>
                  <option value="title">{t('lib.sort.title')}</option>
                  <option value="size">{t('lib.sort.size')}</option>
                </select>
              </label>
              <label className="lib-control">
                <span>{t('lib.category')}</span>
                <select
                  className="les-book-select lib-course-select"
                  value={activeFolder ? String(activeFolder.id) : ''}
                  onChange={(event) => setBookCat(event.target.value)}
                >
                  {(folders ?? []).map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.name} ({folder.count})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div className="les-hub-grid">
            <aside className="les-books">
              <nav className="les-book-list" aria-label={t('lib.books.category')}>
                {(folders ?? []).map((folder) => (
                  <button
                    key={folder.id}
                    type="button"
                    className={`les-book-row lib-course-btn${folder.id === activeFolder?.id && !hasBookQuery ? ' active' : ''}`}
                    onClick={() => { setBookCat(String(folder.id)); setFolderPath([]) }}
                  >
                    <span className="les-book-row-title">{folder.name}</span>
                    <span className="les-book-row-meta">
                      {folderCountLabel(folder.count, folder.sites)}
                      {folder.count > 0 ? ` · ${folder.sizeLabel}` : ''}
                    </span>
                  </button>
                ))}
              </nav>
            </aside>

            <section className="lib-main">
              <div className="les-cat-head">
                <div className="les-cat-head-text">
                  <h2>
                    {hasBookQuery
                      ? t('lib.results.materials', { n: books.length })
                      : (currentFolder?.n ?? activeFolder?.name ?? t('lib.tab.books'))}
                  </h2>
                  {!hasBookQuery && activeFolder && (
                    <p>
                      {folderPath.length > 0 && `${activeFolder.name} · `}
                      {folderCountLabel(currentFolder?.c ?? 0, currentFolder?.site ? 1 : 0)}
                      {currentFolder && currentFolder.s > 0 ? ` · ${formatBytes(currentFolder.s)}` : ''}
                    </p>
                  )}
                </div>
              </div>

              {!hasBookQuery && (
                <nav className="lib-crumbs" aria-label={t('lib.books.category')}>
                  <button
                    type="button"
                    className={folderPath.length === 0 ? 'active' : ''}
                    onClick={() => setFolderPath([])}
                  >
                    <Folder size={12} />
                    <span>{activeFolder?.name ?? t('lib.tab.books')}</span>
                  </button>
                  {folderPath.map((name, index) => (
                    <React.Fragment key={`${name}-${index}`}>
                      <ChevronRight size={11} className="lib-crumb-sep" />
                      <button
                        type="button"
                        className={index === folderPath.length - 1 ? 'active' : ''}
                        onClick={() => setFolderPath(folderPath.slice(0, index + 1))}
                      >
                        <span>{name}</span>
                      </button>
                    </React.Fragment>
                  ))}
                </nav>
              )}

              {hasBookQuery ? (
                booksLoading ? (
                  <p className="lib-empty">{t('lib.books.loading')}</p>
                ) : books.length === 0 ? (
                  <p className="lib-empty">{t('lib.books.empty')}</p>
                ) : (
                  <>
                    <ul className="lib-videos">
                      {books.slice(0, bookLimit).map((entry, i) => {
                        const { file, collection, category, kind } = entry
                        const prev = books[i - 1]
                        const newGroup = !prev || prev.collection !== collection || prev.category !== category
                        const unavailable = kind === 'site' && !file.u
                        return (
                          <React.Fragment key={`${kind}-${category}-${collection}-${file.p}`}>
                            {showGroups && newGroup && (
                              <li className="lib-book-group">{`${category} · ${collection}`}</li>
                            )}
                            <li>
                              <div className="lib-file-row">
                                <button
                                  type="button"
                                  className={`les-row lib-video-row lib-name-row${unavailable ? ' is-muted' : ''}`}
                                  onClick={() => openBookEntry(entry)}
                                  disabled={unavailable}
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
                                    {kind === 'site' ? <ArrowUpRight size={13} /> : <FileText size={13} />}
                                  </span>
                                </button>
                                {kind !== 'site' && (
                                  <a
                                    className="lib-dl"
                                    href={file.u}
                                    download
                                    target="_blank"
                                    rel="noreferrer"
                                    aria-label={t('lib.download')}
                                    title={t('lib.download')}
                                  >
                                    <Download size={13} />
                                  </a>
                                )}
                              </div>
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
                )
              ) : !index || (treeLoading && !tree) ? (
                <p className="lib-empty">{t('lib.books.loading')}</p>
              ) : treeError && !tree ? (
                <p className="lib-empty">
                  {t('lib.books.fail')}{' '}
                  <button
                    type="button"
                    className="lib-retry"
                    onClick={() => { setTreeError(false); setRetryKey((n) => n + 1) }}
                  >{t('lib.retry')}</button>
                </p>
              ) : !tree || !currentFolder ? (
                <p className="lib-empty">{t('lib.books.fail')}</p>
              ) : (
                <>
                  {currentFolder.site && (
                    <div className="lib-file-row">
                      <button
                        type="button"
                        className={`les-row lib-video-row lib-name-row lib-site-row${currentFolder.site.previewUrl ? '' : ' is-muted'}`}
                        onClick={() => {
                          const site = currentFolder.site
                          if (site?.previewUrl) setReader({ kind: 'site', title: site.name, url: site.previewUrl })
                        }}
                        disabled={!currentFolder.site.previewUrl}
                      >
                        <span className="les-row-main">
                          <span className="les-row-title">{currentFolder.site.name}</span>
                          <span className="les-row-hint">
                            {t('lib.folder.site')} · {t('lib.sites.pages', { n: currentFolder.site.pages })}
                            {currentFolder.site.previewUrl ? '' : ` · ${t('lib.sites.pending')}`}
                          </span>
                        </span>
                        <span className="lib-video-size">{currentFolder.site.sizeLabel ?? ''}</span>
                        <span className="les-row-chev"><Globe2 size={13} /></span>
                      </button>
                      {currentFolder.site.previewUrl && (
                        <a
                          className="lib-dl"
                          href={currentFolder.site.previewUrl}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={t('lib.reader.newtab')}
                          title={t('lib.reader.newtab')}
                        >
                          <ArrowUpRight size={13} />
                        </a>
                      )}
                    </div>
                  )}

                  {currentFolder.d && currentFolder.d.length > 0 && (
                    <ul className="lib-videos">
                      {currentFolder.d.map((dir) => (
                        <li key={dir.i}>
                          <button
                            type="button"
                            className="les-row lib-video-row lib-name-row"
                            onClick={() => setFolderPath((prev) => [...prev, dir.n])}
                          >
                            <span className="les-row-main">
                              <span className="les-row-title">{dir.n}</span>
                              <span className="les-row-hint">{folderCountLabel(dir.c, dir.site ? 1 : 0)}</span>
                            </span>
                            <span className="lib-video-size">{dir.s ? formatBytes(dir.s) : ''}</span>
                            <span className="les-row-chev"><ChevronRight size={13} /></span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  {currentFolder.f > 0 && (
                    dirError ? (
                      <p className="lib-empty">
                        {t('lib.books.fail')}{' '}
                        <button
                          type="button"
                          className="lib-retry"
                          onClick={() => { setDirError(false); setRetryKey((n) => n + 1) }}
                        >{t('lib.retry')}</button>
                      </p>
                    ) : !dirPayload ? (
                      <p className="lib-empty">{t('lib.books.loading')}</p>
                    ) : (
                      <>
                        <ul className="lib-videos">
                          {folderFiles.slice(0, dirLimit).map((file, index) => {
                            const prev = folderFiles[index - 1]
                            const showMisc = file.m && !prev?.m && folderFiles.some((item) => !item.m)
                            return (
                            <React.Fragment key={file.p}>
                              {showMisc && <li className="lib-book-group lib-misc-group">{t('lib.folder.misc')}</li>}
                              <li>
                                <div className="lib-file-row">
                                <button
                                  type="button"
                                  className="les-row lib-video-row lib-name-row"
                                  onClick={() => setReader({
                                    kind: file.k === 'notebook' ? 'notebook' : 'pdf',
                                    title: file.t,
                                    url: file.u,
                                    size: file.s,
                                  })}
                                >
                                  <span className="les-row-main">
                                    <span className="les-row-title">{file.t}</span>
                                  </span>
                                  <span className="lib-video-size">{file.s ? formatBytes(file.s) : ''}</span>
                                  <span className="les-row-chev">
                                    {file.k === 'notebook' ? <BookOpen size={13} /> : <FileText size={13} />}
                                  </span>
                                </button>
                                <a
                                  className="lib-dl"
                                  href={file.u}
                                  download
                                  target="_blank"
                                  rel="noreferrer"
                                  aria-label={t('lib.download')}
                                  title={t('lib.download')}
                                >
                                  <Download size={13} />
                                </a>
                              </div>
                              </li>
                            </React.Fragment>
                            )
                          })}
                        </ul>
                        {folderFiles.length > dirLimit && (
                          <button type="button" className="lib-more" onClick={() => setDirLimit((n) => n + FOLDER_PAGE)}>
                            {t('lib.books.more', { n: folderFiles.length - dirLimit })}
                          </button>
                        )}
                      </>
                    )
                  )}

                  {!currentFolder.site
                    && !(currentFolder.d && currentFolder.d.length > 0)
                    && currentFolder.f === 0 && (
                      <p className="lib-empty">{t('lib.folder.empty')}</p>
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
            <LibraryVideoPlayer
              key={playing.video.url}
              src={playing.video.url}
              vtt={playing.video.vtt}
              title={playing.video.title}
              onClose={() => setPlaying(null)}
              onNext={nextVideo ? () => { setAutoPlayNext(true); setPlaying({ course: playing.course, video: nextVideo }) } : undefined}
              nextTitle={nextVideo?.title}
              autoPlay={autoPlayNext}
            />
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
                {reader.kind !== 'site' && (
                  <a
                    href={reader.url}
                    download
                    target="_blank"
                    rel="noreferrer"
                    className="lib-reader-link"
                    title={t('lib.reader.download')}
                  >
                    <Download size={11} />
                    <span className="lib-reader-label">{t('lib.reader.download')}</span>
                  </a>
                )}
                <button
                  type="button"
                  className="lib-reader-link lib-reader-copy"
                  onClick={() => void copyReaderLink()}
                  title={t('lib.reader.copy')}
                >
                  {copied ? <Check size={11} /> : <Copy size={11} />}
                  <span className="lib-reader-label">{copied ? t('lib.reader.copied') : t('lib.reader.copy')}</span>
                </button>
                <a
                  href={reader.url}
                  target="_blank"
                  rel="noreferrer"
                  className="lib-reader-link lib-reader-newtab"
                  title={t('lib.reader.newtab')}
                >
                  <ArrowUpRight size={11} />
                  <span className="lib-reader-label">{t('lib.reader.newtab')}</span>
                </a>
                <button type="button" data-autofocus onClick={() => setReader(null)} aria-label={t('lib.reader.close')}>
                  ×
                </button>
              </span>
            </div>
            <div className="lib-reader-body">
              {reader.kind === 'pdf' ? (
                <PdfViewer url={reader.url} filename={reader.title} size={reader.size} />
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
