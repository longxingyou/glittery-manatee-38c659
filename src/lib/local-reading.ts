import type { PostData } from './utils'

/**
 * 纯本地阅读书架：收藏与最近阅读只写 localStorage，不上传服务器。
 * 文章可能被删除/改名，书架里保留的是打开时的快照；点进去 404 属正常情况。
 */

export type LocalReadingEntry = {
  slug: string
  title: string
  summary: string
  categories: string[]
  date: string
  /** 收藏时间（毫秒） */
  savedAt?: number
  /** 最近阅读时间（毫秒） */
  readAt?: number
}

const BOOKMARKS_KEY = 'sg-bookmarks:v1'
const HISTORY_KEY = 'sg-reading-history:v1'
// 阅读进度单独一个键：调整进度是高频写入，避免每次重写收藏/历史数组
const META_KEY = 'sg-reading-meta:v1'
const CHANGE_EVENT = 'sg-local-reading-change'
const MAX_BOOKMARKS = 100
const MAX_HISTORY = 30
const SUMMARY_MAX = 280

function isEntry(value: unknown): value is LocalReadingEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Record<string, unknown>
  return typeof entry.slug === 'string' && typeof entry.title === 'string'
}

function readList(key: string): LocalReadingEntry[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isEntry).map((entry) => ({
      slug: entry.slug,
      title: entry.title,
      summary: typeof entry.summary === 'string' ? entry.summary : '',
      categories: Array.isArray(entry.categories) ? entry.categories.filter((c): c is string => typeof c === 'string') : [],
      date: typeof entry.date === 'string' ? entry.date : '',
      savedAt: typeof entry.savedAt === 'number' ? entry.savedAt : undefined,
      readAt: typeof entry.readAt === 'number' ? entry.readAt : undefined,
    }))
  } catch {
    return []
  }
}

function writeList(key: string, list: LocalReadingEntry[]): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(key, JSON.stringify(list))
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT))
  } catch {
    /* 隐私模式/配额已满：静默失败，不影响阅读 */
  }
}

function snapshot(post: Pick<PostData, 'slug' | 'title' | 'summary' | 'categories' | 'date'>): LocalReadingEntry {
  return {
    slug: post.slug,
    title: post.title,
    summary: (post.summary || '').slice(0, SUMMARY_MAX),
    categories: [...post.categories],
    date: post.date,
  }
}

export function listBookmarks(): LocalReadingEntry[] {
  return readList(BOOKMARKS_KEY).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
}

export function listHistory(): LocalReadingEntry[] {
  return readList(HISTORY_KEY).sort((a, b) => (b.readAt || 0) - (a.readAt || 0))
}

type ReadingMetaMap = Record<string, { progress: number; updatedAt: number }>

function readMeta(): ReadingMetaMap {
  if (typeof localStorage === 'undefined') return {}
  try {
    const parsed = JSON.parse(localStorage.getItem(META_KEY) || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: ReadingMetaMap = {}
    for (const [slug, raw] of Object.entries(parsed as Record<string, unknown>)) {
      if (!raw || typeof raw !== 'object') continue
      const value = raw as { progress?: unknown; updatedAt?: unknown }
      if (typeof value.progress !== 'number' || !Number.isFinite(value.progress)) continue
      out[slug] = {
        progress: Math.max(0, Math.min(100, Math.round(value.progress))),
        updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
      }
    }
    return out
  } catch {
    return {}
  }
}

function writeMeta(meta: ReadingMetaMap): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(META_KEY, JSON.stringify(meta))
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT))
  } catch {
    /* 隐私模式/配额已满：静默失败 */
  }
}

/** slug → 进度（0–100），供阅读书架一次性订阅渲染 */
export function listReadingProgress(): Record<string, number> {
  const meta = readMeta()
  const out: Record<string, number> = {}
  for (const [slug, value] of Object.entries(meta)) out[slug] = value.progress
  return out
}

export function readingProgressOf(slug: string): number {
  return readMeta()[slug]?.progress ?? 0
}

/** 设置阅读进度；0 表示清除该条进度记录 */
export function setReadingProgress(slug: string, progress: number): void {
  const meta = readMeta()
  const next = Math.max(0, Math.min(100, Math.round(progress)))
  if (next === 0) delete meta[slug]
  else meta[slug] = { progress: next, updatedAt: Date.now() }
  writeMeta(meta)
}

export function isBookmarked(slug: string): boolean {
  return readList(BOOKMARKS_KEY).some((entry) => entry.slug === slug)
}

/** 切换收藏；返回切换后的状态（true = 已收藏） */
export function toggleBookmark(post: Pick<PostData, 'slug' | 'title' | 'summary' | 'categories' | 'date'>): boolean {
  const list = readList(BOOKMARKS_KEY)
  const index = list.findIndex((entry) => entry.slug === post.slug)
  if (index >= 0) {
    list.splice(index, 1)
    writeList(BOOKMARKS_KEY, list)
    return false
  }
  const entry = { ...snapshot(post), savedAt: Date.now() }
  writeList(BOOKMARKS_KEY, [entry, ...list].slice(0, MAX_BOOKMARKS))
  return true
}

export function removeBookmark(slug: string): void {
  writeList(BOOKMARKS_KEY, readList(BOOKMARKS_KEY).filter((entry) => entry.slug !== slug))
}

/** 记录一次阅读：同 slug 去重并置顶 */
export function recordRead(post: Pick<PostData, 'slug' | 'title' | 'summary' | 'categories' | 'date'>): void {
  const list = readList(HISTORY_KEY).filter((entry) => entry.slug !== post.slug)
  const entry = { ...snapshot(post), readAt: Date.now() }
  writeList(HISTORY_KEY, [entry, ...list].slice(0, MAX_HISTORY))
}

export function clearHistory(): void {
  writeList(HISTORY_KEY, [])
}

/** 同标签页内的变更事件 + 跨标签页的 storage 事件 */
export function subscribeLocalReading(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (event.key === BOOKMARKS_KEY || event.key === HISTORY_KEY || event.key === META_KEY) callback()
  }
  window.addEventListener(CHANGE_EVENT, callback)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback)
    window.removeEventListener('storage', onStorage)
  }
}
