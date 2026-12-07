import * as React from 'react'
import { useSyncExternalStore } from 'react'
import type { CategoryLabel } from './utils'
import { writeLangCookie } from './locale'
import { zh } from './i18n-messages/zh'
import { en } from './i18n-messages/en'
import { ru } from './i18n-messages/ru'

// ──────────────────────────────────────────────
// 语言定义
// ──────────────────────────────────────────────
export type Lang = 'zh' | 'en' | 'ru'

export const LANGS: { code: Lang; label: string; short: string }[] = [
  { code: 'zh', label: '中文', short: '中' },
  { code: 'en', label: 'English', short: 'EN' },
  { code: 'ru', label: 'Русский', short: 'RU' },
]

export const LANG_LABEL: Record<Lang, string> = {
  zh: '中文',
  en: 'English',
  ru: 'Русский',
}

const STORAGE_KEY = 'sg_lang'

// ──────────────────────────────────────────────
// 翻译词典（扁平 key，按语言拆分到 i18n-messages/*）
// ──────────────────────────────────────────────
type Dict = Record<string, string>

const DICTS: Record<Lang, Dict> = { zh, en, ru }

/**
 * 按域注册文案（由 i18n-messages/domains/* 在模块加载时调用）。
 * 这些模块只被对应路由/懒加载组件引入，因此不会进入首屏包。
 */
export function registerMessages(patch: Partial<Record<Lang, Dict>>): void {
  for (const { code } of LANGS) {
    const entries = patch[code]
    if (entries) Object.assign(DICTS[code], entries)
  }
}

// ──────────────────────────────────────────────
// 翻译函数
// ──────────────────────────────────────────────
export type TFn = (key: string, params?: Record<string, string | number>) => string

function translate(lang: Lang, key: string, params?: Record<string, string | number>): string {
  let value = DICTS[lang][key] ?? DICTS.zh[key] ?? key
  if (params) {
    value = value.replace(/\{(\w+)\}/g, (_, name: string) =>
      params[name] !== undefined ? String(params[name]) : `{${name}}`)
  }
  return value
}

/**
 * 非组件环境（路由 head、sitemap）使用的翻译函数。
 * 词典在模块加载时已注册，SSR 期间可直接按语言取词。
 */
export function tFor(lang: Lang, key: string, params?: Record<string, string | number>): string {
  return translate(lang, key, params)
}

// ──────────────────────────────────────────────
// Context
// ──────────────────────────────────────────────
type I18nContextValue = {
  lang: Lang
  setLang: (lang: Lang) => void
  t: TFn
}

const I18nContext = React.createContext<I18nContextValue | null>(null)

function readStoredLang(): Lang {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    if (v === 'zh' || v === 'en' || v === 'ru') return v
  } catch { /* localStorage 不可用 */ }
  return 'zh'
}

export function I18nProvider({
  children,
  initialLang = 'zh',
}: {
  children: React.ReactNode
  /** SSR 由 URL 语言前缀决定；客户端水合沿用同一值，避免首屏文本闪动。 */
  initialLang?: Lang
}) {
  const [lang, setLangState] = React.useState<Lang>(initialLang)

  // 跨语言软导航（理论上不会发生，语言切换走整页加载）时同步一次。
  React.useEffect(() => {
    setLangState(initialLang)
  }, [initialLang])

  // 公开页以 URL 为准；后台没有语言前缀，沿用上次选择。
  React.useEffect(() => {
    const path = typeof window !== 'undefined' ? window.location.pathname : ''
    const localePrefixed =
      path === '/en' || path.startsWith('/en/') || path === '/ru' || path.startsWith('/ru/')
    if (!localePrefixed && (path.startsWith('/admin') || path === '/mt-setup')) {
      setLangState(readStoredLang())
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setLangState(readStoredLang())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const setLang = React.useCallback((next: Lang) => {
    setLangState(next)
    try { localStorage.setItem(STORAGE_KEY, next) } catch { /* ignore */ }
    // 跨子域记住语言：下次访问默认域时可自动回到 en./ru.
    writeLangCookie(next)
    if (typeof document !== 'undefined') document.documentElement.lang = next === 'zh' ? 'zh-CN' : next
    // 通知非 React 模块
    try { window.dispatchEvent(new CustomEvent('sg-lang-change', { detail: next })) } catch { /* ignore */ }
  }, [])

  const t = React.useCallback<TFn>(
    (key, params) => translate(lang, key, params),
    [lang],
  )

  const value = React.useMemo<I18nContextValue>(() => ({ lang, setLang, t }), [lang, setLang, t])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nContextValue {
  const ctx = React.useContext(I18nContext)
  if (!ctx) throw new Error('useI18n must be used within I18nProvider')
  return ctx
}

export function useT(): TFn {
  return useI18n().t
}

export function useLang(): Lang {
  return useI18n().lang
}

// ──────────────────────────────────────────────
// 分类译名注册表
// 分类权威名（中文）是 posts.categories[] 与 /category/:name 的规范键，
// 英/俄译名只影响展示。数据来自 root loader，在渲染子树前同步注入
// （模块级单例对所有访客一致，SSR/CSR 均安全；SSR 固定渲染中文）。
// ──────────────────────────────────────────────
let categoryMap = new Map<string, CategoryLabel>()
let categoryVersion = 0
const categoryListeners = new Set<() => void>()

export function setCategoryLabels(labels: CategoryLabel[]) {
  const next = new Map(labels.map((l) => [l.name, l]))
  // 内容未变（root 在多数导航中都会重渲染）：完全不动，避免无谓的版本自增与重渲染
  let changed = next.size !== categoryMap.size
  if (!changed) {
    for (const [name, label] of next) {
      const old = categoryMap.get(name)
      if (!old || old.nameEn !== label.nameEn || old.nameRu !== label.nameRu) { changed = true; break }
    }
  }
  if (!changed) return
  categoryMap = next
  categoryVersion += 1
  if (categoryListeners.size === 0) return // SSR / 首次客户端渲染：子树尚未订阅，直接读到新值即可
  // root 渲染期注入时，通知延迟到提交后，避免“渲染 A 组件时更新 B 组件”告警
  queueMicrotask(() => { categoryListeners.forEach((fn) => fn()) })
}

/** 同步读取分类当前语言的展示名（非组件环境用；缺失时依次回退 en → 权威名） */
export function categoryNameFor(name: string, lang: Lang): string {
  const label = categoryMap.get(name)
  if (lang === 'en') return label?.nameEn || name
  if (lang === 'ru') return label?.nameRu || label?.nameEn || name
  return name
}

function subscribeCategoryLabels(fn: () => void) {
  categoryListeners.add(fn)
  return () => { categoryListeners.delete(fn) }
}

/** Hook：返回 canonical 名 → 当前语言展示名 的解析函数，语言或译名变更时自动重渲染 */
export function useCatName(): (name: string) => string {
  const { lang } = useI18n()
  useSyncExternalStore(subscribeCategoryLabels, () => categoryVersion, () => categoryVersion)
  return React.useCallback((name: string) => categoryNameFor(name, lang), [lang, categoryVersion])
}
