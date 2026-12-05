import { useMemo, type ReactNode } from 'react'

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 把命中的关键词包成 <mark>。
 * 文本模式按词元高亮（多词 AND 时每个词都能亮）；正则模式直接使用原始表达式。
 * 正则错误或零宽匹配时原样返回文本。
 */
export function Highlight({
  text,
  terms,
  regex = false,
}: {
  text: string
  terms: string[]
  regex?: boolean
}) {
  const nodes = useMemo<ReactNode>(() => {
    const list = terms.map((term) => term.trim()).filter(Boolean)
    if (!text || list.length === 0) return text
    let re: RegExp
    try {
      re = regex
        ? new RegExp(list[0], 'gi')
        : new RegExp(list.map(escapeRegExp).join('|'), 'gi')
    } catch {
      return text
    }
    const out: ReactNode[] = []
    let last = 0
    let match: RegExpExecArray | null
    while ((match = re.exec(text))) {
      if (match[0] === '') {
        re.lastIndex += 1
        continue
      }
      if (match.index > last) out.push(text.slice(last, match.index))
      out.push(<mark key={`${match.index}-${match[0]}`}>{match[0]}</mark>)
      last = match.index + match[0].length
      if (out.length > 60) break
    }
    if (last === 0) return text
    if (last < text.length) out.push(text.slice(last))
    return out
  }, [text, terms, regex])
  return <>{nodes}</>
}
