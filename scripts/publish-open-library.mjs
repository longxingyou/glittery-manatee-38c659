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

function writeCatalogs(pdfs, notebooks, htmls, allPaths, state) {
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
    cm.get(coll).push({
      t: path.basename(f.rel, path.extname(f.rel)),
      p: f.rel,
      s: f.size,
      u: f.url,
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
        files: list.sort((a, b) => a.t.localeCompare(b.t, 'zh')),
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
  const sites = siteRoots
    .map((dir) => {
      const rec = siteStats.get(dir)
      const parts = dir.split('/')
      return {
        name: parts[parts.length - 1],
        dir,
        category: parts[0] || '未分类',
        pages: rec.pages,
        files: rec.files,
        size: rec.size,
        sizeLabel: sizeLabel(rec.size),
        entry: `${dir}/index.html`,
      }
    })
    .sort((a, b) => b.pages - a.pages)
  fs.writeFileSync(path.join(OUT_DIR, 'web.json'), JSON.stringify({ v: 1, sites }))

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
      v: 1,
      generatedAt: new Date().toISOString(),
      bucket: BUCKET,
      totals: { ...totals, pdfSizeLabel: sizeLabel(totals.pdfSize), notebookSizeLabel: sizeLabel(totals.notebookSize) },
      categories,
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
    const totals = writeCatalogs(pdfs, nbConverted, htmls, all, state)
    console.log(`[library] 目录已生成 → public/library/`)
    console.log(`  PDF ${totals.pdfs} 个 / ${sizeLabel(totals.pdfSize)}`)
    console.log(`  Notebook ${totals.notebooks} 个 / ${sizeLabel(totals.notebookSize)}`)
    console.log(`  课程站 ${totals.webSites} 个 / ${totals.webPages} 页`)
  }

  console.log(`[library] 完成：ok=${stats.ok} skip=${stats.skip} fail=${stats.fail}`)
  if (stats.fail) process.exitCode = 1
}

main().catch((e) => { console.error(e); process.exit(1) })
