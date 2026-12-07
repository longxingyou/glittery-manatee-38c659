/**
 * 「什么打败什么」的共享纯函数：起始词、每日挑战、本地存档、成就与图鉴。
 *
 * 约束：不依赖 Workers / Node，客户端与服务端都能安全引入。
 */

import type { Lang } from './beats-rules'

export type GameMode = 'solo' | 'daily' | 'practice'
export type GameStatus = 'playing' | 'judging' | 'over'
export type DailyCell = 'win' | 'lose' | 'pending'
export type DailyMark = 'win' | 'lose' | 'perfect' | 'freeze'

export const START_ITEM: Record<Lang, string> = { zh: '石头', en: 'rock', ru: 'камень' }
export const START_EMOJI = '🪨'
export const DAILY_ROUNDS = 5
export const MAX_CHAIN = 200

/** 每日挑战的起始词池：每天按 UTC 日期轮换，同一天三语各一个固定起点 */
export const DAILY_STARTS: Record<Lang, string[]> = {
  zh: ['石头', '鸡蛋', '纸', '火', '水', '树', '蚂蚁', '影子', '风', '铁钉', '面包', '玻璃'],
  en: ['rock', 'egg', 'paper', 'fire', 'water', 'tree', 'ant', 'shadow', 'wind', 'nail', 'bread', 'glass'],
  ru: ['камень', 'яйцо', 'бумага', 'огонь', 'вода', 'дерево', 'муравей', 'тень', 'ветер', 'гвоздь', 'хлеб', 'стекло'],
}

export function normItem(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase()
}

export function startEmojis(lang: Lang): Record<string, string> {
  return { [normItem(START_ITEM[lang])]: START_EMOJI }
}

/** 本地存档版本：小改动递增小数位，避免旧结构被误读 */
const SAVE_KEY = 'sg-beats-state-v1.01'
const STATS_KEY = 'sg-beats-stats-v1.01'
const CODEX_KEY = 'sg-beats-codex-v1.01'
const ACH_KEY = 'sg-beats-achievements-v1.01'
const NAME_KEY = 'sg-beats-player-name'
const DAILY_KEY = 'sg-beats-daily-v1.01'
const CRITERIA_KEY = 'sg-beats-criteria-v1.01'
const CODEX_MAX = 500

export interface SavedNote {
  spice?: number
  reason?: string
}

export interface SavedGame {
  v: 1
  lang: Lang
  mode: GameMode
  chain: string[]
  notes: Record<string, SavedNote>
  emojis: Record<string, string>
  status: GameStatus
  reason: { kind: 'win' | 'lose' | 'uncertain'; text: string } | null
  criteria: string
  dailyKey?: string
  dailyResults?: DailyCell[]
  practiceBase?: string
  updatedAt: number
}

export function emptySaved(lang: Lang, mode: GameMode): SavedGame {
  return {
    v: 1,
    lang,
    mode,
    chain: [START_ITEM[lang]],
    notes: {},
    emojis: startEmojis(lang),
    status: 'playing',
    reason: null,
    criteria: '',
    updatedAt: Date.now(),
  }
}

export function readSaved(lang: Lang): SavedGame | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as Partial<SavedGame> | null
    if (!data || data.v !== 1 || data.lang !== lang) return null
    if (!Array.isArray(data.chain) || data.chain.length === 0) return null
    const mode: GameMode = data.mode === 'daily' || data.mode === 'practice' ? data.mode : 'solo'
    const status: GameStatus = data.status === 'over' ? 'over' : data.status === 'judging' ? 'playing' : 'playing'
    return {
      v: 1,
      lang,
      mode,
      chain: data.chain.slice(0, MAX_CHAIN).map((w) => String(w).slice(0, 500)),
      notes: data.notes && typeof data.notes === 'object' ? (data.notes as Record<string, SavedNote>) : {},
      emojis: data.emojis && typeof data.emojis === 'object' ? (data.emojis as Record<string, string>) : startEmojis(lang),
      status,
      reason: data.reason && (data.reason.kind === 'win' || data.reason.kind === 'lose' || data.reason.kind === 'uncertain')
        ? { kind: data.reason.kind, text: String(data.reason.text || '').slice(0, 400) }
        : null,
      criteria: typeof data.criteria === 'string' ? data.criteria.slice(0, 200) : '',
      dailyKey: typeof data.dailyKey === 'string' ? data.dailyKey : undefined,
      dailyResults: Array.isArray(data.dailyResults)
        ? data.dailyResults.filter((r): r is DailyCell => r === 'win' || r === 'lose' || r === 'pending').slice(0, DAILY_ROUNDS)
        : undefined,
      practiceBase: typeof data.practiceBase === 'string' ? data.practiceBase : undefined,
      updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
    }
  } catch {
    return null
  }
}

