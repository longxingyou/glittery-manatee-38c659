/**
 * 开放资料库发布管道：把本地公开资料上传到 OSCA `22058-open-library`，
 * 并用 SigV2 长签名（Expires≈2100）生成静态直链与站内目录。
 *
 * 用法：
 *   node scripts/publish-open-library.mjs --only=pdf --limit=3 --concurrency=2   # 试跑
 *   node scripts/publish-open-library.mjs --only=all --concurrency=4            # 全量
 *   node scripts/publish-open-library.mjs --only=catalog                        # 只重建目录
 *
 * 产物：
 *   public/library/index.json              总目录（分类、计数、分片文件名）
 *   public/library/books/<n>.json          按一级分类拆分的 PDF 清单
 *   public/library/notebooks.json          .ipynb → 单文件 HTML 清单
 *   public/library/web.json                多文件 HTML 课程站清单（Phase 3 上 Pages 用）
 *
 * 说明：
 * - 只上传 PDF 与 notebook 转换后的 HTML；视频沿用 22058-course / 22058-mit 两个桶。
 * - 多文件课程站（相对路径资源）不在 OSCA 发布，只登记元数据，后续部署到 Cloudflare Pages。
 * - 断点续传靠 scripts/.open-library-state.json（key → size/mtime）。
 * - 全程只读写 OSCA 与本地产物，不触碰 Neon / KV / D1。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = process.env.OPEN_LIBRARY_ROOT || 'D:/作业/学习资源/开放资料库'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..')
const OUT_DIR = path.join(REPO, 'public', 'library')
const STATE_FILE = path.join(HERE, '.open-library-state.json')
const TITLE_FILE = path.join(HERE, '.open-library-titles.json')
const TITLE_CACHE_VERSION = 8
const NB_TMP = path.join(process.env.TEMP || REPO, 'sg-open-library-nb')
const BUCKET = '22058-open-library'
const EXPIRES = 4102444800

const args = process.argv.slice(2)
const opt = (name, def) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.split('=').slice(1).join('=') : def
}
const ONLY = opt('only', 'all')
const LIMIT = Number(opt('limit', '0')) || 0
const CONCURRENCY = Math.max(1, Number(opt('concurrency', '4')) || 4)
const DRY = args.includes('--dry-run')

/* ── 配置 ── */
const devVars = fs.readFileSync(path.join(REPO, '.dev.vars'), 'utf8')
const env = (k) => {
  const m = new RegExp('^' + k + '=(.*)$', 'm').exec(devVars)
  return m ? m[1].trim().replace(/^"|"$/g, '') : ''
}
const ENDPOINT = env('OSCA_ENDPOINT').replace(/\/+$/, '')
const ACCESS_KEY = env('OSCA_ACCESS_KEY')
const SECRET_KEY = env('OSCA_SECRET_KEY')
const REGION = env('OSCA_REGION') || 'us-east-1'
if (!ENDPOINT || !ACCESS_KEY || !SECRET_KEY) throw new Error('OSCA 配置缺失（检查 .dev.vars）')

const sha256hex = (s) => crypto.createHash('sha256').update(s).digest('hex')
const hmac256 = (key, msg) => crypto.createHmac('sha256', key).update(msg).digest()
/**
 * S3 路径编码：encodeURIComponent 会保留 ! ' ( ) * 原样，
 * 而 OSCA 网关在计算签名时把这些字符当作 %XX，导致 SignatureDoesNotMatch。
 * 文件名里的括号（如 "xxx (4th).pdf"、"[23] xxx"）必须强制编码。
 */
const encodeKey = (key) =>
  key
    .split('/')
    .map((s) =>
      encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()),
    )
    .join('/')
const posix = (p) => p.split(path.sep).join('/')

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256')
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject)
  })
}

