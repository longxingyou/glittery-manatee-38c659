import { HeadContent, Link, Outlet, Scripts, createRootRoute, createRoute, useLocation, useRouter, useRouterState } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { allPosts } from 'content-collections'
import { SiteShell, AuthModalHost } from '@/components/site-shell'
import { publicServerFns } from '@/components/public-fns'
import { PickupPreviewHost } from '@/components/pickup-preview'
import 'katex/dist/katex.min.css'
import '../styles.css'
import { DEFAULT_SITE_DESCRIPTION, DEFAULT_SITE_TITLE, type CategoryLabel } from '@/lib/utils'
import { getPublicOrigin, getWorkerOrigin } from '@/lib/server-env'
import { I18nProvider, setCategoryLabels, useT } from '@/lib/i18n'
import { HTML_LANG, OG_LOCALE, absoluteLocalizedUrl, alternateLinks, localeFromHostname, localizedOrigin, normalizeLang, readLangCookie } from '@/lib/locale'
import { localizedSiteDescription, localizedSiteTitle } from '@/lib/seo'
import { initFontPrefs } from '@/lib/font-prefs'

// 7:00–19:00 视为白天；显式 dark/light 优先，auto 按本地时间，未选择时跟随系统
const themeScript = `(function(){try{var s=localStorage.getItem('theme');var h=new Date().getHours();var auto=h>=7&&h<19?'light':'dark';var t=s==='dark'||s==='light'?s:(s==='auto'?auto:(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'));document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme='dark'}})()`

// 首帧前同步字体偏好属性（CSS 字体文件随后按需加载，font-display:swap 保证先出字、不变空白）
const fontScript = `(function(){try{var v=localStorage.getItem('sg-font-pref');var ok={'zh-sans':1,'zh-serif':1,'zh-wenkai':1,'zh-smiley':1,'zh-kuaile':1,'zh-mashan':1,'zh-lisu':1,'en-inter':1,'en-lora':1,'en-playfair':1,'en-syne':1,'en-caveat':1,'ru-inter':1,'ru-manrope':1,'ru-ptserif':1,'ru-yeseva':1,'ru-marck':1};if(v&&ok[v])document.documentElement.setAttribute('data-font',v)}catch(e){}})()`