export function writeSaved(game: SavedGame): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ ...game, updatedAt: Date.now() }))
  } catch {
    // 隐私模式 / 配额满：静默降级为仅本次会话
  }
}

export function clearSaved(): void {
  try {
    localStorage.removeItem(SAVE_KEY)
  } catch {
    // ignore
  }
}

// ── 每日挑战 ───────────────────────────────────────────────

/** UTC 日期键（每日挑战与排行榜统一按 UTC 换日） */
export function utcDateKey(d = new Date()): string {
  return d.toISOString().slice(0, 10)
}

/** UTC 周一作为周键，用于每周主题轮换 */
export function utcWeekKey(d = new Date()): string {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() - day + 1)
  return date.toISOString().slice(0, 10)
}

/** 每周固定轮换一个主题词包：同一周内所有人看到同一个 */
export function weeklyThemeId(d = new Date()): ThemeId {
  return THEME_IDS[hash32(`${utcWeekKey(d)}|theme`) % THEME_IDS.length]!
}

function hash32(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function dailyStart(lang: Lang, dateKey = utcDateKey()): string {
  const pool = DAILY_STARTS[lang]
  return pool[hash32(`${dateKey}|${lang}`) % pool.length]!
}

export function gridOf(cells: DailyCell[]): string {
  const map: Record<DailyCell, string> = { win: '🟩', lose: '🟥', pending: '⬜' }
  const filled = [...cells]
  while (filled.length < DAILY_ROUNDS) filled.push('pending')
  return filled.slice(0, DAILY_ROUNDS).map((c) => map[c]).join('')
}

export interface DailyRecord {
  lastKey: string
  streak: number
  bestStreak: number
  key: string
  cells: DailyCell[]
  /** 最近 60 天的结果，用于日历热力图（win/lose/perfect/freeze） */
  history: Record<string, DailyMark>
  /** 可用的连胜冻结次数（最多 2） */
  freezes: number
}

export function readDaily(): DailyRecord | null {
  try {
    const raw = localStorage.getItem(DAILY_KEY)
    const data = raw ? (JSON.parse(raw) as Partial<DailyRecord>) : null
    if (!data || typeof data.key !== 'string') return null
    const history: Record<string, DailyMark> = {}
    if (data.history && typeof data.history === 'object') {
      for (const [k, v] of Object.entries(data.history)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(k) && (v === 'win' || v === 'lose' || v === 'perfect' || v === 'freeze')) {
          history[k] = v
        }
      }
    }
    return {
      lastKey: typeof data.lastKey === 'string' ? data.lastKey : '',
      streak: Number(data.streak) || 0,
      bestStreak: Number(data.bestStreak) || 0,
      key: data.key,
      cells: Array.isArray(data.cells)
        ? data.cells.filter((c): c is DailyCell => c === 'win' || c === 'lose' || c === 'pending').slice(0, DAILY_ROUNDS)
        : Array(DAILY_ROUNDS).fill('pending'),
      history: pruneDailyHistory(history),
      freezes: Math.max(0, Math.min(2, Number(data.freezes) || 0)),
    }
  } catch {
    return null
  }
}

/** 只保留最近 N 天的日历记录，避免 localStorage 无限增长 */
export function pruneDailyHistory(history: Record<string, DailyMark>, keep = 90): Record<string, DailyMark> {
  const keys = Object.keys(history).sort()
  if (keys.length <= keep) return history
  const out: Record<string, DailyMark> = {}
  for (const key of keys.slice(-keep)) out[key] = history[key]!
  return out
}

export function writeDaily(rec: DailyRecord): void {
  try {
    localStorage.setItem(DAILY_KEY, JSON.stringify(rec))
  } catch {
    // ignore
  }
}

// ── 自定义判定标准 ────────────────────────────────────────

export function readCriteria(): string {
  try {
    return (localStorage.getItem(CRITERIA_KEY) || '').slice(0, 200)
  } catch {
    return ''
  }
}

export function writeCriteria(v: string): void {
  try {
    localStorage.setItem(CRITERIA_KEY, v.slice(0, 200))
  } catch {
    // ignore
  }
}

// ── 排行榜昵称 ────────────────────────────────────────────

export function readPlayerName(): string {
  try {
    return (localStorage.getItem(NAME_KEY) || '').slice(0, 24)
  } catch {
    return ''
  }
}

export function writePlayerName(v: string): void {
  try {
    localStorage.setItem(NAME_KEY, v.trim().slice(0, 24))
  } catch {
    // ignore
  }
}

// ── 统计 / 成就 ───────────────────────────────────────────

export interface GameStats {
  runs: number
  wins: number
  best: number
  maxSpice: number
  dailyPerfect: number
  hintsUsed: number
  modes: Partial<Record<GameMode, number>>
}