/** SigV4 PUT（流式上传，支持大文件） */
async function putObject(key, file, contentType) {
  const size = fs.statSync(file).size
  const payloadHash = await sha256File(file)
  const url = new URL(`${ENDPOINT}/${BUCKET}/${encodeKey(key)}`)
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
  const scope = `${dateStamp}/${REGION}/s3/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n')
  let k = hmac256('AWS4' + SECRET_KEY, dateStamp)
  k = hmac256(k, REGION)
  k = hmac256(k, 's3')
  k = hmac256(k, 'aws4_request')
  const signature = crypto.createHmac('sha256', k).update(stringToSign).digest('hex')
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${ACCESS_KEY}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  headers['content-length'] = String(size)
  const res = await fetch(url.toString(), {
    method: 'PUT',
    headers,
    body: fs.createReadStream(file),
    duplex: 'half',
  })
  if (!res.ok) throw new Error(`PUT ${res.status}: ${(await res.text()).slice(0, 200)}`)
}

/** SigV2 长签名静态直链（与现有视频直链同一种） */
function publicUrl(key) {
  const encoded = encodeKey(key)
  const resource = `/${BUCKET}/${encoded}`
  const stringToSign = `GET\n\n\n${EXPIRES}\n${resource}`
  const sig = crypto.createHmac('sha1', SECRET_KEY).update(stringToSign).digest('base64')
  return `${ENDPOINT}/${BUCKET}/${encoded}?AWSAccessKeyId=${encodeURIComponent(ACCESS_KEY)}&Expires=${EXPIRES}&Signature=${encodeURIComponent(sig)}`
}

const sizeLabel = (bytes) => {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(2)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/* ── 扫描 ── */
const SKIP = new Set(['.git', 'node_modules', '.obsidian', '.ipynb_checkpoints', '__pycache__'])
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.isFile()) out.push(full)
  }
  return out
}

/* ── 状态 ── */
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) } catch { return { files: {} } }
}
function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state))
}

/* ── 并发池 ── */
async function pool(items, worker, concurrency) {
  let next = 0
  let done = 0
  const runners = Array.from({ length: concurrency }, async () => {
    while (next < items.length) {
      const i = next++
      await worker(items[i], i, items.length)
      done++
    }
  })
  await Promise.all(runners)
  return done
}

async function uploadOne(state, { key, file, contentType, label }) {
  const stat = fs.statSync(file)
  const prev = state.files[key]
  if (prev && prev.size === stat.size && prev.mtimeMs === stat.mtimeMs) return 'skip'
  if (DRY) return 'dry'
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await putObject(key, file, contentType)
      state.files[key] = { size: stat.size, mtimeMs: stat.mtimeMs }
      return 'ok'
    } catch (e) {
      if (attempt === 3) {
        console.error(`\n[失败] ${label || key}: ${e.message}`)
        return 'fail'
      }
      await new Promise((r) => setTimeout(r, 500 * attempt))
    }
  }
}

/* ── notebook 转换 ── */
/** 去掉旧版 Jupyter widget 元数据：nbconvert 的 WidgetsDataTypeFilter 在
 *  widget 输出缺 `metadata.widgets.state` 时会 KeyError，导致整本转换失败。
 *  HTML 导出本来也跑不了 widget，直接剥离即可。 */
function sanitizeNotebook(src, dest) {
  try {
    const nb = JSON.parse(fs.readFileSync(src, 'utf8'))
    // 关键：nbconvert 的 WidgetsDataTypeFilter 读的是「笔记本级」metadata.widgets，
    // 旧导出常只有 true 而没有 state，导致 KeyError: 'state'。
    if (nb.metadata && 'widgets' in nb.metadata) delete nb.metadata.widgets
    for (const cell of nb.cells || []) {
      if (cell.metadata && 'widgets' in cell.metadata) delete cell.metadata.widgets
      for (const out of cell.outputs || []) {
        if (out.metadata && 'widgets' in out.metadata) delete out.metadata.widgets
        if (out.data) {
          const view = 'application/vnd.jupyter.widget-view+json'
          if (view in out.data) {
            delete out.data[view]
            if (!Object.keys(out.data).length) out.data = { 'text/plain': ['[widget output omitted]'] }
          }
        }
      }
    }
    fs.writeFileSync(dest, JSON.stringify(nb))
    return dest
  } catch {
    return src
  }
}

function convertNotebook(file) {
  return new Promise((resolve, reject) => {
    // 每个笔记本独立输出目录：同名 notebook 不会在临时目录互相覆盖
    const outDir = path.join(NB_TMP, crypto.createHash('sha1').update(file).digest('hex').slice(0, 12))
    fs.mkdirSync(outDir, { recursive: true })
    const input = sanitizeNotebook(file, path.join(outDir, path.basename(file)))
    const p = spawn('python', ['-m', 'nbconvert', '--to', 'html', '--embed-images', '--output-dir', outDir, input], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let err = ''
    p.stderr.on('data', (d) => { err += d.toString() })
    p.on('error', reject)
    p.on('exit', (code) => {
      if (code !== 0) reject(new Error(err.slice(-400) || `nbconvert exit ${code}`))
      else resolve(path.join(outDir, path.basename(file, path.extname(file)) + '.html'))
    })
  })
}

/* ── 目录生成 ── */
const dryState = { files: {} }

/* ── 课程顺序：把文件映射到课程里的学习位置 ──
 * 板块顺序：课程说明 → 讲次导论/讲义/文字稿 → 习题课 → 作业 → 小测/考试
 * → 练习/工具/补充材料 → 杂项。同一板块内按讲次、套数、变体排序。 */
const COURSE_GROUPS = {
  syllabus: { g: 0, s: 0 },
  intro: { g: 1, s: 0 },
  lecture: { g: 1, s: 1 },
  transcript: { g: 1, s: 2 },
  recitation: { g: 2, s: 0 },
  recitationSol: { g: 2, s: 1 },
  problemSet: { g: 3, s: 0 },
  problemSetSol: { g: 3, s: 1 },
  quizQ: { g: 4, s: 0 },
  quizC: { g: 4, s: 1 },
  quizA: { g: 4, s: 2 },
  quizSol: { g: 4, s: 3 },
  exam: { g: 5, s: 0 },
  examSol: { g: 5, s: 1 },
  exercise: { g: 6, s: 0 },
  exerciseSol: { g: 6, s: 1 },
  applet: { g: 6, s: 2 },
  goodieBag: { g: 6, s: 3 },
  supplement: { g: 7, s: 0 },
  misc: { g: 9, s: 0 },
}

function courseOrderOf(kind, index) {
  const meta = COURSE_GROUPS[kind] || COURSE_GROUPS.misc
  return { m: kind === 'misc' ? 1 : 0, g: meta.g, n: index, s: meta.s }
}

function sessionIndex(text) {
  let match
  if ((match = /s(\d{1,3})[_-](\d{1,3})/i.exec(text))) return Number(match[1]) * 100 + Number(match[2])
  if ((match = /lec(?:ture)?[_\s-]*(\d{1,3})/i.exec(text))) return Number(match[1]) * 100
  if ((match = /(?:^|[_-])L(\d{1,3})[a-z]?(?=[_\s.-]|$)/.exec(text))) return Number(match[1]) * 100
  if ((match = /session[_\s-]*(\d{1,3})(?:[._-](\d{1,3}))?/i.exec(text))) return Number(match[1]) * 100 + Number(match[2] || 0)
  if ((match = /section[_\s-]*(\d{1,3})[._-](\d{1,3})/i.exec(text))) return Number(match[1]) * 100 + Number(match[2])
  if ((match = /unit[_\s-]*(\d{1,3})/i.exec(text))) return Number(match[1]) * 100
  return 0
}

function courseOrder(rel, title) {
  const base = path.basename(rel, path.extname(rel)).replace(/^[0-9a-f]{24,}_/i, '')
  const text = `${title || ''} ${base}`.toLowerCase()
  const session = sessionIndex(base) || sessionIndex(text)
  const isSolution = /(?:^|[_\s-])(?:sol|soln|solution|solutions)(?:$|[_\s-])/i.test(base)
    || /solution|answer/i.test(text)
  let match

  if (/syllabus|course info|conventions|preliminary material/i.test(text)) {
    return courseOrderOf('syllabus', session || 99999)
  }
  if (/transcript/i.test(text)) {
    return courseOrderOf('transcript', session || 99999)
  }
  if (/final exam|midterm|exam\b|unit\s*\d+\s*exam/i.test(text)) {
    let examNo = 50
    if (/final/i.test(text)) examNo = 99
    else if ((match = /unit\s*(\d+)/i.exec(text))) examNo = Number(match[1])
    else if ((match = /exam[_\s-]*(\d+)/i.exec(text))) examNo = Number(match[1])
    return courseOrderOf(isSolution ? 'examSol' : 'exam', examNo * 1000)
  }
  if (/quiz/i.test(text)) {
    let kind = 'quizQ'
    if (/quizc|concept/i.test(text)) kind = 'quizC'
    else if (/quiza|answer/i.test(text)) kind = 'quizA'
    else if (/quizs|solution/i.test(text)) kind = 'quizSol'
    let quizNo = session
    if (!quizNo && (match = /quiz[_\s-]*(\d+)/i.exec(text))) quizNo = Number(match[1]) * 1000
    return courseOrderOf(kind, quizNo || 99999)
  }
  if (/recitation|rec_?\d+/i.test(text)) {
    let recNo = 0
    if ((match = /rec(?:itation)?[_\s-]*(\d+)/i.exec(text))) recNo = Number(match[1])
    const suffixSession = /s(\d{1,3})/i.exec(base)
    const recSession = session || (suffixSession ? Number(suffixSession[1]) * 100 : 0)
    return courseOrderOf(isSolution ? 'recitationSol' : 'recitation', recNo * 1000 + (recSession % 1000))
  }
  if (/problem set|practice problems|pset_?\d+|ps_?\d+/i.test(text)) {
    let setNo = 0
    if ((match = /pset_?(\d+)|ps_?(\d+)/i.exec(text))) setNo = Number(match[1] || match[2])
    else if ((match = /problem set\s*#?(\d+)/i.exec(text))) setNo = Number(match[1])
    else if ((match = /practice problems\s*#?(\d+)/i.exec(text))) setNo = Number(match[1])
    else if ((match = /practice problem\s*([a-z])/i.exec(text))) setNo = match[1].toLowerCase().charCodeAt(0) - 96
    const suffixSession = /s(\d{1,3})/i.exec(base)
    const setSession = session || (suffixSession ? Number(suffixSession[1]) * 100 : 0)
    return courseOrderOf(isSolution ? 'problemSetSol' : 'problemSet', setNo * 1000 + (setSession % 1000))
  }
  if (/exercise|exer[_\s-]?[qas]?\d*/i.test(text)) {
    return courseOrderOf(/exera|answer/i.test(text) || isSolution ? 'exerciseSol' : 'exercise', session || 99999)
  }
  if (/applet|exploration/i.test(text)) return courseOrderOf('applet', session || 99999)
  if ((match = /goodie bag\s*(\d+)/i.exec(text))) return courseOrderOf('goodieBag', Number(match[1]) * 1000)
  if ((match = /^section\s*(\d+)\.(\d+)/i.exec(text))) {
    return courseOrderOf('lecture', Number(match[1]) * 100 + Number(match[2]))
  }
  if (/^intro\b|\bintro\s*:|\bintroduction\b/i.test(text)) return courseOrderOf('intro', session || 99999)
  if (/lecture|lecture notes|\btext\s*:|\bnotes?\b|lec_?\d+|\bL\d+/i.test(text)) {
    return courseOrderOf('lecture', session || 99999)
  }
  if (/supplement|handout|reading|appendix|atlas|guideline|reference|table/i.test(text)) {
    return courseOrderOf('supplement', 99999)
  }
  // 有讲次/会话编号的资料即使标题没写 text/notes，也归入讲义组
  if (session > 0) return courseOrderOf('lecture', session)
  // 以 YouTube ID 命名的 PDF 基本都是视频文字稿，归入讲次文字稿而不是杂项
  if (/^[A-Za-z0-9_-]{11}$/.test(base)) return courseOrderOf('transcript', 99999)
  // 带数字前缀的 notebook（如 001_xxx.ipynb）按数字顺序留在资料组
  if (rel.toLowerCase().endsWith('.ipynb') && (match = /^(\d{1,3})[_-]/.exec(base))) {
    return courseOrderOf('lecture', Number(match[1]))
  }
  return courseOrderOf('misc', 99999)
}

function compareCourseOrder(a, b) {
  const left = a.o || COURSE_GROUPS.misc
  const right = b.o || COURSE_GROUPS.misc
  if (left.m !== right.m) return left.m - right.m
  if (left.g !== right.g) return left.g - right.g
  if (left.n !== right.n) return left.n - right.n
  if (left.s !== right.s) return left.s - right.s
  return a.t.localeCompare(b.t, 'zh', { numeric: true, sensitivity: 'base' })
}

/**
 * 文件夹树：把 PDF、notebook 与课程站按源目录合并成一棵树。
 * 树本身只存目录结构与聚合计数（很小），每个目录的直接文件单独落盘，
 * 前端打开某个目录时才拉取该目录的文件清单（含长签名直链），
 * 避免一次下载整个分类（数学分类约 2.2 MB）。
 */
function buildFolders(materials, sites, pdfCategoryOrder) {
  const roots = new Map()
  const baseNode = (name) => ({
    name,
    children: new Map(),
    files: [],
    site: null,
    count: 0,
    size: 0,
    pdfs: 0,
    notebooks: 0,
    sites: 0,
  })
  const ensureCat = (name) => {
    if (!roots.has(name)) roots.set(name, baseNode(name))
    return roots.get(name)
  }
  const ensureDir = (root, segments) => {
    let node = root
    for (const segment of segments) {
      if (!node.children.has(segment)) node.children.set(segment, baseNode(segment))
      node = node.children.get(segment)
    }
    return node
  }

  for (const item of materials) {
    const parts = item.rel.split('/')
    const root = ensureCat(parts[0] || '未分类')
    ensureDir(root, parts.slice(1, -1)).files.push(item)
  }
  for (const site of sites) {
    const parts = site.dir.split('/')
    const root = ensureCat(parts[0] || '未分类')
    const node = ensureDir(root, parts.slice(1))
    node.site = {
      name: site.name,
      pages: site.pages,
      sizeLabel: site.sizeLabel,
      ...(site.previewUrl ? { previewUrl: site.previewUrl } : {}),
    }
  }

  const compute = (node) => {
    let count = node.files.length
    let size = node.files.reduce((n, file) => n + (file.s || 0), 0)
    let pdfs = node.files.filter((file) => file.k === 'pdf').length
    let notebooks = node.files.filter((file) => file.k === 'notebook').length
    let siteCount = node.site ? 1 : 0
    for (const child of node.children.values()) {
      const rec = compute(child)
      count += rec.count
      size += rec.size
      pdfs += rec.pdfs
      notebooks += rec.notebooks
      siteCount += rec.sites
    }
    node.count = count
    node.size = size
    node.pdfs = pdfs
    node.notebooks = notebooks
    node.sites = siteCount
    return { count, size, pdfs, notebooks, sites: siteCount }
  }
  for (const root of roots.values()) compute(root)

  // PDF 分类沿用原 id（?cat= 兼容），站点独有分类追加在后面
  const order = [...pdfCategoryOrder]
  const extras = [...roots.keys()]
    .filter((name) => !order.includes(name))
    .sort((a, b) => a.localeCompare(b, 'zh'))
  order.push(...extras)

  const outRoot = path.join(OUT_DIR, 'folders')
  fs.rmSync(outRoot, { recursive: true, force: true })
  fs.mkdirSync(outRoot, { recursive: true })

  const folders = []
  order.forEach((name, index) => {
    const id = index + 1
    const root = roots.get(name) ?? baseNode(name)
    let nextNodeId = 0
    const dir = path.join(outRoot, String(id))
    const serialize = (node, relPath) => {
      const nodeId = nextNodeId++
      if (node.files.length) {
        node.files.sort(compareCourseOrder)
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(
          path.join(dir, `${nodeId}.json`),
          JSON.stringify({
            v: 1,
            path: relPath,
            files: node.files.map((file) => ({
              t: file.t,
              p: file.rel,
              s: file.s,
              u: file.u,
              k: file.k,
              ...(file.o.m ? { m: 1 } : {}),
            })),
          }),
        )
      }
      const out = { n: node.name, c: node.count, s: node.size, f: node.files.length, i: nodeId }
      if (node.site) out.site = node.site
      if (node.children.size) {
        out.d = [...node.children.values()]
          .sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true, sensitivity: 'base' }))
          .map((child) => serialize(child, `${relPath}/${child.name}`))
      }
      return out
    }
    const tree = {
      v: 1,
      category: name,
      base: `folders/${id}`,
      count: root.count,
      size: root.size,
      root: serialize(root, name),
    }
    fs.writeFileSync(path.join(outRoot, `${id}.json`), JSON.stringify(tree))
    folders.push({
      id,
      name,
      count: root.count,
      size: root.size,
      sizeLabel: sizeLabel(root.size),
      file: `folders/${id}.json`,
      pdfs: root.pdfs,
      notebooks: root.notebooks,
      sites: root.sites,
    })
  })

  // 按显示顺序（目录名）排列，同时便于左栏浏览
  return folders.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
}

/* ── 文件名还原：哈希文件名 → PDF 内嵌标题 / 课程页面标题 ── */
const HASH_PDF_NAME = /^[0-9a-f]{24,}(?:_|$)/i

function decodeHtml(value) {
  return String(value)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** MIT 命名式标题：MIT3 091F18 bonus lec01 wtm 1080p → 3.091 Bonus Lecture 1 — Why This Matters */
function normalizeMitBonusTitle(value) {
  const bonus = /^MIT(\d+)\s+(\d+)[A-Z]\d{2}\s+bonus\s+lec(\d+)\s+wtm(\d*)(?:\s+1080p)?(?=\s|$|\[)/i.exec(
    String(value || '').replace(/\s+/g, ' ').trim(),
  )
  if (!bonus) return ''
  const part = bonus[4] ? ` ${bonus[4]}` : ''
  return `${bonus[1]}.${bonus[2]} Bonus Lecture ${Number(bonus[3])} — Why This Matters${part} (transcript)`
}

function normalizeRawCodeTitle(value) {
  const prex = /(?:^|[_\s])prex(\d+)$/i.exec(String(value || '').trim())
  return prex ? `Practice Exam ${Number(prex[1])}` : ''
}

function cleanPdfTitle(raw, base) {
  let title = String(raw || '').replace(/\u0000/g, ' ').replace(/\s+/g, ' ').trim()
  const bonus = normalizeMitBonusTitle(title)
  if (bonus) return bonus
  const rawCode = normalizeRawCodeTitle(title)
  if (rawCode) return rawCode
  title = title.replace(/^Microsoft\s+(?:Word|PowerPoint)\s*[-–]\s*/i, '')
  title = title.replace(/\.(?:pdf|docx?|pptx?|rtf|dvi|tex|xlsx?|txt|zip)$/i, '').trim()
  title = title.replace(/\s+_\s+/g, ' — ')
  if (title.length < 4) return ''
  const norm = (value) => value.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '')
  if (norm(title) === norm(base)) return ''
  if (/^[0-9a-f]{24,}$/i.test(title)) return ''
  return title.slice(0, 160)
}

function cleanPageTitle(raw) {
  let title = decodeHtml(String(raw || ''))
    .split(/\s*[|｜]\s*/)[0]
    .replace(/\s+/g, ' ')
    .trim()
  title = title.replace(/^MIT OpenCourseWare\s*[-:]\s*/i, '')
  const bonus = normalizeMitBonusTitle(title)
  if (bonus) return bonus
  if (title.length < 6) return ''
  if (/^(home|resources|exams?|assignments?|readings?|lecture notes|lecture videos?|videos?|course info|syllabus|calendar|pages?|download|pdf)$/i.test(title)) {
    return ''
  }
  return title.slice(0, 160)
}

function readTitleCache() {
  try {
    const parsed = JSON.parse(fs.readFileSync(TITLE_FILE, 'utf8'))
    if (parsed.v === TITLE_CACHE_VERSION && parsed.titles) return parsed
  } catch { /* 首次运行或缓存损坏 */ }
  return { v: TITLE_CACHE_VERSION, titles: {} }
}

function writeTitleCache(cache) {
  fs.writeFileSync(TITLE_FILE, JSON.stringify(cache))
}

/** 扫描课程 HTML，把 PDF 链接所在页面的标题作为候选名；
 *  出现次数过多的标题（课程名等）视为泛化标题剔除。 */
function buildPageTitleMap(htmls, wanted) {
  const titleCount = new Map()
  const links = new Map()
  for (const file of htmls) {
    let text
    try { text = fs.readFileSync(file.full, 'utf8') } catch { continue }
    const heading = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text)
    const pageTitle = heading ? cleanPageTitle(heading[1]) : ''
    if (pageTitle) titleCount.set(pageTitle, (titleCount.get(pageTitle) || 0) + 1)
    if (!pageTitle || !/\.pdf/i.test(text)) continue
    const re = /href=["']([^"']+\.pdf)(?:\?[^"']*)?["']/gi
    let match
    while ((match = re.exec(text))) {
      let base
      try { base = decodeURIComponent(match[1].split('/').pop()) } catch { continue }
      if (!wanted.has(base)) continue
      if (!links.has(base)) links.set(base, [])
      links.get(base).push({ title: pageTitle, depth: file.rel.split('/').length })
    }
  }
  const best = new Map()
  for (const [base, list] of links) {
    let chosen = ''
    let chosenScore = -Infinity
    for (const candidate of list) {
      if ((titleCount.get(candidate.title) || 1) > 20) continue
      let score = 0
      if (candidate.title.includes(':')) score += 4
      if (/\d/.test(candidate.title)) score += 1
      if (candidate.title.length >= 18) score += 2
      if (candidate.depth >= 3) score += 1
      if (score > chosenScore) { chosenScore = score; chosen = candidate.title }
    }
    if (chosen) best.set(base, chosen)
  }
  return best
}

/* 无内嵌标题时，从 PDF 正文前两页提取标题（封面页会自动跳到第二页） */
const flatCourseCode = (text) => text.replace(/(\d{1,2}\.\d{2,3})\s+(\d)\b/g, '$1$2')

function coverCourse(text) {
  const flat = flatCourseCode(String(text || '').replace(/\s+/g, ' ').trim())
  const match = /([0-9]{1,2}\.[0-9]{2,3}[A-Z]?)\s*[-–—:]?\s*([A-Za-z][A-Za-z0-9 &,'\-]{2,60}?)\s+(Spring|Fall|Summer|January|IAP)\s+(19|20)\d{2}/i.exec(flat)
  return match ? { code: match[1], name: match[2].trim() } : null
}

function lectureMarker(text) {
  let match = /ocw-([\d.]+)-[a-z]\d+-lec(\d+)/i.exec(text)
  if (match) return { course: match[1], n: Number(match[2]) }
  match = /MIT(\d+)_(\d+)[A-Z]\d{2}_lec(\d+)/i.exec(text)
  if (match) return { course: `${match[1]}.${match[2]}`, n: Number(match[3]) }
  return null
}

const isCoverOnly = (text) =>
  /MIT OpenCourseWare/i.test(text)
  && /For information about citing these materials/i.test(text)
  && text.length < 600

function stripCoverText(text) {
  return String(text || '')
    .replace(/\u0000/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^MITOCW\s*\|\s*/i, '')
    .replace(/^MIT OpenCourseWare\s+http:\/\/ocw\.mit\.edu\s*/i, '')
    .replace(/For information about citing these materials[\s\S]*$/i, '')
    .replace(/Massachusetts Institute of Technology\s*/i, '')
    .replace(/Department of [A-Za-z ]+\s*/i, '')
    .trim()
}

function trimSentence(text, max = 140) {
  let value = String(text || '').split(/\s+\d+\)\s/)[0]
  value = value.split(/(?<=[.!?])\s/)[0]
  value = value.replace(/[.,;:\s]+$/, '').trim()
  if (value.length > max) value = value.slice(0, max).replace(/\s+\S*$/, '')
  return value
}

function finalizeTextTitle(value) {
  const bonus = normalizeMitBonusTitle(value)
  if (bonus) return bonus
  const rawCode = normalizeRawCodeTitle(value)
  if (rawCode) return rawCode
  let title = String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s*\[(?:SQUEAKING|RUSTLING|CLICKING|LAUGHTER|APPLAUSE|MUSIC)\]/gi, '')
    .replace(/\s+\band\b\s*$/i, '')
    .replace(/[,;:\-–—\s]+$/, '')
  if (/^[a-z]/.test(title)) title = title.charAt(0).toUpperCase() + title.slice(1)
  return title.slice(0, 160)
}

function humanizeFileName(rel) {
  const base = path.basename(rel, path.extname(rel)).replace(/^[0-9a-f]{24,}_/i, '')
  const bonus = normalizeMitBonusTitle(base.replace(/[_-]+/g, ' '))
  if (bonus) return bonus
  let match
  if ((match = /^(\d)-(\d+)_Lec_?(\d+)$/i.exec(base))) return `${match[1]}.${match[2]} Lecture ${Number(match[3])}`
  if ((match = /^lecture_?(\d+)$/i.exec(base))) return `Lecture ${Number(match[1])}`
  if ((match = /^ps_?(\d+)(soln|sol|s)?$/i.exec(base))) {
    return `Problem Set ${Number(match[1])}${match[2] ? ' Solutions' : ''}`
  }
  if ((match = /^project_?(\d+)$/i.exec(base))) return `Project ${Number(match[1])}`
  if ((match = /^hw_?(\d+)$/i.exec(base))) return `Homework ${Number(match[1])}`
  if ((match = /^practice_ps_qz_(\d+)$/i.exec(base))) return `Practice Problems — Quiz ${Number(match[1])}`
  if ((match = /^q_?(\d+)$/i.exec(base))) return `Quiz ${Number(match[1])}`
  if ((match = /^exam_?(\d+)$/i.exec(base))) return `Exam ${Number(match[1])}`
  if ((match = /^rec_?(\d+)$/i.exec(base))) return `Recitation ${Number(match[1])}`
  if ((match = /^(\d+)_(\d+)$/.exec(base))) return `Section ${match[1]}.${match[2]}`
  if (/^descript(ion)?$/i.test(base)) return 'Description'
  const words = base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : base
}

function titleFromFirstPage(text, rel) {
  const lecture = lectureMarker(text)
  if (lecture) {
    const topic = /ocw-[\d.]+-/i.test(text)
      ? /lecture on (?:the )?([A-Za-z][^.!?,;]{3,60})/i.exec(text)
      : null
    if (topic) return finalizeTextTitle(`${lecture.course} Lecture ${lecture.n}: ${topic[1]}`)
    return `${lecture.course} Lecture ${lecture.n} (transcript)`
  }

  const diversity = /^MITOCW\s*\|\s*(.+?)\s+(?:[A-Z][A-Z.'\-]+(?:\s+[A-Z][A-Z.'\-]+){0,3}:|[A-Z][a-z]+\s+[A-Z][a-z]+:)/.exec(
    String(text || '').replace(/\s+/g, ' ').trim(),
  )
  if (diversity) return finalizeTextTitle(diversity[1])

  const course = coverCourse(text)
  const body = stripCoverText(text)
  if (course) {
    const escapedCode = course.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const escapedName = course.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    let rest = body
      .replace(new RegExp(`^${escapedCode}\\s*[-–—:]?\\s*`, 'i'), '')
      .replace(/\b(Spring|Fall|Summer|January|IAP)\s+(19|20)\d{2}\b/i, '')
      .replace(new RegExp(`^${escapedName}\\s*[-–—:]?\\s*`, 'i'), '')
      .replace(/^[\d./]+\s*[-–—:]?\s*/i, '')
      .replace(new RegExp(`^${escapedName}\\s*[-–—:]?\\s*`, 'i'), '')
      .split(/\s+(?:should be written|Due:|Assigned:|Reading:|Natural:|Unnatural:)/i)[0]
      .trim()
    const detail = trimSentence(rest, 70)
    if (detail.length >= 8) return finalizeTextTitle(`${course.code} ${course.name} — ${detail}`)
    return ''
  }

  const plain = trimSentence(body)
  if (plain.length >= 10 && !/^MIT OpenCourseWare/i.test(plain)) return finalizeTextTitle(plain)
  return ''
}

function titleFromSecondPage(text, rel, cover) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim()
  let local = ''
  let match
  if ((match = /Lecture\s+(\d+)/i.exec(flat))) local = `Lecture ${Number(match[1])}`
  else if ((match = /Problem Set\s+#?(\d+)/i.exec(flat))) local = `Problem Set ${Number(match[1])}`
  else if ((match = /Quiz\s+#?(\d+)/i.exec(flat))) local = `Quiz ${Number(match[1])}`
  else if ((match = /Recitation\s+(\d+)/i.exec(flat))) local = `Recitation ${Number(match[1])}`
  else if ((match = /Exam\s+#?(\d+)/i.exec(flat))) local = `Exam ${Number(match[1])}`
  else if ((match = /Goodie Bag\s+(\d+)\s*:\s*([^[]+)/i.exec(flat))) local = `Goodie Bag ${Number(match[1])}: ${match[2]}`
  if (!local) return ''
  if (/^Problem Set\b/i.test(local) && /(?:soln|sol)\b/i.test(path.basename(rel)) && !/Solutions/i.test(local)) {
    local += ' Solutions'
  }
  return finalizeTextTitle(cover ? `${cover.code} ${cover.name} — ${local}` : local)
}

async function pdfPageText(doc, n) {
  try {
    const page = await doc.getPage(n)
    const content = await page.getTextContent()
    return content.items.map((item) => item.str).join(' ').replace(/\s+/g, ' ').trim()
  } catch {
    return ''
  }
}

async function extractPdfTextTitle(pdfjs, full, rel) {
  let cover = null
  try {
    const task = pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(full)), verbosity: 0, disableWorker: true })
    const doc = await task.promise
    const first = await pdfPageText(doc, 1)
    cover = coverCourse(first)
    let title = isCoverOnly(first) ? '' : titleFromFirstPage(first, rel)
    if (!title) title = titleFromSecondPage(await pdfPageText(doc, 2), rel, cover)
    await task.destroy()
    if (title) return title
  } catch { /* 扫描版或损坏 PDF 走文件名兜底 */ }
  const local = humanizeFileName(rel)
  return cover ? `${cover.code} ${cover.name} — ${local}` : local
}

async function buildPdfTitles(pdfs, htmls) {
  const cache = readTitleCache()
  const hashPdfs = pdfs.filter((file) =>
    HASH_PDF_NAME.test(path.basename(file.rel, path.extname(file.rel))),
  )
  const missing = hashPdfs.filter((file) => !(file.rel in cache.titles))
  if (missing.length === 0) {
    if (disambiguateTitles(cache.titles)) writeTitleCache(cache)
    return cache.titles
  }
  console.log(`[titles] ${missing.length} 个哈希文件名待还原…`)

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const noMeta = []
  let done = 0
  await pool(missing, async (file) => {
    const base = path.basename(file.rel, path.extname(file.rel))
    let title = ''
    try {
      const task = pdfjs.getDocument({
        data: new Uint8Array(fs.readFileSync(file.full)),
        verbosity: 0,
        disableWorker: true,
      })
      const doc = await task.promise
      const meta = await doc.getMetadata()
      title = cleanPdfTitle(meta?.info?.Title, base)
      await task.destroy()
    } catch { /* 损坏/加密 PDF 退回页面标题或去哈希文件名 */ }
    if (title) cache.titles[file.rel] = title
    else noMeta.push(file)
    done++
    if (done % 250 === 0) console.log(`[titles] ${done}/${missing.length}`)
  }, Math.min(4, CONCURRENCY))

  if (noMeta.length > 0) {
    console.log(`[titles] ${noMeta.length} 个无内嵌标题，扫描课程页面…`)
    const pageTitles = buildPageTitleMap(htmls, new Set(noMeta.map((file) => path.basename(file.rel))))
    for (const file of noMeta) {
      cache.titles[file.rel] = pageTitles.get(path.basename(file.rel)) || ''
    }
    // 页面标题也拿不到时，直接读 PDF 正文前两页（封面页会跳到第二页找标题）
    const stillEmpty = noMeta.filter((file) => !cache.titles[file.rel])
    if (stillEmpty.length > 0) {
      console.log(`[titles] ${stillEmpty.length} 个仍无标题，读取 PDF 正文…`)
      let textDone = 0
      await pool(stillEmpty, async (file) => {
        cache.titles[file.rel] = await extractPdfTextTitle(pdfjs, file.full, file.rel)
        textDone++
        if (textDone % 50 === 0) console.log(`[titles] 正文 ${textDone}/${stillEmpty.length}`)
      }, Math.min(4, CONCURRENCY))
    }
  }
  disambiguateTitles(cache.titles)
  writeTitleCache(cache)
  console.log(`[titles] 已处理 ${missing.length} 个文件名`)
  return cache.titles
}

function pdfDisplayTitle(rel, titles) {
  const base = path.basename(rel, path.extname(rel))
  const hit = titles?.[rel]
  if (hit) return hit
  const stripped = base.replace(/^[0-9a-f]{24,}_/i, '')
  if (stripped !== base) return stripped
  if (/^[0-9a-f]{24,}$/i.test(base)) {
    return `${path.basename(path.dirname(rel))} · ${base.slice(0, 6)}`
  }
  return base
}

/** 原始文件名里可读的短标记：去掉哈希与 MIT 课程前缀，例如
 *  001488..._MIT18_03SCF11_ps7_s27s → ps7_s27s。 */
function shortFileTail(rel) {
  const base = path.basename(rel, path.extname(rel))
  const tail = base.replace(/^[0-9a-f]{24,}_/i, '')
  const parts = tail.split('_')
  const code = parts.length > 2 && /^MIT/i.test(parts[0]) ? parts.slice(2).join('_') : tail
  return (code || tail).slice(-32)
}

/** 同一目录下重名的标题追加区分标记：可读的原文件名短标记优先，
 *  YouTube ID / 纯哈希这类无意义尾巴改用序号，避免把哈希重新带回界面。 */
function disambiguateTitles(titles) {
  const groups = new Map()
  for (const [rel, title] of Object.entries(titles)) {
    if (!title) continue
    const key = `${path.posix.dirname(rel)}\u0000${title}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(rel)
  }
  let changed = false
  for (const list of groups.values()) {
    if (list.length <= 1) continue
    list.sort()
    const used = new Set(list.map((rel) => titles[rel]))
    list.forEach((rel, index) => {
      const title = titles[rel]
      const tail = shortFileTail(rel)
      const opaque = /^[A-Za-z0-9_-]{11}$/.test(tail) || /^[0-9a-f]{6,}$/i.test(tail)
      let suffix = opaque ? String(index + 1) : tail
      if (!suffix) return
      let candidate = `${title} · ${suffix}`
      let bump = index + 1
      while (used.has(candidate)) {
        bump += 1
        candidate = `${title} · ${opaque ? bump : `${suffix}-${bump}`}`
      }
      titles[rel] = candidate
      used.add(candidate)
      changed = true
    })
  }
  return changed
}

