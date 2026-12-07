/**
 * 服务端环境变量（Cloudflare Workers vars/secrets）。
 *
 * Worker 入口（worker.ts）在每次 fetch 时通过 setWorkerEnv 注入 env；
 * env 对同一 isolate 内所有请求相同，挂在模块级变量上没有并发串号风险。
 * 普通 Node 脚本（探测/迁移脚本）下回退 process.env。
 *
 * 该文件可被客户端 bundle 安全包含：不依赖任何 Node/Workers 专有模块，
 * 且仅在服务端函数执行路径中被真正调用。
 */

export interface ServerEnv {
  /** Neon Postgres 连接串 */
  DATABASE_URL?: string
  /** Resend API key（注册验证 / 找回密码邮件） */
  RESEND_API_KEY?: string
  /** 发件人地址（需在 Resend 验证域名）；缺省用 onboarding@resend.dev */
  RESEND_FROM?: string
  /**
   * 面向用户的规范站点源（如 https://wow.xn--fpr224a.mom）。
   * 跨账号代理架构下 Worker 收到的 request.url 永远是 workers.dev，
   * 邮件链接与验证跳转必须以此为准，否则国内用户打不开。
   */
  PUBLIC_ORIGIN?: string
  /** 管理员邮箱白名单（逗号/分号/空格分隔） */
  ADMIN_EMAILS?: string
  /**
   * /api/bot 的共享密钥（QQ bot 以 `Authorization: Bearer <token>` 出示）。
   * 未配置时该路由整体关闭（返回 503），不会退化成「无鉴权可写」。
   */
  BOT_TOKEN?: string
  /** /api/bot 使用的站点账号邮箱；须同时出现在 ADMIN_EMAILS 中才能发文 */
  BOT_EMAIL?: string
  /** 上述账号的显示名（评论署名）；缺省取邮箱前缀 */
  BOT_NAME?: string
  /**
   * /api/bot 允许调用的 action 白名单（逗号分隔）。
   * 未配置时只开放只读动作 + posts.create（草稿），发布/删除/设置类写操作一律 403。
   * 需要扩大权限时显式配置，例如：BOT_ALLOWED_ACTIONS=ping,posts.list,posts.create,posts.publish
   */
  BOT_ALLOWED_ACTIONS?: string
  /** YouTube Data API v3 key（/api/net?action=yt_search 站内视频搜索用） */
  YT_API_KEY?: string
  /** KV 缓存命名空间：公开数据（文章列表等）跨 colo 共享，绕过 CF→Neon 高延迟 */
  SG_CACHE?: KVNamespace
  /** Telegram Bot token（@BotFather 创建）：附件分片存储的代理凭据，仅 Worker 持有 */
  TG_BOT_TOKEN?: string
  /** 存文件的会话 id：bot 为管理员的私有频道/群组（如 -100xxxxxxxxxx） */
  TG_STORAGE_CHAT_ID?: string
  /** MTProto 应用凭据（可选；通常存 KV，由 /mt-setup 浏览器登录页写入） */
  TG_API_ID?: string
  TG_API_HASH?: string
  /**
   * 自建本地 Bot API 网关地址（可选），如 https://xxx.hf.space。
   * 配置后所有 bot 方法/分片上传走网关（本地服务端 --local：单片 2000MB、
   * 下载无 20MB 限制）；未配置则回退云端 api.telegram.org。
   */
  TG_GATEWAY_URL?: string
  /** 网关 HMAC 签名共享密钥（与网关容器 GATEWAY_SECRET 相同） */
  TG_GATEWAY_SECRET?: string
  /** 下载专用公开地址（可选，如经 Cloudflare 代理的 dl 子域）；未配置时用 TG_GATEWAY_URL */
  TG_GATEWAY_DL_URL?: string
  /** 网关模式单片大小（字节，可选，默认 90MiB；平台请求超时时可调小） */
  TG_LOCAL_PART_BYTES?: string
  /** 网关 converter 轮询密钥（Office→PDF 转换服务的 x-converter-secret） */
  CONVERTER_SECRET?: string
  /** 后台「网络工具」代理搜索的 Brave Search API key（可选；缺省回退 DuckDuckGo） */
  BRAVE_API_KEY?: string
  /** Azure 流量采集 agent 的共享密钥（/api/traffic 服务端代理用；未配置时该页返回 503） */
  TRAFFIC_KEY?: string
  /**
   * 文渊文档管理器地址（如 https://gw.loong.me.uk），用于「归档到文渊」。
   * Worker 调用其 /api/admin/login 与 /api/documents；未配置则隐藏归档能力。
   */
  WENYUAN_API_URL?: string
  /** 文渊 bootstrap admin 密码（/api/admin/login 用；只在服务端持有） */
  WENYUAN_ADMIN_PASSWORD?: string
  /** OSCA 对象存储公网网关（如 https://fgws3-ocloud.ihep.ac.cn），文渊归档冗余备份用 */
  OSCA_ENDPOINT?: string
  /** OSCA 桶名（控制台创建） */
  OSCA_BUCKET?: string
  /** OSCA S3 region（S3 兼容服务固定 us-east-1） */
  OSCA_REGION?: string
  /** OSCA 秘钥管理页的 AccessKeyId */
  OSCA_ACCESS_KEY?: string
  /** OSCA 秘钥管理页的 AccessKeySecret */
  OSCA_SECRET_KEY?: string
  /**
   * Neon 降级库（VPS 网关 /degraded/* JSON 文档存储）：
   * 计算额度耗尽时后台仍可读写文章/分类/设置，恢复后手动回灌。
   */
  DEGRADED_DB_URL?: string
  /** 降级库共享密钥（= 网关容器 DEGRADED_DB_SECRET） */
  DEGRADED_DB_SECRET?: string
  /**
   * 评论写操作限流（发/编/删；上传等 action 请求不经过它）。
   * 由 wrangler.jsonc 的 ratelimits 绑定注入，零额外网络跳数。
   */
  COMMENT_WRITE_LIMITER?: RateLimitBinding
  /** 小游戏「什么打败什么」的判定限流（每 IP 每分钟 N 次） */
  BEATS_JUDGE_LIMITER?: RateLimitBinding
  /** 裁判协议兜底：openai | openai-completions | openai-responses | openai-azure | gemini | anthropic（后台配置优先于 env） */
  BEATS_LLM_PROVIDER?: string
  /** 小游戏裁判的模型 API key（OpenAI 兼容端点）；缺失时 /api/beats 降级为本地规则 */
  BEATS_LLM_API_KEY?: string
  /** 裁判端点，默认 https://api.deepseek.com/v1 */
  BEATS_LLM_BASE_URL?: string
  /** 裁判模型，默认 deepseek-chat */
  BEATS_LLM_MODEL?: string
  /** 自建 SearXNG 的 JSON API 前缀（如 https://gw.loong.me.uk/searx），仅 https */
  BEATS_SEARCH_URL?: string
  /** SearXNG 网关共享 token（请求头 X-Search-Token；缺失时联网搜索整体关闭） */
  BEATS_SEARCH_TOKEN?: string
  /** Cloudflare 静态资源 binding（用于给后台学习资料做鉴权下载） */
  ASSETS?: { fetch(input: RequestInfo): Promise<Response> }
  /**
   * X岛本地搜索索引（D1）：主站只读 search/find/stats，
   * 爬虫 Worker 用同名 binding 读写同一库。未配置时相关功能回退外部搜索。
   */
  XDNMB_DB?: D1Database
  /**
   * 小游戏「什么打败什么」的 Durable Objects：
   * - BEATS_CACHE：分片判定缓存 + 首位发现统计 + 提示来源（不占 D1/Neon 额度）
   * - BEATS_BOARD：每周排行榜（单实例）
   * - BEATS_ROOM：多人房间，一个 4 位房间码一个实例（WebSocket Hibernation）
   */
  BEATS_CACHE?: DurableObjectNamespace
  BEATS_BOARD?: DurableObjectNamespace
  BEATS_ROOM?: DurableObjectNamespace
}

