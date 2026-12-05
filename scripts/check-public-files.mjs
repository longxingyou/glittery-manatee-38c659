#!/usr/bin/env node
/**
 * 部署后公开文件一致性检查。
 *
 * 目标：只要有一篇已发布文章没出现在 llms.txt / sitemap.xml / RSS / JSON Feed 里，
 * 就让脚本以非零状态退出，避免“发了文章但机器可读入口忘更新”。
 *
 * 用法：
 *   node scripts/check-public-files.mjs
 *   node scripts/check-public-files.mjs --base http://localhost:3002 --attempts 1
 */
const args = process.argv.slice(2)
const getArg = (name, fallback = '') => {
  const index = args.indexOf(name)
  return index >= 0 ? (args[index + 1] || fallback) : fallback
}
const base = (getArg('--base', process.env.PUBLIC_BASE_URL || 'https://loong.me.uk')).replace(/\/$/, '')
const attempts = Math.max(1, Number(getArg('--attempts', '3')) || 3)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function fetchText(path, accept = '*/*') {
  const url = new URL(path, base)
  url.searchParams.set('__check', `${Date.now()}-${Math.random().toString(36).slice(2)}`)
  const res = await fetch(url, { headers: { accept }, cache: 'no-store' })
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`)
  return res.text()
}

async function checkOnce() {
  const [indexText, llms, sitemap, rssZh, rssEn, rssRu, feedZh, feedEn, feedRu, skill] = await Promise.all([
    fetchText('/api/search-index', 'application/json'),
    fetchText('/llms.txt', 'text/plain'),
    fetchText('/sitemap.xml', 'application/xml'),
    fetchText('/rss.xml?raw=1&lang=zh', 'application/rss+xml'),
    fetchText('/rss.xml?raw=1&lang=en', 'application/rss+xml'),
    fetchText('/rss.xml?raw=1&lang=ru', 'application/rss+xml'),
    fetchText('/feed.json?lang=zh', 'application/feed+json'),
    fetchText('/feed.json?lang=en', 'application/feed+json'),
    fetchText('/feed.json?lang=ru', 'application/feed+json'),
    fetchText('/skill.md', 'text/markdown'),
  ])

  const index = JSON.parse(indexText)
  const items = Array.isArray(index.items) ? index.items : []
  const slugs = [...new Set(items.filter((item) => item && item.status !== 'draft' && item.slug).map((item) => String(item.slug)))]

  const rss = rssZh + rssEn + rssRu
  const feedUrls = new Set()
  for (const text of [feedZh, feedEn, feedRu]) {
    const feed = JSON.parse(text)
    for (const item of Array.isArray(feed.items) ? feed.items : []) {
      const raw = item.url || item.id || ''
      try {
        feedUrls.add(decodeURIComponent(raw))
      } catch {
        feedUrls.add(raw)
      }
    }
  }

  const problems = []
  for (const slug of slugs) {
    const encoded = encodeURIComponent(slug)
    if (!llms.includes(`/posts/${encoded}`)) problems.push(`llms.txt 缺少 ${slug}`)
    if (!sitemap.includes(`/posts/${encoded}`)) problems.push(`sitemap.xml 缺少 ${slug}`)
    if (!rss.includes(`/posts/${encoded}`)) problems.push(`RSS 缺少 ${slug}`)
    if (![...feedUrls].some((url) => url.endsWith(`/posts/${slug}`))) problems.push(`JSON Feed 缺少 ${slug}`)
  }

  if (!llms.includes('# Syntax Garden')) problems.push('llms.txt 缺少站点标题')
  if (!sitemap.includes('<urlset')) problems.push('sitemap.xml 不是合法 urlset')
  if (!skill.includes('## Available read actions')) problems.push('skill.md 缺少 read actions 段落')

  return { slugs, problems }
}

async function main() {
  let lastError = ''
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const { slugs, problems } = await checkOnce()
      if (problems.length === 0) {
        console.log(`[public-check] OK：${slugs.length} 篇已发布文章均出现在 llms.txt / sitemap.xml / RSS / JSON Feed，skill.md 可读。`)
        return
      }
      lastError = problems.slice(0, 20).join('\n')
      console.error(`[public-check] 第 ${attempt}/${attempts} 次检查失败（${problems.length} 项）：\n${lastError}`)
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      console.error(`[public-check] 第 ${attempt}/${attempts} 次请求失败：${lastError}`)
    }
    if (attempt < attempts) await sleep(3000)
  }
  console.error(`[public-check] 放弃：${base}`)
  process.exitCode = 1
}

main().catch((error) => {
  console.error('[public-check] 未捕获错误：', error)
  process.exitCode = 1
})
