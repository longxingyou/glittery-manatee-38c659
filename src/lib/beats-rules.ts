/**
 * 「什么打败什么」的输入处理工具。
 *
 * 胜负已全部交给裁判模型（见 beats-llm.ts），这里只保留与判定无关的纯函数：
 * - sanitizeText：送进模型前的清洗，抹掉控制符/零宽字符/双向控制符；
 * - isInjectionAttempt：明显的提示词注入特征，命中就不花钱调模型；
 * - normalizeItem：去重与缓存键用的归一化。
 *
 * 约束：纯函数、零依赖，可被 Worker 路由直接引入，不碰 Node/Workers 专有模块。
 */

export type Lang = 'zh' | 'en' | 'ru'
export type Verdict = 'win' | 'lose' | 'unknown'

/** 匿名客户端标识：周榜去重、runId 签发与房间玩家 id 共用同一格式 */
export const CLIENT_ID_PATTERN = /^[A-Za-z0-9_-]{6,40}$/

export function isClientId(raw: unknown): raw is string {
  return typeof raw === 'string' && CLIENT_ID_PATTERN.test(raw)
}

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
 * 明显的提示词注入特征：命中就不调模型，直接判负。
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

/**
 * 昵称清洗：控制字符、尖括号、反引号、零宽字符全部去掉，并过滤常见侮辱词。
 * 公开周榜与房间共用；命中屏蔽词时替换为中性昵称，而不是拒绝玩家。
 */
const NICK_BLOCKED = [
  'fuck', 'shit', 'bitch', 'cunt', 'nigger', 'faggot', 'retard',
  'бляд', 'сука', 'хуй', 'пизд', 'ебат', 'мудак',
  '傻逼', '操你', '婊子', '贱人', '死妈', '尼玛',
]

export function sanitizeNickname(raw: string, fallback = 'Player', max = 24): string {
  const cleaned = sanitizeText(raw, max)
    .replace(/[<>`]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}\p{Extended_Pictographic} _.\-·]/gu, '')
    .trim()
  const lower = cleaned.toLowerCase()
  if (!cleaned || NICK_BLOCKED.some((word) => lower.includes(word))) return fallback
  return cleaned.slice(0, max)
}