// 开发阶段的 head 补丁（在 HeadContent 加载 @vite/client 之前执行）：
// 1) Vite 7 在中国大陆/部分缓存状态下 env.mjs 的 __DEFINES__ 替换会失效（第一行就崩溃），
//    导致整个客户端 module import 链中断、SSR fallback 永不 Hydrate。
//    先注入 window.__DEFINES__ 空对象兜底；
// 2) TanStack Start HMR 在 Router 挂载前访问 window.__TSR_ROUTER__.routesById 会抛错，
//    先预装一个空 mock，真实 router 挂载后会被覆盖；
// 3) pg/postgres-bytea 如果在客户端 chunk 中被误加载会抛 ReferenceError: Buffer is not defined，
//    提供最小够用的 Buffer 替代实现（提供 byteLength / Uint8Array 兼容接口）。
// 全部放在 try/catch 里，生产环境即使 HeadContent 不需要这些也完全无害。
const clientBootstrapPatch = `(function(){try{
  window.__DEFINES__ = window.__DEFINES__ || {}
  if (!window.__TSR_ROUTER__) {
    window.__TSR_ROUTER__ = { routesById: {}, state: { matches: [], pendingMatches: [] } }
  }
  /* Node core module polyfills for edge case where pg/drizzle accidentally end up in client bundle. */
  if (typeof process === 'undefined') { window.process = window.process || {} }
  const p = window.process
  if (!p.nextTick) p.nextTick = function(fn) { setTimeout(fn, 0) }
  if (!p.emitWarning) p.emitWarning = function(msg) { try { console.warn('[process.emitWarning]', msg) } catch {} }
  if (typeof module === 'undefined') { /* no-op */ }
  if (typeof require === 'function' && typeof window !== 'undefined') {
    try {
      const orig = window.require
      window.require = function(spec) {
        if (spec === 'util') return window.__UTIL__ || (window.__UTIL__ = makeUtilPolyfill())
        return orig.apply(this, arguments)
      }
    } catch {}
  }
  function makeUtilPolyfill() {
    function deprecate(fn, msg) {
      let warned = false
      const wrapped = function() {
        if (!warned) { warned = true; try { console.warn('[deprecation]', msg) } catch {} }
        return fn.apply(this, arguments)
      }
      return wrapped
    }
    return {
      deprecate,
      promisify: function(fn) { return function() { const self=this, args=[].slice.call(arguments); return new Promise(function(res,rej){ fn.apply(self, args.concat([function(err,v){ if(err) rej(err); else res(v) }])) } ) } },
      debuglog: function() { return function() {} },
      format: function() { return [].slice.call(arguments).map(function(a){ try{return String(a)}catch{return ''} }).join(' ') },
      inspect: function(o) { try { return JSON.stringify(o) } catch { return String(o) } },
      inherits: function(ctor, superCtor) { ctor.super_ = superCtor; ctor.prototype = Object.create(superCtor.prototype, { constructor: { value: ctor, enumerable: false, writable: true, configurable: true } }) },
      types: { isNativeError: function() { return false } },
    }
  }
  if (typeof window.__UTIL__ !== 'object' || !window.__UTIL__) window.__UTIL__ = makeUtilPolyfill()
  if (typeof window.require !== 'function') {
    window.require = function(spec) {
      if (spec === 'util') return window.__UTIL__
      if (spec === 'buffer') return { Buffer: (typeof Buffer === 'undefined' ? window.Buffer : window.Buffer) }
      if (spec === 'stream') return {}
      throw new Error('shimmed window.require: unsupported spec ' + spec)
    }
  }
  /* pg/drizzle accidentally in client bundle → fs.deprecate / fs.stat / fs.createReadStream. Provide noops. */
  if (typeof window.__FS__ !== 'object' || !window.__FS__) {
    const U = window.__UTIL__
    window.__FS__ = {
      deprecate: U && U.deprecate ? function(fn,msg){return U.deprecate(fn,msg)} : function(fn){return fn},
      stat: function(_path, cb) { try { cb && cb(new Error('fs.stat disabled in browser shim')) } catch {} },
      createReadStream: function() {
        const ret = {}
        if (typeof window.__UTIL__ === 'object' && window.__UTIL__.inherits) { /* pass */ }
        ret.on = function(){return ret}; ret.once = function(){return ret}; ret.emit = function(){return ret}; ret.removeListener = function(){return ret}
        ret.pipe = function(){return ret}; ret.unpipe = function(){return ret}
        return ret
      },
      constants: {},
      existsSync: function(){return false},
      readFileSync: function(){throw new Error('fs.readFileSync disabled in browser shim')},
      writeFileSync: function(){throw new Error('fs.writeFileSync disabled in browser shim')},
    }
  }
  if (typeof window.fs !== 'object' || !window.fs) { window.fs = window.__FS__ }
  if (typeof Buffer === 'undefined') {
    function Buf(x, enc) {
      if (typeof x === 'number') { this.bytes = new Uint8Array(x >>> 0); this.length = this.bytes.length; return this }
      if (typeof x === 'string') {
        if (enc === 'hex') {
          const bytes = new Uint8Array(x.length / 2);
          for (let i = 0; i < x.length; i += 2) bytes[i / 2] = parseInt(x.substr(i, 2), 16);
          this.bytes = bytes; this.length = bytes.length; return this;
        }
        const u8 = new TextEncoder().encode(x);
        this.bytes = u8; this.length = u8.length; return this;
      }
      if (x instanceof Uint8Array) { this.bytes = x; this.length = x.length; return this; }
      if (Array.isArray(x)) { const u = new Uint8Array(x); this.bytes = u; this.length = u.length; return this; }
      this.bytes = new Uint8Array(0); this.length = 0; return this;
    }
    Object.defineProperty(Buf.prototype, 'buffer', { get() { return this.bytes.buffer } })
    Object.defineProperty(Buf.prototype, 'byteOffset', { get() { return this.bytes.byteOffset } })
    Object.defineProperty(Buf.prototype, 'byteLength', { get() { return this.length } })
    Buf.prototype.slice = function(s, e) { const b = this.bytes.subarray(s, e); return new Buf(b) }
    Buf.prototype.toString = function(enc) {
      if (enc === 'hex') {
        let out = ''; for (let i = 0; i < this.length; i++) out += this.bytes[i].toString(16).padStart(2, '0');
        return out;
      }
      if (enc === 'base64') {
        let bin = ''; for (let i = 0; i < this.length; i++) bin += String.fromCharCode(this.bytes[i]);
        return btoa(bin)
      }
      if (enc === 'utf8' || !enc) return new TextDecoder('utf-8').decode(this.bytes)
      return String.fromCharCode.apply(null, this.bytes)
    }
    Buf.prototype.readUInt32BE = function(o) { const b = this.bytes; return ((b[o]<<24)|(b[o+1]<<16)|(b[o+2]<<8)|b[o+3]) >>> 0 }
    Buf.prototype.readInt32BE = function(o) { const b = this.bytes; return ((b[o]<<24)|(b[o+1]<<16)|(b[o+2]<<8)|b[o+3]) | 0 }
    Buf.prototype.readUInt16BE = function(o) { const b = this.bytes; return (b[o]<<8)|b[o+1] }
    Buf.prototype.readInt8 = function(o) { return (this.bytes[o]<<24)>>24 }
    Buf.prototype.readDoubleBE = function(o) {
      const u = new Uint8Array(8); for (let i=0;i<8;i++) u[i]=this.bytes[o+i]
      return new DataView(u.buffer, u.byteOffset, 8).getFloat64(0, false)
    }
    Buf.prototype.readFloatBE = function(o) {
      const u = new Uint8Array(4); for (let i=0;i<4;i++) u[i]=this.bytes[o+i]
      return new DataView(u.buffer, u.byteOffset, 4).getFloat32(0, false)
    }
    Buf.prototype.copy = function(target, tStart, sStart, sEnd) {
      const b=this.bytes; sEnd=sEnd==null?b.length:sEnd; tStart=tStart||0
      for (let i=(sStart||0);i<sEnd;i++) target[i+tStart-(sStart||0)]=b[i]
      return Math.max(0, sEnd-(sStart||0))
    }
    Buf.prototype.equals = function(other) {
      if (!(other instanceof Buf)) return false
      if (other.length!==this.length) return false
      for (let i=0;i<this.length;i++) if (this.bytes[i]!==other.bytes[i]) return false
      return true
    }
    Buf.prototype.writeUInt32BE = function(v,o) {
      const b=this.bytes; b[o]=(v>>>24)&255; b[o+1]=(v>>>16)&255; b[o+2]=(v>>>8)&255; b[o+3]=v&255; return o+4
    }
    Buf.prototype.writeUInt16BE = function(v,o) { const b=this.bytes; b[o]=(v>>>8)&255; b[o+1]=v&255; return o+2 }
    Buf.prototype.writeInt32BE = function(v,o) {
      const b=this.bytes; b[o]=(v>>>24)&255; b[o+1]=(v>>>16)&255; b[o+2]=(v>>>8)&255; b[o+3]=v&255; return o+4
    }
    Buf.prototype.writeInt8 = function(v,o) { const b=this.bytes; b[o]=(v&255); return o+1 }
    Buf.prototype.write = function(s, o, l, enc) {
      /* buf.write(string, encoding) / buf.write(string, offset, length, encoding) compatible */
      if (typeof o === 'string') { enc = o; o = 0; l = this.length }
      else if (typeof l === 'string') { enc = l; l = Math.max(0, this.length - (o||0)) }
      else { l = l == null ? Math.max(0, this.length - (o||0)) : l }
      o = o || 0; enc = enc || 'utf8'
      let bytes = null
      if (enc === 'utf8' || enc === 'utf-8') bytes = new TextEncoder().encode(s)
      else if (enc === 'hex') {
        const h = s.length % 2 ? '0' + s : s
        bytes = new Uint8Array(h.length / 2)
        for (let i = 0; i < h.length; i += 2) bytes[i / 2] = parseInt(h.substr(i, 2), 16)
      } else if (enc === 'base64') {
        const bin = atob(s); bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 255
      } else bytes = new TextEncoder().encode(s)
      const written = Math.min(bytes.length, l | 0, this.length - o)
      for (let i = 0; i < written; i++) this.bytes[o + i] = bytes[i]
      return written
    }
    Buf.prototype.fill = function(v, s, e) {
      s = s || 0; e = e == null ? this.length : e
      const val = (typeof v === 'number') ? (v & 255) : ((typeof v === 'string') ? (new TextEncoder().encode(v)[0] || 0) : 0)
      for (let i = s; i < e; i++) this.bytes[i] = val
      return this
    }
    Buf.prototype.subarray = function(s,e) { return new Buf(this.bytes.subarray(s,e)) }
    Buf.prototype.toJSON = function() { return { type:'Buffer', data: Array.from(this.bytes) } }
    Buf.prototype.indexOf = function(v) {
      const b=this.bytes; if (typeof v === 'number') { for (let i=0;i<this.length;i++) if (b[i]===v) return i; return -1 }
      if (typeof v === 'string') { const s=new TextEncoder().encode(v); outer: for (let i=0;i<=this.length-s.length;i++){ for (let j=0;j<s.length;j++) if (b[i+j]!==s[j]) continue outer; return i } return -1 }
      return -1
    }
    Buf.alloc = function(n) { return new Buf(n>>>0) }
    Buf.allocUnsafe = Buf.alloc
    Buf.from = function(x,enc) { return new Buf(x,enc) }
    Buf.isBuffer = function(o) { return o instanceof Buf }
    Buf.isEncoding = function(e) {
      const low = (e || '').toLowerCase()
      return ['utf8','utf-8','utf16le','utf-16le','latin1','binary','base64','hex','ascii','ucs2','ucs-2'].indexOf(low) >= 0
    }
    Buf.byteLength = function(x, enc) {
      if (typeof x === 'string') {
        if (enc === 'hex') return Math.ceil(x.length / 2)
        return new TextEncoder().encode(x).length
      }
      if (x instanceof Uint8Array) return x.length
      if (x instanceof ArrayBuffer || ArrayBuffer.isView(x)) return x.byteLength
      return Number(x?.length ?? 0)
    }
    Buf.concat = function(list, total) {
      if (total==null){ total=0; for (let i=0;i<list.length;i++) total+=list[i].length }
      const out=new Uint8Array(total); let off=0
      for (let i=0;i<list.length;i++) { const b=list[i].bytes; for (let j=0;j<b.length;j++) out[off++]=b[j] }
      return new Buf(out)
    }
    Buf.TYPED_ARRAY_SUPPORT = true
    Buf.BYTES_PER_ELEMENT = 1
    window.Buffer = Buf
  }
}catch(e){}})()`

