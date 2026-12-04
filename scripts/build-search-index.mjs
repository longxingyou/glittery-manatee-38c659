/**
 * 构建期站内搜索索引：读取 content/posts/*.md，生成 public/search-index.json。
 *
 * 背景：搜索面板原先在打开时调用 publishedPostsFn({ includeContent: true })，
 * 这会让每次搜索都绕开 KV/HTML 缓存直接查 Neon（含全文）。本地索引把这个成本
 * 挪到构建期：静态文章全文随构建产物发布，前端按需加载，搜索零 DB。
 *
 * 运行时机：vite build 之前（deploy/build 脚本已串联），产物会被 Vite 复制到 dist/client。
 * DB 动态文章的全文由 /api/search-index 的 KV 索引补充；本文件是离线/兜底来源。
 */
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const postsDir = path.join(root, 'content', 'posts')
const outFile = path.join(root, 'public', 'search-index.json')
const MAX_CONTENT_CHARS = 30_000

function parseFrontmatter(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw)
  if (!match) return { data: {}, content: raw }
  const data = {}
  for (const line of match[1].split(/\r?\n/)) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (!m) continue
    const key = m[1]
    let value = m[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (value.startsWith('[')) {
      try {
        value = JSON.parse(value)
      } catch {
        value = value.slice(1, -1).split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
      }
    }
    data[key] = value
  }
  return { data, content: raw.slice(match[0].length) }
}

/** 粗略去 Markdown：保留可读正文，去掉代码块、公式、链接目标与标记符号 */
function plainText(md) {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$[^$\n]*\$/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^[>\s]*[#*+-]+\s*/gm, ' ')
    .replace(/[`*_~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function slugify(title) {
  return String(title || '')
    .toLowerCase()
    .replace('.md', '')
    .replace(/[^\w-]+/g, '_')
}

async function main() {
  let files = []
  try {
    files = (await readdir(postsDir)).filter((f) => f.endsWith('.md'))
  } catch {
    console.warn('[search-index] content/posts 不存在，跳过')
    return
  }
  const items = []
  for (const file of files) {
    const raw = await readFile(path.join(postsDir, file), 'utf8')
    const { data, content } = parseFrontmatter(raw)
    if (!data.title || !data.date) continue
    items.push({
      id: null,
      slug: data.slug || slugify(data.title),
      title: String(data.title),
      summary: String(data.summary || ''),
      content: plainText(content).slice(0, MAX_CONTENT_CHARS),
      categories: Array.isArray(data.categories) ? data.categories.map(String) : [],
      date: String(data.date),
      readingTime: Math.max(2, Math.ceil(plainText(content).length / 500)),
      status: 'published',
      source: 'static',
      updatedAt: null,
      language: 'zh',
      translationKey: null,
      downloadable: data.download === true || data.download === 'true',
      author: data.author ? String(data.author) : '',
      series: data.series ? String(data.series) : null,
      seriesOrder: Number(data.seriesOrder) || 0,
    })
  }
  items.sort((a, b) => String(b.date).localeCompare(String(a.date)))
  await mkdir(path.dirname(outFile), { recursive: true })
  await writeFile(outFile, JSON.stringify({ v: 1, generatedAt: new Date().toISOString(), items }), 'utf8')
  console.log(`[search-index] ${items.length} 篇静态文章 → public/search-index.json`)
}

main().catch((err) => {
  console.warn(`[search-index] 生成失败（部署继续）：${err?.message ?? err}`)
  process.exit(0)
})
