/**
 * 多人房间的纯规则：模式配置、每局上限、AI 补位文案与选词策略。
 *
 * 不依赖 Durable Object / 存储，方便单测；DO 只负责状态机与网络。
 */

import type { Lang } from './beats-rules'
import type { RoomMode, RoomModeConfig } from './beats-room-types'

export const MODE_CFG: Record<RoomMode, RoomModeConfig> = {
  duel: { min: 2, max: 2, turn: true, teams: false, audience: false, timeout: 60 },
  elimination: { min: 3, max: 8, turn: true, teams: false, audience: false, timeout: 45 },
  team: { min: 4, max: 8, turn: true, teams: true, audience: false, timeout: 45 },
  buzzer: { min: 2, max: 8, turn: false, teams: false, audience: false, timeout: 20 },
  blind: { min: 2, max: 8, turn: false, teams: false, audience: false, timeout: 45 },
  audience: { min: 3, max: 8, turn: true, teams: false, audience: true, timeout: 45 },
}

export const RACE_TARGET = 7
export const MAX_ROUNDS = 12
export const VOTE_MS = 15_000
export const BOT_MS = 1_700

export type BotStyle = 'steady' | 'chaotic' | 'obscure'

export const BOT_NAMES: Record<Lang, string[]> = {
  zh: ['AI · 稳健', 'AI · 整活', 'AI · 冷门', 'AI · 杠精', 'AI · 慢热', 'AI · 暴走', 'AI · 学术'],
  en: ['AI · Steady', 'AI · Chaotic', 'AI · Obscure', 'AI · Nitpick', 'AI · Warmup', 'AI · Wild', 'AI · Academic'],
  ru: ['AI · Ровный', 'AI · Дерзкий', 'AI · Редкий', 'AI · Зануда', 'AI · Разогрев', 'AI · Дикий', 'AI · Учёный'],
}

/** 没有玩家提示时的通用兜底词：不保证赢，但保证 AI 能出招 */
export const BOT_FALLBACK: Record<Lang, string[]> = {
  zh: ['时间', '重力', '黑洞', '洪水', '推土机', '冬天', '噪音'],
  en: ['time', 'gravity', 'a black hole', 'a flood', 'a bulldozer', 'winter', 'noise'],
  ru: ['время', 'гравитация', 'чёрная дыра', 'наводнение', 'бульдозер', 'зима', 'шум'],
}

/** 按人格从候选词里选一个：稳健取第一个、冷门取最后一个、整活随机 */
export function chooseBotWord(pool: string[], style: BotStyle): string {
  if (!pool.length) return ''
  if (style === 'steady') return pool[0]!
  if (style === 'obscure') return pool[pool.length - 1]!
  return pool[Math.floor(Math.random() * pool.length)]!
}