export const Route = createRootRoute({
  head: ({ loaderData, matches }) => {
    const lang = normalizeLang(loaderData?.lang)
    const siteTitle = localizedSiteTitle(lang, loaderData?.settings?.siteTitle)
    const siteDescription = localizedSiteDescription(lang, loaderData?.settings?.siteDescription)
    const origin = getPublicOrigin()
    // 当前叶路由的规范路径（已去掉 /en、/ru 前缀）；用于中文/英文/俄文 hreflang。
    const leaf = matches[matches.length - 1]
    const path = leaf?.pathname || '/'
    const noAlternates =
      path === '/admin' ||
      path.startsWith('/admin/') ||
      path === '/mt-setup' ||
      path.startsWith('/preview/') ||
      path.startsWith('/play/') ||
      path.startsWith('/egg/') ||
      path.startsWith('/api/') ||
      path.startsWith('/export/')
    const alternates = !noAlternates && origin ? alternateLinks(origin, path) : []
    const homeCanonical =
      path === '/' && origin
        ? [{ rel: 'canonical', href: absoluteLocalizedUrl(origin, lang, '/') }]
        : []
    // 结构化数据：WebSite（全站唯一，供搜索结果使用站点名）
    const websiteLd = {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: siteTitle,
      description: siteDescription,
      ...(origin ? { url: absoluteLocalizedUrl(origin, lang, '/') } : {}),
    }
    // Person：站点作者/维护者（与文章 BlogPosting 的 author 一致，不虚构身份信息）
    const personLd = {
      '@context': 'https://schema.org',
      '@type': 'Person',
      name: siteTitle.split(' · ')[0] || siteTitle,
      description: siteDescription,
      ...(origin ? { url: absoluteLocalizedUrl(origin, lang, '/') } : {}),
    }
    return {
      meta: [
        { charSet: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        { title: siteTitle },
        { name: 'description', content: siteDescription },
        // viewport-fit=cover 配合安全区 CSS
        { name: 'mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' },
        // Open Graph / Twitter Card：默认站点级标签；文章路由以同 property/name
        // 覆盖标题与描述（TanStack 按 name ?? property 去重，子路由优先）
        { property: 'og:type', content: 'website' },
        { property: 'og:site_name', content: siteTitle },
        { property: 'og:title', content: siteTitle },
        { property: 'og:description', content: siteDescription },
        { property: 'og:locale', content: OG_LOCALE[lang] },
        ...(lang !== 'zh' ? [{ property: 'og:locale:alternate', content: OG_LOCALE.zh }] : []),
        ...(lang !== 'en' ? [{ property: 'og:locale:alternate', content: OG_LOCALE.en }] : []),
        ...(lang !== 'ru' ? [{ property: 'og:locale:alternate', content: OG_LOCALE.ru }] : []),
        ...(path === '/' && origin
          ? [{ property: 'og:url', content: absoluteLocalizedUrl(origin, lang, '/') }]
          : []),
        // 品牌默认分享图（1200x630）；文章路由不覆盖 og:image 时自动继承
        ...(origin
          ? [
              { property: 'og:image', content: `${origin}/og-default.png` },
              { property: 'og:image:width', content: '1200' },
              { property: 'og:image:height', content: '630' },
              { property: 'og:image:type', content: 'image/png' },
              { property: 'og:image:alt', content: siteTitle },
            ]
          : []),
        { name: 'twitter:card', content: 'summary_large_image' },
        { name: 'twitter:title', content: siteTitle },
        { name: 'twitter:description', content: siteDescription },
        ...(origin
          ? [
              { name: 'twitter:image', content: `${origin}/og-default.png` },
              { name: 'twitter:image:alt', content: siteTitle },
            ]
          : []),
      ],
      links: [
        // 参考 cpolar 的 dns-prefetch 策略：提前解析 DNS，省 1 个 RTT。
        // 对联通慢链路（跨境高延迟）尤其有意义。
        // preconnect 需要目标域名支持且可能浪费连接，暂不加。
        ...(origin ? [{ rel: 'dns-prefetch', href: origin }] : []),
        { rel: 'manifest', href: '/site.webmanifest' },
        // iOS 不读 manifest icons，主屏幕图标需单独声明
        { rel: 'apple-touch-icon', href: '/icon-192.png' },
        { rel: 'alternate', type: 'application/rss+xml', title: `${siteTitle} · RSS · 中文`, href: '/rss.xml' },
        { rel: 'alternate', type: 'application/rss+xml', title: `${siteTitle} · RSS · English`, href: '/rss.xml?lang=en' },
        { rel: 'alternate', type: 'application/rss+xml', title: `${siteTitle} · RSS · Русский`, href: '/rss.xml?lang=ru' },
        { rel: 'alternate', type: 'application/feed+json', title: `${siteTitle} · JSON Feed · 中文`, href: '/feed.json' },
        { rel: 'alternate', type: 'application/feed+json', title: `${siteTitle} · JSON Feed · English`, href: '/feed.json?lang=en' },
        { rel: 'alternate', type: 'application/feed+json', title: `${siteTitle} · JSON Feed · Русский`, href: '/feed.json?lang=ru' },
        ...homeCanonical,
        ...alternates,
      ],
      scripts: [
        { type: 'application/ld+json', children: JSON.stringify(websiteLd) },
        { type: 'application/ld+json', children: JSON.stringify(personLd) },
      ],
    }
  },
  loader: async ({ location }: { location: { pathname: string } }) => {
    const staticCountBy = new Map<string, number>()
    for (const p of allPosts as { categories: string[] }[]) {
      for (const c of p.categories) staticCountBy.set(c, (staticCountBy.get(c) || 0) + 1)
    }
    const staticLabels: CategoryLabel[] = Array.from(new Set(allPosts.flatMap((p: { categories: string[] }) => p.categories)))
      .sort()
      .map((name) => ({ name, nameEn: null, nameRu: null, count: staticCountBy.get(name) || 0 }))

    // 元素周期表页是纯静态内容（elements.json / isotopes.json），不依赖任何 DB 数据。
    // SSR 时跳过 settingsFn / allCategoriesFn 两次 Neon 查询：
    //   - 避免 Neon 冷启动（0.5~3s）拖慢首字节
    //   - 侧栏分类在客户端空闲时由 usePublishedPosts / allCategoriesFn 补拉兜底
    // 只有非周期表页才走完整 DB 加载。
    const isPeriodicTable = location.pathname === '/periodic-table'

    const [settingsResult, categoriesResult] = isPeriodicTable
      ? [
          { public: { siteTitle: DEFAULT_SITE_TITLE, siteDescription: DEFAULT_SITE_DESCRIPTION, customCss: '' }, isAdmin: false as const, adminStatus: null, dbDegraded: false },
          staticLabels,
        ]
      : await Promise.all([
          publicServerFns.settingsFn().catch(() => ({ public: { siteTitle: DEFAULT_SITE_TITLE, siteDescription: DEFAULT_SITE_DESCRIPTION, customCss: '' }, isAdmin: false as const, adminStatus: null, dbDegraded: true })),
          publicServerFns.allCategoriesFn().catch(() => staticLabels),
        ])
    // head 生成分类文案时也需要译名表，不能等到组件渲染才注入。
    setCategoryLabels(categoriesResult)
    // SSR 读请求主机名；客户端读地址栏。en./ru. 子域即对应语言。
    const requestHost =
      typeof window !== 'undefined'
        ? window.location.hostname
        : (() => {
            try { return new URL(getWorkerOrigin()).hostname } catch { return '' }
          })()
    return {
      lang: localeFromHostname(requestHost),
      settings: settingsResult.public,
      isAdmin: settingsResult.isAdmin,
      // SSR 已知的管理员状态：admin 端组件可跳过客户端二次鉴权往返（省 1-3s 冷启动）
      adminStatus: settingsResult.adminStatus ?? null,
      categories: categoriesResult,
      // 数据库降级标记：Neon 额度耗尽/不可达时为 true，页面顶部显示提示
      dbDegraded: settingsResult.dbDegraded === true,
    }
  },
  component: RootComponent,
  shellComponent: RootDocument,
  notFoundComponent: NotFoundPage,
  errorComponent: ErrorPage,
})

/** 数据库降级提示：Neon 额度耗尽/不可达时固定在底部，避免让访客误判为账号问题 */
function DbDegradedBanner() {
  const t = useT()
  const [visible, setVisible] = useState(true)

  // loader 里的降级标记可能来自一次冷启动超时；挂载后自动复核并允许手动关闭，
  // 避免 Neon 已经恢复但横幅一直挂在页面底部。
  useEffect(() => {
    let alive = true
    const check = async () => {
      try {
        const fresh = await publicServerFns.settingsFn()
        if (alive && fresh.dbDegraded !== true) setVisible(false)
      } catch { /* 复核失败：保留提示，等待下一轮 */ }
    }
    const timer = setTimeout(check, 4000)
    const interval = setInterval(check, 30000)
    return () => {
      alive = false
      clearTimeout(timer)
      clearInterval(interval)
    }
  }, [])

  if (!visible) return null

  return (
    <div
      role="status"
      style={{
        position: 'fixed',
        bottom: 16,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 9998,
        maxWidth: 'min(92vw, 560px)',
        display: 'flex',
        alignItems: 'flex-start',
        gap: 10,
        padding: '10px 12px 10px 14px',
        borderRadius: 8,
        border: '1px solid var(--border)',
        background: 'var(--panel)',
        color: 'var(--fg)',
        fontSize: 13,
        lineHeight: 1.6,
        boxShadow: '0 6px 24px rgba(0,0,0,.35)',
      }}
    >
      <span style={{ flex: 1 }}>{t('db.degraded')}</span>
      <button
        type="button"
        aria-label={t('common.close')}
        title={t('common.close')}
        onClick={() => setVisible(false)}
        style={{
          flex: 'none',
          width: 22,
          height: 22,
          marginTop: -1,
          border: 0,
          borderRadius: 4,
          background: 'transparent',
          color: 'var(--muted)',
          cursor: 'pointer',
          fontSize: 18,
          lineHeight: 1,
        }}
      >
        ×
      </button>
    </div>
  )
}

function NavProgressBar({ active }: { active: boolean }) {
  // 顶部细条进度：active 时从左滑入并循环动画，不 active 时淡出
  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        height: '2px',
        background: 'transparent',
        zIndex: 9999,
        pointerEvents: 'none',
        opacity: active ? 1 : 0,
        transition: 'opacity 0.2s ease',
      }}
    >
      <div
        style={{
          height: '100%',
          width: active ? '40%' : '0%',
          background: 'var(--accent, #4cc2ff)',
          boxShadow: '0 0 6px var(--accent, #4cc2ff)',
          animation: active ? 'nav-progress 1s ease-in-out infinite' : 'none',
          transition: 'width 0.2s ease',
        }}
      />
    </div>
  )
}

