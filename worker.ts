/**
 * Cloudflare Worker 自定义入口。
 * - 所有请求（SSR / Server Functions / /api/* 文件路由 / 静态资源）先经过 TanStack Start 默认入口；
 * - 在响应上统一附加安全头（替代原 netlify.toml + inject-security-headers.mjs）；
 * - env（vars/secrets）在此注入到 src/lib/server-env，供服务端代码读取。
 */
import startHandler from '@tanstack/react-start/server-entry'

// 服务端同步注册 KaTeX 渲染器：SSR / 服务端 API 的输出保持完整公式。
// 只被 Worker 入口引用，因此不会进入客户端构建（客户端走 markdown-math.ts 动态加载）。
import './src/lib/markdown-math.server'
import { setWorkerCtx, setWorkerEnv, setWorkerRequest, getEnv, type ServerEnv } from './src/lib/server-env'

// 小游戏「什么打败什么」的 Durable Objects：必须从 Worker 入口导出，
// Cloudflare 才能按 wrangler.jsonc 的 migrations 创建 SQLite 类。
export { BeatsCacheDO } from './worker/beats-cache-do'
export { BeatsBoardDO } from './worker/beats-board-do'
export { BeatsRoomDO } from './worker/beats-room-do'
import { localeFromHostname } from './src/lib/locale'
import { TtlCache, safeKvGet, safeKvPut, edgeCacheGet, edgeCacheSet } from './src/lib/cache'
import { normalizeRoomCode, roomStub } from './src/lib/beats-do'

// Assets 绑定（Cloudflare Workers 静态资源服务接口）
interface AssetsEnv extends ServerEnv {
  ASSETS?: { fetch: (request: Request) => Promise<Response> }
}

// 结构类型，避免依赖 @cloudflare/workers-types 全局声明
interface ExecutionCtx {
  waitUntil(promise: Promise<unknown>): void
  passThroughOnException(): void
}

// 与 src/components/games-menu.tsx 的 GAME_FRAME_HOSTS 保持一致：
// 彩蛋小游戏中心允许 iframe 嵌入的第三方游戏站点。
const GAME_FRAME_ORIGINS = [
  'https://bil812.github.io',
  'https://chvin.github.io',
  'https://www.2048.org',
  'https://sudoku.com',
  // 月品木子（二字口令网盘/图床）：取件卡片预览 iframe
  'https://xn--cnqs3e5vdw9icjz2q1eaa.xyz',
]

