/**
 * 主题模式：深色 / 浅色 / 跟随时间（白天 7:00–19:00 浅色，其余深色）。
 *
 * 参考 magic-cabin 的昼夜循环思路，但只取“环境随时间变化”这一层，
 * 不引入 3D 场景；主题状态仍通过 <html data-theme> 驱动现有 token。
 */

export type ThemeMode = 'dark' | 'light' | 'auto'
export type ResolvedTheme = 'dark' | 'light'

export const THEME_STORAGE_KEY = 'theme'
export const THEME_EVENT = 'sg:theme'
export const AUTO_DAY_START = 7
export const AUTO_DAY_END = 19

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'dark' || value === 'light' || value === 'auto'
}

export function readStoredThemeMode(): ThemeMode | null {
  if (typeof window === 'undefined') return null
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY)
    return isThemeMode(value) ? value : null
  } catch {
    return null
  }
}

export function readResolvedTheme(): ResolvedTheme {
  if (typeof document === 'undefined') return 'dark'
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
}

/** auto 模式下按本地小时判断；站点主要读者在 UTC+8，按本地时间即可 */
export function resolveTheme(mode: ThemeMode, now = new Date()): ResolvedTheme {
  if (mode !== 'auto') return mode
  const hour = now.getHours()
  return hour >= AUTO_DAY_START && hour < AUTO_DAY_END ? 'light' : 'dark'
}

/** 用户没有显式选择时，UI 以当前实际主题作为起点 */
export function readCurrentMode(): ThemeMode {
  return readStoredThemeMode() ?? readResolvedTheme()
}

export function getNextThemeMode(mode: ThemeMode): ThemeMode {
  if (mode === 'dark') return 'light'
  if (mode === 'light') return 'auto'
  return 'dark'
}

/** 下一次昼夜切换的毫秒数（7:00 / 19:00），至少 1s，避免定时器空转 */
export function msUntilNextThemeBoundary(now = new Date()): number {
  const next = new Date(now)
  const hour = now.getHours()
  if (hour < AUTO_DAY_START) {
    next.setHours(AUTO_DAY_START, 0, 0, 0)
  } else if (hour < AUTO_DAY_END) {
    next.setHours(AUTO_DAY_END, 0, 0, 0)
  } else {
    next.setDate(next.getDate() + 1)
    next.setHours(AUTO_DAY_START, 0, 0, 0)
  }
  return Math.max(1000, next.getTime() - now.getTime())
}

export function dispatchThemeEvent(mode: ThemeMode, resolved: ResolvedTheme) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: { mode, resolved } }))
}

/** 应用并持久化主题；返回实际解析出的深/浅色 */
export function applyThemeMode(mode: ThemeMode): ResolvedTheme {
  const resolved = resolveTheme(mode)
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = resolved
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode)
  } catch {
    /* 隐私模式 / 存储被禁时仅本次会话生效 */
  }
  dispatchThemeEvent(mode, resolved)
  return resolved
}