function RootComponent() {
  const { settings, categories, dbDegraded } = Route.useLoaderData()
  const loc = useLocation()
  const inAdmin = loc.pathname.startsWith('/admin') || loc.pathname === '/mt-setup'
  // /play/* 是小游戏中心内嵌的第一方游戏页：不套 SiteShell，
  // 否则弹窗里会再出现一整套工作台 chrome（标题栏/侧栏/状态栏）
  const bareLayout = inAdmin || loc.pathname.startsWith('/play/')
  // 导航进度条：isLoading 比 status==='pending' 更可靠（pending 状态在某些边缘场景下不会复位）
  const routerLoading = useRouterState({ select: (s) => s.isLoading })
  const [showBar, setShowBar] = useState(false)

  // 硬加载可能命中构建期静态快照（HIT-ASSET）/边缘 HTML 缓存，侧边栏分类停留在部署时点
  // （后台新增分类后尤其明显）。挂载后直查一次分类（server fn 不经 HTML 缓存），
  // 签名有差异才整体替换，暖态结果一致不更新、无闪烁；思路同 usePublishedPosts。
  // 延后到浏览器空闲执行：分类不影响首屏阅读与交互，避免与水合抢资源、提前唤醒 Neon。
  const [liveCats, setLiveCats] = useState<CategoryLabel[]>(categories || [])
  useEffect(() => {
    let alive = true
    const sig = (list: CategoryLabel[]) =>
      list.map((c) => `${c.name}|${c.nameEn ?? ''}|${c.nameRu ?? ''}|${c.count ?? ''}`).join('\n')
    const initialSig = sig(categories || [])
    const run = () => {
      if (!alive) return
      publicServerFns
        .allCategoriesFn()
        .then((fresh) => { if (alive && sig(fresh) !== initialSig) setLiveCats(fresh) })
        .catch(() => { /* 网络/DB 异常：继续使用 loader/快照数据 */ })
    }
    let cancel: () => void = () => {}
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(run, { timeout: 4000 })
      cancel = () => cancelIdleCallback(id)
    } else {
      const id = setTimeout(run, 1200)
      cancel = () => clearTimeout(id)
    }
    return () => { alive = false; cancel() }
    // 仅挂载时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 显示/隐藏逻辑：routerLoading 变 true 时立即显示；变 false 时延迟 200ms 隐藏（避免快速闪烁）
  useEffect(() => {
    if (routerLoading) {
      setShowBar(true)
    } else {
      const t = setTimeout(() => setShowBar(false), 200)
      return () => clearTimeout(t)
    }
  }, [routerLoading])

  // 安全兜底：最多显示 8 秒，防止异常状态下进度条永远不消失
  useEffect(() => {
    if (!showBar) return
    const t = setTimeout(() => setShowBar(false), 8000)
    return () => clearTimeout(t)
  }, [showBar])

  // 渲染子树前注入分类译名表（模块级注册表；SSR/CSR 同构，数据对所有访客一致）
  setCategoryLabels(liveCats)

  // 客户端挂载后按需加载已选字体的 CSS（data-font 属性已由内联脚本在首帧前置好）
  useEffect(() => { initFontPrefs() }, [])

  // 语言偏好记忆：默认域（中文）读到 en/ru 的 sg_lang Cookie 时跳到对应子域。
  // 只读用户主动选择的 Cookie，不按 Accept-Language 跳转，避免边缘缓存按访客语言分片。
  useEffect(() => {
    const path = window.location.pathname
    if (
      path.startsWith('/admin') || path === '/mt-setup' || path.startsWith('/api/') ||
      path === '/rss.xml' || path === '/sitemap.xml' || path === '/llms.txt' ||
      path.startsWith('/preview/') || path.startsWith('/play/') || path.startsWith('/egg/') ||
      path.startsWith('/export/')
    ) return
    const host = window.location.hostname.replace(/^www\./, '')
    if (host !== 'loong.me.uk') return
    const preferred = readLangCookie()
    if (preferred !== 'en' && preferred !== 'ru') return
    const target = `${localizedOrigin(window.location.origin, preferred)}${path}${window.location.search}${window.location.hash}`
    if (target !== window.location.href) window.location.replace(target)
  }, [])

  // 生产环境注册 Service Worker，提供离线阅读已访问文章的能力。
  // 策略为导航 network-first（在线始终新鲜）、静态资源 cache-first，对在线用户零影响。
  // 开发环境不注册，避免干扰 Vite HMR。
  useEffect(() => {
    if (!import.meta.env.PROD) return
    if (!('serviceWorker' in navigator)) return
    const register = () => { navigator.serviceWorker.register('/sw.js').catch(() => {}) }
    if (document.readyState === 'complete') register()
    else window.addEventListener('load', register, { once: true })
  }, [])

  // 客户端同步标题到站点设置
  if (typeof document !== 'undefined') {
    if (document.title === DEFAULT_SITE_TITLE && settings.siteTitle !== DEFAULT_SITE_TITLE) {
      document.title = settings.siteTitle
    }
  }

  if (bareLayout) {
    return (
      <>
        <NavProgressBar active={showBar} />
        {settings.customCss ? <style data-role="site-custom-css" dangerouslySetInnerHTML={{ __html: settings.customCss }} /> : null}
        <Outlet />
        {/* admin 分支不渲染 SiteShell，但门禁页「打开登录窗口」依赖 open-auth 事件，
            必须挂载登录弹框宿主，否则按钮点击无响应 */}
        <AuthModalHost />
      </>
    )
  }

  return (
    <>
      <NavProgressBar active={showBar} />
      {settings.customCss ? <style data-role="site-custom-css" dangerouslySetInnerHTML={{ __html: settings.customCss }} /> : null}
      <SiteShell categories={liveCats}>
        <Outlet />
      </SiteShell>
      <PickupPreviewHost />
      {dbDegraded ? <DbDegradedBanner /> : null}
    </>
  )
}

function HttpCatImage({ code, title }: { code: number; title: string }) {
  return (
    <div className="error-cat">
      <h1 className="error-cat-code">{code}</h1>
      <img
        src={`https://http.cat/${code}.jpg`}
        alt={title}
        className="error-cat-img"
        loading="lazy"
        onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }}
      />
      <p className="error-cat-title">{title}</p>
    </div>
  )
}