// 视频站官方外链播放器（/admin/network 视频面板 iframe 嵌入）：
// B站官方播放器 + YouTube 隐私增强模式嵌入 + 抖音视频页 iframe 嵌入
const VIDEO_FRAME_ORIGINS = [
  'https://player.bilibili.com',
  'https://www.youtube-nocookie.com',
  'https://www.youtube.com',
  // 抖音：open.douyin.com 嵌入式播放器 + www.douyin.com 视频页（均无 X-Frame-Options）
  'https://open.douyin.com',
  'https://www.douyin.com',
]

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  // Cloudflare 自动注入 Web Analytics / RUM beacon（static.cloudflareinsights.com）；
  // api.bilibili.com 供视频面板 JSONP 解析 B站直链（手机端绕开外链播放器 iframe 风控）；
  // 'wasm-unsafe-eval' 供 djvu-rs 在浏览器内实例化 WASM（不放宽 JS eval）
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://static.cloudflareinsights.com https://api.bilibili.com",
  // blob: 供电子书（foliate-js）内联样式表 / 字体资源
  "style-src 'self' 'unsafe-inline' blob:",
  // blob: 供 X 岛 composer 本地图片/贴纸的选择预览（createObjectURL，不发起网络请求）
  "img-src 'self' https: data: blob:",
  // Vite 会把小于 4KB 的字体子集内联为 data: URL，需放行；
  // blob: 供 EPUB/MOBI 内嵌字体
  "font-src 'self' data: blob:",
  // beacon 上报到 cloudflareinsights.com；
  // *.hf.space 是自建附件网关的 HF Space 部署。网关若托管在其他主机
  // （VPS/Koyeb/Cloudflare Tunnel 域名），其 origin 由 TG_GATEWAY_URL
  // 动态追加，见 buildSecurityHeaders()。
  // gcore.jsdelivr.net：X 岛编辑器内置芦苇娘 GIF 贴纸的图床（点选后需 fetch 为 blob 作为图片附件发送）
  // blob: 供 GLTFLoader 读取模型内嵌贴图时创建的 blob URL（阅读小屋桌宠）
  // fgws3-ocloud.ihep.ac.cn：开放资料库 PDF 由 PDF.js 以 Range fetch 分段拉取
  "connect-src 'self' blob: wss://*.loong.me.uk https://cloudflareinsights.com https://static.cloudflareinsights.com https://*.hf.space https://gcore.jsdelivr.net https://fgws3-ocloud.ihep.ac.cn",
  // 俄语工具箱神经语音：/api/tts 同源反代网关 mp3 供 <audio> 播放（手机无本地俄语 TTS）。
  // 网关 origin 由 TG_GATEWAY_URL 在 buildSecurityHeaders() 里动态追加；
  // B站 html5 直链（platform=html5，无 Referer 鉴权，仅校验浏览器 UA）：
  // *.bilivideo.com 常规节点；*.akamaized.net 为 force_host 时可能出现的 Akamai 节点
  // fgws3-ocloud.ihep.ac.cn：阅读小屋「资料库」的 OSCA 静态 MP4 / VTT 直链
  "media-src 'self' blob: https://*.bilivideo.com https://*.akamaized.net https://fgws3-ocloud.ihep.ac.cn",
  // 开放资料库阅读器：OSCA 单文件笔记 + 课程站的 Pages 部署（*.pages.dev / 自定义子域）
  `frame-src 'self' blob: https://fgws3-ocloud.ihep.ac.cn https://*.pages.dev https://*.loong.me.uk ${[...GAME_FRAME_ORIGINS, ...VIDEO_FRAME_ORIGINS].join(' ')}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
]

/** 从 TG_GATEWAY_URL / TG_GATEWAY_DL_URL 提取可安全加入 CSP 的 origin（非法值忽略） */
function gatewayOrigins(): string[] {
  const out: string[] = []
  for (const raw of [getEnv().TG_GATEWAY_URL, getEnv().TG_GATEWAY_DL_URL]) {
    const v = (raw || '').trim()
    if (!v) continue
    try {
      const u = new URL(v)
      if (u.protocol !== 'https:' && u.protocol !== 'http:') continue
      const o = u.origin
      if (o && o !== 'null' && !out.includes(o)) out.push(o)
    } catch { /* 忽略非法配置 */ }
  }
  return out
}

/** 组装安全头；connect-src 按运行时网关地址放行（Hugging Face / VPS / 隧道通用） */
function buildSecurityHeaders(isEgg = false): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': isEgg ? 'SAMEORIGIN' : 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // HSTS：强制浏览器后续一律走 HTTPS（1 年，含子域）
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  }
  if (isEgg) {
    headers['Content-Security-Policy'] = EGG_CONTENT_SECURITY_POLICY
    return headers
  }
  const gws = gatewayOrigins()
  // 预览页：PDF/文本经 fetch 拉取（connect-src），音视频走 <media>（media-src），
  // 网关直链 PDF 直接放进 <iframe>（frame-src，原生查看器支持 Range 流式）
  const csp = gws.length
    ? CONTENT_SECURITY_POLICY.map((d) =>
        (d.startsWith('connect-src ') || d.startsWith('media-src ') || d.startsWith('frame-src '))
          ? `${d} ${gws.filter((o) => !d.includes(o)).join(' ')}`.trim()
          : d,
      )
    : CONTENT_SECURITY_POLICY
  headers['Content-Security-Policy'] = csp.join('; ')
  return headers
}

// 文章彩蛋（/egg/:slug）专用 CSP：
// - sandbox 指令使文档即使被直接打开（顶层导航）也运行在不透明源中：
//   内联脚本可执行，但拿不到站点 cookie/localStorage，同源 fetch 不带凭据；
// - allow-popups(-to-escape-sandbox) 保证彩蛋里的外链可正常新窗口打开；
// - connect-src 'none' 阻断脚本向外发请求；图片/字体允许 https:/data:（攻略类内容常用）；
// - frame-ancestors 'self' 允许被本站文章页 iframe 嵌入（替代默认的 'none'）。
const EGG_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  // 'self'：允许 <link> 加载 /assets/ 下的字体 CSS（与主站同一套字体）
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data:",
  "font-src 'self' https: data:",
  "connect-src 'none'",
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
  'sandbox allow-scripts allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads',
].join('; ')

/** 管理类页面（/admin、/mt-setup）：HTML 不进入浏览器/CDN/三级缓存，
 *  否则部署后旧 HTML（引用已删除的旧 hash 资产）最长可被缓存 1 小时，新功能不生效。 */
function isAdminPagePath(pathname: string): boolean {
  return pathname.startsWith('/admin') || pathname === '/mt-setup'
}

function withSecurityHeaders(response: Response, request: Request, routePath: string): Response {
  const headers = new Headers(response.headers)
  const url = new URL(request.url)
  const isEgg = routePath.startsWith('/egg/')
  // 后台学习中心的 CET 工具通过 /api/study?file=... 内嵌：允许同源 iframe，
  // 其余安全头保持默认；工具是本地静态 HTML，内联脚本/样式即可运行。
  const isStudyFrame = routePath === '/api/study' && (url.searchParams.get('file') || '').includes('/tools/')
  for (const [name, value] of Object.entries(buildSecurityHeaders(isEgg))) {
    headers.set(name, value)
  }
  // 第一方小游戏页（/play/*）由小游戏中心以同源 iframe 内嵌：
  // 需把默认的「拒绝一切嵌入」放宽到同源。第三方站点仍无法嵌入本站。
  if (routePath.startsWith('/play/')) {
    headers.set('X-Frame-Options', 'SAMEORIGIN')
    const csp = headers.get('Content-Security-Policy')
    if (csp) headers.set('Content-Security-Policy', csp.replace(/frame-ancestors 'none'/, "frame-ancestors 'self'"))
  }
  if (isStudyFrame) {
    headers.set('X-Frame-Options', 'SAMEORIGIN')
    headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'")
    headers.set('X-Robots-Tag', 'noindex, nofollow')
  }
  // 后台（含访客门禁卡）不允许搜索引擎收录
  if (isAdminPagePath(routePath)) {
    headers.set('X-Robots-Tag', 'noindex, nofollow')
  }
  // 带内容哈希的静态资源（/assets/xxx-[hash].css|js）可长期缓存
  if (routePath.startsWith('/assets/')) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable')
  }

  // ── 公开页面 SSR HTML 缓存（核心网络优化）──
  // 所有非 /admin 的页面 SSR 输出均不含个性化内容：登录态完全由客户端
  // onAuthChange 管理，用户面板是客户端弹窗，故 HTML 对所有访客一致。
  //   max-age=120                  浏览器 2 分钟内直接用本地缓存
  //   s-maxage=600                 Cloudflare 边缘共享缓存 10 分钟（跨访客）
  //   stale-while-revalidate=3600  过期后立即返回旧页并后台刷新，弱网/代理下零等待
  //   stale-if-error=86400         源站/DB 故障时仍提供 24h 内旧页，避免白屏
  // 这样在 Watt Toolkit 等代理或跨境网络中，回访几乎全部命中边缘缓存，无需回源。
  //
  // 但 DB 降级（仅静态文章）的响应绝不能 s-maxage：否则所有访客 10 分钟内都看不到
  // DB 文章。降级响应只给浏览器短缓存 + stale-while-revalidate，客户端补拉会修正。
  const isHtml = (response.headers.get('content-type') || '').includes('text/html')
  const isAdmin = isAdminPagePath(routePath)
  // 周期表元素深链（?el=Fe）会改变 SSR 输出。若沿用按 pathname 建键的共享缓存，
  // ?el=Fe 的 HTML 会被发给 ?el=Cu，客户端按 URL 选中 Cu 时触发 React 水合不一致。
  // 这类响应不进任何共享缓存（含浏览器），每次按 URL 重新 SSR。
  const isElementDeepLink = routePath === '/periodic-table' && url.searchParams.has('el')
  // /preview/* 的 SSR 内容随登录态/密码令牌变化（门禁 vs 含签名 URL 的预览数据），
  // 既不能进浏览器共享缓存也不能进边缘缓存：一律 private no-store。
  const isPreviewPage = routePath.startsWith('/preview/')
  const isOk = response.status >= 200 && response.status < 300
  const dbDegraded = response.headers.get('X-DB-Degraded') === '1'
  if (isStudyFrame) {
    headers.set('Cache-Control', 'private, max-age=300')
    headers.set('X-Robots-Tag', 'noindex, nofollow')
  } else if (isHtml && isPreviewPage) {
    headers.set('Cache-Control', 'private, no-store, must-revalidate')
    headers.set('X-Robots-Tag', 'noindex, nofollow')
  } else if (isHtml && isElementDeepLink) {
    // 深链 HTML 由查询参数决定内容，绝不能进边缘/代理共享缓存
    headers.set('Cache-Control', 'private, no-store, must-revalidate')
  } else if (isHtml && isAdmin) {
    // 管理后台 HTML 一律禁缓存：无显式 Cache-Control 时浏览器走启发式缓存，
    // 会长期引用旧 JS bundle（静态资源带 hash 是 immutable），新功能在用户端不生效
    headers.set('Cache-Control', 'private, no-store, must-revalidate')
  } else if (isHtml && !isAdmin && isOk && !headers.has('Cache-Control')) {
    if (dbDegraded) {
      headers.set('Cache-Control', 'public, max-age=20, stale-while-revalidate=120, stale-if-error=600')
    } else {
      headers.set('Cache-Control', 'public, max-age=120, s-maxage=600, stale-while-revalidate=3600, stale-if-error=86400')
      headers.set('Cloudflare-CDN-Cache-Control', 'public, max-age=600, stale-while-revalidate=3600, stale-if-error=86400')
    }
    headers.set('Vary', 'Accept-Encoding')
  }

  // 关键：流式 SSR 响应的 body 是 ReadableStream，若保留原始 Content-Length，
  // 实际流出字节数可能与声明不符，Cloudflare 会判定响应损坏并返回 520。
  // 当 body 为流时必须删除 Content-Length（由传输层自动用 chunked 编码）。
  if (response.body !== null) {
    headers.delete('Content-Length')
  }
  // body 可能已被上游读取过（bodyUsed=true），此时直接 new Response(body) 会抛 TypeError:
  // "Cannot construct a Response with a locked body". 降级为重新创建带安全头的 Response，
  // 用空 body 或原始 body 均可（content-length 已删，传输层走 chunked）。
  const body = response.body
  if (body && body.locked) {
    // 无法继续使用这个 body，只能返回无 body 的响应（404/500 状态页）
    console.warn('[worker] response.body locked while applying security headers')
    return new Response(response.status >= 400 ? null : body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

// ────────────────────────────────────────────────────────────
// HTML 三级缓存（免费额度友好）
//   L1 进程内存 30s（同 isolate，零成本）
//   L2 caches.default 1h（Cloudflare 边缘缓存，免费且无使用次数限制，同 colo）
//   L3 KV 1h（跨 colo，免费版 1000 写/10 万读每天；带熔断器 + 写入节流）
// 即使 KV 日限额完全用尽，L1/L2 仍提供毫秒级命中；两者都 miss 时走 SSR，
// 数据层还有内存缓存与 Neon（cron 保活），任何时候都不向用户返回 429。
// ────────────────────────────────────────────────────────────
const HTML_MEM_TTL_MS = 30_000
const HTML_DEGRADED_MEM_TTL_MS = 3_000 // DB 降级页仅极短缓存，挡住同 isolate 并发雪崩
const HTML_EDGE_TTL_S = 3600
// KV TTL 24h：外壳（尤其文章页改 CSR 后）变化极慢，长 TTL 让跨 colo 命中窗口
// 从 1h 拉到 24h —— 不同 colo 访客在 24h 内都能读到首个 colo 写入的副本，
// 避免各 colo 各自 MISS→SSR→重写；这正是 KV 写额度随流量暴涨的主因。
const HTML_KV_TTL_S = 86400
// KV 写入节流：同一 isolate 内同一路径 1 小时最多写一次（与 edge TTL 对齐），
// 防止冷 colo 首访风暴把 1000 次/天的写额度快速消耗掉。
const HTML_KV_WRITE_THROTTLE_MS = 3_600_000
const htmlMemCache = new TtlCache<string>(30)
const htmlKvWriteMark = new TtlCache<1>(200)

// 构建版本：由 vite define 注入（见 vite.config.ts 的 __BUILD_ID__）。
// 用于给 HTML 缓存建键 —— 缓存体是 SSR 出来的完整外壳，里面写死了
// `assets/index-<hash>.js`；重新构建后 hash 变化、旧文件被删，若沿用旧键
// 就会把「指向已删除 chunk 的外壳」继续发 1 小时，浏览器动态 import 404、
// 整页白屏。加上版本后缀后，新构建天然读不到旧条目（旧条目随 TTL 自行回收）。
// 未经构建（如 tsx 直跑测试、未替换 define）时退化为 "dev"，行为等同于从前。
declare const __BUILD_ID__: string | undefined
const BUILD_ID: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev'
const HTML_CACHE_VERSION = `v=${BUILD_ID}`

/** 用缓存的 HTML body 构造响应（必须重新附加安全头，缓存体里只有 SSR 内容）。 */
function cachedHtmlResponse(body: string, cacheStatus: string): Response {
  const headers = new Headers(buildSecurityHeaders())
  headers.set('Content-Type', 'text/html; charset=utf-8')
  headers.set('Cache-Control', 'public, max-age=120, s-maxage=600, stale-while-revalidate=3600, stale-if-error=86400')
  // CF 独立 TTL：浏览器 2 分钟，边缘可保留更久（caches.default 仍按 1h 写入）
  headers.set('Cloudflare-CDN-Cache-Control', 'public, max-age=600, stale-while-revalidate=3600, stale-if-error=86400')
  headers.set('Vary', 'Accept-Encoding')
  headers.set('X-Cache', cacheStatus)
  return new Response(body, { status: 200, headers })
}

// 扫描器高频探测路径（实测 2026-11 每天约 3.3 万次 /sql、空 UA、全部 404）。
// 直接在边缘返回纯文本 404，不进 SSR：既省 Workers 每日请求配额，
// 也避免 404 页面渲染时执行 root loader 触发不必要的 DB 查询。
const SCANNER_PROBE_PATHS = new Set(['/sql', '/wp-login.php', '/xmlrpc.php', '/.env', '/.git/config'])

/**
 * 评论写操作限流（Cloudflare 原生 binding，零额外跳数）。
 * 只覆盖：POST /api/comments（无 action，即发评论）、PATCH（编辑）、DELETE（删除）。
 * 带 action 的附件上传/分片请求不经过这里，避免误伤大文件。
 */
async function commentWriteRateLimit(request: Request, url: URL): Promise<Response | null> {
  if (url.pathname !== '/api/comments') return null
  const action = url.searchParams.get('action')
  const isWrite =
    (request.method === 'POST' && !action) ||
    request.method === 'PATCH' ||
    request.method === 'DELETE'
  if (!isWrite) return null
  const limiter = getEnv().COMMENT_WRITE_LIMITER
  if (!limiter) return null
  const ip = request.headers.get('cf-connecting-ip') || 'unknown'
  try {
    const { success } = await limiter.limit({ key: ip })
    if (success) return null
  } catch {
    // 限流器异常时放行，避免把正常评论挡在 500 后面
    return null
  }
  return new Response(JSON.stringify({ error: '操作过于频繁，请稍后再试。' }), {
    status: 429,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': '60',
    },
  })
}

export default {
  async fetch(request: Request, env: AssetsEnv, ctx: ExecutionCtx): Promise<Response> {
    // Cloudflare 标准防线：任何未捕获异常 → 将请求 passthrough 到源站/默认 Worker，而非返回 500。
    // 主 try-catch 已覆盖大部分路径，这里作为最外层兜底（含同步异常）。
    ctx.passThroughOnException()
    try {
      setWorkerEnv(env)
      setWorkerCtx(ctx)
      setWorkerRequest(request)
      const url = new URL(request.url)
      const routePath = url.pathname
      // 构建期快照只有中文版本；en/ru 子域必须跳过快照直出，走 SSR + 边缘缓存。
      const isDefaultLocaleHost = localeFromHostname(url.hostname) === 'zh'

    // HTTP → HTTPS 自动重定向（本地 dev / wrangler 走 http 代理，豁免 localhost）
    if (url.protocol === 'http:' && !url.hostname.endsWith('localhost') && url.hostname !== '127.0.0.1') {
      url.protocol = 'https:'
      return Response.redirect(url.toString(), 301)
    }

    if (SCANNER_PROBE_PATHS.has(routePath)) {
      return new Response('Not Found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' },
      })
    }

    // 小游戏多人房间的 WebSocket：必须在 SSR 之前直接转给 Durable Object。
    // 让 TanStack Start 的 server handler 返回 101 会在 dev 的 loopback 升级里
    // 被框架包装破坏（miniflare 断言失败），所以这里作为 Worker 的第一跳处理。
    if (routePath === '/api/beats/room' && request.headers.get('upgrade') === 'websocket') {
      const code = normalizeRoomCode(url.searchParams.get('code'))
      if (!code) return new Response('Bad room code', { status: 400 })
      const stub = roomStub(env, code)
      if (!stub) return new Response('Rooms unavailable', { status: 503 })
      try {
        return await stub.fetch(request)
      } catch {
        return new Response('Rooms unavailable', { status: 503 })
      }
    }

    // 同源写请求纵深防御（配合 sg_auth 的 SameSite=Lax）：
    // 浏览器在跨站表单/脚本发起请求时会带 Sec-Fetch-Site: cross-site，
    // 这里直接拒绝所有写方法。服务端回调（Telegram/网关等）没有该请求头，
    // 不会命中此分支；站内表单一律是 same-origin，不受影响。
    const secFetchSite = request.headers.get('sec-fetch-site')
    const isWriteMethod =
      request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS'
    if (isWriteMethod && secFetchSite === 'cross-site') {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          Vary: 'Origin',
        },
      })
    }

    // 评论写操作限流（发/编/删）；读取评论、附件上传、X岛、TTS 不受影响
    const limited = await commentWriteRateLimit(request, url)
    if (limited) return limited

    // 本地 vite dev（run_worker_first 模式下所有请求先进 Worker）：把 Vite 开发态
    // 模块请求交回 ASSETS 绑定——插件在 dev 下把该绑定接到完整 Vite 中间件栈，
    // 由转换中间件提供 /@vite/client、/@id/* 虚拟模块与 /src/* 源码。
    // 生产构建没有这些路径，import.meta.env.DEV 恒为 false。
    const isViteDev = Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV)
    if (isViteDev && env.ASSETS) {
      const p = url.pathname
      // dev 同源网关代理（含 POST 上传 / Range 读取，见 vite.config.ts），任何方法都透传
      if (p.startsWith('/__gwproxy/')) {
        return env.ASSETS.fetch(request)
      }
      // Vite 开发态模块：/@* 虚拟模块、源码与依赖、content-collections 生成目录、
      // public 下以 ?import 引入的模块（stickers manifest 等）、一切源码扩展文件。
      if (request.method === 'GET' || request.method === 'HEAD') {
        const isViteModulePath =
          p.startsWith('/@') ||
          p.startsWith('/src/') ||
          p.startsWith('/node_modules/') ||
          p.startsWith('/.content-collections/') ||
          (p.startsWith('/public/') && url.searchParams.has('import')) ||
          // /feed.json 是动态 JSON Feed，不是 Vite 模块；其余 .json 仍交给 dev 中间件
          (p !== '/feed.json' && /\.json$/i.test(p)) ||
          /\.(?:[cm]?[jt]sx?|css|map)$/i.test(p)
        if (isViteModulePath) {
          return env.ASSETS.fetch(request)
        }
      }
    }

    // 静态资源：通过 Assets 绑定服务并添加长期缓存头
    // /assets/* 文件名含内容哈希，可永久缓存
    // /stickers/*、/elements/*（周期表实物图）、/audio/*（元素真人发音）
    // 和根目录静态文件（favicon/og 图等）变更频率极低；
    // /sw.js 必须单独处理（.js 不在上面扩展名白名单里，否则会落到 SSR 链路 404），
    // 并给 no-cache 以保证浏览器能及时拿到新版 SW（靠字节比对触发更新）。
    // 未命中 ASSETS 的路径（如 /rss.xml、/sitemap.xml 动态路由）会继续走 SSR
    const isStaticAsset =
      url.pathname.startsWith('/assets/') ||
      url.pathname.startsWith('/stickers/') ||
      url.pathname.startsWith('/elements/') ||
      url.pathname.startsWith('/audio/') ||
      // /labs/*：单文件交互教学工具（化学命名法实验室），以同源 iframe 承载
      url.pathname.startsWith('/labs/') ||
      // /models/*：阅读小屋的 glTF 桌宠模型（.glb 不在下面的扩展名白名单里）
      url.pathname.startsWith('/models/') ||
      url.pathname === '/sw.js' ||
      // 构建期搜索索引（静态文章全文），由 scripts/build-search-index.mjs 生成
      url.pathname === '/search-index.json' ||
      // 开放资料库目录分片（index / books/N / notebooks / web），由发布脚本生成
      (url.pathname.startsWith('/library/') && /\.json$/i.test(url.pathname)) ||
      /^\/[^/]+\.(?:png|jpe?g|gif|webp|svg|ico|webmanifest|txt)$/i.test(url.pathname)

      if (isStaticAsset && env.ASSETS) {
        const assetResponse = await env.ASSETS.fetch(request)
        // 206：媒体元素用 Range: bytes=0- 拉取音频，必须原样转发，
        // 否则会落到 SSR 分支返回 404（周期表发音即因此无声）。
        // 304：带条件头的静态资源，同样原样返回。
        if (assetResponse.status === 206 || assetResponse.status === 304) {
          return assetResponse
        }
        if (assetResponse.status === 200) {
          const headers = new Headers(assetResponse.headers)
          if (url.pathname.startsWith('/assets/')) {
            headers.set('Cache-Control', 'public, max-age=31536000, immutable')
            headers.set('Cloudflare-CDN-Cache-Control', 'public, max-age=31536000, immutable')
          } else if (url.pathname === '/sw.js') {
            headers.set('Cache-Control', 'public, max-age=0, must-revalidate')
          } else if (url.pathname === '/search-index.json') {
            // 每次构建都会更新；浏览器 10min，CF 1h，避免部署后长时间搜索不到新文章
            headers.set('Cache-Control', 'public, max-age=600, s-maxage=3600, stale-while-revalidate=86400')
            headers.set('Cloudflare-CDN-Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400')
          } else if (url.pathname.startsWith('/library/')) {
            // 目录分片随发布更新；与搜索索引同样的短缓存策略
            headers.set('Cache-Control', 'public, max-age=600, s-maxage=3600, stale-while-revalidate=86400')
            headers.set('Cloudflare-CDN-Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400')
          } else if (url.pathname.startsWith('/labs/')) {
            // 教学工具更新较频繁，且体量大：短缓存，避免发布后长时间看到旧版
            headers.set('Cache-Control', 'public, max-age=1800')
          } else if (url.pathname.startsWith('/models/cabin-cat4-parts/')) {
            // 猫模型 gzip 分片：目录名带内容哈希，内容永不变化，可永久缓存
            headers.set('Cache-Control', 'public, max-age=31536000, immutable')
            headers.set('Cloudflare-CDN-Cache-Control', 'public, max-age=31536000, immutable')
          } else if (url.pathname.startsWith('/elements/') || url.pathname.startsWith('/audio/') || url.pathname.startsWith('/models/')) {
            // 元素图片/发音随构建发布，文件名稳定但内容极少变：CF 侧可长缓存
            headers.set('Cache-Control', 'public, max-age=86400, s-maxage=604800')
            headers.set('Cloudflare-CDN-Cache-Control', 'public, max-age=604800')
          } else {
            headers.set('Cache-Control', 'public, max-age=86400')
          }
          // 静态资源也删除 Content-Length，避免 body 流长度不一致
          headers.delete('Content-Length')
          return new Response(assetResponse.body, {
            status: assetResponse.status,
            statusText: assetResponse.statusText,
            headers,
          })
        }
        // 静态资源未命中 → 继续走 SSR（可能是动态路由）
      }

      // ── 预渲染页面直出（构建时快照的静态 HTML）──
      // 首次访问（冷 colo/冷 isolate）时三级缓存全 miss，必须回源 SSR 打 Neon
      // （1~7s），这是首页/归档/分类页首访慢的根因。scripts/snapshot-pages.mjs
      // 在构建后把这些页面快照成静态 HTML 资产（dist/client/index.html 等），
      // 这里优先直出：零 SSR、零 DB、零 KV 额度，由 CF 边缘资产存储服务。
      // 数据新鲜度由客户端 usePublishedPosts SWR 补拉兜底（新增/删除都修正）。
      // 未快照的路径（文章页等）ASSETS 返回 404 → 落回下面的 SSR + 三级缓存链路。
      // ?preview=1 是管理员实时预览，绝不能被部署时点快照顶替。
      // /egg/ 是彩蛋原始 HTML 出口（handler 自带缓存策略），不走资产直出。
      // ?el= 元素深链的 SSR 内容随参数变化，快照直出会丢掉选中态，必须走 SSR。
      const isElDeepLinkAsset = routePath === '/periodic-table' && url.searchParams.has('el')
      // /play/ 是第一方小游戏页：响应头需放宽到 frame-ancestors 'self'（供小游戏中心内嵌），
      // 且不能走快照直出/HTML 三级缓存，否则会拿到默认的 DENY 头而被浏览器拦掉。
      const isPlayPage = routePath.startsWith('/play/')
      if (isDefaultLocaleHost && env.ASSETS && request.method === 'GET' && !isAdminPagePath(routePath) && !routePath.startsWith('/egg/') && !routePath.startsWith('/preview/') && !isPlayPage && url.searchParams.get('preview') !== '1' && !isElDeepLinkAsset) {
        try {
          // ASSETS 绑定对干净 URL（/periodic-table → periodic-table.html）的支持不一致：
          // 部分版本只认精确路径，导致快照文件虽已上传却返回 404、落回 SSR。
          // 这里依次尝试原路径与 .html 后缀，命中任一即直出快照（零 SSR / 零 Neon）。
          const tryPaths = [url.pathname]
          if (url.pathname.endsWith('/')) {
            tryPaths.push(`${url.pathname}index.html`)
          } else if (!/\.[a-z0-9]+$/i.test(url.pathname)) {
            tryPaths.push(`${url.pathname}.html`, `${url.pathname}/index.html`)
          }
          for (const tryPath of tryPaths) {
            const asReq = new Request(new URL(tryPath, request.url).toString(), request)
            const prerendered = await env.ASSETS.fetch(asReq)
            const isHtmlAsset =
              prerendered.status === 200 &&
              (prerendered.headers.get('content-type') || '').includes('text/html')
            if (isHtmlAsset) {
              const headers = new Headers(buildSecurityHeaders())
              headers.set('Content-Type', 'text/html; charset=utf-8')
              headers.set('Cache-Control', 'public, max-age=120, s-maxage=600, stale-while-revalidate=3600, stale-if-error=86400')
              headers.set('Cloudflare-CDN-Cache-Control', 'public, max-age=600, stale-while-revalidate=3600, stale-if-error=86400')
              headers.set('Vary', 'Accept-Encoding')
              headers.set('X-Cache', 'HIT-ASSET')
              // 资产 body 是流，必须删除 Content-Length（chunked 编码），防 520
              headers.delete('Content-Length')
              return new Response(prerendered.body, { status: 200, headers })
            }
          }
        } catch { /* ASSETS 异常 → 继续走 SSR 链路 */ }
      }

      // ── HTML 三级缓存读取（仅公开页面，管理员页不缓存）──
      // 公开 HTML 对所有访客一致（登录态完全由客户端管理，无 set-cookie/个性化内容）。
      // /egg/ 彩蛋页由路由 handler 自带缓存头，不进入本缓存（管理员改彩蛋需即时生效）。
      const acceptsHtml = request.headers.get('accept')?.includes('text/html')
      // /rss.xml 与 /sitemap.xml 的内容取决于查询参数（?raw=1 / ?lang=），且可能是 XML。
      // 若按 pathname 进入 HTML 三级缓存，浏览器点「中文」(?raw=1) 会命中缓存的说明页，
      // 表现为「点了没反应 / 又回到说明页 / 加载很慢」——必须整体绕过 HTML 缓存。
      const isFeedOrSitemap = routePath === '/rss.xml' || routePath === '/sitemap.xml' || routePath === '/feed.json'
      const cacheableHtml =
        acceptsHtml && !isFeedOrSitemap && !isElDeepLinkAsset && !isPlayPage && !isAdminPagePath(routePath) && !routePath.startsWith('/api/') && !routePath.startsWith('/egg/') && !routePath.startsWith('/preview/')
      const kv = env.SG_CACHE
      // 缓存键含构建版本：新构建读不到旧外壳（见 HTML_CACHE_VERSION 注释）
      const htmlCacheKey = `html:${HTML_CACHE_VERSION}:${url.hostname}:${url.pathname}`
      // 边缘缓存键同样带版本。用查询参数而不是路径 —— 路径参与 CF 缓存键匹配，
      // 且 ?__v= 不影响 ASSETS/SSR 的行为（worker 只按 pathname 路由）。
      // 之前的边缘键是 origin+pathname，与 KV 键一样会被旧版本污染。
      const edgeCacheUrl = `${url.origin}${url.pathname}?__v=${BUILD_ID}`
      // 管理员实时预览（?preview=1 且带登录 cookie）：绕过内存/edge/KV 全部读缓存，
      // 强制 SSR 拿 DB 最新内容（改稿即时可见）；是否真正为管理员由 loader 内
      // requireAdmin 把关，非管理员只是多走一次 SSR，无信息泄漏。
      const isPreviewRequest =
        url.searchParams.get('preview') === '1' &&
        (request.headers.get('cookie') || '').includes('sg_auth')
      if (cacheableHtml && !isPreviewRequest) {
        // L1：进程内存（~0ms，零额度）
        const memHit = htmlMemCache.get(htmlCacheKey)
        if (memHit) return cachedHtmlResponse(memHit, 'HIT-MEM')

        // L2：Cloudflare Cache API（~5ms，免费、无使用次数限制，同 colo 共享）
        const edgeHit = await edgeCacheGet(edgeCacheUrl)
        if (edgeHit) {
          htmlMemCache.set(htmlCacheKey, edgeHit, HTML_MEM_TTL_MS)
          return cachedHtmlResponse(edgeHit, 'HIT-EDGE')
        }

        // L3：KV（跨 colo；日限额熔断时 safeKvGet 直接返回 null，无缝降级 SSR）
        const kvHit = await safeKvGet(kv, htmlCacheKey)
        if (kvHit) {
          htmlMemCache.set(htmlCacheKey, kvHit, HTML_MEM_TTL_MS)
          // 回填 L2（免费），后续同 colo 请求不再消耗 KV 读额度
          try { ctx.waitUntil(edgeCacheSet(edgeCacheUrl, kvHit, HTML_EDGE_TTL_S)) } catch { /* ignore */ }
          return cachedHtmlResponse(kvHit, 'HIT-KV')
        }
      }

      const ssrStartedAt = Date.now()
      // SSR 超时保护：Neon/D1 冷启动偶发 3-8s（免费 10s CPU 上限），超时后降级返回快照资产。
      // 仅作用于非管理页面 + 有快照的路径（周期表、首页、归档、分类页）。
      const SSR_TIMEOUT_MS = 8000
      const canFallbackToAsset =
        isDefaultLocaleHost &&
        env.ASSETS &&
        request.method === 'GET' &&
        !isAdminPagePath(routePath) &&
        !routePath.startsWith('/egg/') &&
        !routePath.startsWith('/preview/') &&
        !isPlayPage &&
        url.searchParams.get('preview') !== '1' &&
        !isElDeepLinkAsset
      let response: Response
      if (canFallbackToAsset) {
        response = await Promise.race([
          startHandler.fetch(request),
          new Promise<Response>((resolve) => {
            setTimeout(() => {
              // 尝试返回 .html 快照；失败则 resolve null（走下面的 catch）
              const tryFallbackAsset = async () => {
                try {
                  const asReq = new Request(new URL(url.pathname.replace(/\/?$/, '.html'), request.url).toString(), request)
                  const hit = await env.ASSETS!.fetch(asReq)
                  if (hit.status === 200 && (hit.headers.get('content-type') || '').includes('text/html')) {
                    const headers = new Headers(buildSecurityHeaders())
                    headers.set('Content-Type', 'text/html; charset=utf-8')
                    headers.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300, stale-if-error=86400')
                    headers.set('Vary', 'Accept-Encoding')
                    headers.set('X-Cache', 'SSR-TIMEOUT-FALLBACK')
                    headers.delete('Content-Length')
                    resolve(new Response(hit.body, { status: 200, headers }))
                    return
                  }
                } catch { /* ignore */ }
                // 无法降级 → 让 SSR 正常跑完（已经超时了但跑完的结果仍可用）
                setTimeout(() => resolve(null as unknown as Response), 0)
              }
              void tryFallbackAsset()
            }, SSR_TIMEOUT_MS)
          }),
        ])
        if (!response) response = await startHandler.fetch(request) // 兜底：fallback 失败，SSR 可能已完成
      } else {
        response = await startHandler.fetch(request)
      }
      const transformed = withSecurityHeaders(response, request, routePath)
      const ssrMs = Date.now() - ssrStartedAt

      // ── HTML 缓存写入 ──
      const isHtml = (transformed.headers.get('content-type') || '').includes('text/html')
      const isAdmin = isAdminPagePath(routePath)
      const isOk = transformed.status >= 200 && transformed.status < 300
      const dbDegraded = transformed.headers.get('X-DB-Degraded') === '1'
      const isPreviewHtml = isPreviewRequest && isHtml && isOk && transformed.headers.get('X-Preview') === '1'
      if (isPreviewHtml) {
        // 管理员实时预览版本：不写任何缓存（每次刷新都是 DB 最新稿），
        // 对浏览器/CDN 一律 no-store，并禁止搜索引擎收录预览 URL。
        const body = await transformed.text()
        const ret = new Response(body, {
          status: transformed.status,
          statusText: transformed.statusText,
          headers: transformed.headers,
        })
        ret.headers.set('Cache-Control', 'private, no-store, must-revalidate')
        ret.headers.set('X-Robots-Tag', 'noindex, nofollow')
        ret.headers.set('X-Cache', 'MISS-PREVIEW')
        return ret
      }
      if (isHtml && !isAdmin && isOk && cacheableHtml) {
        const body = await transformed.text()
        // 课程页正文加载失败（部署切换后旧 chunk 404、或瞬时网络失败）时，
        // SSR 只渲染一个带「重新加载」的占位。这种页面一旦写进缓存——
        // 浏览器 120s、边缘与 KV 各 1 小时——一次抖动就会把整节课锁死一小时。
        // 所以带 data-lesson-missing 标记的响应跳过全部缓存层级，直接 no-store。
        if (body.includes('data-lesson-missing="1"')) {
          const missingRet = new Response(body, {
            status: transformed.status,
            statusText: transformed.statusText,
            headers: transformed.headers,
          })
          missingRet.headers.set('Cache-Control', 'private, no-store, must-revalidate')
          missingRet.headers.set('X-Cache', 'MISS-LESSON-MISSING')
          return missingRet
        }
        if (dbDegraded) {
          // DB 降级页（仅静态文章）：只做 3s 内存微缓存挡同 isolate 并发，
          // 绝不写 edge/KV——否则所有访客在缓存周期内都看不到 DB 文章
          htmlMemCache.set(htmlCacheKey, body, HTML_DEGRADED_MEM_TTL_MS)
          const degradedRet = new Response(body, {
            status: transformed.status,
            statusText: transformed.statusText,
            headers: transformed.headers,
          })
          degradedRet.headers.set('X-Cache', 'MISS-DEGRADED')
          return degradedRet
        }

        // 正常页：回填三级缓存
        htmlMemCache.set(htmlCacheKey, body, HTML_MEM_TTL_MS)
        try { ctx.waitUntil(edgeCacheSet(edgeCacheUrl, body, HTML_EDGE_TTL_S)) } catch { /* ignore */ }
        // KV 写入走熔断器 + 10 分钟/key/isolate 节流（写额度 1000 次/天，最稀缺）
        if (!htmlKvWriteMark.get(htmlCacheKey)) {
          htmlKvWriteMark.set(htmlCacheKey, 1, HTML_KV_WRITE_THROTTLE_MS)
          try { ctx.waitUntil(safeKvPut(kv, htmlCacheKey, body, HTML_KV_TTL_S).then(() => undefined)) } catch { /* ignore */ }
        }
        const ret = new Response(body, {
          status: transformed.status,
          statusText: transformed.statusText,
          headers: transformed.headers,
        })
        ret.headers.set('X-Cache', `MISS; ssr=${ssrMs}ms`)
        return ret
      }

      return transformed
    } catch (err) {
      // 未捕获异常（Neon 冷启动超时、DB 连接失败等）返回明确的 500 而非让 Cloudflare 报 520。
      // 520 是 Cloudflare 收到损坏/空响应时的错误，对用户不友好且无法被前端重试逻辑处理。
      console.error('[worker] fetch error:', err)
      const isHtml = request.headers.get('accept')?.includes('text/html')
      if (isHtml) {
        return new Response(
          '<!doctype html><html><head><meta charset="utf-8"><title>500 · 服务器开小差了</title>' +
          '<meta name="viewport" content="width=device-width,initial-scale=1">' +
          '<style>body{font-family:system-ui,sans-serif;display:flex;flex-direction:column;' +
          'align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0d1117;color:#c9d1d9}' +
          'h1{font-size:48px;margin:0}p{color:#8b949e;margin:8px 0 24px}' +
          'a{color:#58a6ff;text-decoration:none;padding:8px 20px;border:1px solid #30363d;border-radius:6px}' +
          'a:hover{background:#161b22}</style></head>' +
          '<body><h1>500</h1><p>服务器暂时不可用，请稍后重试。</p>' +
          '<a href="/">返回首页</a></body></html>',
          {
            status: 500,
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
          },
        )
      }
      return new Response('Internal Server Error', {
        status: 500,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      })
    }
  },

  // Cron 触发器（每小时 :00）：刷新文章列表 KV + 预热 Neon compute，顺带跑失败转换重试与文渊对账。
  // Neon 免费 compute 额度优化：每 20 分钟唤醒一次（5 分钟 auto-suspend）约 180 h/月，
  // 曾烧掉本月 80% 额度；改为每小时一次后约 60 h/月。前台靠 HTML 边缘缓存 + KV 命中，
  // 不依赖保活；DB 闲置时允许自动休眠，评论/登录/附件首个请求承担一次 0.5~3 s 冷启动。
  // X岛爬虫 + TG 推送已搬到独立 Worker（crawler/），主站 cron 仅保留 warmupDb + autoRequeuePreviewFailed。
  async scheduled(_event: unknown, env: AssetsEnv, ctx: ExecutionCtx): Promise<void> {
    setWorkerEnv(env)
    // 认证兜底快照单独一条 waitUntil：不排在 warmup/重试链后面，
    // 避免前面步骤（Neon 抖动时可能各耗 10s+）把 30s 预算吃光导致同步被截断。
    ctx.waitUntil(
      import('./db/index.js')
        .then((m) => m.syncAuthFallback())
        .then((r) => console.log('[auth-fallback] sync', JSON.stringify(r)))
        .catch((e) => console.warn('[auth-fallback] sync failed', e instanceof Error ? e.message : e)),
    )
    ctx.waitUntil(import('./db/index.js').then(async (m) => {
      await m.warmupDb(true)
      // 转换失败自动重试（attempts<3 + 10 分钟退避）：每小时跑一次，
      // 避免更频繁的 UPDATE 又把 Neon 唤醒。
      try { await m.autoRequeuePreviewFailed() } catch { /* 下轮 cron 再试 */ }
      // X 岛爬虫 + TG 推送已搬到独立 Worker（crawler/），不再占用主站 cron 预算
    }))
    // 文渊 → OSCA 桶对账同步：revision 变了重传、文渊删了桶里跟着删。
    // 覆盖文渊 UI 直接编辑/删除（Worker 路由感知不到）；每拍限量防子请求超限。
    ctx.waitUntil(
      import('./src/lib/wenyuan-sync.js')
        .then((m) => m.runWenyuanOscaSync())
        .catch((e) => console.warn('[wenyuan-osca-sync]', e instanceof Error ? e.message : e)),
    )
    // 预计算缓存：分类统计 + 站内搜索索引。内部有 6h 新鲜度检查，
    // 大多数 cron 只读一次 KV；仅过期时查一次 Neon，避免 root loader/搜索面板反复扫表。
    ctx.waitUntil(
      import('./db/index.js').then(async (m) => {
        try { await m.refreshCategoryStats() } catch (e) { console.warn('[category-stats]', e instanceof Error ? e.message : e) }
        try { await m.refreshSearchIndex() } catch (e) { console.warn('[search-index]', e instanceof Error ? e.message : e) }
      }),
    )
  },
}
