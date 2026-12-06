import { useEffect, useRef, useState } from 'react'
import { Download, ExternalLink, Loader2, Search } from 'lucide-react'

import { useT } from '@/lib/i18n'
import { getRenderSettings } from '@/lib/render-tier'
// 仅类型引用，pdfjs 本体在组件挂载后动态 import（不增加首屏包体）
import type { PDFDocumentProxy } from 'pdfjs-dist'

// ──────────────────────────────────────────────
// PDF.js 分页查看器（附件预览 / 开放资料库共用）
// 仅按需拉取 Range 分段：首屏只取文件头、xref 与当前页对象，
// GB 级 PDF 也不用整文件下载；worker 走同源 ?url 资产。
// 文本层只在当前视口页生成，支持选中复制与书内检索高亮。
// 样式沿用附件预览的 .pv-pdf-* / .pv-pdfjs-* 全局类。
// ──────────────────────────────────────────────

type SearchHit = { page: number; snippet: string }
const MAX_HITS = 300
const SEARCH_CONCURRENCY = 4
// OSCA 网关对 Range/整包请求都有约 20%–33% 的偶发 500：
// 中小文件整包下载（失败自动重试）后交给 pdf.js，避免整本书被几十上百次 Range 请求拖垮。
// 大文件仍走 Range，但把分块从默认 64 KB 提到 2 MB，请求数下降一个数量级。
const FULL_DOWNLOAD_MAX = 32 * 1024 * 1024
const DOWNLOAD_ATTEMPTS = 6
const RANGE_CHUNK = 2 * 1024 * 1024

function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === 'AbortError'
}

/** 整包下载并校验 PDF 文件头；网络错误、网关 5xx、错误页都会重试。 */
async function fetchFullPdf(url: string, onProgress: (ratio: number) => void, signal: AbortSignal) {
  let lastError: unknown = null
  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt += 1) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    try {
      const res = await fetch(url, { signal, credentials: 'omit' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const type = (res.headers.get('content-type') ?? '').toLowerCase()
      if (type.includes('text/html')) throw new Error('Unexpected HTML response')
      const total = Number(res.headers.get('content-length')) || 0
      const chunks: Uint8Array[] = []
      let loaded = 0
      if (res.body) {
        const reader = res.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (!value) continue
          chunks.push(value)
          loaded += value.byteLength
          if (total > 0) onProgress(Math.min(1, loaded / total))
        }
      } else {
        const buffer = new Uint8Array(await res.arrayBuffer())
        chunks.push(buffer)
        loaded = buffer.byteLength
      }
      const bytes = new Uint8Array(loaded)
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }
      // 网关错误页也可能返回 200，用 PDF 头做最后校验
      const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(1024, bytes.byteLength)))
      if (!head.includes('%PDF-')) throw new Error('Not a PDF')
      onProgress(1)
      return bytes
    } catch (error) {
      if (signal.aborted || isAbort(error)) throw error
      lastError = error
      if (attempt === DOWNLOAD_ATTEMPTS) break
      await new Promise((resolve) => setTimeout(resolve, attempt * 500))
    }
  }
  throw lastError instanceof Error ? lastError : new Error('PDF download failed')
}

/** 目录未带文件大小时，用 1 字节 Range 探出总大小（Content-Range: bytes 0-0/总长）。
 *  探测失败不阻塞阅读，退回 Range 模式即可。 */
async function probePdfSize(url: string, signal: AbortSignal) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    if (signal.aborted) return undefined
    try {
      const res = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal, credentials: 'omit' })
      const contentRange = res.headers.get('content-range') ?? ''
      const contentLength = Number(res.headers.get('content-length'))
      // 只关心响应头：若服务端忽略 Range 返回了 200 整包，要及时取消下载
      try { await res.body?.cancel() } catch { /* 忽略 */ }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const match = /\/(\d+)\s*$/.exec(contentRange)
      if (match) return Number(match[1])
      return Number.isFinite(contentLength) && contentLength > 0 ? contentLength : undefined
    } catch {
      if (signal.aborted) return undefined
      if (attempt === 3) return undefined
      await new Promise((resolve) => setTimeout(resolve, attempt * 400))
    }
  }
  return undefined
}

// 与资料库一致的检索归一化（NFKD 去组合符、小写、ё→е）
function foldText(value: string) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ё/g, 'е')
}

function FetchHint({ label, hint }: { label: string; hint?: string }) {
  return (
    <div className="pv-fetch-hint">
      <Loader2 size={18} className="spin" />
      <span>{label}</span>
      {hint && <span className="pv-fetch-pct">{hint}</span>}
    </div>
  )
}

