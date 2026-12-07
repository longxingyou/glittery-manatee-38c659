import { useEffect, type RefObject } from 'react'
import { useT } from '@/lib/i18n'

/** 复制文本：优先 Clipboard API，失败时退回 textarea + execCommand。 */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* 权限被拒或 webview 不支持，走兜底 */
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    ta.style.fontSize = '16px'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

type OrientationWithLock = ScreenOrientation & {
  lock?: (orientation: 'landscape' | 'portrait') => Promise<void>
  unlock?: () => void
}

/**
 * 表格增强：只在正文渲染完成后读取 DOM，不改 Markdown 产物。
 * 溢出时补键盘滚动区域、左右渐隐提示和工具条；
 * 超长表格额外提供「展开」；工具条里的「放大」用原生 dialog 全屏查看。
 *
 * 正文由 dangerouslySetInnerHTML 托管，客户端数学升级等原因会让 React 重置
 * 表格所在容器的 innerHTML；这里用 MutationObserver 重新接管新节点，
 * 保证工具条不会在首屏后消失。
 */
export function useTableTools(containerRef: RefObject<HTMLElement | null>, docKey: string) {
  const t = useT()

  useEffect(() => {
    const root = containerRef.current
    if (!root) return

    const cleanups = new Map<HTMLElement, () => void>()
    const observers: ResizeObserver[] = []
    let dialog: HTMLDialogElement | null = null

    const isMobileViewport = () =>
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches)
      || window.innerWidth <= 720

    async function enterLandscape(el: HTMLElement) {
      try {
        if (!document.fullscreenElement) {
          if (typeof el.requestFullscreen === 'function') await el.requestFullscreen()
          else await document.documentElement.requestFullscreen()
        }
      } catch {
        try {
          if (!document.fullscreenElement) await document.documentElement.requestFullscreen()
        } catch {
          /* 浏览器不允许全屏（如 iOS），保持当前弹层即可 */
        }
      }
      try {
        const orientation = screen.orientation as unknown as OrientationWithLock
        await orientation?.lock?.('landscape')
      } catch {
        /* 不支持屏幕方向锁定；用户可手动横屏 */
      }
    }

    function exitLandscape() {
      try {
        const orientation = screen.orientation as unknown as OrientationWithLock
        orientation?.unlock?.()
      } catch {
        /* ignore */
      }
      try {
        if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
          void document.exitFullscreen()
        }
      } catch {
        /* ignore */
      }
    }

    const closeDialog = () => {
      if (!dialog) return
      if (dialog.open) dialog.close()
      dialog.remove()
      dialog = null
      exitLandscape()
    }

    const enhance = (shell: HTMLElement, tableIndex: number) => {
      const scroll = shell.querySelector<HTMLElement>('.md-table-scroll')
      const table = scroll?.querySelector<HTMLTableElement>('table.md-table')
      if (!scroll || !table) return
      shell.dataset.tableEnhanced = '1'

      const cols = Number(scroll.dataset.cols || table.rows[0]?.cells.length || 0)
      const rows = Number(scroll.dataset.rows || Math.max(0, table.rows.length - 1))
      const tall = table.classList.contains('md-table--tall')

      const tools = document.createElement('div')
      tools.className = 'md-table-tools'
      const meta = document.createElement('span')
      meta.className = 'md-table-meta'
      meta.textContent = t('table.meta', { cols, rows })
      const actions = document.createElement('span')
      actions.className = 'md-table-actions'

      const pinSelect = document.createElement('select')
      pinSelect.className = 'md-table-pin'
      pinSelect.setAttribute('aria-label', t('table.pin.aria'))
      const addOption = (value: string, label: string) => {
        const option = document.createElement('option')
        option.value = value
        option.textContent = label
        pinSelect.append(option)
      }
      addOption('auto', t('table.pin.auto'))
      addOption('none', t('table.pin.none'))
      Array.from(table.tHead?.rows[0]?.cells ?? []).forEach((cell, index) => {
        const clone = cell.cloneNode(true) as HTMLElement
        clone.querySelectorAll('.katex-mathml, .anchor, svg').forEach((node) => node.remove())
        const label = (clone.textContent || '').replace(/\s+/g, ' ').trim() || `#${index + 1}`
        addOption(String(index + 1), label.length > 18 ? `${label.slice(0, 18)}…` : label)
      })

      const copyButton = document.createElement('button')
      copyButton.type = 'button'
      copyButton.textContent = t('table.copy')

      const zoomButton = document.createElement('button')
      zoomButton.type = 'button'
      zoomButton.textContent = t('table.zoom')

      const expandButton = document.createElement('button')
      expandButton.type = 'button'
      expandButton.textContent = t('table.expand')
      expandButton.title = t('table.expand.hint')
      expandButton.setAttribute('aria-pressed', 'false')
      expandButton.hidden = !tall

      actions.append(pinSelect, copyButton, zoomButton, expandButton)
      tools.append(meta, actions)
      shell.insertBefore(tools, scroll)

      const hint = document.createElement('div')
      hint.className = 'md-table-hint'
      hint.setAttribute('aria-hidden', 'true')
      hint.textContent = t('table.scroll.hint')
      shell.append(hint)

      // ── 固定列：默认由 CSS 固定首列；用户可选「不固定」或任意一列 ──
      const pinKey = `sg.table.pin:${docKey}:${tableIndex}`
      let savedPin: string | null = null
      try { savedPin = localStorage.getItem(pinKey) } catch { /* 隐私模式 */ }
      const savedIndex = Number(savedPin)
      const validSaved = savedPin === 'auto' || savedPin === 'none'
        || (Number.isInteger(savedIndex) && savedIndex >= 1 && savedIndex <= cols)
      const initialPin = savedPin && validSaved ? savedPin : 'auto'

      const clearPin = () => {
        shell.classList.remove('md-table--pin-none', 'md-table--pin-custom')
        table.querySelectorAll<HTMLElement>('[data-table-pinned]').forEach((cell) => {
          cell.style.removeProperty('position')
          cell.style.removeProperty('left')
          cell.style.removeProperty('z-index')
          cell.style.removeProperty('background')
          cell.style.removeProperty('border-right')
          delete cell.dataset.tablePinned
        })
      }

      const applyPin = (value: string) => {
        clearPin()
        if (value === 'none') {
          shell.classList.add('md-table--pin-none')
          return
        }
        if (value === 'auto') return
        const index = Number(value)
        if (!Number.isInteger(index) || index < 2 || index > cols) return
        shell.classList.add('md-table--pin-custom')
        table.querySelectorAll<HTMLElement>(`tr > :nth-child(${index})`).forEach((cell) => {
          cell.dataset.tablePinned = '1'
          cell.style.position = 'sticky'
          cell.style.left = '0'
          cell.style.zIndex = cell.tagName === 'TH' ? '4' : '2'
          cell.style.background = cell.tagName === 'TH' ? 'var(--panel-2)' : 'var(--row-bg, var(--panel))'
          cell.style.borderRight = '1px solid var(--line)'
        })
      }

      pinSelect.value = initialPin
      applyPin(initialPin)

      const onPinChange = () => {
        const value = pinSelect.value
        try { localStorage.setItem(pinKey, value) } catch { /* 隐私模式 */ }
        applyPin(value)
        sync()
      }
      pinSelect.addEventListener('change', onPinChange)

      const sync = () => {
        const scrollable = scroll.scrollWidth > scroll.clientWidth + 1
        shell.classList.toggle('is-scrollable', scrollable)
        shell.classList.toggle('at-start', scroll.scrollLeft <= 1)
        shell.classList.toggle('at-end', scroll.scrollLeft + scroll.clientWidth >= scroll.scrollWidth - 1)
        tools.hidden = !(scrollable || tall)
        pinSelect.hidden = !(scrollable && cols > 1)

        if (scrollable) {
          scroll.tabIndex = 0
          scroll.setAttribute('role', 'region')
          scroll.setAttribute('aria-label', t('table.scroll.aria'))
        } else {
          scroll.removeAttribute('tabindex')
          scroll.removeAttribute('role')
          scroll.removeAttribute('aria-label')
        }
      }
      sync()

      const onScroll = () => sync()
      scroll.addEventListener('scroll', onScroll, { passive: true })

      let observer: ResizeObserver | null = null
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => sync())
        observer.observe(scroll)
        observers.push(observer)
      }

      const copyTimer = { id: 0 }

      const onClick = async (event: Event) => {
        const target = event.target
        if (!(target instanceof Element)) return
        const button = target.closest('button')
        if (!button || !tools.contains(button)) return

        if (button === copyButton) {
          const text = Array.from(table.rows).map((row) =>
            Array.from(row.cells).map((cell) => {
              const clone = cell.cloneNode(true) as HTMLElement
              // 去掉 KaTeX 的隐藏 MathML 副本，避免公式文本重复
              clone.querySelectorAll('.katex-mathml, .anchor, button, svg').forEach((node) => node.remove())
              clone.querySelectorAll('br').forEach((node) => node.replaceWith(' '))
              return (clone.textContent || '').replace(/\s+/g, ' ').trim()
            }).join('\t'),
          ).join('\n')

          const ok = await copyText(text)
          copyButton.textContent = ok ? t('table.copied') : t('table.copy.failed')
          copyButton.classList.toggle('copied', ok)
          window.clearTimeout(copyTimer.id)
          copyTimer.id = window.setTimeout(() => {
            copyButton.textContent = t('table.copy')
            copyButton.classList.remove('copied')
          }, 1600)
          return
        }

        if (button === zoomButton) {
          closeDialog()
          const next = document.createElement('dialog')
          next.className = 'md-table-dialog'
          next.setAttribute('aria-label', t('table.zoom'))

          const head = document.createElement('div')
          head.className = 'md-table-dialog-head'
          const title = document.createElement('span')
          title.className = 'md-table-dialog-title'
          const label = document.createElement('span')
          label.textContent = t('table.meta', { cols, rows })
          const rotateHint = document.createElement('span')
          rotateHint.className = 'md-table-dialog-orientation'
          rotateHint.textContent = t('table.rotate')
          title.append(label, rotateHint)

          const close = document.createElement('button')
          close.type = 'button'
          close.className = 'md-table-dialog-close'
          close.textContent = '×'
          close.setAttribute('aria-label', t('table.close'))
          close.addEventListener('click', () => next.close())
          head.append(title, close)

          const body = document.createElement('div')
          body.className = 'md-table-dialog-body markdown-body'
          const view = document.createElement('div')
          view.className = 'md-table-dialog-scroll'
          view.append(table.cloneNode(true))
          body.append(view)
          next.append(head, body)

          next.addEventListener('click', (event) => {
            if (event.target === next) next.close()
          })
          next.addEventListener('close', () => {
            next.remove()
            if (dialog === next) dialog = null
            exitLandscape()
          })

          document.body.append(next)
          dialog = next
          if (typeof next.showModal === 'function') next.showModal()
          else next.setAttribute('open', '')
          // 手机端进入全屏并尝试锁定横屏；失败时保留弹层并显示横屏提示
          if (isMobileViewport()) void enterLandscape(next)
          return
        }

        if (button === expandButton && tall) {
          const expanded = shell.classList.toggle('is-expanded')
          expandButton.textContent = expanded ? t('table.collapse') : t('table.expand')
          expandButton.setAttribute('aria-pressed', expanded ? 'true' : 'false')
          sync()
        }
      }
      tools.addEventListener('click', onClick)

      cleanups.set(shell, () => {
        window.clearTimeout(copyTimer.id)
        pinSelect.removeEventListener('change', onPinChange)
        tools.removeEventListener('click', onClick)
        tools.remove()
        hint.remove()
        scroll.removeEventListener('scroll', onScroll)
        observer?.disconnect()
        delete shell.dataset.tableEnhanced
      })
    }

    const enhanceAll = () => {
      root.querySelectorAll<HTMLElement>('.md-table-shell').forEach((shell, index) => {
        if (!shell.isConnected) return
        // React 重置 innerHTML 后，shell 可能还在但工具条已被清掉
        if (shell.dataset.tableEnhanced === '1' && !shell.querySelector('.md-table-tools')) {
          cleanups.get(shell)?.()
          cleanups.delete(shell)
        }
        if (!cleanups.has(shell)) enhance(shell, index)
      })

      cleanups.forEach((dispose, shell) => {
        if (!shell.isConnected || !root.contains(shell)) {
          dispose()
          cleanups.delete(shell)
        }
      })
    }

    enhanceAll()
    const mutationObserver = new MutationObserver(() => enhanceAll())
    mutationObserver.observe(root, { childList: true, subtree: true })

    return () => {
      mutationObserver.disconnect()
      cleanups.forEach((dispose) => dispose())
      cleanups.clear()
      observers.forEach((observer) => observer.disconnect())
      closeDialog()
    }
  }, [containerRef, docKey, t])
}
