/**
 * 「什么打败什么」的起始词/主题词包数据与归一化。
 *
 * 本模块零运行时依赖（只 import 类型），Worker / DO / 浏览器都能安全引入，
 * 避免服务端为了拿主题首词而把客户端 localStorage 存档模块拖进来。
 */

import type { Lang } from './beats-rules'
import type { ThemeId } from './beats-types'

export const START_ITEM: Record<Lang, string> = { zh: '石头', en: 'rock', ru: 'камень' }
export const START_EMOJI = '🪨'

/**
 * 每日挑战起始池：30 个词按 UTC 日期轮换（类似俄语工具箱每日一句的轮换思路），
 * 三语一一对应，且与下方主题词包的首词互不重复，避免每天/每局开局雷同。
 */
export const DAILY_STARTS: Record<Lang, string[]> = {
  zh: [
    '鸡蛋', '纸', '火', '水', '树', '蚂蚁', '影子', '风', '铁钉', '面包',
    '玻璃', '剪刀', '锤子', '奶酪', '细菌', '冰块', '太阳', '月亮', '乌云', '闪电',
    '磁铁', '钥匙', '锁', '蜡烛', '毛毛虫', '镜子', '肥皂', '盐', '乌龟', '蘑菇',
  ],
  en: [
    'egg', 'paper', 'fire', 'water', 'tree', 'ant', 'shadow', 'wind', 'nail', 'bread',
    'glass', 'scissors', 'hammer', 'cheese', 'bacteria', 'ice', 'sun', 'moon', 'cloud', 'lightning',
    'magnet', 'key', 'lock', 'candle', 'caterpillar', 'mirror', 'soap', 'salt', 'turtle', 'mushroom',
  ],
  ru: [
    'яйцо', 'бумага', 'огонь', 'вода', 'дерево', 'муравей', 'тень', 'ветер', 'гвоздь', 'хлеб',
    'стекло', 'ножницы', 'молоток', 'сыр', 'бактерия', 'лёд', 'солнце', 'луна', 'облако', 'молния',
    'магнит', 'ключ', 'замок', 'свеча', 'гусеница', 'зеркало', 'мыло', 'соль', 'черепаха', 'гриб',
  ],
}

export function normItem(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase()
}