function writeCatalogs(pdfs, notebooks, htmls, allPaths, state, pdfTitles) {
  fs.mkdirSync(path.join(OUT_DIR, 'books'), { recursive: true })

  // 只收录已上传（或 dry-run 下全部）的文件；未上传的链接点不开，先不进目录
  const uploaded = (key, size) => DRY || (state.files[key] && state.files[key].size === size)

  const pdfEntries = pdfs
    .filter((f) => uploaded(`books/${f.rel}`, f.size))
    .map((f) => ({ ...f, url: publicUrl(`books/${f.rel}`) }))
  const nbEntries = notebooks
    .filter((f) => uploaded(`notebooks/${f.outRel}`, f.size))
    .map((f) => ({ ...f, url: publicUrl(`notebooks/${f.outRel}`) }))

  // 一级分类 → 二级合集
  const cats = new Map()
  for (const f of pdfEntries) {
    const parts = f.rel.split('/')
    const cat = parts[0] || '未分类'
    const coll = parts.length > 2 ? parts[1] : '根目录'
    if (!cats.has(cat)) cats.set(cat, new Map())
    const cm = cats.get(cat)
    if (!cm.has(coll)) cm.set(coll, [])
    const title = pdfDisplayTitle(f.rel, pdfTitles)
    cm.get(coll).push({
      t: title,
      p: f.rel,
      s: f.size,
      u: f.url,
      o: courseOrder(f.rel, title),
    })
  }

  const categories = []
  let i = 0
  for (const [name, collections] of [...cats.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh'))) {
    i++
    const files = [...collections.values()].flat()
    const size = files.reduce((n, f) => n + f.s, 0)
    const payload = {
      v: 1,
      category: name,
      collections: [...collections.entries()].map(([cname, list]) => ({
        name: cname,
        files: list.sort(compareCourseOrder).map(({ o, ...file }) => file),
      })),
    }
    const file = `books/${i}.json`
    fs.writeFileSync(path.join(OUT_DIR, file), JSON.stringify(payload))
    categories.push({ id: i, name, count: files.length, size, sizeLabel: sizeLabel(size), file })
  }

  const nbList = nbEntries
    .map((f) => ({
      t: path.basename(f.rel, path.extname(f.rel)),
      p: f.rel,
      s: f.size,
      u: f.url,
    }))
    .sort((a, b) => a.t.localeCompare(b.t, 'zh'))
  fs.writeFileSync(path.join(OUT_DIR, 'notebooks.json'), JSON.stringify({ v: 1, files: nbList }))

  // 多文件 HTML 站：候选 = 含 index.html 的目录，再取最浅的一层作为站点根。
  // MIT OCW 静态导出会为每个页面生成 <page>/index.html，按目录直接分组会把
  // 8,250 页碎成 8,020 个“站点”；按祖先关系统一归并才能得到真正的课程站。
  const htmlSet = new Set(htmls.map((f) => f.rel))
  const candidateDirs = [
    ...new Set(
      htmls
        .map((f) => f.rel.split('/').slice(0, -1).join('/'))
        .filter((dir) => htmlSet.has(`${dir}/index.html`))
        // Jupyter Book 的 assets/html 只是主题模板，不是站点根；真正的构建产物在 _site
        .filter((dir) => !/(^|\/)assets(\/|$)/.test(dir)),
    ),
  ]
  candidateDirs.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
  const siteRoots = []
  for (const dir of candidateDirs) {
    if (siteRoots.some((r) => dir === r || dir.startsWith(`${r}/`))) continue
    siteRoots.push(dir)
  }
  const siteStats = new Map(siteRoots.map((r) => [r, { pages: 0, files: 0, size: 0 }]))
  for (const full of allPaths) {
    const rel = posix(path.relative(ROOT, full))
    const root = siteRoots.find((r) => rel.startsWith(`${r}/`))
    if (!root) continue
    const rec = siteStats.get(root)
    if (rel.toLowerCase().endsWith('.html')) rec.pages++
    rec.files++
    rec.size += fs.statSync(full).size
  }
  // 课程站的 Pages 预览地址由部署脚本写入，重建目录时必须保留（否则线上预览入口会丢）
  const previewByDir = new Map()
  try {
    const prev = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'web.json'), 'utf8'))
    for (const site of prev.sites ?? []) {
      if (site.previewUrl) previewByDir.set(site.dir, site.previewUrl)
    }
  } catch { /* 首次生成没有旧文件 */ }

  const sites = siteRoots
    .map((dir) => {
      const rec = siteStats.get(dir)
      const parts = dir.split('/')
      const site = {
        name: parts[parts.length - 1],
        dir,
        category: parts[0] || '未分类',
        pages: rec.pages,
        files: rec.files,
        size: rec.size,
        sizeLabel: sizeLabel(rec.size),
        entry: `${dir}/index.html`,
      }
      const previewUrl = previewByDir.get(dir)
      if (previewUrl) site.previewUrl = previewUrl
      return site
    })
    .sort((a, b) => b.pages - a.pages)
  fs.writeFileSync(path.join(OUT_DIR, 'web.json'), JSON.stringify({ v: 1, sites }))

  // 文件夹树（PDF + notebook + 课程站按路径合并）
  const materials = [
    ...pdfEntries.map((f) => {
      const t = pdfDisplayTitle(f.rel, pdfTitles)
      return { rel: f.rel, t, s: f.size, u: f.url, k: 'pdf', o: courseOrder(f.rel, t) }
    }),
    ...nbEntries.map((f) => {
      const t = path.basename(f.rel, path.extname(f.rel))
      return { rel: f.rel, t, s: f.size, u: f.url, k: 'notebook', o: courseOrder(f.rel, t) }
    }),
  ]
  const folders = buildFolders(materials, sites, categories.map((category) => category.name))

  const totals = {
    pdfs: pdfEntries.length,
    pdfSize: pdfEntries.reduce((n, f) => n + f.size, 0),
    notebooks: nbEntries.length,
    notebookSize: nbEntries.reduce((n, f) => n + f.size, 0),
    webSites: sites.length,
    webPages: htmls.length,
  }
  fs.writeFileSync(
    path.join(OUT_DIR, 'index.json'),
    JSON.stringify({
      v: 2,
      generatedAt: new Date().toISOString(),
      bucket: BUCKET,
      totals: { ...totals, pdfSizeLabel: sizeLabel(totals.pdfSize), notebookSizeLabel: sizeLabel(totals.notebookSize) },
      categories,
      folders,
      notebookFile: `notebooks.json`,
      webFile: `web.json`,
    }),
  )
  return totals
}

