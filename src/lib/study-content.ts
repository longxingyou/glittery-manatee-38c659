/**
 * 后台学习中心的文档索引。
 *
 * 21 份 Markdown 直接从 D:\作业\学习资源 拷贝到 src/assets/study/docs，
 * 构建时以 raw 字符串打包；只有 /api/study 的服务端 handler 会读取它们，
 * 不会把整包资料带进客户端首屏 bundle。
 */
const modules = import.meta.glob('../assets/study/docs/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

export type StudyDocMeta = {
  slug: string
  order: number
  title: string
  group: string
  file: string
}

export type StudyDoc = StudyDocMeta & { body: string }

function groupOf(order: number, slug: string): string {
  if (slug.includes('Anki')) return 'Anki'
  if (order === 0) return '总览'
  if (order <= 2) return '语言'
  if (order <= 8) return '化学与教材'
  if (order <= 13) return '计划与社区'
  if (order <= 16) return '速查与工具'
  return 'Anki 与 CET'
}

function buildDoc(file: string, raw: string): StudyDoc {
  const fileName = file.split('/').pop() || file
  const slug = fileName.replace(/\.md$/i, '')
  const orderMatch = /^(\d+)/.exec(slug)
  const order = orderMatch ? Number(orderMatch[1]) : 999
  const titleMatch = /^#\s+(.+?)\s*$/m.exec(raw)
  const title = titleMatch ? titleMatch[1].trim() : slug
  return { slug, order, title, group: groupOf(order, slug), file: fileName, body: raw }
}

export const studyDocs: StudyDoc[] = Object.entries(modules)
  .map(([file, raw]) => buildDoc(file, raw))
  .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))

export function getStudyDoc(slug: string): StudyDoc | null {
  return studyDocs.find((d) => d.slug === slug) ?? null
}
