import type { PostData } from './utils'

/**
 * 站内文章搜索的纯函数实现。
 * 搜索面板与独立搜索页共用，避免两套打分/高亮逻辑漂移。
 */
export type SearchMode = 'text' | 'regex'

export type SearchHit = {
  post: PostData
  field: 'title' | 'summary' | 'content'
  snippet: string
  /** 文本模式下实际参与命中的词元，供 <Highlight> 使用 */
  terms: string[]
}

export type NormCache = Map<string, { title: string; summary: string; content: string }>

export function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 搜索归一化：统一全角/半角、中英标点与连续空白（NFKC + 小写）。
 * 只用于相关性打分，不改变实际展示文本，避免把「GPT-4」这类词拆坏。
 */
export function normalizeSearchText(input: string): string {
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[“”‘’"'`·•・\-_/\\|,，.。!！?？:：;；()（）\[\]【】{}<>《》]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const SegmenterCtor = (Intl as unknown as {
  Segmenter?: new (
    locale?: string,
    options?: { granularity: 'word' },
  ) => { segment(input: string): Iterable<{ segment: string; isWordLike?: boolean }> }
}).Segmenter

/**
 * 查询分词：优先用 Intl.Segmenter（中文按词切分），
 * 不支持时退回空白/标点切分。只保留非空词元并去重。
 */
export function tokenizeQuery(input: string): string[] {
  const trimmed = input.trim()
  if (!trimmed) return []
  const out: string[] = []
  if (SegmenterCtor) {
    try {
      const segmenter = new SegmenterCtor('zh-CN', { granularity: 'word' })
      for (const part of segmenter.segment(trimmed)) {
        if (!part.isWordLike) continue
        const token = normalizeSearchText(part.segment)
        if (token) out.push(token)
      }
    } catch {
      /* Segmenter 不可用时走下面的兜底 */
    }
  }
  if (out.length === 0) {
    out.push(...normalizeSearchText(trimmed).split(' ').filter(Boolean))
  }
  return [...new Set(out)]
}

/** 归一化后按「标题全等 > 标题前缀 > 标题包含 > 摘要 > 正文」打分。 */
function scoreExact(nq: string, title: string, summary: string, content: string): number {
  if (!nq) return 0
  const nqCompact = nq.replace(/ /g, '')
  const titleCompact = title.replace(/ /g, '')
  if (title === nq || (nqCompact && titleCompact === nqCompact)) return 1200
  if (title.startsWith(nq) || (nqCompact && titleCompact.startsWith(nqCompact))) return 900
  if (title.includes(nq)) return 650
  if (summary.includes(nq)) return 350
  if (content.includes(nq)) return 180
  return 0
}

/**
 * 多词 AND 打分：每个词元都必须命中标题/摘要/正文之一。
 * 标题全命中 > 摘要全命中 > 正文全命中 > 跨字段命中，保持与整句命中同一量级。
 */
function scoreTokens(tokens: string[], title: string, summary: string, content: string): number {
  if (tokens.length === 0) return 0
  const inTitle = tokens.every((token) => title.includes(token))
  if (inTitle) return 620 + tokens.length * 8
  const inSummary = tokens.every((token) => summary.includes(token))
  if (inSummary) return 340 + tokens.length * 4
  const inContent = tokens.every((token) => content.includes(token))
  if (inContent) return 170 + tokens.length * 2
  let sum = 0
  for (const token of tokens) {
    if (title.includes(token)) sum += 12
    else if (summary.includes(token)) sum += 5
    else if (content.includes(token)) sum += 2
    else return 0
  }
  return 120 + Math.min(40, sum)
}

function fieldForTokens(tokens: string[], title: string, summary: string, content: string): SearchHit['field'] {
  if (tokens.length > 0 && tokens.every((token) => title.includes(token))) return 'title'
  if (tokens.length > 0 && tokens.every((token) => summary.includes(token))) return 'summary'
  return content ? 'content' : 'summary'
}

function snippetFor(re: RegExp, text: string) {
  const m = re.exec(text)
  if (!m) return ''
  const start = Math.max(0, m.index - 36)
  const end = Math.min(text.length, m.index + m[0].length + 44)
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim()
  return (start > 0 ? '…' : '') + body + (end < text.length ? '…' : '')
}

/** 在调用方提供的归一化缓存上取数据；缓存按 slug + 正文长度失效。 */
function normalizer(cache: NormCache | undefined, post: PostData) {
  const key = `${post.slug}:${post.content?.length || 0}`
  const cached = cache?.get(key)
  if (cached) return cached
  const value = {
    title: normalizeSearchText(post.title || ''),
    summary: normalizeSearchText(post.summary || ''),
    content: normalizeSearchText(post.content || ''),
  }
  if (cache) {
    if (cache.size > 200) cache.clear()
    cache.set(key, value)
  }
  return value
}

/**
 * 统一搜索入口：文本模式支持多词 AND，正则模式匹配原始 Markdown/KaTeX 源码。
 * 返回按相关性、日期、原始顺序排序后的结果（默认最多 50 条）。
 */
export function searchPosts(
  posts: PostData[],
  query: string,
  mode: SearchMode,
  options: { cache?: NormCache; limit?: number } = {},
): { hits: SearchHit[]; regexError: boolean } {
  const q = query.trim()
  if (!q || posts.length === 0) return { hits: [], regexError: false }

  const tokens = mode === 'text' ? tokenizeQuery(q) : [q]
  const nq = mode === 'text' ? normalizeSearchText(q) : ''
  let re: RegExp
  try {
    re = new RegExp(mode === 'regex' ? q : tokens.map(escapeRegExp).join('|'), 'i')
  } catch {
    return { hits: [], regexError: mode === 'regex' }
  }

  const normCache = options.cache
  const scored: { hit: SearchHit; score: number; order: number }[] = []

  for (let i = 0; i < posts.length; i += 1) {
    const post = posts[i]!
    const raw = post.content || ''
    const titleText = post.title || ''
    const summaryText = post.summary || ''
    let score = 0
    let field: SearchHit['field'] | null = null

    if (mode === 'text') {
      const n = normalizer(normCache, post)
      const exact = scoreExact(nq, n.title, n.summary, n.content)
      const tokenScore = scoreTokens(tokens, n.title, n.summary, n.content)
      score = Math.max(exact, tokenScore)
      if (score > 0) {
        if (exact >= 650) field = 'title'
        else if (exact >= 350) field = 'summary'
        else if (exact > 0) field = 'content'
        else field = fieldForTokens(tokens, n.title, n.summary, n.content)
      }
    } else if (re.test(titleText)) {
      score = 500
      field = 'title'
    } else if (summaryText && re.test(summaryText)) {
      score = 300
      field = 'summary'
    } else if (raw && re.test(raw)) {
      score = 200
      field = 'content'
    }

    if (!field || score <= 0) continue
    const snippetSource = field === 'title' ? raw || summaryText : field === 'content' ? raw : summaryText
    const snippet = (snippetSource && re.test(snippetSource) ? snippetFor(re, snippetSource) : '') || summaryText.slice(0, 80)
    scored.push({
      hit: { post, field, snippet, terms: mode === 'text' ? tokens : [q] },
      score,
      order: i,
    })
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const ta = new Date(a.hit.post.date).getTime() || 0
    const tb = new Date(b.hit.post.date).getTime() || 0
    if (tb !== ta) return tb - ta
    return a.order - b.order
  })

  return {
    hits: scored.slice(0, options.limit ?? 50).map((entry) => entry.hit),
    regexError: false,
  }
}
