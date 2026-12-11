/**
 * 把 public/library/web.json 里的多文件课程站部署到 Cloudflare Pages，
 * 并把 pages.dev 预览地址回写到 web.json 的 previewUrl 字段。
 *
 * 用法：
 *   node scripts/deploy-library-sites.mjs --only=15        # 只部署第 15 个（试跑）
 *   node scripts/deploy-library-sites.mjs                  # 部署所有未部署的站点
 *   node scripts/deploy-library-sites.mjs --force          # 全部重新部署
 *   node scripts/deploy-library-sites.mjs --dry-run        # 只打印计划
 *   node scripts/deploy-library-sites.mjs --only=1 --force # 单站重建索引并部署
 *   node scripts/deploy-library-sites.mjs --no-search      # 跳过 Pagefind 索引
 *
 * 说明：
 * - 部署根目录是站点自身根（web.json 的 dir），保留 index.html 的相对路径。
 * - 每个站点单独一个 Pages 项目（sg-lib-<序号>-<ascii 名>），单站 < 2 万文件。
 * - 每个站点部署成功后立即回写 web.json，中断后可续跑。
 * - 默认在临时副本上生成 Pagefind 站内搜索索引，并给每个 HTML 注入浮动搜索入口；
 *   --max-fragments 400 把索引碎片控制在小体积，部署前有 19,500 文件数保护。
 * - Pages 单文件上限 25 MiB：超限资源不参与直传，而是复用 OSCA 中已有的
 *   长签名直链（按资料库目录匹配），匹配不到则上传到 OSCA 的
 *   `web-assets/<project>/...` 并生成签名直链；部署前在暂存副本里重写引用。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = process.env.OPEN_LIBRARY_ROOT || 'D:/作业/学习资源/开放资料库'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..')
const WEB_FILE = path.join(REPO, 'public', 'library', 'web.json')
const ASSET_STATE = path.join(HERE, '.library-sites-assets.json')

const args = process.argv.slice(2)
const opt = (name, def) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.split('=').slice(1).join('=') : def
}
const ONLY = Number(opt('only', '0')) || 0
const FORCE = args.includes('--force')
const DRY = args.includes('--dry-run')
// 默认给每个课程站生成 Pagefind 站内搜索；--no-search 可跳过
const SEARCH = !args.includes('--no-search')
const PAGE_MAX_FILES = 19500

const data = JSON.parse(fs.readFileSync(WEB_FILE, 'utf8'))

function projectName(site, index) {
  const ascii = String(site.name)
    .normalize('NFKD')
    .replace(/[^\x00-\x7F]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const base = `sg-lib-${String(index + 1).padStart(2, '0')}${ascii ? `-${ascii}` : ''}`
  return base.slice(0, 58).replace(/-+$/g, '')
}

// 自定义域名（已绑定到对应 Pages 项目）；新增站点时在这里补一行即可，
// 未列出的项目继续使用 <project>.pages.dev。
const CUSTOM_DOMAINS = {
  'sg-lib-01-mit-ocw-18-02sc': 'mit-18-02sc.loong.me.uk',
  'sg-lib-02-mit-ocw-18-01sc': 'mit-18-01sc.loong.me.uk',
  'sg-lib-03-mit-ocw-18-03sc': 'mit-18-03sc.loong.me.uk',
  'sg-lib-04-mit-ocw-3-091': 'mit-3-091.loong.me.uk',
  'sg-lib-05-mit-ocw-5-111sc': 'mit-5-111sc.loong.me.uk',
  'sg-lib-06-mit-ocw-5-60': 'mit-5-60.loong.me.uk',
  'sg-lib-07-mit-ocw-18-06': 'mit-18-06.loong.me.uk',
  'sg-lib-08-mit-ocw-3-012': 'mit-3-012.loong.me.uk',
  'sg-lib-09-mit-ocw-10-37': 'mit-10-37.loong.me.uk',
  'sg-lib-10-mit-ocw-3-064': 'mit-3-064.loong.me.uk',
  'sg-lib-11-mit-ocw-5-12-i': 'mit-5-12.loong.me.uk',
  'sg-lib-12-mit-ocw-3-032': 'mit-3-032.loong.me.uk',
  'sg-lib-13-mit-ocw-3-063': 'mit-3-063.loong.me.uk',
  'sg-lib-14-public': 'awesome-russian.loong.me.uk',
  'sg-lib-15-mit-ocw-es-258': 'mit-es-258.loong.me.uk',
  'sg-lib-15-html': 'python-chem.loong.me.uk',
  'sg-lib-16-pennstate-matse202': 'pennstate-matse202.loong.me.uk',
}

function run(command, argv, cwd) {
  const res = spawnSync(command, argv, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
  })
  return {
    ok: res.status === 0,
    status: res.status,
    out: `${res.stdout || ''}\n${res.stderr || ''}`.trim(),
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Pages 免费版单文件上限 25 MiB。超限文件（个别课程站的讲义 PDF）无法直传：
// 复制一份临时目录并排除它们，避免整个站点部署失败。
const MAX_FILE = 25 * 1024 * 1024
function stageIfNeeded(name, dir, forceStage = false) {
  const big = []
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile() && fs.statSync(full).size > MAX_FILE) big.push(path.relative(dir, full))
    }
  }
  walk(dir)
  if (big.length === 0 && !forceStage) return { dir, big }
  const staged = path.join(os.tmpdir(), 'sg-pages-stage', name)
  fs.rmSync(staged, { recursive: true, force: true })
  fs.mkdirSync(path.dirname(staged), { recursive: true })
  const blocked = new Set(big.map((p) => path.resolve(dir, p)))
  fs.cpSync(dir, staged, {
    recursive: true,
    filter: (src) => !blocked.has(path.resolve(src)),
  })
  return { dir: staged, big }
}

/* ── OSCA 直链：超限资源改由对象存储提供 ── */
const posix = (p) => p.split(path.sep).join('/')
const sha256hex = (s) => crypto.createHash('sha256').update(s).digest('hex')
const hmac256 = (key, msg) => crypto.createHmac('sha256', key).update(msg).digest()

