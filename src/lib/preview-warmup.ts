import { previewKind } from '@/lib/preview'
import { getRenderSettings } from '@/lib/render-tier'

/**
 * 附件预览器空闲预热（思路参考 portfolio-itom 的 RoomWarmup，
 * 但本站只预取“下次点击真正会用到的库”，不做整站资源轰炸）。
 *
 * - 只在首屏之后、浏览器空闲时执行；
 * - 低端机 / 省流模式直接跳过；
 * - 预热失败静默，真正打开预览时仍会重新加载；
 * - 动态 import 让这些库继续留在独立 chunk，不进主包。
 */

const warmed = new Set<string>()

function scheduleIdle(run: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  let cancelled = false
  const fire = () => {
    if (!cancelled) run()
  }
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(fire, { timeout: 5000 })
    return () => {
      cancelled = true
      window.cancelIdleCallback?.(id)
    }
  }
  const id = window.setTimeout(fire, 1500)
  return () => {
    cancelled = true
    window.clearTimeout(id)
  }
}

export function schedulePreviewWarmup(filenames: string[]): () => void {
  if (typeof window === 'undefined') return () => {}
  const settings = getRenderSettings()
  if (!settings.allowPrefetch || filenames.length === 0) return () => {}

  const kinds = new Set(filenames.map((name) => previewKind(name)))
  const cleanups: Array<() => void> = []

  const warm = (key: string, task: () => Promise<unknown>) => {
    if (warmed.has(key)) return
    cleanups.push(scheduleIdle(() => {
      if (warmed.has(key)) return
      warmed.add(key)
      void task().catch(() => {
        // 预热失败不打扰用户；真正打开预览时会再次 import
      })
    }))
  }

  // PDF 查看器同时服务 PDF 与 Office 转换后的 PDF
  if (kinds.has('pdf') || kinds.has('office')) {
    warm('pdfjs', () => Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]))
  }
  if (kinds.has('mindmap') || kinds.has('md')) {
    warm('markmap', () => import('markmap-view'))
  }
  if (kinds.has('ebook')) {
    warm('foliate', () => import('foliate-js/view.js'))
  }
  if (kinds.has('djvu')) {
    warm('djvu', () => import('djvu-rs'))
  }
  // mermaid 体积大，只在高端机为 Markdown/文本附件预热
  if (settings.tier === 'high' && (kinds.has('md') || kinds.has('text'))) {
    warm('mermaid', () => import('mermaid'))
  }

  return () => {
    for (const cleanup of cleanups) cleanup()
  }
}
