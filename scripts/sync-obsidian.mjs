#!/usr/bin/env node
/**
 * Obsidian vault → content/posts 单向同步（默认只预览，不写文件）。
 *
 * 用法：
 *   node scripts/sync-obsidian.mjs --vault "D:/Notes"            # 预览
 *   node scripts/sync-obsidian.mjs --vault "D:/Notes" --write    # 实际写入
 *
 * 约定：
 * - 跳过 .obsidian/.trash/node_modules 与以 . 开头的文件；
 * - 目录内出现 .nopublish / .private 时整棵子树跳过；
 * - frontmatter 里 publish:false / draft:true / visibility:private 的笔记跳过；
 * - 缺失的 title/date/summary/categories 会补默认值，保证 content-collections 能编译；
 * - ![[图片]] 会复制到 public/attachments 并改写为 /attachments/<文件名>；
 * - [[slug|文字]] 会改写为站内 /posts/<slug> 链接（不做删除，避免误伤手写文章）。
 *
 * 该脚本不参与 build/deploy，只在需要从 Obsidian 批量导入时手动运行。
 */
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)

function argValue(name, fallback = '') {
  const index = args.indexOf(name)
  return index >= 0 ? (args[index + 1] || '') : fallback
}

const vaultDir = path.resolve(argValue('--vault', process.env.OBSIDIAN_VAULT || path.join(root, '..', 'obsidian')))
const postsDir = path.join(root, 'content', 'posts')
const attachmentsDir = path.join(root, 'public', 'attachments')
const write = args.includes('--write')
const force = args.includes('--force')

const SKIP_DIRS = new Set(['.obsidian', '.trash', 'node_modules', '.git'])
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg'])

function toPosix(value) {
  return value.split(path.sep).join('/')
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\.md$/i, '')
    .replace(/[^\w-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'untitled'
}

function stripOrderPrefix(name) {
  return name.replace(/^\d+(?:[\s._-]+|$)/, '').trim() || name
}

function dateFromMtime(ms) {
  return new Date(ms).toISOString().slice(0, 10)
}

function splitFrontmatter(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw)
  if (!match) return { data: {}, body: raw, hasFrontmatter: false }
  const data = {}
  for (const line of match[1].split(/\r?\n/)) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (!m) continue
    let value = m[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    data[m[1]] = value
  }
  return { data, body: raw.slice(match[0].length), hasFrontmatter: true }
}

function yamlValue(value) {
  if (Array.isArray(value)) return `[${value.map((item) => JSON.stringify(String(item))).join(', ')}]`
  return JSON.stringify(String(value))
}

function buildFrontmatter(data) {
  const lines = ['---']
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || value === null || value === '') continue
    lines.push(`${key}: ${yamlValue(value)}`)
  }
  lines.push('---', '')
  return lines.join('\n')
}

async function walk(dir, onFile, onSkipDir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const names = new Set(entries.map((entry) => entry.name))
  if (names.has('.nopublish') || names.has('.private')) {
    onSkipDir?.(dir)
    return
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      await walk(abs, onFile, onSkipDir)
    } else if (entry.isFile()) {
      await onFile(abs)
    }
  }
}

function rewriteLinks(body, attachmentByName) {
  let out = body.replace(/!\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g, (full, target, alias) => {
    const clean = String(target).trim()
    const ext = path.extname(clean).toLowerCase()
    if (!IMAGE_EXT.has(ext)) return full
    const name = path.basename(clean)
    const targetPath = attachmentByName.get(name)
    if (!targetPath) return full
    const alt = (alias || path.basename(name, ext)).replace(/^\d+(?:x\d+)?$/, '')
    return `![${alt}](/attachments/${encodeURIComponent(name)})`
  })
  out = out.replace(/\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g, (full, target, heading, alias) => {
    const slug = String(target).trim().replace(/\.md$/i, '')
    if (!slug) return full
    const label = alias || (heading ? `${slug} > ${heading}` : slug)
    const anchor = heading ? `#${String(heading).trim().toLowerCase().replace(/\s+/g, '-')}` : ''
    return `[${label}](/posts/${encodeURIComponent(slug)}${anchor})`
  })
  return out
}

async function main() {
  const vaultStat = await stat(vaultDir).catch(() => null)
  if (!vaultStat?.isDirectory()) {
    console.error(`[obsidian] vault 不存在：${vaultDir}`)
    console.error('用 --vault <path> 或环境变量 OBSIDIAN_VAULT 指定 Obsidian 仓库。')
    process.exitCode = 1
    return
  }

  const files = []
  const attachments = new Map()
  const skipped = []

  await walk(vaultDir, async (abs) => {
    const rel = toPosix(path.relative(vaultDir, abs))
    if (/\.md$/i.test(abs)) {
      files.push({ abs, rel })
      return
    }
    if (IMAGE_EXT.has(path.extname(abs).toLowerCase())) {
      attachments.set(path.basename(abs), abs)
    }
  }, (dir) => skipped.push(toPosix(path.relative(vaultDir, dir))))

  let planned = 0
  let written = 0

  for (const file of files) {
    const raw = await readFile(file.abs, 'utf8')
    const { data, body } = splitFrontmatter(raw)
    if (/^(false|no)$/i.test(data.publish ?? '')) continue
    if (/^(true|yes)$/i.test(data.draft ?? '')) continue
    if (String(data.visibility || '').toLowerCase() === 'private') continue
    if (typeof data.categories === 'string') {
      data.categories = data.categories
        .replace(/^\[|\]$/g, '')
        .split(',')
        .map((item) => item.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean)
    }

    const info = await stat(file.abs)
    const name = path.basename(file.abs, path.extname(file.abs))
    data.title ||= stripOrderPrefix(name)
    data.date ||= dateFromMtime(info.mtimeMs)
    data.summary ||= ''
    data.categories ||= []
    data.slug ||= slugify(data.title)

    const content = rewriteLinks(body, attachments)
    const target = path.join(postsDir, file.rel)
    const output = `${buildFrontmatter(data)}${content}`

    planned += 1
    let changed = true
    const prev = await readFile(target, 'utf8').catch(() => null)
    if (prev === output) changed = false
    if (prev && !force) {
      // 目标已存在且内容不同：默认不覆盖，避免冲掉手写修改
      changed = false
    }
    console.log(`[obsidian] ${changed ? (write ? 'write' : 'plan ') : 'skip '} ${toPosix(path.relative(root, target))}`)
    if (write && changed) {
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, output, 'utf8')
      written += 1
    }

    for (const match of body.matchAll(/!\[\[([^\]|]+?)(?:\|[^\]]+)?\]\]/g)) {
      const targetName = path.basename(String(match[1]).trim())
      const source = attachments.get(targetName)
      if (!source) continue
      const destination = path.join(attachmentsDir, targetName)
      console.log(`[obsidian] ${write ? 'copy ' : 'plan '} public/attachments/${targetName}`)
      if (write) {
        await mkdir(attachmentsDir, { recursive: true })
        await copyFile(source, destination)
      }
    }
  }

  console.log('')
  console.log(`[obsidian] vault: ${vaultDir}`)
  console.log(`[obsidian] 笔记 ${files.length} 篇，计划 ${planned} 篇，写入 ${written} 篇${skipped.length ? `，跳过目录 ${skipped.length} 个` : ''}`)
  if (!write) console.log('[obsidian] 这是预览模式；确认后加 --write 实际写入。')
}

main().catch((error) => {
  console.error('[obsidian] 同步失败：', error)
  process.exitCode = 1
})
