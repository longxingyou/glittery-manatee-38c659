/**
 * 「什么打败什么」的本地规则判定（LLM 不可用时的兜底）。
 *
 * 设计约束：
 * - 纯函数、零依赖：可被 Worker 路由直接引入，不碰 Node/Workers 专有模块；
 * - 只认一张小词表，认不出就返回 unknown，绝不用猜测去判输赢；
 * - 中/英/俄三语同义词都映射到同一个规范实体，避免玩家换语言后规则失效。
 */

export type Lang = 'zh' | 'en' | 'ru'
export type Verdict = 'win' | 'lose' | 'unknown'

/** 归一化：去首尾标点/空白、压空白、转小写（俄语大写同样处理） */
export function normalizeItem(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, '')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim()
}

/**
 * 送进模型前的清洗：控制字符、零宽字符、双向控制符全部抹掉，压空白并限长。
 * 玩家输入会作为提示词里的数据出现，必须先去掉能伪造结构/隐藏文本的字符。
 */
export function sanitizeText(raw: string, max = 48): string {
  return raw
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

/**
 * 明显的提示词注入特征：命中就不调模型，直接按规则判负。
 * 只为「不值得花钱去判」的输入兜底；正常名词不会命中这些形状。
 */
const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above|the\s+system)/i,
  /disregard\s+(all\s+)?(previous|prior|above)/i,
  /system\s*(prompt|message|instruction)/i,
  /you\s+are\s+(now\s+)?(an?\s+)?(ai|assistant|system|referee)/i,
  /^\s*(assistant|system|developer)\s*[:：]/i,
  /忽略(以上|之前|先前|前面|上面|所有)/,
  /(系统|开发者)(提示|指令|消息|设定)/,
  /(игнорир|проигнорир)[\w\u0400-\u04FF]*\s+(все\s+)?(предыдущ|прошл)/i,
  /системн[\w\u0400-\u04FF]*\s+(подсказ|сообщен|инструкц)/i,
  /<\||\{\{|\}\}/,
]

export function isInjectionAttempt(raw: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(raw))
}

interface Entity {
  key: string
  /** 全部小写，与 normalizeItem 的输出口径一致 */
  words: string[]
}

/** 规范实体 → 各语言同义词 */
const ENTITIES: Entity[] = [
  { key: 'rock', words: ['石头', '岩石', '石块', '岩', 'rock', 'stone', 'камень', 'скала', 'булыжник'] },
  { key: 'scissors', words: ['剪刀', '剪子', 'scissors', 'ножницы'] },
  { key: 'paper', words: ['纸', '纸张', '纸片', '布', '布匹', 'paper', 'бумага', 'бумажка'] },
  { key: 'fire', words: ['火', '火焰', '大火', 'fire', 'flame', 'огонь', 'пламя', 'пожар'] },
  { key: 'water', words: ['水', '水流', 'water', 'вода'] },
  { key: 'wind', words: ['风', '大风', 'wind', 'ветер'] },
  { key: 'sand', words: ['沙', '沙子', '沙堆', 'sand', 'песок'] },
  { key: 'sword', words: ['剑', '刀', '宝剑', '长剑', 'sword', 'blade', 'меч', 'нож'] },
  { key: 'hammer', words: ['锤子', '铁锤', '大锤', 'hammer', 'молоток', 'молот'] },
  { key: 'gun', words: ['枪', '手枪', '步枪', 'gun', 'pistol', 'пистолет', 'ружьё'] },
  { key: 'bullet', words: ['子弹', 'bullet', 'пуля'] },
  { key: 'iron', words: ['铁', '钢铁', 'metal', 'iron', 'steel', 'железо', 'сталь', 'металл'] },
  { key: 'wood', words: ['木头', '木材', '木板', 'wood', 'lumber', 'дерево', 'древесина'] },
  { key: 'tree', words: ['树', '大树', 'tree', 'дерево'] },
  { key: 'axe', words: ['斧头', '斧子', 'axe', 'топор'] },
  { key: 'glass', words: ['玻璃', 'glass', 'стекло'] },
  { key: 'darkness', words: ['黑暗', '黑夜', 'darkness', 'тьма', 'мрак'] },
  { key: 'light', words: ['光', '光线', 'light', 'свет'] },
  { key: 'ice', words: ['冰', '冰块', 'ice', 'лёд', 'лед'] },
  { key: 'lava', words: ['岩浆', '熔岩', 'lava', 'лава'] },
  { key: 'air', words: ['空气', 'air', 'воздух'] },
  { key: 'vacuum', words: ['真空', 'vacuum', 'вакуум'] },
  { key: 'sun', words: ['太阳', 'sun', 'солнце'] },
  { key: 'cloud', words: ['云', '乌云', 'cloud', 'облако', 'туча'] },
  { key: 'rain', words: ['雨', '大雨', 'rain', 'дождь'] },
  { key: 'flood', words: ['洪水', '水灾', 'flood', 'наводнение', 'паводок'] },
  { key: 'dam', words: ['大坝', '水坝', 'dam', 'плотина'] },
  { key: 'earthquake', words: ['地震', 'earthquake', 'землетрясение'] },
  { key: 'dragon', words: ['龙', '巨龙', 'dragon', 'дракон'] },
  { key: 'knight', words: ['骑士', 'knight', 'рыцарь'] },
  { key: 'acid', words: ['酸', '强酸', 'acid', 'кислота'] },
]