/** 起始词 emoji：常规、每日挑战与主题词包的首词统一在这里登记，避免一律显示 🪨 */
export const START_WORD_EMOJI: Record<string, string> = {
  // 主题词包首词
  '石头': '🪨', 'rock': '🪨', 'камень': '🪨',
  '老鼠': '🐭', 'mouse': '🐭', 'мышь': '🐭',
  '披萨': '🍕', 'pizza': '🍕', 'пицца': '🍕',
  '手机': '📱', 'phone': '📱', 'телефон': '📱',
  '火山': '🌋', 'volcano': '🌋', 'вулкан': '🌋',
  '黑洞': '🕳️', 'black hole': '🕳️', 'чёрная дыра': '🕳️',
  '龙': '🐉', 'dragon': '🐉', 'дракон': '🐉',
  '火箭': '🚀', 'rocket': '🚀', 'ракета': '🚀',
  '鼓': '🥁', 'drum': '🥁', 'барабан': '🥁',
  '足球': '⚽', 'football': '⚽', 'футбол': '⚽',
  '台风': '🌀', 'typhoon': '🌀', 'тайфун': '🌀',
  '铅笔': '✏️', 'pencil': '✏️', 'карандаш': '✏️',
  '拳头': '👊', 'fist': '👊', 'кулак': '👊',
  '陶罐': '🏺', 'clay pot': '🏺', 'амфора': '🏺',
  '表情包': '😂', 'meme': '😂', 'мем': '😂',
  '椅子': '🪑', 'chair': '🪑', 'стул': '🪑',
  // 每日挑战首词
  '鸡蛋': '🥚', 'egg': '🥚', 'яйцо': '🥚',
  '纸': '📄', 'paper': '📄', 'бумага': '📄',
  '火': '🔥', 'fire': '🔥', 'огонь': '🔥',
  '水': '💧', 'water': '💧', 'вода': '💧',
  '树': '🌳', 'tree': '🌳', 'дерево': '🌳',
  '蚂蚁': '🐜', 'ant': '🐜', 'муравей': '🐜',
  '影子': '🌫️', 'shadow': '🌫️', 'тень': '🌫️',
  '风': '🌬️', 'wind': '🌬️', 'ветер': '🌬️',
  '铁钉': '🔩', 'nail': '🔩', 'гвоздь': '🔩',
  '面包': '🍞', 'bread': '🍞', 'хлеб': '🍞',
  '玻璃': '🪟', 'glass': '🪟', 'стекло': '🪟',
  '剪刀': '✂️', 'scissors': '✂️', 'ножницы': '✂️',
  '锤子': '🔨', 'hammer': '🔨', 'молоток': '🔨',
  '奶酪': '🧀', 'cheese': '🧀', 'сыр': '🧀',
  '细菌': '🦠', 'bacteria': '🦠', 'бактерия': '🦠',
  '冰块': '🧊', 'ice': '🧊', 'лёд': '🧊',
  '太阳': '☀️', 'sun': '☀️', 'солнце': '☀️',
  '月亮': '🌙', 'moon': '🌙', 'луна': '🌙',
  '乌云': '☁️', 'cloud': '☁️', 'облако': '☁️',
  '闪电': '⚡', 'lightning': '⚡', 'молния': '⚡',
  '磁铁': '🧲', 'magnet': '🧲', 'магнит': '🧲',
  '钥匙': '🔑', 'key': '🔑', 'ключ': '🔑',
  '锁': '🔒', 'lock': '🔒', 'замок': '🔒',
  '蜡烛': '🕯️', 'candle': '🕯️', 'свеча': '🕯️',
  '毛毛虫': '🐛', 'caterpillar': '🐛', 'гусеница': '🐛',
  '镜子': '🪞', 'mirror': '🪞', 'зеркало': '🪞',
  '肥皂': '🧼', 'soap': '🧼', 'мыло': '🧼',
  '盐': '🧂', 'salt': '🧂', 'соль': '🧂',
  '乌龟': '🐢', 'turtle': '🐢', 'черепаха': '🐢',
  '蘑菇': '🍄', 'mushroom': '🍄', 'гриб': '🍄',
}

export function startEmoji(word: string): string {
  const key = normItem(word)
  return Object.prototype.hasOwnProperty.call(START_WORD_EMOJI, key) ? START_WORD_EMOJI[key]! : ''
}

export function startEmojis(lang: Lang): Record<string, string> {
  const base = START_ITEM[lang]
  return { [normItem(base)]: startEmoji(base) || START_EMOJI }
}

/**
 * 每个主题词包只决定开局首词，后续仍可自由联想。
 * 16 个首词彼此不重复，也不与 DAILY_STARTS 重合，保证每周轮换与每日挑战都不会撞题。
 */
export const THEME_STARTS: Record<ThemeId, Record<Lang, string>> = {
  general: { zh: '石头', en: 'rock', ru: 'камень' },
  animals: { zh: '老鼠', en: 'mouse', ru: 'мышь' },
  food: { zh: '披萨', en: 'pizza', ru: 'пицца' },
  tech: { zh: '手机', en: 'phone', ru: 'телефон' },
  nature: { zh: '火山', en: 'volcano', ru: 'вулкан' },
  chaos: { zh: '黑洞', en: 'black hole', ru: 'чёрная дыра' },
  myth: { zh: '龙', en: 'dragon', ru: 'дракон' },
  space: { zh: '火箭', en: 'rocket', ru: 'ракета' },
  music: { zh: '鼓', en: 'drum', ru: 'барабан' },
  sports: { zh: '足球', en: 'football', ru: 'футбол' },
  weather: { zh: '台风', en: 'typhoon', ru: 'тайфун' },
  school: { zh: '铅笔', en: 'pencil', ru: 'карандаш' },
  body: { zh: '拳头', en: 'fist', ru: 'кулак' },
  history: { zh: '陶罐', en: 'clay pot', ru: 'амфора' },
  internet: { zh: '表情包', en: 'meme', ru: 'мем' },
  home: { zh: '椅子', en: 'chair', ru: 'стул' },
}

export const THEME_IDS: ThemeId[] = [
  'general', 'animals', 'food', 'tech', 'nature', 'chaos',
  'myth', 'space', 'music', 'sports', 'weather',
  'school', 'body', 'history', 'internet', 'home',
]
