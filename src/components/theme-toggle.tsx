import { Moon, Sun, SunMoon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useT } from '@/lib/i18n'
import {
  applyThemeMode, dispatchThemeEvent, getNextThemeMode, msUntilNextThemeBoundary,
  readCurrentMode, readResolvedTheme, readStoredThemeMode, resolveTheme,
  type ResolvedTheme, type ThemeMode,
} from '@/lib/theme-mode'

/**
 * 主题切换：深色 → 浅色 → 跟随时间（7:00–19:00 浅色）。
 * 主题状态挂在 <html data-theme="dark|light">，持久化到 localStorage('theme')；
 * 首屏前的初始值由 __root.tsx 内联脚本设定，避免闪烁。
 */
export function ThemeToggle({ className = 'icon-button' }: { className?: string }) {
  const t = useT()
  const [mode, setMode] = useState<ThemeMode>('dark')
  const [resolved, setResolved] = useState<ResolvedTheme>('dark')
  // 记录是否已有显式选择：首次点击应切到“相反主题”，而不是直接跳到 auto
  const storedMode = useRef<ThemeMode | null>(null)

  useEffect(() => {
    storedMode.current = readStoredThemeMode()
    setMode(readCurrentMode())
    setResolved(readResolvedTheme())
  }, [])

  // auto 模式只在昼夜边界重算，不做轮询
  useEffect(() => {
    if (mode !== 'auto') return
    let timer = 0
    const schedule = () => {
      timer = window.setTimeout(() => {
        const next = resolveTheme('auto')
        document.documentElement.dataset.theme = next
        setResolved(next)
        dispatchThemeEvent('auto', next)
        schedule()
      }, msUntilNextThemeBoundary())
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [mode])

  const cycle = () => {
    const next = storedMode.current === null
      ? (resolved === 'dark' ? 'light' : 'dark')
      : getNextThemeMode(mode)
    storedMode.current = next
    setMode(next)
    setResolved(applyThemeMode(next))
  }

  const Icon = mode === 'auto' ? SunMoon : resolved === 'dark' ? Sun : Moon

  return (
    <button
      type="button"
      className={className}
      onClick={cycle}
      aria-label={t('theme.toggle.aria', { mode: t(`theme.mode.${mode}`) })}
      title={t('theme.toggle.title')}
    >
      <Icon size={16} />
    </button>
  )
}