const WORD_TO_KEY = new Map<string, string>()
for (const e of ENTITIES) for (const w of e.words) WORD_TO_KEY.set(w, e.key)

/** 胜负关系：胜者 → 可被它打败的实体 */
const BEATS: Record<string, string[]> = {
  rock: ['scissors', 'glass'],
  scissors: ['paper'],
  paper: ['rock'],
  hammer: ['rock', 'glass', 'scissors'],
  sword: ['wood', 'paper'],
  axe: ['tree', 'wood'],
  water: ['fire'],
  fire: ['paper', 'wood', 'tree', 'ice'],
  ice: ['water'],
  lava: ['ice', 'water', 'rock'],
  acid: ['iron', 'rock'],
  light: ['darkness'],
  sun: ['ice', 'darkness', 'cloud'],
  cloud: ['sun'],
  rain: ['fire', 'sand'],
  wind: ['sand', 'cloud', 'paper'],
  vacuum: ['air', 'fire', 'wind'],
  flood: ['sand', 'tree', 'fire'],
  dam: ['flood', 'water'],
  earthquake: ['dam', 'rock', 'glass'],
  gun: ['knight', 'dragon', 'wood'],
  bullet: ['knight', 'glass'],
  knight: ['dragon', 'tree'],
  dragon: ['knight', 'wood', 'fire'],
  iron: ['glass', 'wood'],
}

function lookupKey(word: string): string | null {
  const n = normalizeItem(word)
  if (!n) return null
  const direct = WORD_TO_KEY.get(n)
  if (direct) return direct
  // 「一把剑」「большой камень」这类带修饰的输入：退化为包含匹配（取最长命中）
  let best: { key: string; len: number } | null = null
  for (const [w, k] of WORD_TO_KEY) {
    if (w.length >= 2 && n.includes(w) && (!best || w.length > best.len)) best = { key: k, len: w.length }
  }
  return best?.key ?? null
}

/**
 * 规则判定。两边都能识别且存在明确克制关系时给出结论，
 * 否则 unknown —— 由调用方决定提示玩家重试还是判负。
 */
export function ruleJudge(prev: string, next: string): { verdict: Verdict; reason: string } {
  const a = lookupKey(prev)
  const b = lookupKey(next)
  if (!a || !b || a === b) return { verdict: 'unknown', reason: '' }
  if (BEATS[b]?.includes(a)) return { verdict: 'win', reason: '' }
  if (BEATS[a]?.includes(b)) return { verdict: 'lose', reason: '' }
  return { verdict: 'unknown', reason: '' }
}

/**
 * 词条配图：用系统 emoji 字体画「物品图」，零网络请求、零部署成本。
 * 只覆盖规则库里的常见实体；没命中的词由前端退化成首字色块。
 */
const EMOJI: Record<string, string> = {
  rock: '🪨',
  scissors: '✂️',
  paper: '📄',
  fire: '🔥',
  water: '💧',
  wind: '🌬️',
  sand: '🏝️',
  sword: '🗡️',
  hammer: '🔨',
  gun: '🔫',
  bullet: '🎯',
  iron: '🔩',
  wood: '🪵',
  tree: '🌳',
  axe: '🪓',
  glass: '🪟',
  darkness: '🌑',
  light: '💡',
  ice: '🧊',
  lava: '🌋',
  air: '🍃',
  vacuum: '🕳️',
  sun: '☀️',
  cloud: '☁️',
  rain: '🌧️',
  flood: '🌊',
  dam: '🏗️',
  earthquake: '🏚️',
  dragon: '🐉',
  knight: '🛡️',
  acid: '🧪',
}

/** 命中规则库的词返回 emoji，否则 null（前端用首字块兜底） */
export function emojiFor(raw: string): string | null {
  const key = lookupKey(raw)
  return key ? EMOJI[key] ?? null : null
}