export const EMPTY_STATS: GameStats = {
  runs: 0,
  wins: 0,
  best: 0,
  maxSpice: 0,
  dailyPerfect: 0,
  hintsUsed: 0,
  modes: {},
}

export function readStats(): GameStats {
  try {
    const raw = localStorage.getItem(STATS_KEY)
    const data = raw ? (JSON.parse(raw) as Partial<GameStats>) : null
    if (!data) return { ...EMPTY_STATS, modes: {} }
    return {
      runs: Number(data.runs) || 0,
      wins: Number(data.wins) || 0,
      best: Number(data.best) || 0,
      maxSpice: Number(data.maxSpice) || 0,
      dailyPerfect: Number(data.dailyPerfect) || 0,
      hintsUsed: Number(data.hintsUsed) || 0,
      modes: data.modes && typeof data.modes === 'object' ? data.modes : {},
    }
  } catch {
    return { ...EMPTY_STATS, modes: {} }
  }
}

export function writeStats(stats: GameStats): void {
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(stats))
  } catch {
    // ignore
  }
}

export function bumpStats(patch: Partial<GameStats> & { mode?: GameMode }): GameStats {
  const cur = readStats()
  const next: GameStats = {
    ...cur,
    runs: cur.runs + (patch.runs ?? 0),
    wins: cur.wins + (patch.wins ?? 0),
    best: Math.max(cur.best, patch.best ?? 0),
    maxSpice: Math.max(cur.maxSpice, patch.maxSpice ?? 0),
    dailyPerfect: cur.dailyPerfect + (patch.dailyPerfect ?? 0),
    hintsUsed: cur.hintsUsed + (patch.hintsUsed ?? 0),
    modes: { ...cur.modes },
  }
  if (patch.mode) next.modes[patch.mode] = (next.modes[patch.mode] ?? 0) + 1
  writeStats(next)
  return next
}

export interface AchievementDef {
  id: string
  icon: string
}

/** i18n key：beats.ach.<id>.name / beats.ach.<id>.desc */
export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first-win', icon: '🌱' },
  { id: 'streak-3', icon: '🔥' },
  { id: 'streak-5', icon: '⚡' },
  { id: 'streak-10', icon: '🏅' },
  { id: 'streak-20', icon: '👑' },
  { id: 'streak-30', icon: '🗿' },
  { id: 'spice-90', icon: '🌶️' },
  { id: 'daily-perfect', icon: '📅' },
  { id: 'hint-hero', icon: '💡' },
  { id: 'practice-grind', icon: '🧪' },
  { id: 'multiplayer', icon: '🛰️' },
  { id: 'mmo-host', icon: '🎪' },
]

export function readAchievements(): Record<string, number> {
  try {
    const raw = localStorage.getItem(ACH_KEY)
    const data = raw ? (JSON.parse(raw) as unknown) : null
    return data && typeof data === 'object' ? (data as Record<string, number>) : {}
  } catch {
    return {}
  }
}

/** 根据当前统计解锁成就；返回本次新解锁的 id */
export function unlockAchievements(): string[] {
  const stats = readStats()
  const owned = readAchievements()
  const ids: string[] = []
  const add = (id: string, ok: boolean) => {
    if (ok && !owned[id]) ids.push(id)
  }
  add('first-win', stats.wins >= 1)
  add('streak-3', stats.best >= 3)
  add('streak-5', stats.best >= 5)
  add('streak-10', stats.best >= 10)
  add('streak-20', stats.best >= 20)
  add('streak-30', stats.best >= 30)
  add('spice-90', stats.maxSpice >= 90)
  add('daily-perfect', stats.dailyPerfect >= 1)
  add('hint-hero', stats.hintsUsed >= 1 && stats.wins >= 5)
  add('practice-grind', (stats.modes.practice ?? 0) >= 5)
  if (!ids.length) return []
  const now = Date.now()
  const next = { ...owned }
  for (const id of ids) next[id] = now
  try {
    localStorage.setItem(ACH_KEY, JSON.stringify(next))
  } catch {
    // ignore
  }
  return ids
}

export function markAchievement(id: string): boolean {
  const owned = readAchievements()
  if (owned[id]) return false
  owned[id] = Date.now()
  try {
    localStorage.setItem(ACH_KEY, JSON.stringify(owned))
  } catch {
    // ignore
  }
  return true
}

// ── 图鉴 ─────────────────────────────────────────────────

export interface CodexEntry {
  word: string
  emoji: string
  reason: string
  lang: Lang
  count: number
  at: number
  /** 最近一次判定返回的全网使用次数（来自 DO 缓存，不额外查询） */
  hits?: number
  /** 全网第 N 个想到这个词的人（1 = 首位发现） */
  ordinal?: number
}