function NotFoundPage() {
  const t = useT()
  return (
    <main className="error-page">
      <HttpCatImage code={404} title={t('error.404.title')} />
      <p className="error-desc">{t('error.404.desc')}</p>
      <Link to="/" className="error-home">{t('error.home')}</Link>
    </main>
  )
}

function ErrorPage({ error }: { error: Error }) {
  const t = useT()
  const router = useRouter()
  const [retrying, setRetrying] = useState(false)
  // 从错误消息中提取真实 HTTP 状态码（如 "Server error (HTTP status 522)"），不再硬编码 500
  const rawMsg = error?.message || ''
  const codeMatch = rawMsg.match(/HTTP status (\d{3})/) || rawMsg.match(/\b(5\d{2})\b/)
  const code = codeMatch ? parseInt(codeMatch[1], 10) : 500
  const titleKey = code === 522 || code === 524 ? 'error.timeout.title' : 'error.500.title'
  const descKey = code === 522 || code === 524 ? 'error.timeout.desc' : 'error.500.desc'

  // 500 多为 Neon 冷启动超时，重试时 DB 已暖，成功率很高；用客户端重跑 loader 而非整页刷新
  const retry = async () => {
    setRetrying(true)
    try {
      await router.invalidate()
    } finally {
      setRetrying(false)
    }
  }

  return (
    <main className="error-page">
      <HttpCatImage code={code} title={t(titleKey)} />
      <p className="error-desc">{t(descKey)}</p>
      <div className="error-actions">
        <button className="error-retry" onClick={() => void retry()} disabled={retrying}>
          {retrying ? t('error.retry.loading') : t('error.retry')}
        </button>
        <Link to="/" className="error-home">{t('error.home')}</Link>
      </div>
    </main>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  const loaderLang = useRouterState({
    select: (s) => (s.matches[0]?.loaderData as { lang?: unknown } | undefined)?.lang,
  })
  const fallbackLang =
    typeof window !== 'undefined'
      ? localeFromHostname(window.location.hostname)
      : localeFromHostname((() => {
          try { return new URL(getWorkerOrigin()).hostname } catch { return '' }
        })())
  const lang = normalizeLang(loaderLang ?? fallbackLang)
  return (
    <html lang={HTML_LANG[lang]} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: fontScript }} />
        {import.meta.env.DEV ? <script dangerouslySetInnerHTML={{ __html: clientBootstrapPatch }} /> : null}
        {/* theme-color 按系统配色给两个变体；head meta 会按 name 去重故直接写此 */}
        <meta name="theme-color" content="#0d1117" media="(prefers-color-scheme: dark)" />
        <meta name="theme-color" content="#f4f6f8" media="(prefers-color-scheme: light)" />
        <HeadContent />
      </head>
      <body>
        <I18nProvider initialLang={lang}>{children}</I18nProvider>
        <Scripts />
      </body>
    </html>
  )
}

// 防止 createRoute / Route 未使用告警（实际用于顶层 loader）
void createRoute
