/**
 * 小游戏裁判的联网检索（自建 SearXNG）。
 *
 * 设计约束：
 * - 搜索由本 Worker 发起，经 Azure 网关的 /searx 反代到 SearXNG；token 只放请求头。
 * - 任何失败、超时、未配置都返回 null，调用方照常判定，绝不阻断游戏。
 * - 摘要按词缓存：成功 10 分钟、失败 60 秒，避免同一生僻词反复搜。
 * - 摘要来自公网，属于不可信数据：清洗掉控制字符、尖括号、花括号与反引号。
 */

import { getEnv, type ServerEnv } from './server-env.js'

const TIMEOUT_MS = 4_000
const OK_TTL_MS = 10 * 60 * 1000
const MISS_TTL_MS = 60 * 1000
const MAX_ENTRIES = 200

type SearchLang = 'zh' | 'en' | 'ru'

const mem = new Map<string, { at: number; text: string | null }>()

const LANG_PARAM: Record<SearchLang, string> = { zh: 'zh-CN', en: 'en', ru: 'ru' }

function normalizeWord(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase()
}

function buildQuery(word: string, lang: SearchLang): string {
  if (lang === 'zh') return `"${word}" 是什么意思 梗 出处`
  if (lang === 'ru') return `"${word}" что это мем значение`
  return `what is "${word}" meme meaning`
}

function cleanSnippet(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, ' ')
    .replace(/[<>{}`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function remember(key: string, text: string | null): void {
  mem.set(key, { at: Date.now(), text })
  if (mem.size > MAX_ENTRIES) mem.delete(mem.keys().next().value as string)
}

/** 搜索一个词的释义/梗；返回可直接塞进提示词的纯文本，失败返回 null */
export async function searchContext(
  word: string,
  lang: SearchLang,
  engines: string,
  envOverride?: Partial<ServerEnv>,
): Promise<string | null> {
  const env = envOverride ?? getEnv()
  const base = (env.BEATS_SEARCH_URL || '').trim().replace(/\/+$/, '')
  const token = (env.BEATS_SEARCH_TOKEN || '').trim()
  if (!base || !token) return null

  // SSRF 兜底：只允许 https（本地开发允许 localhost 的 http）
  try {
    const u = new URL(base)
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null
  } catch {
    return null
  }

  // 引擎白名单化：只接受字母数字和 . _ -，最多 10 个；空表示用 SearXNG 默认引擎
  const engineList = engines
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[a-z0-9._-]{1,30}$/.test(s))
    .slice(0, 10)
  const engineKey = engineList.join(',')

  const wordNorm = normalizeWord(word)
  if (!wordNorm) return null
  const key = `${lang}\u0000${wordNorm}\u0000${engineKey}`

  const hit = mem.get(key)
  if (hit && Date.now() - hit.at < (hit.text === null ? MISS_TTL_MS : OK_TTL_MS)) return hit.text

  try {
    const q = buildQuery(word.slice(0, 500), lang)
    const enginesParam = engineKey ? `&engines=${encodeURIComponent(engineKey)}` : ''
    const res = await fetch(
      `${base}/search?q=${encodeURIComponent(q)}&format=json&safesearch=0&language=${LANG_PARAM[lang]}${enginesParam}`,
      {
        headers: { 'X-Search-Token': token, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    )
    if (!res.ok) {
      remember(key, null)
      return null
    }
    const data = (await res.json()) as {
      results?: Array<{ title?: string; content?: string }>
    }
    const parts: string[] = []
    for (const r of (data.results ?? []).slice(0, 3)) {
      const title = cleanSnippet(r.title || '')
      const content = cleanSnippet(r.content || '')
      if (!content) continue
      parts.push(`${title ? `${title}: ` : ''}${content}`.slice(0, 240))
    }
    const text = parts.join('\n').slice(0, 800) || null
    remember(key, text)
    return text
  } catch {
    remember(key, null)
    return null
  }
}
