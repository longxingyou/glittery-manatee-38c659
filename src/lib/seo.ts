/**
 * 页面级 SEO 工具：三语站点名、描述与 canonical/hreflang 的公共写法。
 * 路由 head 中避免重复拼 origin 和语言前缀，统一从这里取值。
 */
import { getPublicOrigin, getWorkerOrigin } from './server-env'
import { DEFAULT_SITE_DESCRIPTION, DEFAULT_SITE_TITLE } from './utils'
import { tFor, type Lang } from './i18n'
import { absoluteLocalizedUrl, localeFromHostname } from './locale'

/** 当前请求/页面语言：SSR 读 Worker 请求主机，客户端读地址栏。 */
export function currentLang(): Lang {
  if (typeof window !== 'undefined') return localeFromHostname(window.location.hostname)
  try {
    return localeFromHostname(new URL(getWorkerOrigin()).hostname)
  } catch {
    return 'zh'
  }
}

/** 站点品牌名（默认标题中「 · 」之前的部分），英文/俄文标签使用同一品牌。 */
function siteBrand(configuredTitle?: string): string {
  return (configuredTitle || DEFAULT_SITE_TITLE).split(' · ')[0] || 'ThoracicTag4669'
}

export function localizedSiteTitle(lang: Lang, configuredTitle?: string): string {
  if (lang === 'zh') return configuredTitle || DEFAULT_SITE_TITLE
  return `${siteBrand(configuredTitle)} · ${tFor(lang, 'meta.site.tagline')}`
}

export function localizedSiteDescription(lang: Lang, configuredDescription?: string): string {
  if (lang === 'zh') return configuredDescription || DEFAULT_SITE_DESCRIPTION
  return tFor(lang, 'meta.site.description')
}

/** 纯静态页面（周期表 / 俄语工具箱 / 课程中心等）的通用 head。 */
export function pageHead(
  _matches: ReadonlyArray<{ loaderData?: unknown }>,
  pathname: string,
  titleKey: string,
  descKey: string,
) {
  const lang = currentLang()
  const origin = getPublicOrigin()
  const title = tFor(lang, titleKey)
  const description = tFor(lang, descKey)
  const canonical = absoluteLocalizedUrl(origin, lang, pathname)
  return {
    meta: [
      { title },
      { name: 'description', content: description },
      { property: 'og:title', content: title },
      { property: 'og:description', content: description },
      ...(origin ? [{ property: 'og:url', content: canonical }] : []),
      { name: 'twitter:title', content: title },
      { name: 'twitter:description', content: description },
    ],
    links: origin ? [{ rel: 'canonical', href: canonical }] : [],
  }
}

/** 动态页面（文章 / 分类 / 合集 / 课程）获取当前语言下的绝对 canonical。 */
export function canonicalFor(
  _matches: ReadonlyArray<{ loaderData?: unknown }>,
  pathname: string,
): string {
  return absoluteLocalizedUrl(getPublicOrigin(), currentLang(), pathname)
}

/** 当前语言；head 中需要拼差异化文案时使用。 */
export function langFor(_matches: ReadonlyArray<{ loaderData?: unknown }>): Lang {
  return currentLang()
}
