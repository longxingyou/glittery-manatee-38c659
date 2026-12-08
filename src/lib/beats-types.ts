/**
 * 「什么打败什么」的共享类型与常量。
 *
 * 只放类型/常量，不放任何运行时逻辑，客户端、Worker 路由与 Durable Object 都可安全引入。
 */

import type { Lang } from './beats-rules'

export type GameMode = 'solo' | 'daily' | 'practice'
export type GameStatus = 'playing' | 'judging' | 'over'
export type DailyCell = 'win' | 'lose' | 'pending'
export type DailyMark = 'win' | 'lose' | 'perfect' | 'freeze'

/** 多人房间主题词包 id；首词数据见 beats-words.ts */
export type ThemeId =
  | 'general' | 'animals' | 'food' | 'tech' | 'nature' | 'chaos'
  | 'myth' | 'space' | 'music' | 'sports' | 'weather'
  | 'school' | 'body' | 'history' | 'internet' | 'home'

export const DAILY_ROUNDS = 5
export const MAX_CHAIN = 200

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
  /** 本局辅助次数：用于分享评价折算有效分与含金量 */
  assists?: { hints: number; undos: number; retries: number }
  updatedAt: number
}

export interface DailyRecord {
  lastKey: string
  streak: number
  bestStreak: number
  key: string
  cells: DailyCell[]
  /** 最近 90 天的结果，用于日历热力图（win/lose/perfect/freeze） */
  history: Record<string, DailyMark>
  /** 可用的连胜冻结次数（最多 2） */
  freezes: number
}

export interface GameStats {
  runs: number
  wins: number
  best: number
  maxSpice: number
  dailyPerfect: number
  hintsUsed: number
  modes: Partial<Record<GameMode, number>>
}

export interface AchievementDef {
  id: string
  icon: string
}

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
