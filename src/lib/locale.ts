/**
 * 多语言 URL 的唯一事实来源。
 *
 * 中文走默认域（loong.me.uk），英文走 en.loong.me.uk，俄文走 ru.loong.me.uk。
 * 采用子域而不是路径前缀，避免 TanStack Start 在 SSR 时覆盖 router basepath；
 * 所有 canonical、hreflang、sitemap 与语言切换都必须经过这里。
 */
import type { Lang } from './i18n'

export const HTML_LANG: Record<Lang, string> = {
  zh: 'zh-CN',
  en: 'en',
  ru: 'ru',
}

export const OG_LOCALE: Record<Lang, string> = {
  zh: 'zh_CN',
  en: 'en_US',
  ru: 'ru_RU',
}

export const HREFLANG: Record<Lang, string> = {
  zh: 'zh-CN',
  en: 'en',
  ru: 'ru',
}

export const ALL_LANGS: readonly Lang[] = ['zh', 'en', 'ru']

const LANG_COOKIE = 'sg_lang'
const LANG_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

/** 语言 Cookie 的 Domain：只有 loong.me.uk 需要跨子域共享；localhost/IP 用 host-only。 */
function languageCookieDomain(hostname: string): string | null {
  const host = (hostname || '').toLowerCase()
  if (!host || host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null
  if (host === 'loong.me.uk' || host.endsWith('.loong.me.uk')) return '.loong.me.uk'
  return null
}

/** 记录用户主动选择的语言（与 localStorage 的 sg_lang 同步，另供跨子域跳转读取）。 */
export function writeLangCookie(lang: Lang): void {
  if (typeof document === 'undefined') return
  const domain = languageCookieDomain(window.location.hostname)
  const secure = window.location.protocol === 'https:' ? '; Secure' : ''
  document.cookie = `${LANG_COOKIE}=${lang}; Path=/; Max-Age=${LANG_COOKIE_MAX_AGE}; SameSite=Lax`
    + `${domain ? `; Domain=${domain}` : ''}${secure}`
}

export function readLangCookie(): Lang | null {
  if (typeof document === 'undefined') return null
  for (const part of document.cookie.split(';')) {
    const [key, value] = part.trim().split('=')
    if (key === LANG_COOKIE && (value === 'zh' || value === 'en' || value === 'ru')) return value
  }
  return null
}

export function normalizeLang(value: unknown): Lang {
  return value === 'en' || value === 'ru' ? value : 'zh'
}

/** 从主机名判断语言；en./ru. 子域为对应语言，其余一律中文。 */
export function localeFromHostname(hostname: string): Lang {
  const host = (hostname || '').toLowerCase().replace(/^www\./, '')
  if (host.startsWith('en.')) return 'en'
  if (host.startsWith('ru.')) return 'ru'
  return 'zh'
}

/** 逐段编码，保留斜杠；输入应当是解码后的路径。 */
export function encodePath(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

/** 把任意语言子域 / www 还原成站点主域。 */
function baseOrigin(origin: string): string {
  try {
    const url = new URL(origin)
    url.hostname = url.hostname.replace(/^www\./, '').replace(/^(en|ru)\./, '')
    return url.origin
  } catch {
    return origin
  }
}

/** 把站点主域换成对应语言的子域；localhost / IP 不做替换，方便本地开发。 */
export function localizedOrigin(origin: string, lang: Lang): string {
  if (!origin) return origin
  const base = baseOrigin(origin)
  if (lang === 'zh') return base
  try {
    const url = new URL(base)
    const host = url.hostname.replace(/^www\./, '')
    if (host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return base
    url.hostname = `${lang}.${host}`
    return url.origin
  } catch {
    return base
  }
}

/** 绝对 canonical URL；origin 为空时返回相对路径，调用方自行决定是否输出。 */
export function absoluteLocalizedUrl(origin: string, lang: Lang, pathname: string): string {
  const path = encodePath(pathname) || '/'
  const base = localizedOrigin(origin, lang)
  return base ? `${base}${path}` : path
}

export type AlternateLink = {
  rel: 'alternate'
  hrefLang: string
  href: string
}

/**
 * 三语 + x-default 的 hreflang 链接。
 * x-default 指向中文（站点默认语言），与默认域保持一致。
 */
export function alternateLinks(origin: string, pathname: string): AlternateLink[] {
  if (!origin) return []
  const links: AlternateLink[] = ALL_LANGS.map((lang) => ({
    rel: 'alternate',
    hrefLang: HREFLANG[lang],
    href: absoluteLocalizedUrl(origin, lang, pathname),
  }))
  links.push({
    rel: 'alternate',
    hrefLang: 'x-default',
    href: absoluteLocalizedUrl(origin, 'zh', pathname),
  })
  return links
}
