/**
 * 「什么打败什么」的浏览器本地存储：存档、每日记录、统计、成就、图鉴、昵称、自定义标准。
 *
 * 只在浏览器调用；Node/Worker 引入本模块不会产生副作用。
 */

import type { Lang } from './beats-rules'
import {
  DAILY_ROUNDS,
  MAX_CHAIN,
  type AchievementDef,
  type CodexEntry,
  type DailyCell,
  type DailyMark,
  type DailyRecord,
  type GameMode,
  type GameStats,
  type GameStatus,
  type SavedNote,
  type SavedGame,
} from './beats-types'
import { pruneDailyHistory } from './beats-daily'
import { START_ITEM, normItem, startEmoji, startEmojis } from './beats-words'

/** 本地存档版本：小改动递增小数位，避免旧结构被误读 */
const SAVE_KEY = 'sg-beats-state-v1.01'
const STATS_KEY = 'sg-beats-stats-v1.01'
const CODEX_KEY = 'sg-beats-codex-v1.01'
const ACH_KEY = 'sg-beats-achievements-v1.01'
const NAME_KEY = 'sg-beats-player-name'
const DAILY_KEY = 'sg-beats-daily-v1.01'
const CRITERIA_KEY = 'sg-beats-criteria-v1.01'
const CODEX_MAX = 500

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
    assists: { hints: 0, undos: 0, retries: 0 },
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
    const chain = data.chain.slice(0, MAX_CHAIN).map((w) => String(w).slice(0, 500))
    const emojis = data.emojis && typeof data.emojis === 'object' ? (data.emojis as Record<string, string>) : startEmojis(lang)
    // 修复旧版本把任意模式的起始词都记成 🪨 的存档
    const firstEmoji = startEmoji(chain[0] || '')
    if (firstEmoji) emojis[normItem(chain[0]!)] = firstEmoji
    return {
      v: 1,
      lang,
      mode,
      chain,
      notes: data.notes && typeof data.notes === 'object' ? (data.notes as Record<string, SavedNote>) : {},
      emojis,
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
      assists: data.assists && typeof data.assists === 'object'
        ? {
            hints: Math.max(0, Math.min(99, Number(data.assists.hints) || 0)),
            undos: Math.max(0, Math.min(99, Number(data.assists.undos) || 0)),
            retries: Math.max(0, Math.min(99, Number(data.assists.retries) || 0)),
          }
        : undefined,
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