/** Cloudflare Durable Objects 的最小结构类型（避免依赖全局 workers-types） */
export interface DurableObjectId {
  toString(): string
}

export interface DurableObjectStub {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

export interface DurableObjectNamespace {
  idFromName(name: string): DurableObjectId
  get(id: DurableObjectId): DurableObjectStub
}

export interface SqlCursor {
  toArray(): unknown[]
  [Symbol.iterator](): Iterator<unknown>
}

export interface SqlStorage {
  exec(query: string, ...bindings: unknown[]): SqlCursor
}

export interface DurableObjectStorage {
  sql: SqlStorage
  get<T = unknown>(key: string): Promise<T | undefined>
  put<T = unknown>(key: string, value: T): Promise<void>
  setAlarm(scheduledTime: number): Promise<void>
  deleteAll?(): Promise<void>
}

export interface DurableObjectState {
  storage: DurableObjectStorage
  acceptWebSocket(ws: unknown): void
  getWebSockets(): unknown[]
  blockConcurrencyWhile(fn: () => Promise<void>): void
}

/** Cloudflare D1 数据库的最小类型（避免依赖 @cloudflare/workers-types 全局） */
interface D1Database {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first<T = unknown>(): Promise<T | null>
      all<T = unknown>(): Promise<{ results?: T[]; success: boolean }>
      run(): Promise<{ success: boolean; meta?: { changes?: number } }>
    }
  }
}

