import { Moon, Sun, SunMoon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useT } from '@/lib/i18n'
import { readCurrentMode, readResolvedTheme, THEME_EVENT, type ResolvedTheme, type ThemeMode } from '@/lib/theme-mode'

/** 状态栏主题指示：浅色 / 深色 / 自动（跟随时间） */
export function ThemeStatus() {
  const t = useT()
  const [state, setState] = useState<{ mode: ThemeMode; resolved: ResolvedTheme } | null>(null)

  useEffect(() => {
    const read = () => setState({ mode: readCurrentMode(), resolved: readResolvedTheme() })
    read()
    window.addEventListener(THEME_EVENT, read)
    return () => window.removeEventListener(THEME_EVENT, read)
  }, [])

  if (!state) return null
  const Icon = state.mode === 'auto' ? SunMoon : state.resolved === 'dark' ? Moon : Sun
  return (
    <span className="status-theme" title={t('theme.toggle.title')}>
      <Icon size={11} />
      {state.mode === 'auto' ? t('theme.status.auto') : t(`theme.mode.${state.mode}`)}
    </span>
  )
}
