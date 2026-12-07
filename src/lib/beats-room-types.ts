/**
 * 多人房间的跨端协议：DO 的 publicState 输出与客户端 WebSocket 消息共用。
 *
 * 只放类型，不依赖 DOM / Workers，客户端与 Worker 都可安全引入。
 */

import type { Lang } from './beats-rules'
import type { ThemeId } from './beats-types'

export type RoomMode = 'duel' | 'elimination' | 'team' | 'buzzer' | 'blind' | 'audience'
export type RoomPhase = 'lobby' | 'turn' | 'submit' | 'vote' | 'reveal' | 'finished'

export interface RoomSettings {
  wager: boolean
  items: boolean
  audience: boolean
  /** 人不够时用明确标注的 AI 补位；断线也由 AI 接管一回合 */
  botFill: boolean
  timeoutSec: number
}

export interface RoomPlayerWire {
  id: string
  name: string
  score: number
  alive: boolean
  team: 'A' | 'B' | null
  ready: boolean
  connected: boolean
  isHost: boolean
  spectator: boolean
  bot?: boolean
  botStyle?: 'steady' | 'chaotic' | 'obscure'
  answered: boolean
  answer: string
  wager: number
  double: boolean
  items: { skip: number; double: number }
}

export interface RoundResultWire {
  playerId: string
  word: string
  verdict: 'win' | 'lose' | 'unknown'
  reason: string
  emoji: string
  spice: number
  at: number
}

export interface PendingVoteWire {
  playerId: string
  word: string
  verdict: 'win' | 'lose'
}

export interface RoomVotesWire {
  overturn: number
  uphold: number
  voters: string[]
  pending: PendingVoteWire | null
}

export interface RoomLogEntry {
  at: number
  kind: string
  text: string
}

export interface RoomModeConfig {
  min: number
  max: number
  turn: boolean
  teams: boolean
  audience: boolean
  timeout: number
}

/** DO publicState 的完整输出（客户端 RoomData 直接使用这个类型） */
export interface RoomWire {
  code: string
  mode: RoomMode
  lang: Lang
  theme: ThemeId
  settings: RoomSettings
  phase: RoomPhase
  round: number
  chain: string[]
  notes: Record<string, { reason: string; emoji: string; spice: number }>
  turnId: string | null
  deadline: number
  lastResult: RoundResultWire | null
  roundResults: RoundResultWire[]
  votes: RoomVotesWire
  winner: string | null
  hostId: string
  players: RoomPlayerWire[]
  youId: string | null
  log: RoomLogEntry[]
  cfg: RoomModeConfig
  raceTarget: number
  maxRounds: number
}

/** 客户端 → 服务端 WebSocket 消息 */
export type RoomClientMessage =
  | { type: 'ping' }
  | { type: 'ready'; ready: boolean }
  | { type: 'start' }
  | { type: 'again' }
  | { type: 'wager'; amount: number }
  | { type: 'item'; item: 'double' }
  | { type: 'skip' }
  | { type: 'submit'; word: string }
  | { type: 'vote'; overturn: boolean }
  | { type: 'leave' }

/** 服务端 → 客户端消息 */
export type RoomServerMessage =
  | { type: 'state'; state: RoomWire }
  | { type: 'toast'; code: string }
  | { type: 'pong' }
