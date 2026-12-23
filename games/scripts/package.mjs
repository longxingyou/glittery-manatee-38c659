#!/usr/bin/env node
/**
 * 将单个游戏的构建产物打包成可直接上传到 Cloudflare Pages 的静态站。
 * 超过 20 MiB 的文件自动按字节分片（Pages 单文件上限 25 MiB），由宿主页面在浏览器内拼接。
 * 用法：node games/scripts/package.mjs --game brogue --stage <dir> --out <site-dir>
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// Pages 不支持 Range，且不稳定的网络容易在大文件传输中重置连接：
// 用 4 MiB 分片把单次失败的重传代价降到最低（宿主页会自动重试）。
const CHUNK_SIZE = 4 * 1024 * 1024

const SPECS = {
  brogue: {
    title: 'Brogue CE',
    subtitle: 'A tactical roguelike of deadly creatures, environmental traps and ancient artifacts.',
    host: 'games/standalone/brogue/index.html',
    license: 'AGPL-3.0-or-later',
    licenseUrl: (tag) => `https://github.com/BrogueCE/BrogueCE/blob/${tag}/LICENSE.txt`,
  },
  cdda: {
    title: 'Cataclysm: Dark Days Ahead',
    subtitle: 'An open-world survival roguelike with deep crafting, building and emergent freedom.',
    host: 'games/standalone/cdda/index.html',
    license: 'GPL-3.0-or-later (code) / CC-BY-SA-3.0 (content)',
    licenseUrl: (tag) => `https://github.com/CleverRaven/Cataclysm-DDA/blob/${encodeURIComponent(tag)}/LICENSE.txt`,
    // CDDA 资源很大：每个文件用自己的内容哈希目录，翻译等局部更新时 128 MiB wasm 继续命中浏览器缓存。
    contentAddressed: true,
    offlineWorker: 'games/standalone/cdda/sw.js',
  },
}

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    if (!key.startsWith('--')) continue
    out[key.slice(2)] = argv[i + 1]
    i++
  }
  return out
}

function safeSegment(value) {
  return String(value).replace(/[^A-Za-z0-9._-]+/g, '_')
}

function hashFileContent(src) {
  const hash = crypto.createHash('sha256')
  const fd = fs.openSync(src, 'r')
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  try {
    let position = 0
    while (true) {
      const read = fs.readSync(fd, buffer, 0, buffer.length, position)
      if (!read) break
      hash.update(buffer.subarray(0, read))
      position += read
    }
  } finally {
    fs.closeSync(fd)
  }
  return hash.digest('hex').slice(0, 10)
}

function splitFile(src, destDir, name) {
  const stat = fs.statSync(src)
  const parts = Math.ceil(stat.size / CHUNK_SIZE)
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  const urls = []
  const fd = fs.openSync(src, 'r')
  try {
    const buffer = Buffer.allocUnsafe(CHUNK_SIZE)
    for (let i = 0; i < parts; i++) {
      const chunkName = `${stem}.part-${String(i).padStart(3, '0')}${ext}`
      const dest = path.join(destDir, chunkName)
      fs.mkdirSync(destDir, { recursive: true })
      let remaining = Math.min(CHUNK_SIZE, stat.size - i * CHUNK_SIZE)
      let offset = 0
      while (remaining > 0) {
        const read = fs.readSync(fd, buffer, 0, Math.min(remaining, buffer.length), i * CHUNK_SIZE + offset)
        if (!read) throw new Error(`unexpected EOF while splitting ${name}`)
        fs.appendFileSync(dest, buffer.subarray(0, read))
        offset += read
        remaining -= read
      }
      urls.push(chunkName)
    }
  } finally {
    fs.closeSync(fd)
  }
  return { urls, size: stat.size, sizes: Array.from({ length: parts }, (_, i) => Math.min(CHUNK_SIZE, stat.size - i * CHUNK_SIZE)) }
}

const args = parseArgs(process.argv.slice(2))
const game = args.game
const spec = SPECS[game]
if (!spec) throw new Error(`unknown game: ${game}`)
const stage = path.resolve(args.stage || path.join(ROOT, 'games/.build/stage', game))
const out = path.resolve(args.out || path.join(ROOT, 'games/.build/site', game))
const metaPath = path.join(stage, 'meta.json')
const filesSpecPath = path.join(stage, 'files.json')
if (!fs.existsSync(metaPath)) throw new Error(`missing ${metaPath}; run the release-info step first`)
if (!fs.existsSync(filesSpecPath)) throw new Error(`missing ${filesSpecPath}`)

const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
const filesSpec = JSON.parse(fs.readFileSync(filesSpecPath, 'utf8'))
const tag = meta.tag
// 资源目录带内容指纹，避免同一 tag 下重新打包（例如打补丁、调整分片策略）后命中旧的 immutable 缓存
const revisionHash = crypto.createHash('sha256').update(String(CHUNK_SIZE))
for (const file of filesSpec.files) {
  const filePath = path.join(stage, file.path || file.name)
  revisionHash.update('\0').update(file.name).update('\0').update(String(fs.statSync(filePath).size)).update('\0')
  revisionHash.update(fs.readFileSync(filePath))
}
const revision = revisionHash.digest('hex').slice(0, 10)
const versionDirName = `${safeSegment(tag)}-${revision}`
const versionPrefix = `v/${versionDirName}`

fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
fs.copyFileSync(path.join(ROOT, spec.host), path.join(out, 'index.html'))

function storeFile(src, prefix, name) {
  const stat = fs.statSync(src)
  const destName = safeSegment(name)
  if (stat.size <= CHUNK_SIZE) {
    fs.mkdirSync(path.join(out, prefix), { recursive: true })
    fs.copyFileSync(src, path.join(out, prefix, destName))
    return {
      size: stat.size,
      urls: [`${prefix}/${destName}`],
      sizes: [stat.size],
      split: false,
    }
  }
  const splitDir = path.join(out, prefix, 'chunks', destName)
  const { urls, sizes } = splitFile(src, splitDir, destName)
  return {
    size: stat.size,
    urls: urls.map((u) => `${prefix}/chunks/${destName}/${u}`),
    sizes,
    split: true,
  }
}

function filePrefix(src) {
  return spec.contentAddressed
    ? `v/${safeSegment(tag)}-${hashFileContent(src)}`
    : versionPrefix
}

const manifestFiles = {}
const totalSizes = {}
for (const file of filesSpec.files) {
  const src = path.join(stage, file.path || file.name)
  if (!fs.existsSync(src)) throw new Error(`missing staged file: ${src}`)
  manifestFiles[file.name] = {
    role: file.role || null,
    ...storeFile(src, filePrefix(src), file.name),
  }
  totalSizes[file.name] = fs.statSync(src).size
}

const manifestLanguages = {}
for (const lang of filesSpec.languages || []) {
  const src = path.join(stage, lang.path)
  if (!fs.existsSync(src)) throw new Error(`missing staged language file: ${src}`)
  manifestLanguages[lang.lang] = {
    name: lang.name || path.basename(src),
    rawSize: lang.rawSize || null,
    ...storeFile(src, filePrefix(src), lang.name || path.basename(src)),
  }
}

const licenses = []
for (const item of filesSpec.licenses || []) {
  const src = path.join(stage, item.path)
  if (!fs.existsSync(src)) continue
  const destName = safeSegment(item.name)
  fs.copyFileSync(src, path.join(out, destName))
  licenses.push({ label: item.label, url: `/${destName}` })
}

const manifest = {
  game,
  title: spec.title,
  subtitle: spec.subtitle,
  tag,
  revision,
  version: meta.name || tag,
  commit: meta.commit || null,
  commitShort: meta.commitShort || null,
  publishedAt: meta.publishedAt || null,
  builtAt: new Date().toISOString(),
  repo: meta.repo,
  releaseUrl: meta.releaseUrl,
  sourceUrl: meta.sourceUrl,
  license: spec.license,
  licenseUrl: spec.licenseUrl(tag),
  files: manifestFiles,
  languages: manifestLanguages,
  licenses,
}
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
fs.writeFileSync(
  path.join(out, 'version.json'),
  JSON.stringify({ game, tag, version: manifest.version, commit: manifest.commit, builtAt: manifest.builtAt }, null, 2) + '\n',
)
fs.writeFileSync(
  path.join(out, '_headers'),
  [
    '/index.html',
    '  Cache-Control: no-cache',
    '/manifest.json',
    '  Cache-Control: no-cache',
    '/version.json',
    '  Cache-Control: no-cache',
    '/sw.js',
    '  Cache-Control: no-cache',
    '/v/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
  ].join('\n'),
)

if (spec.offlineWorker) {
  const workerSrc = path.join(ROOT, spec.offlineWorker)
  if (fs.existsSync(workerSrc)) {
    fs.copyFileSync(workerSrc, path.join(out, 'sw.js'))
  }
}

const human = (n) => `${(n / 1024 / 1024).toFixed(2)} MiB`
console.log(`[package] ${spec.title} ${tag} -> ${out}`)
for (const [name, info] of Object.entries(manifestFiles)) {
  console.log(`  ${name}: ${human(info.size)}${info.split ? ` split into ${info.urls.length} chunks` : ''}`)
}