/** 单页：进入视口附近才绘制，绘制后 page.cleanup() 释放内存；
 *  占位高度按第 1 页宽高比估算（个别页尺寸不同时渲染完成后自然校正）。
 *  文本层与画布分离，仅用于选中/检索高亮，不参与绘制。 */
function PdfJsPage({ pdfjs, doc, num, pageWidth, ratio, active, highlight }: {
  pdfjs: typeof import('pdfjs-dist')
  doc: PDFDocumentProxy
  num: number
  pageWidth: number
  ratio: number | null
  active: boolean
  highlight: string
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const textLayerRef = useRef<{ cancel?: () => void } | null>(null)
  const [rendered, setRendered] = useState(false)
  const [textReady, setTextReady] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!active || rendered || failed || pageWidth <= 0) return
    let alive = true
    ;(async () => {
      try {
        const page = await doc.getPage(num)
        if (!alive) { page.cleanup(); return }
        const base = page.getViewport({ scale: 1 })
        // 手机/低端机降 DPR：页面按 CSS 宽度渲染，1x 已足够清晰，内存减半
        const dpr = Math.min(window.devicePixelRatio || 1, getRenderSettings().maxDpr)
        const viewport = page.getViewport({ scale: (pageWidth * dpr) / base.width })
        const cssViewport = page.getViewport({ scale: pageWidth / base.width })
        const canvas = canvasRef.current
        if (!canvas) { page.cleanup(); return }
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        // pdfjs v4 API：canvasContext + viewport
        await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise
        if (!alive) return
        // 文本层失败不应影响阅读，单独 try
        try {
          const container = textRef.current
          if (container) {
            container.style.setProperty('--scale-factor', String(cssViewport.scale))
            const textLayer = new pdfjs.TextLayer({
              textContentSource: await page.getTextContent(),
              container,
              viewport: cssViewport,
            })
            textLayerRef.current = textLayer
            await textLayer.render()
            if (!alive) { textLayer.cancel(); return }
            setTextReady(true)
          }
        } catch { /* 文本层不可用（扫描版 PDF 等）时保持纯画布 */ }
        setRendered(true)
        page.cleanup()
      } catch {
        if (alive) setFailed(true)
      }
    })()
    return () => {
      alive = false
      textLayerRef.current?.cancel?.()
    }
  }, [pdfjs, doc, num, pageWidth, active, rendered, failed])

  // 检索命中：给命中的文本 span 加背景色（跨 span 的短语可能漏标，属可接受限制）
  useEffect(() => {
    const container = textRef.current
    if (!container) return
    const needle = foldText(highlight)
    for (const span of Array.from(container.querySelectorAll<HTMLElement>('span'))) {
      const hit = needle.length > 0 && foldText(span.textContent || '').includes(needle)
      span.classList.toggle('pv-pdf-hit', hit)
    }
  }, [highlight, textReady])

  return (
    <div
      className="pv-pdfjs-page"
      data-page={num}
      style={!rendered && !failed ? { aspectRatio: ratio ? String(ratio) : undefined, minHeight: 160 } : undefined}
    >
      {!rendered && <span className="pv-pdfjs-pagehint">{failed ? '⚠' : num}</span>}
      <canvas ref={canvasRef} style={{ display: rendered ? 'block' : 'none' }} />
      <div className="textLayer" ref={textRef} />
    </div>
  )
}

