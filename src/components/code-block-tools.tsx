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

/**
 * 代码块复制：Markdown 渲染时已经输出 .code-block-shell / [data-code-copy]，
 * 这里只做事件委托与无障碍标签本地化，避免在水合后改写正文 DOM。
 */
export function useCodeBlockTools(containerRef: RefObject<HTMLElement | null>, docKey: string) {
  const t = useT()

  useEffect(() => {
    const root = containerRef.current
    if (!root) return

    const labelFor = (button: HTMLButtonElement) => {
      const lang = button.closest('.code-block-shell')?.querySelector('.code-block-lang')?.textContent || ''
      return t('post.code.aria', { lang: lang.trim().toLowerCase() || 'code' })
    }
    const syncLabels = () => {
      root.querySelectorAll<HTMLButtonElement>('[data-code-copy]').forEach((button) => {
        button.setAttribute('aria-label', labelFor(button))
      })
    }
    syncLabels()

    const onClick = async (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const button = target.closest<HTMLButtonElement>('[data-code-copy]')
      if (!button || !root.contains(button)) return
      const code = button.closest('.code-block-shell')?.querySelector('pre code')
      if (!code) return
      const ok = await copyText((code.textContent || '').replace(/\n$/, ''))
      button.classList.toggle('copied', ok)
      button.setAttribute('aria-label', ok ? t('post.code.copied') : t('post.code.failed'))
      window.setTimeout(() => {
        button.classList.remove('copied')
        button.setAttribute('aria-label', labelFor(button))
      }, 1600)
    }

    root.addEventListener('click', onClick)
    return () => root.removeEventListener('click', onClick)
  }, [containerRef, docKey, t])
}