/** Cloudflare Workers KV 命名空间的最小类型（避免依赖 @cloudflare/workers-types 全局） */
interface KVNamespace {
  get(key: string): Promise<string | null>
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>
  delete(key: string): Promise<void>
}

/** Cloudflare Workers 原生限流 binding（wrangler.jsonc 的 ratelimits） */
export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

let workerEnv: Partial<ServerEnv> | null = null

export function setWorkerEnv(env: unknown): void {
  workerEnv = (env ?? {}) as Partial<ServerEnv>
}

/**
 * Worker 的 ExecutionContext 桥：仅用于响应返回后的后台续跑（如 RSS 源
 * stale-while-revalidate 刷新）。每次请求由 worker.ts 注入。
 */
interface WaitUntilFn {
  waitUntil(promise: Promise<unknown>): void
}
let workerCtx: WaitUntilFn | null = null

export function setWorkerCtx(ctx: unknown): void {
  workerCtx = (ctx ?? null) as WaitUntilFn | null
}

/**
 * 当前请求 origin 桥：边缘缓存（caches.default）的键含 origin，
 * 文章保存后在 Server Function 内主动失效边缘 HTML 时需要用它拼键。
 * 每次 fetch 由 worker.ts 注入；模块变量按请求覆盖（isolate 内并发安全靠
 * 失效操作紧跟同一请求的 await 链执行，不存在跨请求借用）。
 */
let workerOrigin = ''

export function setWorkerRequest(request: Request): void {
  try {
    workerOrigin = new URL(request.url).origin
  } catch {
    workerOrigin = ''
  }
}

export function getWorkerOrigin(): string {
  return workerOrigin
}

/**
 * 在响应返回后继续执行后台任务：有 Worker ctx 时用 waitUntil 续期，
 * 否则尽力 fire-and-forget（普通 Node/无 ctx 环境不保证跑完）。
 */
export function runInBackground(task: Promise<unknown>): void {
  task.catch(() => undefined)
  if (workerCtx?.waitUntil) {
    try {
      workerCtx.waitUntil(task)
    } catch {
      // 某些非标准 ctx 会抛错；任务本身已在跑，忽略即可
    }
  }
}

export function getEnv(): Partial<ServerEnv> {
  if (workerEnv) return workerEnv
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
  return proc?.env ?? {}
}

/**
 * 面向用户的规范站点源（如 https://wow.xn--fpr224a.mom）。
 *
 * 跨账号代理架构下，Worker 收到的 request.url 永远是 workers.dev，
 * 直接用它构造链接（RSS、sitemap、OG url）会把国内用户引到不可达地址。
 * 优先取 PUBLIC_ORIGIN；缺省回退请求源；客户端（head fn 客户端执行时）
 * 回退当前页面 origin。
 */
export function getPublicOrigin(request?: Request): string {
  const configured = (getEnv().PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '')
  if (configured) return configured
  if (request) return new URL(request.url).origin
  if (typeof window !== 'undefined') return window.location.origin
  return ''
}