export function PdfViewer({ url, filename, size }: { url: string; filename: string; size?: number }) {
  const t = useT()
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [progress, setProgress] = useState(0)
  const [width, setWidth] = useState(0)
  const [ratio, setRatio] = useState<number | null>(null)
  const [visible, setVisible] = useState<Set<number>>(() => new Set([1]))
  const [pageNo, setPageNo] = useState(1)
  const [goto, setGoto] = useState('')
  const [retryKey, setRetryKey] = useState(0)
  const pagesRef = useRef<HTMLDivElement>(null)
  const scrollTick = useRef(0)
  const pdfjsRef = useRef<typeof import('pdfjs-dist') | null>(null)

  // 书内检索
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [searchState, setSearchState] = useState<'idle' | 'running' | 'done'>('idle')
  const [searchDone, setSearchDone] = useState(0)
  const [searchHits, setSearchHits] = useState<SearchHit[]>([])
  const [highlight, setHighlight] = useState('')
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchToken = useRef(0)
  const textCache = useRef(new Map<number, string>())

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    let task: ReturnType<typeof import('pdfjs-dist').getDocument> | null = null
    ;(async () => {
      try {
        const [pdfjs, workerMod] = await Promise.all([
          import('pdfjs-dist'),
          import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
        ])
        // 动态 import 是异步的：cleanup 可能在 import 落地前已执行
        // （dev StrictMode 双挂载），此时必须直接退出，避免留下永不销毁的加载任务。
        if (cancelled) return
        pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default
        pdfjsRef.current = pdfjs
        setDoc(null)
        setPhase('loading')
        setProgress(0)

        // 已知大小的中小文件：整包下载 + 重试，一次性交给 pdf.js。
        // 这样一次阅读只发 1 个请求（失败最多重试 6 次），而不是让 pdf.js 对每页发 Range 请求。
        // 目录未带大小时先探一次（附件预览的直链 PDF），再决定整包还是分块
        const effectiveSize = (typeof size === 'number' && size > 0)
          ? size
          : await probePdfSize(url, controller.signal)
        if (cancelled) return
        const knownSize = typeof effectiveSize === 'number' && effectiveSize > 0
        if (knownSize && effectiveSize <= FULL_DOWNLOAD_MAX) {
          try {
            const data = await fetchFullPdf(
              url,
              (ratio) => { if (!cancelled) setProgress(ratio) },
              controller.signal,
            )
            if (cancelled) return
            task = pdfjs.getDocument({ data, withCredentials: false })
            const loaded = await task.promise
            if (cancelled) { void task.destroy(); return }
            setDoc(loaded)
            setProgress(1)
            setPhase('ready')
            return
          } catch (error) {
            if (cancelled || isAbort(error)) return
            if (task) { void task.destroy(); task = null }
            // 整包下载仍失败时退回 Range 模式，尽量让阅读继续
            setProgress(0)
          }
        }

        // Range 模式：大文件或大小未知。rangeChunkSize 提到 2 MB，显著减少请求次数。
        const rangeOptions = {
          withCredentials: false,
          disableStream: true,
          disableAutoFetch: true,
          rangeChunkSize: RANGE_CHUNK,
          ...(knownSize ? { length: effectiveSize } : {}),
        }
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          if (cancelled) return
          try {
            task = pdfjs.getDocument({ url, ...rangeOptions })
            task.onProgress = ({ loaded: n, total }: { loaded: number; total: number }) => {
              if (!cancelled && total > 0) setProgress(Math.min(1, n / total))
            }
            const loaded = await task.promise
            if (cancelled) { void task.destroy(); return }
            setDoc(loaded)
            setPhase('ready')
            return
          } catch {
            if (task) { void task.destroy(); task = null }
            if (cancelled) return
            if (attempt === 3) { setPhase('error'); return }
            setProgress(0)
            await new Promise((resolve) => setTimeout(resolve, attempt * 600))
          }
        }
      } catch {
        if (!cancelled) setPhase('error')
      }
    })()
    return () => {
      cancelled = true
      controller.abort()
      // 销毁入口在 loadingTask 上（会连带终止 worker 与已加载文档）
      if (task) void task.destroy()
    }
  }, [url, size, retryKey])

  // 换书 / 卸载时终止在途检索并清空缓存
  useEffect(() => {
    searchToken.current += 1
    textCache.current.clear()
    setSearchOpen(false)
    setSearchTerm('')
    setSearchState('idle')
    setSearchDone(0)
    setSearchHits([])
    setHighlight('')
    return () => { searchToken.current += 1 }
  }, [url])

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus()
  }, [searchOpen])

  // 容器宽度 → 页面渲染像素宽（页面列 max-width 860，由 CSS 控制）
  useEffect(() => {
    const el = pagesRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width
      if (w) setWidth(Math.min(860, Math.round(w)))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [phase])

  // 第 1 页宽高比 → 其余页占位高度估算
  useEffect(() => {
    if (!doc) return
    let alive = true
    ;(async () => {
      try {
        const p1 = await doc.getPage(1)
        const v = p1.getViewport({ scale: 1 })
        if (alive) setRatio(v.width / v.height)
        p1.cleanup()
      } catch { /* 占位退化为 minHeight */ }
    })()
    return () => { alive = false }
  }, [doc])

  // 单一 IntersectionObserver 管全部页占位（几千页也只有 1 个 observer）
  useEffect(() => {
    const root = pagesRef.current
    if (!root || phase !== 'ready') return
    const io = new IntersectionObserver((entries) => {
      const hit = entries
        .filter((e) => e.isIntersecting)
        .map((e) => Number((e.target as HTMLElement).dataset.page))
        .filter((n) => n > 0)
      if (hit.length === 0) return
      setVisible((prev) => {
        const next = new Set(prev)
        let changed = false
        for (const n of hit) if (!next.has(n)) { next.add(n); changed = true }
        return changed ? next : prev
      })
    }, { rootMargin: '1000px 0px' })
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-page]'))) io.observe(el)
    return () => io.disconnect()
  }, [phase, doc])

  // 滚动时二分查找当前页（页数上千也能保持 O(log n)），并节流到每帧一次
  useEffect(() => () => {
    if (scrollTick.current) window.cancelAnimationFrame(scrollTick.current)
  }, [])

  const onScroll = () => {
    if (scrollTick.current) return
    scrollTick.current = window.requestAnimationFrame(() => {
      scrollTick.current = 0
      const root = pagesRef.current
      if (!root) return
      const els = Array.from(root.querySelectorAll<HTMLElement>('[data-page]'))
      if (els.length === 0) return
      const top = root.getBoundingClientRect().top + 8
      let lo = 0
      let hi = els.length - 1
      let current = 1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (els[mid].getBoundingClientRect().top - top <= 0) {
          current = Number(els[mid].dataset.page)
          lo = mid + 1
        } else {
          hi = mid - 1
        }
      }
      setPageNo((prev) => (prev === current ? prev : current))
    })
  }

  const revealPage = (target: number) => {
    setVisible((prev) => {
      if (prev.has(target)) return prev
      const next = new Set(prev)
      next.add(target)
      return next
    })
    setPageNo(target)
    pagesRef.current?.querySelector<HTMLElement>(`[data-page="${target}"]`)?.scrollIntoView({ block: 'start' })
  }

  const jumpTo = (raw: string) => {
    if (!doc) return
    const value = Math.round(Number(raw))
    if (!Number.isFinite(value) || value < 1) return
    setGoto('')
    revealPage(Math.min(doc.numPages, value))
  }

  const retry = () => {
    setDoc(null)
    setPhase('loading')
    setProgress(0)
    setVisible(new Set([1]))
    setPageNo(1)
    setGoto('')
    setRetryKey((n) => n + 1)
  }

  const cancelSearch = () => {
    searchToken.current += 1
    setSearchState((prev) => (prev === 'running' ? 'done' : prev))
  }

  const closeSearch = () => {
    cancelSearch()
    setSearchOpen(false)
  }

  // 全书扫描：并发读取每页文本，进度可见、随时可取消；结果达到上限即停止
  const runSearch = async () => {
    if (!doc) return
    const term = searchTerm.trim()
    if (!term) {
      setSearchState('idle')
      setSearchHits([])
      setHighlight('')
      return
    }
    const token = ++searchToken.current
    const needle = foldText(term)
    const total = doc.numPages
    setSearchState('running')
    setSearchDone(0)
    setSearchHits([])
    setHighlight(term)
    const collected: SearchHit[] = []
    let cursor = 0
    let finished = 0
    const worker = async () => {
      while (cursor < total) {
        if (token !== searchToken.current) return
        const pageNo = ++cursor
        let text = textCache.current.get(pageNo)
        if (text == null) {
          try {
            const page = await doc.getPage(pageNo)
            const content = await page.getTextContent()
            text = content.items.map((item) => ('str' in item ? item.str : '')).join(' ')
            textCache.current.set(pageNo, text)
            page.cleanup()
          } catch {
            text = ''
          }
        }
        if (token !== searchToken.current) return
        const idx = foldText(text).indexOf(needle)
        if (idx >= 0) {
          const start = Math.max(0, idx - 36)
          const end = Math.min(text.length, idx + needle.length + 70)
          const body = text.slice(start, end).replace(/\s+/g, ' ').trim()
          collected.push({
            page: pageNo,
            snippet: `${start > 0 ? '…' : ''}${body}${end < text.length ? '…' : ''}`,
          })
          collected.sort((a, b) => a.page - b.page)
          setSearchHits([...collected])
          if (collected.length >= MAX_HITS) {
            searchToken.current += 1
            return
          }
        }
        finished += 1
        if (finished % 8 === 0 && token === searchToken.current) setSearchDone(finished)
      }
    }
    await Promise.all(Array.from({ length: SEARCH_CONCURRENCY }, worker))
    if (token !== searchToken.current) {
      setSearchState('done')
      return
    }
    setSearchDone(total)
    setSearchState('done')
  }

  const pages = doc ? Array.from({ length: doc.numPages }, (_, i) => i + 1) : []
  return (
    <div className="pv-pdf-wrap">
      <div className="pv-pdf-bar">
        <a href={url} target="_blank" rel="noreferrer" className="pv-open-ext">
          <ExternalLink size={13} />{t('preview.pdf.newtab')}
        </a>
        <a
          href={url}
          download
          target="_blank"
          rel="noreferrer"
          className="pv-open-ext pv-pdf-download"
          aria-label={t('preview.pdf.download')}
          title={t('preview.pdf.download')}
        >
          <Download size={13} />
          <span className="pv-pdf-download-label">{t('preview.pdf.download')}</span>
        </a>
        <span className="pv-pdf-name">{filename}</span>
        {phase === 'loading' && progress > 0 && <span className="pv-pdf-progress">{Math.round(progress * 100)}%</span>}
        {phase === 'ready' && doc && (
          <span className="pv-pdf-nav">
            <span className="pv-pdf-pages">{t('preview.pdf.pages', { page: pageNo, total: doc.numPages })}</span>
            <input
              className="pv-pdf-goto"
              type="number"
              min={1}
              max={doc.numPages}
              value={goto}
              onChange={(event) => setGoto(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') { event.preventDefault(); jumpTo(goto) }
              }}
              placeholder={t('preview.pdf.goto')}
              aria-label={t('preview.pdf.goto')}
            />
            <button type="button" className="pv-pdf-jump" onClick={() => jumpTo(goto)}>
              {t('preview.pdf.jump')}
            </button>
          </span>
        )}
        {phase === 'ready' && doc && (
          <button
            type="button"
            className={`pv-pdf-searchbtn${searchOpen ? ' active' : ''}`}
            aria-expanded={searchOpen}
            aria-controls="pv-pdf-search"
            onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
          >
            <Search size={12} /><span>{t('preview.pdf.search')}</span>
          </button>
        )}
      </div>
      {searchOpen && phase === 'ready' && doc && (
        <div className="pv-pdf-search" id="pv-pdf-search">
          <form
            className="pv-pdf-searchbar"
            onSubmit={(event) => { event.preventDefault(); void runSearch() }}
          >
            <input
              ref={searchInputRef}
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder={t('preview.pdf.search.ph')}
              aria-label={t('preview.pdf.search.ph')}
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" disabled={!searchTerm.trim() || searchState === 'running'}>
              {t('preview.pdf.search.run')}
            </button>
            {searchState === 'running' && (
              <button type="button" className="pv-pdf-searchcancel" onClick={cancelSearch}>
                {t('preview.pdf.search.cancel')}
              </button>
            )}
          </form>
          {searchState === 'running' ? (
            <p className="pv-pdf-searchstatus" role="status" aria-live="polite">
              {t('preview.pdf.search.running', { done: searchDone, total: doc.numPages })}
            </p>
          ) : searchState === 'done' ? (
            <p className="pv-pdf-searchstatus" role="status" aria-live="polite">
              {searchHits.length
                ? t('preview.pdf.search.results', { n: searchHits.length })
                : t('preview.pdf.search.empty')}
            </p>
          ) : (
            <p className="pv-pdf-searchstatus">{t('preview.pdf.search.hint')}</p>
          )}
          {searchHits.length > 0 && (
            <ol className="pv-pdf-results">
              {searchHits.map((hit) => (
                <li key={hit.page}>
                  <button
                    type="button"
                    onClick={() => {
                      setHighlight(searchTerm.trim())
                      revealPage(hit.page)
                    }}
                  >
                    <span className="pv-pdf-resultpage">{t('preview.pdf.search.page', { page: hit.page })}</span>
                    <span className="pv-pdf-resultsnippet">{hit.snippet}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
      {phase === 'loading' && <FetchHint label={t('preview.loading')} />}
      {phase === 'error' && (
        <div className="pv-empty pv-empty-action">
          <span>{t('preview.fetch.fail')}</span>
          <button type="button" className="lib-retry" onClick={retry}>{t('preview.pdf.retry')}</button>
          <a className="lib-retry" href={url} target="_blank" rel="noreferrer">{t('preview.pdf.newtab')}</a>
        </div>
      )}
      {phase === 'ready' && doc && pdfjsRef.current && (
        <div className="pv-pdfjs-pages" ref={pagesRef} onScroll={onScroll}>
          {pages.map((n) => (
            <PdfJsPage
              key={n}
              pdfjs={pdfjsRef.current!}
              doc={doc}
              num={n}
              pageWidth={width}
              ratio={ratio}
              active={visible.has(n)}
              highlight={highlight}
            />
          ))}
        </div>
      )}
    </div>
  )
}