/* ── 主流程 ── */
async function main() {
  console.log(`[library] 源目录 ${ROOT}  only=${ONLY}  concurrency=${CONCURRENCY}${DRY ? '  DRY-RUN' : ''}`)
  const all = walk(ROOT)
  const pdfs = all.filter((f) => f.toLowerCase().endsWith('.pdf')).map((full) => {
    const rel = posix(path.relative(ROOT, full))
    return { full, rel, size: fs.statSync(full).size }
  })
  const notebookSources = all.filter((f) => f.toLowerCase().endsWith('.ipynb')).map((full) => {
    const rel = posix(path.relative(ROOT, full))
    return { full, rel, outRel: rel.replace(/\.ipynb$/i, '.html'), size: fs.statSync(full).size }
  })
  const htmls = all.filter((f) => f.toLowerCase().endsWith('.html')).map((full) => ({
    full,
    rel: posix(path.relative(ROOT, full)),
    size: fs.statSync(full).size,
  }))

  console.log(`[library] 发现 PDF ${pdfs.length} / notebook ${notebookSources.length} / HTML ${htmls.length}`)
  const state = loadState()

  const doPdf = ONLY === 'all' || ONLY === 'pdf'
  const doNb = ONLY === 'all' || ONLY === 'nb' || ONLY === 'notebook'
  const doCatalog = ONLY === 'all' || ONLY === 'catalog' || doPdf || doNb

  let stats = { ok: 0, skip: 0, fail: 0, dry: 0 }
  const bump = (r) => { stats[r] = (stats[r] || 0) + 1 }

  if (doPdf) {
    const list = LIMIT ? pdfs.slice(0, LIMIT) : pdfs
    let seen = 0
    await pool(list, async (f) => {
      const key = `books/${f.rel}`
      const r = await uploadOne(state, { key, file: f.full, contentType: 'application/pdf', label: f.rel })
      bump(r)
      seen++
      if (seen % 25 === 0 || seen === list.length) {
        console.log(`[pdf] ${seen}/${list.length}  ok=${stats.ok} skip=${stats.skip} fail=${stats.fail}${DRY ? ` dry=${stats.dry}` : ''}`)
        saveState(state)
      }
    }, CONCURRENCY)
    saveState(state)
  }

  let nbConverted = []
  if (doNb) {
    fs.mkdirSync(NB_TMP, { recursive: true })
    const list = LIMIT ? notebookSources.slice(0, LIMIT) : notebookSources
    let seen = 0
    await pool(list, async (f) => {
      const key = `notebooks/${f.outRel}`
      // 已转换并上传过的 notebook 直接跳过（重跑只补失败项，不必重新转换 300 本）
      if (!DRY && state.files[key]) {
        bump('skip')
        nbConverted.push({ ...f, htmlFile: null, size: state.files[key].size })
      } else {
        try {
          const html = await convertNotebook(f.full)
          const outSize = fs.statSync(html).size
          const r = await uploadOne(state, {
            key,
            file: html,
            contentType: 'text/html; charset=utf-8',
            label: f.rel,
          })
          bump(r)
          nbConverted.push({ ...f, htmlFile: html, size: outSize })
        } catch (e) {
          bump('fail')
          console.error(`\n[nb 失败] ${f.rel}: ${e.message}`)
        }
      }
      seen++
      if (seen % 10 === 0 || seen === list.length) {
        console.log(`[nb] ${seen}/${list.length}  ok=${stats.ok} skip=${stats.skip} fail=${stats.fail}`)
        saveState(state)
      }
    }, Math.min(2, CONCURRENCY))
    saveState(state)
    // 补充：状态里已上传但没有本次转换记录的 notebook，也要进目录
    for (const f of notebookSources) {
      if (nbConverted.some((x) => x.rel === f.rel)) continue
      const key = `notebooks/${f.outRel}`
      const rec = state.files[key]
      if (rec) nbConverted.push({ ...f, htmlFile: null, size: rec.size })
    }
  } else {
    // 只建目录时，从状态文件还原 notebook 大小
    for (const f of notebookSources) {
      const rec = state.files[`notebooks/${f.outRel}`]
      if (rec) nbConverted.push({ ...f, htmlFile: null, size: rec.size })
    }
  }

  if (doCatalog) {
    const pdfTitles = await buildPdfTitles(pdfs, htmls)
    const totals = writeCatalogs(pdfs, nbConverted, htmls, all, state, pdfTitles)
    console.log(`[library] 目录已生成 → public/library/`)
    console.log(`  PDF ${totals.pdfs} 个 / ${sizeLabel(totals.pdfSize)}`)
    console.log(`  Notebook ${totals.notebooks} 个 / ${sizeLabel(totals.notebookSize)}`)
    console.log(`  课程站 ${totals.webSites} 个 / ${totals.webPages} 页`)
  }

  console.log(`[library] 完成：ok=${stats.ok} skip=${stats.skip} fail=${stats.fail}`)
  if (stats.fail) process.exitCode = 1
}

main().catch((e) => { console.error(e); process.exit(1) })