export function readCodex(): Record<string, CodexEntry> {
  try {
    const raw = localStorage.getItem(CODEX_KEY)
    const data = raw ? (JSON.parse(raw) as unknown) : null
    return data && typeof data === 'object' ? (data as Record<string, CodexEntry>) : {}
  } catch {
    return {}
  }
}

export function addCodex(
  lang: Lang,
  word: string,
  emoji: string,
  reason: string,
  meta?: { hits?: number; ordinal?: number },
): CodexEntry[] {
  const map = readCodex()
  const key = `${lang}|${normItem(word)}`
  const prev = map[key]
  map[key] = {
    word,
    emoji: emoji || prev?.emoji || '',
    reason: reason || prev?.reason || '',
    lang,
    count: (prev?.count ?? 0) + 1,
    at: Date.now(),
    // 图鉴只复用判定接口已经返回的全局计数，不新增任何服务端存储
    hits: Math.max(prev?.hits ?? 0, Number(meta?.hits) || 0) || undefined,
    ordinal: (() => {
      const next = Number(meta?.ordinal) || 0
      if (prev?.ordinal && next) return Math.min(prev.ordinal, next)
      return next || prev?.ordinal || undefined
    })(),
  }
  const keys = Object.keys(map)
  for (const k of keys.slice(0, Math.max(0, keys.length - CODEX_MAX))) delete map[k]
  try {
    localStorage.setItem(CODEX_KEY, JSON.stringify(map))
  } catch {
    // ignore
  }
  return Object.values(map).sort((a, b) => b.count - a.count || b.at - a.at)
}

// ── 分享链接 ─────────────────────────────────────────────

function toBase64Url(s: string): string {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(s: string): string | null {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

export function encodeChain(chain: string[]): string {
  try {
    return toBase64Url(JSON.stringify(chain.map((w) => String(w).slice(0, 500)).slice(0, MAX_CHAIN)))
  } catch {
    return ''
  }
}

export function decodeChain(raw: string): string[] | null {
  const text = fromBase64Url(raw)
  if (!text) return null
  try {
    const arr = JSON.parse(text) as unknown
    if (!Array.isArray(arr) || arr.length === 0 || arr.length > MAX_CHAIN) return null
    return arr.map((w) => String(w).slice(0, 500)).filter(Boolean)
  } catch {
    return null
  }
}

export function shareUrlFor(chain: string[], room?: string): string {
  const base = typeof location !== 'undefined'
    ? `${location.origin}/play/beats`
    : '/play/beats'
  const params = new URLSearchParams()
  if (room) params.set('room', room)
  else if (chain.length > 1) params.set('c', encodeChain(chain))
  const q = params.toString()
  return q ? `${base}?${q}` : base
}

/** 观战链接：同一房间码 + spectate=1 */
export function roomSpectateUrl(code: string): string {
  const base = typeof location !== 'undefined' ? `${location.origin}/play/beats` : '/play/beats'
  const params = new URLSearchParams({ room: code, spectate: '1' })
  return `${base}?${params.toString()}`
}

/** 读 URL 的 ?c= 与 ?room=（仅在浏览器调用） */
export function readUrlParams(): { chain: string[] | null; room: string | null } {
  if (typeof location === 'undefined') return { chain: null, room: null }
  const p = new URLSearchParams(location.search)
  const raw = p.get('c')
  const room = (p.get('room') || '').trim().toUpperCase()
  return {
    chain: raw ? decodeChain(raw) : null,
    room: /^[A-Z0-9]{4}$/.test(room) ? room : null,
  }
}

/** 把分享链接写进地址栏（不刷新），便于用户复制 */
export function syncUrl(room?: string): void {
  if (typeof history === 'undefined') return
  const params = new URLSearchParams(location.search)
  if (room) {
    params.set('room', room)
    params.delete('c')
  } else {
    params.delete('room')
  }
  const q = params.toString()
  history.replaceState(null, '', q ? `${location.pathname}?${q}` : location.pathname)
}

// ── 多人房间的主题词包 ───────────────────────────────────

export type ThemeId = 'general' | 'animals' | 'food' | 'tech' | 'nature' | 'chaos'

export const THEME_STARTS: Record<ThemeId, Record<Lang, string>> = {
  general: { zh: '石头', en: 'rock', ru: 'камень' },
  animals: { zh: '老鼠', en: 'mouse', ru: 'мышь' },
  food: { zh: '鸡蛋', en: 'egg', ru: 'яйцо' },
  tech: { zh: '手机', en: 'phone', ru: 'телефон' },
  nature: { zh: '树', en: 'tree', ru: 'дерево' },
  chaos: { zh: '影子', en: 'shadow', ru: 'тень' },
}

export const THEME_IDS: ThemeId[] = ['general', 'animals', 'food', 'tech', 'nature', 'chaos']