/** 与 publish-open-library.mjs 相同的严格 S3 路径编码（强制编码 !'()*） */
const encodeKey = (key) =>
  key
    .split('/')
    .map((s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()))
    .join('/')

function readOscaConfig() {
  try {
    const devVars = fs.readFileSync(path.join(REPO, '.dev.vars'), 'utf8')
    const env = (key) => {
      const m = new RegExp('^' + key + '=(.*)$', 'm').exec(devVars)
      return m ? m[1].trim().replace(/^"|"$/g, '') : ''
    }
    const endpoint = env('OSCA_ENDPOINT').replace(/\/+$/, '')
    const accessKey = env('OSCA_ACCESS_KEY')
    const secretKey = env('OSCA_SECRET_KEY')
    if (!endpoint || !accessKey || !secretKey) return null
    return { endpoint, accessKey, secretKey, region: env('OSCA_REGION') || 'us-east-1' }
  } catch {
    return null
  }
}
const OSCA = readOscaConfig()
const OSCA_BUCKET = '22058-open-library'
const OSCA_EXPIRES = 4102444800

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    fs.createReadStream(file).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex'))).on('error', reject)
  })
}

async function putObject(key, file, contentType) {
  const size = fs.statSync(file).size
  const payloadHash = await sha256File(file)
  const url = new URL(`${OSCA.endpoint}/${OSCA_BUCKET}/${encodeKey(key)}`)
  const amzDate = new Date().toISOString().replace(/[:\-]|\.\d{3}/g, '')
  const dateStamp = amzDate.slice(0, 8)
  const headers = {
    host: url.host,
    'content-type': contentType,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  }
  const signedKeys = Object.keys(headers).sort()
  const canonicalHeaders = signedKeys.map((k) => `${k}:${headers[k].trim()}\n`).join('')
  const signedHeaders = signedKeys.join(';')
  const canonicalRequest = ['PUT', url.pathname, '', canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const scope = `${dateStamp}/${OSCA.region}/s3/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n')
  let k = hmac256('AWS4' + OSCA.secretKey, dateStamp)
  k = hmac256(k, OSCA.region)
  k = hmac256(k, 's3')
  k = hmac256(k, 'aws4_request')
  const signature = crypto.createHmac('sha256', k).update(stringToSign).digest('hex')
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${OSCA.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  headers['content-length'] = String(size)
  const res = await fetch(url.toString(), {
    method: 'PUT',
    headers,
    body: fs.createReadStream(file),
    duplex: 'half',
  })
  if (!res.ok) throw new Error(`OSCA PUT ${res.status}: ${(await res.text()).slice(0, 160)}`)
}

function publicUrl(key) {
  const resource = `/${OSCA_BUCKET}/${encodeKey(key)}`
  const stringToSign = `GET\n\n\n${OSCA_EXPIRES}\n${resource}`
  const signature = crypto.createHmac('sha1', OSCA.secretKey).update(stringToSign).digest('base64')
  return `${OSCA.endpoint}${resource}?AWSAccessKeyId=${encodeURIComponent(OSCA.accessKey)}&Expires=${OSCA_EXPIRES}&Signature=${encodeURIComponent(signature)}`
}

const CONTENT_TYPES = {
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
}

// 资料库里已上传过同一文件时，直接复用其长签名直链，避免重复上传。
let libraryUrls = null
function loadLibraryUrls() {
  if (libraryUrls) return libraryUrls
  libraryUrls = new Map()
  const dir = path.join(REPO, 'public', 'library', 'books')
  if (!fs.existsSync(dir)) return libraryUrls
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    try {
      const payload = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
      for (const collection of payload.collections || []) {
        for (const file of collection.files || []) {
          if (file.p && file.u) libraryUrls.set(String(file.p).replace(/\\/g, '/'), file.u)
        }
      }
    } catch { /* 单个分片损坏不影响部署 */ }
  }
  return libraryUrls
}

const assetState = fs.existsSync(ASSET_STATE) ? JSON.parse(fs.readFileSync(ASSET_STATE, 'utf8')) : {}
function saveAssetState() {
  fs.writeFileSync(ASSET_STATE, JSON.stringify(assetState, null, 2))
}

/** 超限文件 → OSCA 直链（优先复用资料库，其次上传到 web-assets/） */
async function ensureAssetUrl(project, site, rel, absPath) {
  const relPosix = posix(rel)
  const siteRel = `${String(site.dir).replace(/\\/g, '/')}/${relPosix}`
  const existing = loadLibraryUrls().get(siteRel)
  if (existing) return existing

  const stat = fs.statSync(absPath)
  const stateKey = `${project}/${relPosix}`
  const cached = assetState[stateKey]
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.url

  if (!OSCA) throw new Error('OSCA 配置缺失（检查 .dev.vars）')
  const key = `web-assets/${project}/${relPosix}`
  const type = CONTENT_TYPES[path.extname(absPath).toLowerCase()] || 'application/octet-stream'
  await putObject(key, absPath, type)
  const url = publicUrl(key)
  assetState[stateKey] = { size: stat.size, mtimeMs: stat.mtimeMs, url }
  saveAssetState()
  return url
}

const TEXT_EXTS = new Set(['.html', '.htm', '.js', '.mjs', '.cjs', '.json', '.css', '.xml', '.md', '.txt', '.svg'])
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 在暂存副本里把指向超限文件的相对路径改为 OSCA 直链 */
function rewriteReferences(dir, assets) {
  let changed = 0
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      if (!TEXT_EXTS.has(path.extname(entry.name).toLowerCase())) continue
      const text = fs.readFileSync(full, 'utf8')
      let next = text
      for (const { rel, url } of assets) {
        const relPosix = posix(rel)
        if (!next.includes(relPosix.split('/').pop())) continue
        // 匹配 0 个或多个 ./ ../ 前缀 + 相对路径（兼容反斜杠）
        const pattern = new RegExp(`(?:\\.\\.?[\\\\/])*${relPosix.split('/').map(escapeRe).join('[\\\\/]')}`, 'g')
        next = next.replace(pattern, url)
      }
      if (next !== text) { fs.writeFileSync(full, next); changed++ }
    }
  }
  walk(dir)
  return changed
}

/** 生成 Pagefind 索引、投放搜索入口脚本，并做 Pages 文件数保护。
 *  只在临时暂存目录里操作，不改动源站。 */
const SEARCH_SCRIPT = path.join(HERE, 'pagefind-search.js')
// 用 location.origin 注入，避免课程站的 <base href> 把 /pagefind 解析到外站
const SEARCH_TAG = '<script>(function(){var s=document.createElement("script");'
  + 's.src=location.origin+"/pagefind/sg-search.js";s.defer=true;document.head.appendChild(s)})()</script>'

function buildSearchIndex(dir) {
  const started = Date.now()
  const res = run(
    'npx',
    ['pagefind', '--site', dir, '--max-fragments', '400', '--exclude-selectors', 'nav,header,footer', '--quiet'],
    REPO,
  )
  if (!res.ok) return { ok: false, error: `pagefind 失败：\n${res.out.slice(-1200)}` }

  const bundle = path.join(dir, 'pagefind')
  if (!fs.existsSync(bundle)) return { ok: false, error: 'pagefind 输出目录不存在' }
  fs.copyFileSync(SEARCH_SCRIPT, path.join(bundle, 'sg-search.js'))

  // 注入浮动搜索入口（跳过 pagefind 自身，幂等）
  let injected = 0
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name)
      if (entry.isDirectory()) {
        if (full === bundle) continue
        walk(full)
        continue
      }
      if (!/\.html?$/i.test(entry.name)) continue
      const html = fs.readFileSync(full, 'utf8')
      if (html.includes('/pagefind/sg-search.js')) continue
      const next = /<\/body>/i.test(html)
        ? html.replace(/<\/body>/i, `${SEARCH_TAG}\n</body>`)
        : `${html}\n${SEARCH_TAG}\n`
      fs.writeFileSync(full, next)
      injected++
    }
  }
  walk(dir)

  // 统计文件数（Pages 单站 20,000 硬上限）
  let files = 0
  let bytes = 0
  const count = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name)
      if (entry.isDirectory()) count(full)
      else if (entry.isFile()) {
        files++
        bytes += fs.statSync(full).size
      }
    }
  }
  count(dir)
  if (files > PAGE_MAX_FILES) {
    return { ok: false, error: `文件数 ${files} 超过保护阈值 ${PAGE_MAX_FILES}（Pages 上限 20,000）` }
  }

  let indexBytes = 0
  const countIndex = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name)
      if (entry.isDirectory()) countIndex(full)
      else if (entry.isFile()) indexBytes += fs.statSync(full).size
    }
  }
  countIndex(bundle)

  return {
    ok: true,
    injected,
    files,
    bytes,
    indexBytes,
    seconds: Math.max(1, Math.round((Date.now() - started) / 1000)),
  }
}

let failed = 0
for (let i = 0; i < data.sites.length; i++) {
  const site = data.sites[i]
  const index = i + 1
  if (ONLY && index !== ONLY) continue
  if (site.previewUrl && !FORCE) {
    console.log(`[${index}/${data.sites.length}] 跳过（已有预览）${site.name}`)
    continue
  }
  const dir = path.join(ROOT, site.dir)
  const entry = path.join(dir, 'index.html')
  if (!fs.existsSync(entry)) {
    console.error(`[${index}] 缺少 index.html：${dir}`)
    failed++
    continue
  }
  const name = projectName(site, i)
  console.log(`[${index}/${data.sites.length}] ${site.name}\n  dir=${dir}\n  project=${name}`)
  if (DRY) continue

  const create = run('npx', ['wrangler', 'pages', 'project', 'create', name, '--production-branch=main'], REPO)
  if (!create.ok && !/already exists|project.*exists/i.test(create.out)) {
    console.error(`  创建项目失败：\n${create.out.slice(-800)}`)
    failed++
    continue
  }

  const staged = stageIfNeeded(name, dir, SEARCH)
  if (staged.big.length) {
    console.log('  超过 25 MiB，改由 OSCA 直链提供：')
    const assets = []
    let assetFailed = false
    for (const rel of staged.big) {
      try {
        const url = await ensureAssetUrl(name, site, rel, path.join(dir, rel))
        assets.push({ rel, url })
        console.log(`    - ${rel}`)
      } catch (err) {
        console.error(`    - ${rel} 转存失败：${err.message}`)
        assetFailed = true
      }
    }
    if (assetFailed) {
      if (staged.dir !== dir) fs.rmSync(staged.dir, { recursive: true, force: true })
      failed++
      continue
    }
    const rewritten = rewriteReferences(staged.dir, assets)
    console.log(`    引用重写：${rewritten} 个文件`)
  }
  if (SEARCH) {
    const search = buildSearchIndex(staged.dir)
    if (!search.ok) {
      console.error(`  ${search.error}`)
      if (staged.dir !== dir) fs.rmSync(staged.dir, { recursive: true, force: true })
      failed++
      continue
    }
    console.log(
      `  站内搜索：${search.injected} 个入口 · 索引 ${(search.indexBytes / 1024 / 1024).toFixed(2)} MB`
      + ` · 总计 ${search.files} 文件 · 用时 ${search.seconds}s`,
    )
  }
  const deploy = run(
    'npx',
    ['wrangler', 'pages', 'deploy', staged.dir, '--project-name', name, '--branch', 'main', '--commit-dirty=true'],
    REPO,
  )
  if (staged.dir !== dir) fs.rmSync(staged.dir, { recursive: true, force: true })
  if (!deploy.ok) {
    console.error(`  部署失败：\n${deploy.out.slice(-1200)}`)
    failed++
    continue
  }
  const match = deploy.out.match(/https:\/\/[a-z0-9]+\.([a-z0-9-]+)\.pages\.dev/i)
  const previewUrl = `https://${CUSTOM_DOMAINS[name] ?? `${name}.pages.dev`}`
  console.log(`  完成：${match ? match[0] : previewUrl}${CUSTOM_DOMAINS[name] ? ` → ${previewUrl}` : ''}`)
  site.previewUrl = previewUrl
  fs.writeFileSync(WEB_FILE, JSON.stringify(data))
  await sleep(1500)
}

console.log(failed ? `\n完成，失败 ${failed} 个。` : '\n全部完成。')
process.exitCode = failed ? 1 : 0
