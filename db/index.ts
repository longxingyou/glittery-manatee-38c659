import { drizzle } from 'drizzle-orm/neon-http'
import { neon } from '@neondatabase/serverless'
import { asc, desc, eq, sql, and, ne, inArray, isNull, ilike } from 'drizzle-orm'
import { getCookie } from '@tanstack/react-start/server'
import { allPosts } from 'content-collections'

import * as schema from './schema.js'
import {
  clearNeonDown,
  degradedConfigured,
  degradedGet,
  degradedHealth,
  degradedPut,
  getForcedMode,
  isDegradedActive,
  isNeonUnavailableError,
  setForcedMode,
  withDegradedRead,
  withDegradedWrite,
  type DegradedMode,
} from './degraded.js'
import { getEnv, getWorkerOrigin, runInBackground } from '../src/lib/server-env.js'
import {
  searchXdnmbIndexD1,
  findXdnmbThreadByPostIdD1,
  getXdnmbIndexStatsD1,
  settingsSetUserhashD1,
  type D1Database as XdnmbD1Database,
} from './d1.js'
import { TtlCache, safeKvGet, safeKvPut, safeKvDelete, edgeCacheDelete } from '../src/lib/cache.js'
import {
  deleteAttachmentFiles,
  decodeAttachmentManifest,
  gatewayConfig,
  gwDlUrl,
  gwPreviewDeleteUrl,
} from '../src/lib/attachment-store.js'
import { isConvertibleForPreview } from '../src/lib/preview.js'
import { extractPostSlugs } from '../src/lib/post-links.js'
import {
  DEFAULT_SITE_DESCRIPTION,
  DEFAULT_SITE_TITLE,
  DEFAULT_POST_AUTHOR,
  type AdminSettings,
  type AdminStatus,
  type AttachmentPublic,
  type CategoryInfo,
  type PostData,
  type PostLanguage,
  type PostStatus,
  type SiteSettings,
  isPostLanguage,
  slugify,
} from '../src/lib/utils.js'

export { schema }

type Db = ReturnType<typeof drizzle<typeof schema>>

// 是否配置了 Neon 数据库（DATABASE_URL）。
// 未配置时所有"读"路径（文章/设置/分类/附件/评论列表）自动降级为静态内容 + 默认值；
// "写"路径（发文章/设置/评论/登录）抛出可读错误。
export function isDbConfigured(): boolean {
  return !!getEnv().DATABASE_URL
}

/**
 * 给 DB Promise 加硬超时。Neon 冷启动或网络异常时，底层 fetch 可能数十秒才失败，
 * 期间整个 Worker 请求被阻塞，Cloudflare 边缘会先返回 522。
 * 用 Promise.race 主动在 ms 后 reject，调用方 catch 后降级，保证页面能渲染。
 */
export function withDbTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}超时（>${ms / 1000}s），数据库可能正在冷启动`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * 判断一个错误是否更像「数据库不可达」而不是业务/代码错误。
 * 仅用于把接口响应从 500 改成更准确的 503 + 友好提示（不影响降级逻辑）。
 */
export function isDbUnavailableError(e: unknown): boolean {
  return isNeonUnavailableError(e)
}

/**
 * 读路径通用包装：直接执行查询；仅当报"表/列不存在"(Postgres 42P01/42703) 时，
 * 才跑 ensureSchema() 建表/补列后重试一次。
 * 稳态下（表早已建好）读请求永远不执行 ~40 条 DDL——冷启动关键路径只剩纯 SELECT，
 * 这是登录变慢、访客文章列表冷启动超时降级（看不到 DB 文章）的根因修复。
 */
export async function readWithSchemaFallback<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    // Neon 冷启动（compute 睡眠，唤醒约 0.5~3s）时首查可能网络失败：
    // 瞬态错误等待 900ms 后重试一次，覆盖唤醒窗口——用户感知从
    // "操作失败/500"变为"首次操作稍慢"。PG 语义错误不重试，走原 fallback。
    if (isTransientDbError(e)) {
      await new Promise((resolve) => setTimeout(resolve, 900))
      try {
        return await fn()
      } catch (e2) {
        if (!isUndefinedTableError(e2)) throw e2
        await ensureSchema()
        return fn()
      }
    }
    if (!isUndefinedTableError(e)) throw e
    await ensureSchema()
    return fn()
  }
}

/**
 * 判断是否为值得重试的瞬态 DB 错误（Neon 冷启动唤醒 / 网络抖动）。
 * Drizzle 会把 Postgres 错误包进 DrizzleQueryError.cause——凡是沿 cause 链
 * 能找到 PG 错误码的都是语义错误（表不存在/约束冲突等），不重试，
 * 交给上层 schema fallback 或业务逻辑；找不到错误码的是网络层错误 → 重试。
 */
function isTransientDbError(e: unknown): boolean {
  let cur: unknown = e
  for (let depth = 0; depth < 4 && cur; depth++) {
    if ((cur as { code?: string } | null)?.code) return false
    cur = (cur as { cause?: unknown } | null)?.cause
  }
  return true
}

function isUndefinedTableError(e: unknown): boolean {
  // Drizzle 会把 Neon 的原始 PG 错误包进 DrizzleQueryError.cause（message 只有
  // "Failed query: ..."），因此沿 cause 链向下找 42P01/42703，最多 4 层。
  let cur: unknown = e
  for (let depth = 0; depth < 4 && cur; depth++) {
    const code = (cur as { code?: string } | null)?.code
    if (code === '42P01' || code === '42703') return true
    const msg = cur instanceof Error ? cur.message : String(cur)
    if (/42P01|42703|relation "[^"]+" does not exist|column "[^"]+" does not exist|undefined_table|undefined_column/.test(msg)) return true
    cur = (cur as { cause?: unknown } | null)?.cause
  }
  return false
}

/**
 * 查询韧性包装：每次尝试带硬超时，超时/失败后短暂等待再重试。
 *
 * 背景（实测 2026-09）：CF Workers（美西/美东 colos）到 Neon 新加坡端点的
 * 单请求时延在 232ms～90s+ 之间剧烈抖动，偶发整个 fetch failed / 永久挂起；
 * 同一时刻本机直连同一端点稳定 <1.5s。底层 fetch 不主动失败时，整个 Worker
 * 请求会被拖到 60-90s（边缘 522/用户看到 Failed query）。
 * 因此读查询必须主动超时并重试——实测两次尝试中通常有一次快速成功。
 */
export async function withDbRetry<T>(
  fn: () => Promise<T>,
  opts?: { timeoutMs?: number; retries?: number; delayMs?: number },
): Promise<T> {
  const timeoutMs = opts?.timeoutMs ?? 8000
  const retries = opts?.retries ?? 1
  const delayMs = opts?.delayMs ?? 300
  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await withDbTimeout(fn(), timeoutMs, 'DB 查询')
    } catch (e) {
      lastError = e
      if (attempt < retries) await new Promise((r) => setTimeout(r, delayMs))
    }
  }
  throw lastError
}

// 旧名称兼容（探测脚本等外部引用）
export const netlifyDbConfigured = isDbConfigured

// =================================================================
// 模块级单例 drizzle 客户端。
//
// Cloudflare Workers 关键决策：使用 Neon serverless 的 **HTTP 驱动**
// （drizzle-orm/neon-http），而不是 WebSocket 的 Pool。
// 原因：Pool 持有的 WebSocket 连接与"首个创建它的请求"的 workerd
// 请求上下文绑定；后续请求复用空闲连接时，连接上的事件回调无法在新
// 请求上下文中续接，workerd 判定 Worker hung（即使启用
// no_handle_cross_request_promise_resolution 也不能恢复 socket 事件）。
// HTTP 驱动每条 SQL 都是一个无状态 fetch，天然无跨请求状态，最适合 Workers。
// 代价：不支持服务端事务（本站未使用），批量/RETURNING 均支持。
// =================================================================
let _db: Db | null = null

function buildClient(): Db {
  const connectionString = getEnv().DATABASE_URL
  if (!connectionString) {
    throw new Error('数据库未配置：缺少 DATABASE_URL（Neon 连接串）。')
  }
  try {
    // neon() 构造无 I/O；每条查询走一个 HTTPS POST（或 WebSocket，若已配置）
    // cf.keepalive: 启用 CF 内部连接复用，减少 TLS 握手
    const sqlClient = neon(connectionString, {
      fetchOptions: { cf: { keepalive: true } },
    })
    // drizzle 1.0 beta：client 放在配置对象中（neon-http 驱动）
    return drizzle({ client: sqlClient, schema })
  } catch (e) {
    const cause = e instanceof Error ? e.message : String(e)
    const err = new Error(
      `初始化 Neon 数据库客户端失败：${cause}。` +
      `请确认 DATABASE_URL（Neon Postgres 连接串）已通过 wrangler secret 或本地 .dev.vars 注入。`,
    )
    err.cause = e
    throw err
  }
}

export function useDb(): Db {
  if (!isDbConfigured()) {
    throw new Error(
      '数据库未配置（缺少 DATABASE_URL）。' +
      '本地浏览/搜索/RSS 等读功能自动降级为静态内容；' +
      '写操作（发布文章、评论、登录）需要在 .dev.vars 中配置 DATABASE_URL，或部署到 Cloudflare Workers 后设置同名 secret。',
    )
  }
  // 同步惰性单例：Pool 构造无 I/O；建表只能由 ensureSchema() 显式 await，
  // 不能在此 fire-and-forget（会触发 workerd 跨请求 Promise 上下文取消 → Worker hung）
  if (!_db) _db = buildClient()
  return _db
}

/**
 * 预热 Neon compute 并刷新 KV 缓存。
 * 由 Workers Cron 每小时调用，确保：
 *   1. Neon compute 每小时活跃一次（每次约 5 分钟），把免费额度消耗压到 ~60 h/月
 *   2. 文章列表 KV 每小时刷新一次（refreshCache=true 时），
 *      前台永远从 KV 读（<50ms），不查 Neon，同时 KV 写入仅 24 次/天。
 */
export async function warmupDb(refreshCache = true): Promise<void> {
  if (!isDbConfigured()) return
  try {
    // 1. SELECT 1 唤醒/维持 compute（8s 超时）——每次 cron 都跑，无 KV 开销
    await withDbTimeout(useDb().execute(sql`SELECT 1`), 8_000, 'DB 预热')
  } catch { /* 预热失败静默忽略 */ }

  if (!refreshCache) return
  try {
    // 2. 每小时刷新一次文章列表 KV（forceRefresh 跳过内存/KV，查 DB 并写 KV）。
    // cron 有 30s 执行预算：SELECT 1 占 8s，留给文章查询 ~20s。
    // 用 10s 超时 + 1 次重试（10s+0.3s+10s=20.3s），确保在预算内完成并写入 KV。
    await listPublishedPostsDetailed(10_000, false, true)
  } catch { /* KV 刷新失败不影响下次 cron */ }
  // 3. 把 X 岛降级期积压的离线修改补写回 Neon（无 pending 时几乎零成本）
  try { await flushXdnmbPending() } catch { /* 下次 cron 再试 */ }
}

// 幂等建表（内部版，传入客户端调用；之前导出的 ensureSchema 保持兼容）
// 单飞控制：多个并发请求可能同时触发建表，多个并发
// CREATE TABLE IF NOT EXISTS 会在 pg_catalog 上竞态（23505 / 42P07），
// 因此全局只允许一个迁移在跑，且单语句容错。
// 注意：该单飞 Promise 会跨请求被 await，依赖 wrangler 配置中的
// no_handle_cross_request_promise_resolution 兼容标志，否则 workerd
// 会取消跨请求续体导致请求永久挂起。
let _schemaInflight: Promise<void> | null = null
async function ensureSchemaInternal(client: Db) {
  if (_schemaInflight) return _schemaInflight
  const run = (async () => {
    // 性能关键：全部 DDL 通过 Neon 的事务端点在【单次 HTTPS 请求】内批处理执行，
    // 而不是每条语句一个往返（冷启动时 40+ 次串行 RTT 是站点偶发变慢的主要来源）。
    // 整批是一个事务：与其它冷启动 isolate 并发竞态、撞 23505/42P07 时整体重试一次，
    // 第二轮所有 IF NOT EXISTS 均为空操作。
    for (let attempt = 0; ; attempt++) {
      // 每次尝试重新构建查询对象（execute 构建器不应跨批次复用）
      const statements = schemaStatements.map((s) => client.execute(s))
      try {
        await client.batch(statements as [typeof statements[number], ...(typeof statements[number])[]])
        return
      } catch (e) {
        const code = (e as { code?: string } | null)?.code
        if (attempt === 0 && (code === '23505' || code === '42P07')) continue
        throw e
      }
    }
  })()
  // 失败后清空缓存允许后续请求重试；成功后保持缓存（迁移不会回滚）
  run.catch(() => { if (_schemaInflight === run) _schemaInflight = null })
  _schemaInflight = run
  return run
}

const schemaStatements = [
    sql`CREATE TABLE IF NOT EXISTS comments (
      id SERIAL PRIMARY KEY,
      post_slug TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_email TEXT NOT NULL,
      body TEXT NOT NULL,
      parent_id INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      edited_at TIMESTAMPTZ,
      status TEXT NOT NULL DEFAULT 'published',
      likes INTEGER NOT NULL DEFAULT 0
    )`,
    sql`CREATE INDEX IF NOT EXISTS comments_post_slug_idx ON comments (post_slug, created_at)`,
    // 既有库的增量迁移：补齐回复/编辑/软删列与索引（幂等）
    sql`ALTER TABLE comments ADD COLUMN IF NOT EXISTS parent_id INTEGER`,
    sql`ALTER TABLE comments ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ`,
    sql`ALTER TABLE comments ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'published'`,
    sql`CREATE INDEX IF NOT EXISTS comments_parent_id_idx ON comments (parent_id)`,
    // 评论搜索（我的评论/管理员按人搜索）高频过滤列
    sql`CREATE INDEX IF NOT EXISTS comments_user_id_idx ON comments (user_id, status, created_at DESC)`,
    sql`CREATE TABLE IF NOT EXISTS posts (
      id SERIAL PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      categories TEXT[] NOT NULL DEFAULT '{}'::text[],
      status TEXT NOT NULL DEFAULT 'draft',
      date TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'zh',
      translation_key TEXT,
      downloadable BOOLEAN NOT NULL DEFAULT FALSE,
      author TEXT,
      series TEXT,
      series_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ
    )`,
    sql`CREATE INDEX IF NOT EXISTS posts_date_idx ON posts (date)`,
    // 既有库增量迁移：语言与翻译组列（幂等）
    sql`ALTER TABLE posts ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'zh'`,
    sql`ALTER TABLE posts ADD COLUMN IF NOT EXISTS translation_key TEXT`,
    // 既有库增量迁移：下载/导出开关（幂等）
    sql`ALTER TABLE posts ADD COLUMN IF NOT EXISTS downloadable BOOLEAN NOT NULL DEFAULT FALSE`,
    // 既有库增量迁移：文章署名（幂等；NULL = 回落到站点默认作者）
    sql`ALTER TABLE posts ADD COLUMN IF NOT EXISTS author TEXT`,
    // 既有库增量迁移：显式合集名与合集内顺序（幂等）
    sql`ALTER TABLE posts ADD COLUMN IF NOT EXISTS series TEXT`,
    sql`ALTER TABLE posts ADD COLUMN IF NOT EXISTS series_order INTEGER NOT NULL DEFAULT 0`,
    sql`CREATE INDEX IF NOT EXISTS posts_translation_key_idx ON posts (translation_key)`,
    sql`CREATE INDEX IF NOT EXISTS posts_series_idx ON posts (series)`,
    sql`CREATE TABLE IF NOT EXISTS categories (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      name_en TEXT,
      name_ru TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    // 既有库增量迁移：分类三语译名列（幂等）
    sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS name_en TEXT`,
    sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS name_ru TEXT`,
    // 显式合集：独立实体 + 成员表（按 post_slug，兼容静态与 DB 文章）
    sql`CREATE TABLE IF NOT EXISTS collections (
      id SERIAL PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ
    )`,
    sql`CREATE TABLE IF NOT EXISTS collection_posts (
      collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      post_slug TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (collection_id, post_slug)
    )`,
    sql`CREATE INDEX IF NOT EXISTS collection_posts_post_slug_idx ON collection_posts (post_slug)`,
    sql`CREATE TABLE IF NOT EXISTS attachments (
      id SERIAL PRIMARY KEY,
      post_slug TEXT NOT NULL,
      filename TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      storage_key TEXT,
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      password_hash TEXT,
      password_salt TEXT,
      guest_visible BOOLEAN NOT NULL DEFAULT FALSE,
      downloads INTEGER NOT NULL DEFAULT 0,
      preview_state TEXT,
      preview_attempts INTEGER NOT NULL DEFAULT 0,
      preview_at TIMESTAMPTZ,
      preview_size INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    sql`ALTER TABLE attachments ADD COLUMN IF NOT EXISTS storage_key TEXT`,
    sql`ALTER TABLE attachments ADD COLUMN IF NOT EXISTS guest_visible BOOLEAN NOT NULL DEFAULT FALSE`,
    sql`ALTER TABLE attachments ADD COLUMN IF NOT EXISTS preview_state TEXT`,
    sql`ALTER TABLE attachments ADD COLUMN IF NOT EXISTS preview_attempts INTEGER NOT NULL DEFAULT 0`,
    sql`ALTER TABLE attachments ADD COLUMN IF NOT EXISTS preview_at TIMESTAMPTZ`,
    sql`ALTER TABLE attachments ADD COLUMN IF NOT EXISTS preview_size INTEGER`,
    sql`CREATE INDEX IF NOT EXISTS attachments_preview_idx ON attachments (preview_state, id)`,
    sql`CREATE INDEX IF NOT EXISTS attachments_post_slug_idx ON attachments (post_slug)`,
    // 文章彩蛋（整页静态 HTML，公开访问仅当 enabled 且文章已发布）
    sql`CREATE TABLE IF NOT EXISTS post_eggs (
      post_slug TEXT PRIMARY KEY,
      html TEXT NOT NULL DEFAULT '',
      render_md BOOLEAN NOT NULL DEFAULT FALSE,
      enabled BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    // 既有库增量迁移：Markdown 渲染模式列（幂等）
    sql`ALTER TABLE post_eggs ADD COLUMN IF NOT EXISTS render_md BOOLEAN NOT NULL DEFAULT FALSE`,
    sql`CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      site_title TEXT,
      site_description TEXT,
      custom_css TEXT,
      admin_emails TEXT,
      token_secret TEXT,
      banned_words TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    sql`ALTER TABLE settings ADD COLUMN IF NOT EXISTS banned_words TEXT`,
    // 网络工具分享模式总开关（幂等增量迁移）
    sql`ALTER TABLE settings ADD COLUMN IF NOT EXISTS net_share_enabled BOOLEAN NOT NULL DEFAULT FALSE`,
    // X 岛匿名版：浏览饼干 + 订阅 ID（官方 feed uuid）+ TG 推送目标 chat_id（后台填写）
    sql`ALTER TABLE settings ADD COLUMN IF NOT EXISTS xdnmb_userhash TEXT`,
    sql`ALTER TABLE settings ADD COLUMN IF NOT EXISTS xdnmb_cookie_name TEXT`,
    sql`ALTER TABLE settings ADD COLUMN IF NOT EXISTS xdnmb_feed_uuid TEXT`,
    sql`ALTER TABLE settings ADD COLUMN IF NOT EXISTS xdnmb_tg_chat TEXT`,
    // 小游戏「什么打败什么」的裁判配置（后台填写；空 key 时降级本地规则）
    sql`ALTER TABLE settings ADD COLUMN IF NOT EXISTS beats_provider TEXT`,
    sql`ALTER TABLE settings ADD COLUMN IF NOT EXISTS beats_base_url TEXT`,
    sql`ALTER TABLE settings ADD COLUMN IF NOT EXISTS beats_model TEXT`,
    sql`ALTER TABLE settings ADD COLUMN IF NOT EXISTS beats_api_key TEXT`,
    sql`ALTER TABLE settings ADD COLUMN IF NOT EXISTS beats_search BOOLEAN NOT NULL DEFAULT FALSE`,
    sql`ALTER TABLE settings ADD COLUMN IF NOT EXISTS beats_search_engines TEXT`,
    // X 岛收藏 / 订阅（串 ID 为全局递增大整数）
    sql`CREATE TABLE IF NOT EXISTS xdnmb_favs (
      id BIGINT PRIMARY KEY,
      fid BIGINT,
      title TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    sql`CREATE TABLE IF NOT EXISTS xdnmb_subs (
      id BIGINT PRIMARY KEY,
      fid BIGINT,
      title TEXT NOT NULL DEFAULT '',
      last_reply_id BIGINT NOT NULL DEFAULT 0,
      last_reply_count INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    // 我的发言：浏览串时按已绑定饼干的 user_hash 被动采集（官方无历史接口）
    sql`CREATE TABLE IF NOT EXISTS xdnmb_my_posts (
      id BIGINT PRIMARY KEY,
      tid BIGINT NOT NULL,
      fid BIGINT,
      is_po BOOLEAN NOT NULL DEFAULT FALSE,
      thread_title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      img TEXT NOT NULL DEFAULT '',
      ext TEXT NOT NULL DEFAULT '',
      now TEXT NOT NULL DEFAULT '',
      user_hash TEXT NOT NULL DEFAULT '',
      seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    sql`CREATE INDEX IF NOT EXISTS xdnmb_my_posts_seen_idx ON xdnmb_my_posts (seen_at DESC)`,
    sql`CREATE INDEX IF NOT EXISTS xdnmb_my_posts_tid_idx ON xdnmb_my_posts (tid)`,
    // X 岛饼干管理：订阅 ID 在官网用户中心可获取最多 5 个饼干；备注用于本地身份管理（参考黎明岛）
    sql`CREATE TABLE IF NOT EXISTS xdnmb_cookies (
      userhash TEXT PRIMARY KEY,
      alias TEXT NOT NULL DEFAULT '',
      cookie_name TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    sql`INSERT INTO settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`,
    // 网络工具分享链接（token/绑定密钥只存 SHA-256 哈希）
    sql`CREATE TABLE IF NOT EXISTS net_share_links (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      bound_hash TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_used_at TIMESTAMPTZ
    )`,
    // 网络工具分享模式（多 IP 绑定）：max_ips 列 + 绑定明细表
    sql`ALTER TABLE net_share_links ADD COLUMN IF NOT EXISTS max_ips INTEGER NOT NULL DEFAULT 10`,
    sql`CREATE TABLE IF NOT EXISTS net_share_bindings (
      id BIGSERIAL PRIMARY KEY,
      link_id TEXT NOT NULL REFERENCES net_share_links(id) ON DELETE CASCADE,
      ip_hash TEXT NOT NULL,
      secret_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    sql`CREATE INDEX IF NOT EXISTS net_share_bindings_link_idx ON net_share_bindings(link_id)`,
    // 用户资料（个签/昵称缓存）
    sql`CREATE TABLE IF NOT EXISTS profiles (
      user_id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      signature TEXT NOT NULL DEFAULT '',
      signature_updated_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    // 管理员警告
    sql`CREATE TABLE IF NOT EXISTS warnings (
      id SERIAL PRIMARY KEY,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      message TEXT NOT NULL,
      issued_by TEXT NOT NULL,
      read_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    sql`CREATE INDEX IF NOT EXISTS warnings_user_id_idx ON warnings (user_id, created_at)`,
    // 用户反馈
    sql`CREATE TABLE IF NOT EXISTS feedback (
      id SERIAL PRIMARY KEY,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      resolved_at TIMESTAMPTZ
    )`,
    sql`CREATE INDEX IF NOT EXISTS feedback_status_idx ON feedback (status, created_at)`,
    // 反馈附件（私有）
    sql`CREATE TABLE IF NOT EXISTS feedback_attachments (
      id SERIAL PRIMARY KEY,
      feedback_id INTEGER,
      filename TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      owner_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    sql`CREATE INDEX IF NOT EXISTS feedback_attachments_fb_idx ON feedback_attachments (feedback_id)`,
    // 身份标签定义
    sql`CREATE TABLE IF NOT EXISTS user_tags (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      color TEXT NOT NULL DEFAULT '#7c3aed',
      effect TEXT NOT NULL DEFAULT 'solid',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    // profiles.tags 字段（若旧表无此列则补建）
    sql`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS tags TEXT NOT NULL DEFAULT ''`,
    // profiles.font_pref 字段（用户字体偏好；'' = 网站默认）
    sql`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS font_pref TEXT NOT NULL DEFAULT ''`,
    // 站点内容块（网站简介 / 友情链接，三语 Markdown，后台编辑）
    sql`CREATE TABLE IF NOT EXISTS site_content (
      key TEXT NOT NULL,
      lang TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (key, lang)
    )`,
    // 自建账户体系（替代 Netlify Identity）
    sql`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      confirmed_at TIMESTAMPTZ,
      confirm_token_hash TEXT,
      confirm_expires TIMESTAMPTZ,
      reset_token_hash TEXT,
      reset_expires TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    // 用户本地状态的跨设备同步（阅读笔记 / CET 错题本）：每个用户每个 key 一行
    sql`CREATE TABLE IF NOT EXISTS user_state (
      user_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, key)
    )`,
    sql`CREATE INDEX IF NOT EXISTS user_state_user_updated_idx ON user_state (user_id, updated_at)`,
]

// 对外导出的幂等建表（懒取客户端再调用）
let _ensured: Promise<void> | null = null
export function ensureSchema(): Promise<void> {
  if (!isDbConfigured()) return Promise.resolve()
  if (_ensured) return _ensured
  const attempt = (async () => {
    const client = useDb()
    await ensureSchemaInternal(client)
  })()
  // 失败不缓存，允许后续请求重试（否则一次失败会永久拒绝）
  attempt.catch(() => { if (_ensured === attempt) _ensured = null })
  _ensured = attempt
  return _ensured
}

// ============================================================
// 加密工具：随机字节、PBKDF2 密码哈希（常量时间比对）、HMAC 令牌
// ============================================================
function toHex(bytes: Uint8Array) {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
}
function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(Math.floor(hex.length / 2))
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}
function fromB64Url(s: string): Uint8Array {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/')
  // 补齐到 4 的倍数；注意 need===0 时绝不能追加任何字符
  // （曾误用 '='.padStart(0)：它仍返回 1 个 '='，拼出非法填充导致 atob 抛错）
  const need = (4 - (pad.length % 4)) % 4
  const p = need ? pad + '='.repeat(need) : pad
  return Uint8Array.from(globalThis.atob(p), (c) => c.charCodeAt(0))
}
function toB64Url(bytes: Uint8Array): string {
  const b = globalThis.btoa(String.fromCharCode(...bytes))
  return b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function randomHex(bytes = 32) {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)))
}

export async function hashPassword(password: string) {
  const salt = randomHex(16)
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const derived = new Uint8Array(
    (await crypto.subtle.deriveBits(
      // Cloudflare Workers 限制 PBKDF2 迭代次数 ≤ 100,000
      { name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100_000, hash: 'SHA-256' },
      keyMaterial,
      256,
    )) as ArrayBuffer,
  )
  return { salt, hash: toHex(derived) }
}

export async function verifyPassword(password: string, salt: string, expectedHash: string) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const derived = new Uint8Array(
    (await crypto.subtle.deriveBits(
      // Cloudflare Workers 限制 PBKDF2 迭代次数 ≤ 100,000
      { name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100_000, hash: 'SHA-256' },
      keyMaterial,
      256,
    )) as ArrayBuffer,
  )
  const got = fromHex(toHex(derived))
  const want = fromHex(expectedHash)
  if (got.length !== want.length) return false
  let diff = 0
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i]
  return diff === 0
}

export async function signToken<T extends Record<string, unknown>>(payload: T, secretHex: string): Promise<string> {
  const header = toB64Url(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))
  const body = toB64Url(new TextEncoder().encode(JSON.stringify(payload)))
  const key = await crypto.subtle.importKey(
    'raw',
    fromHex(secretHex) as Uint8Array<ArrayBuffer>,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${body}`)))
  return `${header}.${body}.${toB64Url(mac)}`
}

export async function verifyToken<T extends Record<string, unknown>>(
  token: string,
  secretHex: string,
): Promise<T | null> {
  try {
    const [header64, body64, sig64] = token.split('.')
    if (!header64 || !body64 || !sig64) return null
    const key = await crypto.subtle.importKey(
      'raw',
      fromHex(secretHex) as Uint8Array<ArrayBuffer>,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    )
    const ok = await crypto.subtle.verify(
      'HMAC',
      key,
      fromB64Url(sig64) as Uint8Array<ArrayBuffer>,
      new TextEncoder().encode(`${header64}.${body64}`),
    )
    if (!ok) return null
    const payload = JSON.parse(new TextDecoder().decode(fromB64Url(body64))) as T & { exp?: number }
    if (typeof payload.exp === 'number' && payload.exp < Date.now()) return null
    return payload
  } catch {
    return null
  }
}

// ============================================================
// 站点设置
// （getSettingsRow 的懒加载 / mock 回退版本在下面的 admin 鉴权段附近定义）
// ============================================================

const DEFAULT_ADMIN_SETTINGS: AdminSettings = {
  siteTitle: DEFAULT_SITE_TITLE,
  siteDescription: DEFAULT_SITE_DESCRIPTION,
  customCss: '',
  adminEmails: '',
  bannedWords: '',
  beatsProvider: 'openai',
  beatsBaseUrl: '',
  beatsModel: '',
  beatsApiKey: '',
  beatsSearch: false,
  beatsSearchEngines: '',
}

async function degradedAdminSettings(): Promise<AdminSettings> {
  const s = await degradedGet<AdminSettings>('settings', DEFAULT_ADMIN_SETTINGS)
  // 旧快照可能没有 beatsSearch：统一归一成布尔值，避免后台开关出现 undefined
  return {
    ...DEFAULT_ADMIN_SETTINGS,
    ...s,
    beatsSearch: Boolean(s.beatsSearch),
    beatsSearchEngines: s.beatsSearchEngines || '',
  }
}

export async function getPublicSettings(): Promise<SiteSettings> {
  if (await isDegradedActive()) {
    const s = await degradedAdminSettings()
    return { siteTitle: s.siteTitle, siteDescription: s.siteDescription, customCss: s.customCss }
  }
  try {
    const row = await getSettingsRow()
    return {
      siteTitle: row.siteTitle || DEFAULT_SITE_TITLE,
      siteDescription: row.siteDescription || DEFAULT_SITE_DESCRIPTION,
      customCss: row.customCss || '',
    }
  } catch (e) {
    if (!degradedConfigured()) throw e
    const s = await degradedAdminSettings()
    return { siteTitle: s.siteTitle, siteDescription: s.siteDescription, customCss: s.customCss }
  }
}

export async function getAdminSettings(): Promise<AdminSettings> {
  if (await isDegradedActive()) return degradedAdminSettings()
  try {
    const row = await getSettingsRow()
    return {
      siteTitle: row.siteTitle || DEFAULT_SITE_TITLE,
      siteDescription: row.siteDescription || DEFAULT_SITE_DESCRIPTION,
      customCss: row.customCss || '',
      adminEmails: row.adminEmails || '',
      bannedWords: row.bannedWords || '',
      beatsProvider: asBeatsProvider(row.beatsProvider),
      beatsBaseUrl: row.beatsBaseUrl || '',
      beatsModel: row.beatsModel || '',
      beatsApiKey: row.beatsApiKey || '',
      beatsSearch: Boolean(row.beatsSearch),
      beatsSearchEngines: row.beatsSearchEngines || '',
    }
  } catch (e) {
    if (!degradedConfigured()) throw e
    return degradedAdminSettings()
  }
}

/** 裁判协议收敛到已知六种，未知值按 OpenAI 兼容处理 */
export function asBeatsProvider(v: string | null | undefined): 'openai' | 'openai-completions' | 'openai-responses' | 'openai-azure' | 'gemini' | 'anthropic' {
  return v === 'gemini' || v === 'anthropic' || v === 'openai-responses' || v === 'openai-completions' || v === 'openai-azure'
    ? v
    : 'openai'
}

/**
 * 小游戏裁判配置（/api/beats 每轮读取）。
 * 走 getSettingsRow 的 10s 短缓存：同一 isolate 内最多每 10s 读一次 Neon，
 * 不额外消耗计算额度；DB 不可用时返回空配置，调用方回落到 env / 本地规则。
 */
export async function getBeatsLlmConfig(): Promise<{
  provider: 'openai' | 'openai-completions' | 'openai-responses' | 'openai-azure' | 'gemini' | 'anthropic'
  baseUrl: string
  model: string
  apiKey: string
  search: boolean
  searchEngines: string
}> {
  try {
    const row = await getSettingsRow()
    return {
      provider: asBeatsProvider(row.beatsProvider),
      baseUrl: row.beatsBaseUrl || '',
      model: row.beatsModel || '',
      apiKey: row.beatsApiKey || '',
      search: Boolean(row.beatsSearch),
      searchEngines: row.beatsSearchEngines || '',
    }
  } catch {
    return { provider: 'openai', baseUrl: '', model: '', apiKey: '', search: false, searchEngines: '' }
  }
}

// ── 小游戏裁判配置（settings 四列；不落判定结果）──────────────────
// 判定结果不进 Neon：游戏流量只读 settings 的 10 秒缓存配置，写路径完全不存在。

export async function saveAdminSettings(input: AdminSettings, actor?: string) {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  const trimmedTitle = input.siteTitle.trim().slice(0, 120)
  const trimmedDesc = input.siteDescription.trim().slice(0, 500)
  const trimmedBanned = input.bannedWords.trim().slice(0, 5000)
  const beatsProvider = asBeatsProvider(input.beatsProvider)
  const beatsBaseUrl = input.beatsBaseUrl.trim().slice(0, 300)
  const beatsModel = input.beatsModel.trim().slice(0, 120)
  const beatsApiKey = input.beatsApiKey.trim().slice(0, 500)
  const beatsSearch = Boolean(input.beatsSearch)
  const beatsSearchEngines = input.beatsSearchEngines.trim().slice(0, 300)
  const next: AdminSettings = {
    siteTitle: trimmedTitle || DEFAULT_SITE_TITLE,
    siteDescription: trimmedDesc || DEFAULT_SITE_DESCRIPTION,
    customCss: input.customCss.slice(0, 100_000),
    adminEmails: input.adminEmails.trim().slice(0, 2000),
    bannedWords: trimmedBanned,
    beatsProvider,
    beatsBaseUrl,
    beatsModel,
    beatsApiKey,
    beatsSearch,
    beatsSearchEngines,
  }
  const saved = await withDegradedWrite(
    async () => {
      await useDb()
        .insert(schema.settings)
        .values({
          id: 1,
          siteTitle: trimmedTitle || null,
          siteDescription: trimmedDesc || null,
          customCss: input.customCss.slice(0, 100_000) || null,
          adminEmails: input.adminEmails.trim().slice(0, 2000) || null,
          bannedWords: trimmedBanned || null,
          beatsProvider,
          beatsBaseUrl: beatsBaseUrl || null,
          beatsModel: beatsModel || null,
          beatsApiKey: beatsApiKey || null,
          beatsSearch,
          beatsSearchEngines: beatsSearchEngines || null,
          updatedAt: sql`NOW()`,
        })
        .onConflictDoUpdate({
          target: schema.settings.id,
          set: {
            siteTitle: trimmedTitle || null,
            siteDescription: trimmedDesc || null,
            customCss: input.customCss.slice(0, 100_000) || null,
            adminEmails: input.adminEmails.trim().slice(0, 2000) || null,
            bannedWords: trimmedBanned || null,
            beatsProvider,
            beatsBaseUrl: beatsBaseUrl || null,
            beatsModel: beatsModel || null,
            beatsApiKey: beatsApiKey || null,
            beatsSearch,
            beatsSearchEngines: beatsSearchEngines || null,
            updatedAt: sql`NOW()`,
          },
        })
      _settingsCache = null
      return next
    },
    async () => {
      await degradedPut('settings', next)
      return next
    },
  )
  // 写穿镜像：Neon 正常时也保留一份最新设置，下一次额度耗尽可直接编辑
  runInBackground(degradedPut('settings', saved))
  return saved
}

export async function getTokenSecret(): Promise<string> {
  try {
    const row = await getSettingsRow()
    if (row.tokenSecret) return row.tokenSecret
    const secret = randomHex(32)
    await useDb()
      .update(schema.settings)
      .set({ tokenSecret: secret, updatedAt: sql`NOW()` })
      .where(eq(schema.settings.id, 1))
    return secret
  } catch (e) {
    // Neon 不可达（如免费计算额度耗尽）：用 KV 兜底快照里的同一份密钥继续校验已有会话
    const fallback = await fallbackTokenSecret()
    if (fallback) return fallback
    throw e
  }
}

// ============================================================
// 管理员鉴权
// ============================================================
function parseEmails(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,;\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
  )
}
export function adminEmailList(): string[] {
  // settings 的读取是异步的；此处只返回 env 部分，settings 部分在 getAdminStatus 中合并
  return parseEmails(getEnv().ADMIN_EMAILS || '')
}

// settings 行短 TTL 缓存：requireAdmin 内部会先经 getTokenSecret → getSettingsRow 查一次 settings，
// 随后又经 tryGetSettingsRowReadonly 再查一次同一行。缓存后同一次请求内不再重复往返。
// settings 行改动极少（站点标题/管理员邮箱），10s TTL 完全可接受。
let _settingsCache: { row: NonNullable<Awaited<ReturnType<typeof getSettingsRowInternalRaw>>>; at: number } | null = null
const SETTINGS_CACHE_TTL = 10_000

async function getSettingsRowInternalRaw(_useCached = true) {
  // 读优先：直接 SELECT，仅当 settings 表不存在(42P01)才建表后重试（readWithSchemaFallback）
  return readWithSchemaFallback(async () => {
    const client = useDb()
    const rows = await client.select().from(schema.settings).where(eq(schema.settings.id, 1)).limit(1)
    if (rows[0]) return rows[0]
    await client.insert(schema.settings).values({ id: 1 }).onConflictDoNothing()
    return (await client.select().from(schema.settings).where(eq(schema.settings.id, 1)).limit(1))[0]
  })
}

async function getSettingsRowInternal(useCached = true) {
  // 缓存命中时直接返回，跳过 ensureSchema + SELECT
  if (_settingsCache && Date.now() - _settingsCache.at < SETTINGS_CACHE_TTL) return _settingsCache.row
  const row = await getSettingsRowInternalRaw(useCached)
  if (row) _settingsCache = { row, at: Date.now() }
  return row
}

// 一个"useCached=false + ignore errors"的只读 settings 行读取：
// 优先返回 DB 中的真实 settings 行；若 DB 不可用返回 null。
// 用于 getAdminStatus / requireAdmin 这类"只要 env adminEmails 也能工作"的场景。
async function tryGetSettingsRowReadonly() {
  // 未配置数据库时直接短路，避免每次请求都走一遍"抛错→捕获"链路
  if (!isDbConfigured()) return null
  // 缓存命中时直接返回
  if (_settingsCache && Date.now() - _settingsCache.at < SETTINGS_CACHE_TTL) return _settingsCache.row
  try {
    return await getSettingsRowInternal(false)
  } catch {
    return null
  }
}

const EMPTY_SETTINGS_ROW = {
  id: 1,
  siteTitle: null as string | null,
  siteDescription: null as string | null,
  customCss: null as string | null,
  adminEmails: null as string | null,
  bannedWords: null as string | null,
  tokenSecret: null as string | null,
  netShareEnabled: false,
  beatsProvider: null as string | null,
  beatsBaseUrl: null as string | null,
  beatsModel: null as string | null,
  beatsApiKey: null as string | null,
  beatsSearch: false,
  beatsSearchEngines: null as string | null,
  updatedAt: new Date(),
}

// settings 行加载器：未配置数据库时退化为全空默认行。
// settings 只是站点标题/描述/CSS 的覆盖项，缺省值完全可用，不应让前台 500。
async function getSettingsRow() {
  try {
    return await getSettingsRowInternal(true)
  } catch (e) {
    if (!isDbConfigured()) return EMPTY_SETTINGS_ROW
    throw e
  }
}

// ============================================================
// 自建认证：HMAC JWT（sg_auth，httpOnly cookie）
// ============================================================

export const AUTH_COOKIE_NAME = 'sg_auth'
const AUTH_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 天
export const AUTH_COOKIE_MAX_AGE = Math.floor(AUTH_TTL_MS / 1000)

type AuthTokenPayload = { sub: string; email: string; exp: number }
export type CurrentUser = { id: string; email: string; name: string }

function readAuthToken(): string | null {
  try {
    return getCookie(AUTH_COOKIE_NAME) ?? null
  } catch {
    // 脱离请求上下文（探测脚本等）调用时没有 h3 event
    return null
  }
}

/** 为已验证用户签发认证 cookie 用的 JWT */
export async function issueAuthToken(userId: string, email: string): Promise<string> {
  const secret = await getTokenSecret()
  return signToken<AuthTokenPayload>(
    { sub: userId, email, exp: Date.now() + AUTH_TTL_MS },
    secret,
  )
}

// 30 秒短缓存：getCurrentUser 在同一请求里可能被多次调用（评论列表/状态/附件等）
const USER_CACHE_TTL = 30_000
const _userCache = new Map<string, { at: number; user: CurrentUser }>()

export function invalidateUserCache(userId?: string) {
  if (userId) _userCache.delete(userId)
  else _userCache.clear()
}

/**
 * 当前登录访客身份（供评论的发表/编辑/删除与附件下载门禁使用）。
 * 读取 sg_auth cookie 中的 HMAC JWT，并以 users 表为准补齐昵称。
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const token = readAuthToken()
  if (!token || !isDbConfigured()) return null
  let payload: AuthTokenPayload | null = null
  try {
    const secret = await getTokenSecret()
    payload = await verifyToken<AuthTokenPayload>(token, secret)
  } catch {
    return null
  }
  if (!payload?.sub || !payload.email) return null
  const hit = _userCache.get(payload.sub)
  if (hit && Date.now() - hit.at < USER_CACHE_TTL) return hit.user
  try {
    const [row] = await useDb()
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, payload.sub))
      .limit(1)
    if (!row || !row.confirmedAt) return null
    const user: CurrentUser = {
      id: row.id,
      email: row.email,
      name: row.displayName || row.email.split('@')[0]!,
    }
    if (_userCache.size > 1000) _userCache.clear()
    _userCache.set(row.id, { at: Date.now(), user })
    return user
  } catch {
    // Neon 不可达：KV 快照里只镜像管理员，因此额度耗尽期间仅管理员会话继续有效
    const fb = await fallbackUserById(payload.sub)
    if (!fb || !fb.confirmedAt) return null
    const user: CurrentUser = {
      id: fb.id,
      email: fb.email,
      name: fb.displayName || fb.email.split('@')[0]!,
    }
    if (_userCache.size > 1000) _userCache.clear()
    _userCache.set(fb.id, { at: Date.now(), user })
    return user
  }
}

function adminEmailsAll(settingsRow: { adminEmails: string | null } | null): Set<string> {
  return new Set([
    ...parseEmails(getEnv().ADMIN_EMAILS || ''),
    ...(settingsRow ? parseEmails(settingsRow.adminEmails || '') : []),
  ])
}

export async function getAdminStatus(): Promise<AdminStatus> {
  const settingsRow = await tryGetSettingsRowReadonly()
  const all = adminEmailsAll(settingsRow)
  const me = await getCurrentUser()
  const email = me?.email ?? null
  return {
    authed: !!me,
    email,
    isAdmin: !!me && all.has(me.email.toLowerCase()),
    adminConfigured: all.size > 0,
  }
}

// =================================================================
// 用户本地状态跨设备同步（阅读笔记 / CET 错题本）
// 客户端本地优先：本地写入立即生效并更新本地时间戳，随后按 updatedAt 合并上云。
// 服务端 last-write-wins：只有更新时间不早于现有行时才覆盖，旧设备不会回滚新内容。
// =================================================================

export type UserStateRow = { key: string; value: string; updatedAt: string }

export async function listUserState(
  userId: string,
  keys?: string[],
  sinceMs?: number,
): Promise<UserStateRow[]> {
  if (!isDbConfigured()) return []
  return readWithSchemaFallback(async () => {
    const keyFilter = keys && keys.length > 0
      ? sql`AND key IN (${sql.join(keys.map((k) => sql`${k}`), sql`, `)})`
      : sql``
    const sinceFilter = sinceMs && sinceMs > 0
      ? sql`AND updated_at > to_timestamp(${sinceMs / 1000})`
      : sql``
    const res = await useDb().execute(sql`
      SELECT key, value, updated_at
      FROM user_state
      WHERE user_id = ${userId}
      ${keyFilter} ${sinceFilter}
      ORDER BY updated_at DESC
    `)
    const rows = (res as unknown as {
      rows?: Array<{ key: string; value: string; updated_at: string | Date }>
    }).rows || []
    return rows.map((row) => ({
      key: row.key,
      value: row.value,
      updatedAt: new Date(row.updated_at).toISOString(),
    }))
  })
}

export async function upsertUserState(
  userId: string,
  items: Array<{ key: string; value: string; updatedAt?: number }>,
): Promise<UserStateRow[]> {
  if (!isDbConfigured()) throw new Error('数据库未配置，暂时无法同步。')
  if (items.length === 0) return []
  await ensureSchema()
  const now = Date.now()
  const values = sql.join(
    items.map((item) => {
      // 设备时钟可能偏快；钳制到当前时间，避免未来时间戳永久压住其它设备。
      const ts = Math.min(Math.max(0, item.updatedAt || now), now)
      return sql`(${userId}, ${item.key}, ${item.value}, to_timestamp(${ts / 1000}))`
    }),
    sql`, `,
  )
  await useDb().execute(sql`
    INSERT INTO user_state (user_id, key, value, updated_at)
    VALUES ${values}
    ON CONFLICT (user_id, key) DO UPDATE SET
      value = EXCLUDED.value,
      updated_at = EXCLUDED.updated_at
    WHERE user_state.updated_at <= EXCLUDED.updated_at
  `)
  return listUserState(userId, items.map((item) => item.key))
}

export async function requireAdmin() {
  const me = await getCurrentUser()
  if (!me?.email) throw new Error('请先登录。')
  await requireAdminEmail(me.email, `当前邮箱 ${me.email} 不在管理员名单内。`)
  return { id: me.id, email: me.email, name: me.name }
}

/**
 * 按邮箱校验管理员身份（不走 cookie）。
 * 供 /api/bot 这类「已由 Bearer 令牌认证、没有浏览器会话」的调用方使用：
 * 令牌证明「是可信的服务」，邮箱仍必须落在 ADMIN_EMAILS 内，两道关缺一不可。
 */
export async function requireAdminEmail(email: string, message?: string) {
  const all = adminEmailsAll(await tryGetSettingsRowReadonly())
  if (!all.has(email.toLowerCase())) {
    throw new Error(message || `邮箱 ${email} 不在管理员名单内。`)
  }
}

// ============================================================
// 认证兜底（Neon 计算额度耗尽 / 不可达时，管理员仍可登录）
// ============================================================
// 认证兜底快照（管理员账户 + JWT 密钥 → KV）
// ============================================================
// 用 SG_CACHE（KV）而不是独立数据库：
// - 只镜像「已确认的管理员」账户，不复制全站用户；
// - 每次同步只写 1 个键（约 24 次/天，远低于 KV 1000 次/天写配额）；
// - 读取只在 Neon 不可达时发生（登录 / 会话校验回退）；
// - 密码哈希与盐按原样存储，校验逻辑不变（PBKDF2）。

type FallbackUser = {
  id: string
  email: string
  passwordHash: string
  passwordSalt: string
  displayName: string
  confirmedAt: string | null
}

type AuthFallbackSnapshot = {
  updatedAt: string
  tokenSecret: string | null
  users: FallbackUser[]
}

const AUTH_FALLBACK_KEY = 'auth:fallback:v1'
const AUTH_FALLBACK_TTL = 90 * 24 * 60 * 60 // 90 天；cron 每小时刷新

function authFallbackKv() {
  return getEnv().SG_CACHE
}

async function readAuthFallback(): Promise<AuthFallbackSnapshot | null> {
  try {
    // force=true：熔断时也尝试一次，否则 Neon 故障时读不到兜底快照
    const raw = await safeKvGet(authFallbackKv(), AUTH_FALLBACK_KEY, true)
    if (!raw) return null
    const snap = JSON.parse(raw) as AuthFallbackSnapshot
    if (!snap || !Array.isArray(snap.users)) return null
    return snap
  } catch {
    return null
  }
}

async function fallbackTokenSecret(): Promise<string | null> {
  return (await readAuthFallback())?.tokenSecret ?? null
}

async function fallbackUserById(id: string): Promise<FallbackUser | null> {
  const snap = await readAuthFallback()
  return snap?.users.find((u) => u.id === id) ?? null
}

async function fallbackUserByEmail(email: string): Promise<FallbackUser | null> {
  const target = email.toLowerCase()
  const snap = await readAuthFallback()
  return snap?.users.find((u) => u.email.toLowerCase() === target) ?? null
}

/**
 * 把管理员账户与 JWT 密钥镜像到 KV。Neon 不可用时本函数会失败并返回 ok:false。
 * 管理员名单来自 env.ADMIN_EMAILS + settings.adminEmails，与 requireAdmin 判定一致。
 */
export async function syncAuthFallback(): Promise<{ ok: boolean; users?: number; error?: string }> {
  if (!isDbConfigured()) return { ok: false, error: '未配置 Neon' }
  const kv = authFallbackKv()
  if (!kv) return { ok: false, error: '未配置 KV（SG_CACHE）' }
  try {
    const settingsRow = await tryGetSettingsRowReadonly()
    const admins = adminEmailsAll(settingsRow)
    // 名单为空时不清空快照：可能是 settings 读失败或确实没配管理员，保留旧快照更安全
    if (admins.size === 0) return { ok: false, error: '管理员名单为空，跳过同步' }

    const rows = await useDb()
      .select()
      .from(schema.users)
      .where(inArray(schema.users.email, Array.from(admins)))
    const users: FallbackUser[] = rows
      .filter((r) => r.confirmedAt != null && admins.has(r.email.toLowerCase()))
      .map((r) => ({
        id: r.id,
        email: r.email.toLowerCase(),
        passwordHash: r.passwordHash,
        passwordSalt: r.passwordSalt,
        displayName: r.displayName || '',
        confirmedAt: r.confirmedAt ? r.confirmedAt.toISOString() : null,
      }))
    // 查不到任何已确认管理员时保留旧快照，避免一次异常查询把兜底写空
    if (users.length === 0) return { ok: false, error: '未找到已确认的管理员，保留旧快照' }

    const previous = await readAuthFallback()
    const secret = settingsRow?.tokenSecret || previous?.tokenSecret || null
    const snapshot: AuthFallbackSnapshot = { updatedAt: new Date().toISOString(), tokenSecret: secret, users }
    const written = await safeKvPut(kv, AUTH_FALLBACK_KEY, JSON.stringify(snapshot), AUTH_FALLBACK_TTL)
    return written ? { ok: true, users: users.length } : { ok: false, error: 'KV 写入失败' }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '同步失败' }
  }
}

/** 仅当该邮箱是管理员时同步，避免普通用户登录触发全量快照 */
export async function syncAuthFallbackIfAdmin(email: string): Promise<void> {
  try {
    const all = adminEmailsAll(await tryGetSettingsRowReadonly())
    if (!all.has(email.toLowerCase())) return
    await syncAuthFallback()
  } catch {
    /* 同步失败不影响登录 */
  }
}

/**
 * 兜底登录：Neon 不可达时按 KV 快照校验管理员密码。
 * 返回 null 表示快照里没有该账户（非管理员或从未同步）。
 */
export async function verifyFallbackLogin(
  email: string,
  password: string,
): Promise<CurrentUser | { error: 'bad-password' } | null> {
  const row = await fallbackUserByEmail(email)
  if (!row) return null
  if (!row.confirmedAt) return null
  const ok = await verifyPassword(password, row.passwordSalt, row.passwordHash)
  if (!ok) return { error: 'bad-password' }
  return { id: row.id, email: row.email, name: row.displayName || row.email.split('@')[0]! }
}

/** 当前是否具备兜底能力（供后台状态展示） */
export function authFallbackAvailable(): boolean {
  return authFallbackKv() != null
}

// ============================================================
// 文章（静态 + DB 合并）
// ============================================================
export function readingTime(content: string): number {
  const clean = content.replace(/[#*`>$\[\]()_-]/g, '')
  return Math.max(2, Math.ceil(clean.length / 500))
}

/** 空署名回落到站点默认作者（静态与 DB 文章共用） */
function resolveAuthor(v?: string | null): string {
  return (v || '').trim().slice(0, 60) || DEFAULT_POST_AUTHOR
}
/** 存入 DB 时保留空值（NULL），由展示层回落 */
function storedAuthor(v?: string | null): string | null {
  return (v || '').trim().slice(0, 60) || null
}

function mapStaticPost(p: {
  slug: string
  title: string
  summary: string
  categories: string[]
  date: string
  content: string
  readingTime?: number
  download?: boolean
  author?: string
  series?: string
  seriesOrder?: number
}): PostData {
  return {
    id: null,
    slug: p.slug,
    title: p.title,
    summary: p.summary,
    content: p.content,
    categories: [...p.categories],
    date: p.date,
    readingTime: p.readingTime || readingTime(p.content),
    status: 'published',
    source: 'static',
    updatedAt: null,
    language: 'zh',
    translationKey: null,
    downloadable: p.download === true,
    author: resolveAuthor(p.author),
    series: (p.series || '').trim() || null,
    seriesOrder: Number(p.seriesOrder) || 0,
    links: extractPostSlugs(p.content),
  }
}

type DbPostRow = {
  id: number
  slug: string
  title: string
  summary: string
  content?: string
  categories: string[]
  status: string
  date: string
  language: string | null
  translationKey: string | null
  downloadable?: boolean | null
  author?: string | null
  series?: string | null
  seriesOrder?: number | null
  createdAt: Date | string
  updatedAt: Date | string | null
}
function mapDbPost(row: DbPostRow): PostData {
  const content = row.content || ''
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    content,
    categories: [...row.categories],
    date: row.date,
    readingTime: readingTime(content),
    status: (row.status === 'draft' ? 'draft' : 'published') as PostStatus,
    source: 'db',
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
    language: isPostLanguage(row.language) ? row.language : 'zh',
    translationKey: row.translationKey || null,
    downloadable: row.downloadable === true,
    author: resolveAuthor(row.author),
    series: (row.series || '').trim() || null,
    seriesOrder: Number(row.seriesOrder) || 0,
  }
}

export async function listDbPosts(includeDrafts = true, includeContent = false, timeoutMs = 12_000): Promise<PostData[]> {
  // 本地无 DB：仅静态文章（listPublishedPosts 会自动合并 allPosts）
  if (!isDbConfigured()) return []
  // 读优先：直接 SELECT，表不存在才建表重试（稳态零 DDL）
  // withDbRetry：CF→Neon 长尾挂起/偶发失败时主动超时并重试（仪表盘核心查询）
  // 列表查询默认不取 content 大字段：首页卡片只用 summary + readingTime，
  // 减少 CF→Neon 传输量（content 可能很大，是列表查询慢的主因之一）。
  // 搜索面板需要全文搜索时传 includeContent=true。
  const baseCols = {
    id: schema.posts.id,
    slug: schema.posts.slug,
    title: schema.posts.title,
    summary: schema.posts.summary,
    ...(includeContent ? { content: schema.posts.content } : {}),
    categories: schema.posts.categories,
    status: schema.posts.status,
    date: schema.posts.date,
    language: schema.posts.language,
    translationKey: schema.posts.translationKey,
    downloadable: schema.posts.downloadable,
    author: schema.posts.author,
    series: schema.posts.series,
    seriesOrder: schema.posts.seriesOrder,
    createdAt: schema.posts.createdAt,
    updatedAt: schema.posts.updatedAt,
  }
  const fromDegraded = async (): Promise<PostData[]> => {
    const all = await degradedGet<PostData[]>('posts', [])
    const list = includeDrafts ? all : all.filter((p) => p.status === 'published')
    return includeContent ? list : list.map((p) => ({ ...p, content: '' }))
  }
  return withDegradedRead(
    () =>
      readWithSchemaFallback(() =>
        withDbRetry(
          () =>
            (includeDrafts
              ? useDb().select(baseCols).from(schema.posts).orderBy(desc(schema.posts.date), desc(schema.posts.id))
              : useDb()
                  .select(baseCols)
                  .from(schema.posts)
                  .where(eq(schema.posts.status, 'published'))
                  .orderBy(desc(schema.posts.date), desc(schema.posts.id)))
              .then((rows) => rows.map(mapDbPost)),
          // 公开 SSR / cron 用短超时且不重试；只有客户端补拉（≥20s）才允许一次重试
          { timeoutMs, retries: timeoutMs >= 20_000 ? 1 : 0 },
        )),
    fromDegraded,
  )
}

// 已发布列表缓存：悬停预取（翻译组 siblings 会调 publishedPostsFn）
// 可能在首页卡片上连续触发，避免每次都打 Neon 全表。发布/改稿/删除时主动失效。
// 省 KV 额度：内存与 KV 使用不同 TTL——
//   内存 5 分钟（同 isolate 零成本）；KV 2 小时（cron 每小时刷新一次，
//   key 持续存活，留 1 小时冗余覆盖 cron 偶发失败/延迟）。文章变更走主动失效，不受 TTL 影响。
const PUBLISHED_MEM_TTL = 300_000 // 进程内存：5 分钟
const PUBLISHED_KV_TTL = 7_200_000 // KV：2 小时（cron 每小时刷新）
// 降级结果的缓存 TTL 更短：SSR 降级后客户端补拉通常在几秒内发起，
// 若仍命中降级缓存，用户会持续看不到 DB 文章。3s 后强制重查 Neon。
const PUBLISHED_DEGRADED_TTL = 3_000
// 断库快照：DB 刷新成功时另存一份长 TTL 副本，Neon 不可达时用它继续渲染，
// 避免「DB 只存于动态文章」在缓存过期后整批消失（2026-11 Neon 额度耗尽事故）。
const PUBLISHED_STALE_KEY = 'posts:published:stale'
const PUBLISHED_STALE_TTL_SECONDS = 30 * 24 * 60 * 60
let publishedCache: { at: number; data: PostData[]; dbOk: boolean; ttl: number } | null = null

// 站内搜索索引：静态文章由构建期生成，DB 动态文章的全文由 cron 写入 KV。
// 搜索面板只读这份索引，不再在每次搜索时绕过缓存查 Neon。
const SEARCH_INDEX_KEY = 'search:index:v1'
const SEARCH_INDEX_TTL_MS = 6 * 60 * 60 * 1000
const SEARCH_INDEX_KV_TTL_SECONDS = 7 * 24 * 60 * 60
const SEARCH_INDEX_MAX_CONTENT = 30_000
let searchIndexInflight: Promise<PostData[]> | null = null
// 列表 SWR 的后台刷新去重：避免过期瞬间多个请求同时打 Neon
let publishedRefreshInflight: Promise<unknown> | null = null
// ── HTML 缓存键口径（必须与 worker.ts 一致）──
// worker 的 KV 键是 `html:v=<BUILD_ID>:<pathname>`，边缘键是 `<origin><pathname>?__v=<BUILD_ID>`。
// 这里若继续清 `html:/posts/xxx` 这种不带版本的旧键，删除会「静默无效」：
// 改稿/下架后页面仍拿旧 HTML 直到 TTL 到期（最长 1 小时）。
declare const __BUILD_ID__: string | undefined
const HTML_CACHE_VERSION = `v=${typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev'}`

const htmlKvKey = (pathname: string) => `html:${HTML_CACHE_VERSION}:${pathname}`
const edgeHtmlUrl = (origin: string, pathname: string) =>
  `${origin}${pathname}?__v=${typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev'}`

/**
 * 文章写入/删除后主动失效全部相关缓存。
 * @param slug       变更文章的 slug（清单篇页 + 单篇缓存）
 * @param categories 变更后的分类名列表（清对应分类页；不传则无法精确清分类页）
 *
 * 覆盖：进程内存（本 isolate）→ KV（跨 colo，html:* / posts:published / post:*）
 *      → caches.default（当前 colo 的边缘 HTML）。其它 colo 的边缘副本只能等
 *      s-maxage（10 分钟）自然过期；朋友代理账号的 CDN 缓存同理。
 */
export function invalidatePublishedCache(slug?: string, categories?: string[]) {
  publishedCache = null
  singlePostCache.clear()
  categoryStatsCache = null
  const kv = getEnv().SG_CACHE
  void safeKvDelete(kv, CATEGORY_STATS_KEY)
  // KV 删除经熔断器：写额度用尽时静默跳过，旧键按 TTL 自然过期，不影响发文
  void safeKvDelete(kv, 'posts:published')
  void safeKvDelete(kv, PUBLISHED_STALE_KEY)
  void safeKvDelete(kv, SEARCH_INDEX_KEY)
  // 发文/删文后后台重建搜索索引，避免下一次打开搜索面板等一次全量查询
  runInBackground(refreshSearchIndex(true).then(() => undefined).catch(() => undefined))
  void safeKvDelete(kv, htmlKvKey('/'))
  void safeKvDelete(kv, htmlKvKey('/archive'))
  const paths = ['/', '/archive']
  if (slug) {
    void safeKvDelete(kv, htmlKvKey(`/posts/${slug}`))
    void safeKvDelete(kv, `post:${slug}`)
    void safeKvDelete(kv, `post:stale:${slug}`)
    paths.push(`/posts/${slug}`)
  }
  for (const name of categories ?? []) {
    const enc = encodeURIComponent(name)
    void safeKvDelete(kv, htmlKvKey(`/category/${enc}`))
    paths.push(`/category/${enc}`)
  }
  // 当前 colo 边缘 HTML（键与 worker.ts edgeCacheUrl 同口径：origin + pathname + ?__v=）
  const origin = getWorkerOrigin()
  if (origin) {
    for (const p of paths) void edgeCacheDelete(edgeHtmlUrl(origin, p))
  }
}

/**
 * 分类增删改后失效含侧边栏分类树 / 分类页标题的边缘 HTML。
 * 分类变更不影响已发布文章清单，故只清 html:*（首页、归档、相关分类页），
 * 不动 posts:published / post:* 数据缓存（省一次 Neon 全表回源）。
 * 硬加载若命中构建期静态快照（HIT-ASSET），由 __root 客户端分类补拉兜底。
 * @param names 受影响的分类权威名（新建/改译名/删除传当前名；改名传 [旧名, 新名]）
 */
export function invalidateCategoryHtml(names: string[] = []): void {
  categoryStatsCache = null
  const kv = getEnv().SG_CACHE
  void safeKvDelete(kv, CATEGORY_STATS_KEY)
  void safeKvDelete(kv, htmlKvKey('/'))
  void safeKvDelete(kv, htmlKvKey('/archive'))
  // 分类名会出现在搜索索引结果里，改名/删除后同步失效
  void safeKvDelete(kv, SEARCH_INDEX_KEY)
  const paths = ['/', '/archive']
  for (const raw of names) {
    const name = (raw ?? '').trim()
    if (!name) continue
    const enc = encodeURIComponent(name)
    void safeKvDelete(kv, htmlKvKey(`/category/${enc}`))
    paths.push(`/category/${enc}`)
  }
  const origin = getWorkerOrigin()
  if (origin) {
    for (const p of paths) void edgeCacheDelete(edgeHtmlUrl(origin, p))
  }
}

// 单篇文章内存缓存（同 isolate 5 分钟，零 KV 成本；容量 40 防止长文 content 撑大内存）；
// HTML 边缘缓存命中时根本不会走到这里，这里只兜 SSR 场景（冷 colo/HTML KV 也 miss）。
const SINGLE_POST_MEM_TTL = 300_000
const singlePostCache = new TtlCache<PostData>(40)

/**
 * 已发布文章列表（DB + 静态合并）。
 *
 * 三级缓存策略（应对 CF→Neon 高延迟 8~15s）：
 *   1. 进程内存缓存（15~60s）：同一 Worker 实例内零延迟
 *   2. Cloudflare KV（60s）：跨 colo 共享，读延迟 <50ms，绕过 Neon
 *   3. Neon DB：miss 时查询并回填 KV + 内存
 *
 * @param timeoutMs DB 部分的硬超时；客户端补拉可传更长预算（20~30s），
 *                  SSR 保持 12s 在快速降级与容忍 Neon 抖动间取平衡。
 * @returns dbOk=false 表示 DB 部分超时/失败，data 仅含静态文章（降级结果）。
 */
export async function listPublishedPostsDetailed(timeoutMs = 5_000, includeContent = false, forceRefresh = false): Promise<{ posts: PostData[]; dbOk: boolean }> {
  const kv = getEnv().SG_CACHE
  const kvKey = 'posts:published'
  // 1. 进程内存缓存（forceRefresh 时跳过，强制查 DB 并刷新 KV）
  if (!forceRefresh && publishedCache && Date.now() - publishedCache.at < publishedCache.ttl) {
    // 内存缓存始终不含 content；若请求需要 content，跳过缓存查 DB
    if (!includeContent) {
      return { posts: publishedCache.data, dbOk: publishedCache.dbOk }
    }
  }

  // 2. Cloudflare KV 缓存（跨 colo 共享，绕过 CF→Neon 高延迟链路）
  // KV 中只存不含 content 的版本；需要 content 时跳过 KV 直接查 DB
  // forceRefresh 时跳过 KV 读取，强制查 DB 刷新
  // safeKvGet 带熔断器：KV 日限额用尽时直接返回 null，无感降级到 DB
  if (!includeContent && !forceRefresh) {
    const cached = await safeKvGet(kv, kvKey)
    if (cached) {
      try {
        const parsed = JSON.parse(cached) as { posts: PostData[]; dbOk: boolean; at: number }
        if (parsed.dbOk) {
          // SWR：过期也先返回旧列表，后台刷新，避免冷 colo 每 2 小时重新等 Neon
          publishedCache = { at: Date.now(), data: parsed.posts, dbOk: true, ttl: PUBLISHED_MEM_TTL }
          if (Date.now() - parsed.at >= PUBLISHED_KV_TTL) schedulePublishedRefresh()
          return { posts: parsed.posts, dbOk: true }
        }
      } catch { /* 缓存内容损坏则忽略，降级 DB 查询 */ }
    }
    // KV 已过期被回收时，长 TTL 断库快照仍可直接首屏，后台再刷新
    const stale = await safeKvGet(kv, PUBLISHED_STALE_KEY)
    if (stale) {
      try {
        const parsed = JSON.parse(stale) as { posts?: PostData[] }
        const posts = Array.isArray(parsed.posts) ? parsed.posts : []
        if (posts.length > 0) {
          publishedCache = { at: Date.now(), data: posts, dbOk: true, ttl: PUBLISHED_MEM_TTL }
          schedulePublishedRefresh()
          return { posts, dbOk: true }
        }
      } catch { /* 快照损坏则继续查 DB */ }
    }
  }

  // 3. Neon DB 查询（由 withDbRetry 控制超时 + 重试，不再套外层 withDbTimeout）
  const dbPosts = await listDbPosts(false, includeContent, timeoutMs)
    .then((rows) => ({ rows, ok: true as const }))
    .catch(() => ({ rows: [] as PostData[], ok: false as const }))

  // 3b. DB 失败时优先用断库快照（含动态文章），而不是只返回静态文章
  if (!dbPosts.ok && !includeContent) {
    const stale = await safeKvGet(kv, PUBLISHED_STALE_KEY, true)
    if (stale) {
      try {
        const parsed = JSON.parse(stale) as { posts?: PostData[] }
        const posts = Array.isArray(parsed?.posts) ? parsed.posts : []
        if (posts.length > 0) {
          publishedCache = { at: Date.now(), data: posts, dbOk: false, ttl: PUBLISHED_DEGRADED_TTL }
          return { posts, dbOk: false }
        }
      } catch { /* 快照损坏则退回静态文章 */ }
    }
  }

  const seen = new Set(dbPosts.rows.map((p) => p.slug))
  const merged = [
    ...dbPosts.rows,
    ...allPosts.filter((p) => !seen.has(p.slug)).map(mapStaticPost),
  ]
  merged.sort((a, b) => b.date.localeCompare(a.date))
  const ttl = dbPosts.ok ? PUBLISHED_MEM_TTL : PUBLISHED_DEGRADED_TTL
  publishedCache = { at: Date.now(), data: merged, dbOk: dbPosts.ok, ttl }

  // 成功结果回填 KV（仅不含 content 的版本，跨 colo 共享）
  // 正常情况下该分支几乎只由 cron（每小时）走到：用户请求在第 2 步即命中 KV。
  // safeKvPut 带熔断器 + 限额错误识别，写额度用尽时静默跳过，不影响响应。
  if (dbPosts.ok && !includeContent) {
    const payload = JSON.stringify({ posts: merged, dbOk: true, at: Date.now() })
    await safeKvPut(kv, kvKey, payload, Math.ceil(PUBLISHED_KV_TTL / 1000))
    // 长 TTL 快照：断库期间继续供前台渲染（30 天，每小时覆盖写一次）
    await safeKvPut(kv, PUBLISHED_STALE_KEY, payload, PUBLISHED_STALE_TTL_SECONDS)
  }

  return { posts: merged, dbOk: dbPosts.ok }
}

/** 列表过期后的后台刷新（同 isolate 去重，结果写回内存/KV） */
function schedulePublishedRefresh(): void {
  if (publishedRefreshInflight) return
  const task = listPublishedPostsDetailed(8_000, false, true)
    .catch(() => undefined)
    .finally(() => { publishedRefreshInflight = null })
  publishedRefreshInflight = task
  runInBackground(task)
}

/**
 * 搜索索引：静态文章由构建期生成，DB 动态文章在这里汇总后写 KV。
 * 搜索面板只读 KV/静态索引，避免每次搜索绕过缓存查 Neon。
 */
export async function refreshSearchIndex(force = false, timeoutMs = 10_000): Promise<PostData[]> {
  if (!isDbConfigured()) return allPosts.map(mapStaticPost)
  if (!force && searchIndexInflight) return searchIndexInflight
  const task = (async () => {
    const kv = getEnv().SG_CACHE
    if (!force) {
      const raw = await safeKvGet(kv, SEARCH_INDEX_KEY)
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { at?: number; items?: PostData[] }
          if (Array.isArray(parsed.items) && Date.now() - (parsed.at || 0) < SEARCH_INDEX_TTL_MS) return parsed.items
        } catch { /* 损坏则重建 */ }
      }
    }
    const { posts, dbOk } = await listPublishedPostsDetailed(timeoutMs, true, true).catch(() => ({
      posts: allPosts.map(mapStaticPost),
      dbOk: false,
    }))
    const items = posts.map((p) => ({
      ...p,
      content: (p.content || '').slice(0, SEARCH_INDEX_MAX_CONTENT),
      links: extractPostSlugs(p.content || ''),
    }))
    // DB 降级时不要把上一份完好索引覆盖成"仅静态"
    if (!dbOk) {
      const prev = await safeKvGet(kv, SEARCH_INDEX_KEY, true)
      if (prev) {
        try {
          const parsed = JSON.parse(prev) as { items?: PostData[] }
          if (Array.isArray(parsed.items) && parsed.items.length > 0) return parsed.items
        } catch { /* ignore */ }
      }
    }
    await safeKvPut(kv, SEARCH_INDEX_KEY, JSON.stringify({ at: Date.now(), items }), SEARCH_INDEX_KV_TTL_SECONDS)
    return items
  })()
  searchIndexInflight = task.finally(() => { searchIndexInflight = null })
  return searchIndexInflight
}

let searchIndexReadCache: { at: number; items: PostData[] } | null = null

/**
 * 只读搜索索引（不触发 DB 全量查询），供文章页“引用/被引用”使用。
 * - 优先 KV 中的最新索引（含 DB 动态文章与已解析的 links）；
 * - 未命中时退回构建期静态文章（content 为原始 Markdown，可现算 links）。
 * 缺失索引不能让正文失败，因此这里永远返回一个可用数组。
 */
export async function readSearchIndexItems(): Promise<PostData[]> {
  if (searchIndexReadCache && Date.now() - searchIndexReadCache.at < 60_000) {
    return searchIndexReadCache.items
  }
  const kv = getEnv().SG_CACHE
  const raw = await safeKvGet(kv, SEARCH_INDEX_KEY, true)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { items?: PostData[] }
      if (Array.isArray(parsed.items) && parsed.items.length > 0) {
        const items = parsed.items.map((p) => (
          p.links ? p : { ...p, links: extractPostSlugs(p.content || '') }
        ))
        searchIndexReadCache = { at: Date.now(), items }
        return items
      }
    } catch { /* 损坏则退回静态兜底 */ }
  }
  const items = allPosts.map(mapStaticPost)
  searchIndexReadCache = { at: Date.now(), items }
  return items
}

export async function listPublishedPosts(): Promise<PostData[]> {
  return (await listPublishedPostsDetailed()).posts
}

/**
 * 仅构建期静态文章（去掉正文），供合集页即时合并。
 * 静态文章随 Worker 一起部署，但 posts:published 的 KV 缓存可能还没过期；
 * 合集页吃这份当前数据，能避免“刚给静态文章填了 series 却看不到”的困惑。
 */
export function listStaticPosts(): PostData[] {
  return allPosts.map((post) => ({ ...mapStaticPost(post), content: '' }))
}

// ──────────────── 显式合集（/series） ────────────────
const COLLECTIONS_KV_KEY = 'collections:public:v1'
let collectionsKvCache: { at: number; data: PublicCollection[] } | null = null

export type PublicCollection = {
  id: number
  slug: string
  name: string
  description: string | null
  /** 已按 position 排好序的文章 slug */
  postSlugs: string[]
}

export type CollectionPostRef = {
  slug: string
  title: string
  summary: string
  categories: string[]
  date: string
  status: PostStatus
  source: 'db' | 'static'
}

export type AdminCollection = PublicCollection & {
  posts: CollectionPostRef[]
}

async function queryCollections(): Promise<PublicCollection[]> {
  const db = useDb()
  const rows = await db
    .select({
      id: schema.collections.id,
      slug: schema.collections.slug,
      name: schema.collections.name,
      description: schema.collections.description,
    })
    .from(schema.collections)
    .orderBy(asc(schema.collections.name))
  if (rows.length === 0) return []
  const links = await db
    .select({
      collectionId: schema.collectionPosts.collectionId,
      postSlug: schema.collectionPosts.postSlug,
    })
    .from(schema.collectionPosts)
    .orderBy(asc(schema.collectionPosts.position), asc(schema.collectionPosts.postSlug))
  const byCollection = new Map<number, string[]>()
  for (const link of links) {
    const list = byCollection.get(link.collectionId)
    if (list) list.push(link.postSlug)
    else byCollection.set(link.collectionId, [link.postSlug])
  }
  return rows.map((row) => ({
    ...row,
    description: row.description || null,
    postSlugs: byCollection.get(row.id) || [],
  }))
}

/** 公开合集：KV 缓存 → Neon；无 DB/KV 时返回空数组，不阻塞页面 */
export async function readPublicCollections(): Promise<PublicCollection[]> {
  if (collectionsKvCache && Date.now() - collectionsKvCache.at < 60_000) {
    return collectionsKvCache.data
  }
  const kv = getEnv().SG_CACHE
  const raw = await safeKvGet(kv, COLLECTIONS_KV_KEY, true)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as PublicCollection[]
      if (Array.isArray(parsed)) {
        collectionsKvCache = { at: Date.now(), data: parsed }
        return parsed
      }
    } catch { /* 损坏则回源 */ }
  }
  try {
    await ensureSchema()
    const data = await queryCollections()
    collectionsKvCache = { at: Date.now(), data }
    await safeKvPut(kv, COLLECTIONS_KV_KEY, JSON.stringify(data), 3600)
    return data
  } catch {
    return []
  }
}

function invalidateCollections(): void {
  collectionsKvCache = null
  void safeKvDelete(getEnv().SG_CACHE, COLLECTIONS_KV_KEY)
}

async function uniqueCollectionSlug(name: string): Promise<string> {
  const base = slugify(name) || 'collection'
  const db = useDb()
  const rows = await db.select({ slug: schema.collections.slug }).from(schema.collections)
  const used = new Set(rows.map((row) => row.slug))
  if (!used.has(base)) return base
  let index = 2
  while (used.has(`${base}-${index}`)) index += 1
  return `${base}-${index}`
}

export async function listAdminCollections(): Promise<{
  collections: AdminCollection[]
  posts: CollectionPostRef[]
}> {
  await ensureSchema()
  const collections = await queryCollections()
  const published = await listPublishedPostsDetailed()
  const toRef = (post: PostData): CollectionPostRef => ({
    slug: post.slug,
    title: post.title,
    summary: post.summary,
    categories: post.categories,
    date: post.date,
    status: post.status,
    source: post.source,
  })
  // 静态文章用当前构建覆盖缓存，避免刚新增的静态文章无法被加入合集
  const allPosts = [
    ...published.posts.filter((post) => post.source !== 'static'),
    ...listStaticPosts(),
  ].map(toRef)
  const bySlug = new Map(allPosts.map((post) => [post.slug, post]))
  return {
    posts: allPosts,
    collections: collections.map((collection) => ({
      ...collection,
      posts: collection.postSlugs
        .map((slug) => bySlug.get(slug))
        .filter((post): post is CollectionPostRef => !!post),
    })),
  }
}

export async function saveCollection(input: {
  id?: number | null
  name: string
  description?: string | null
}): Promise<{ id: number; slug: string }> {
  await ensureSchema()
  const name = input.name.trim().slice(0, 80)
  if (!name) throw new Error('合集名不能为空。')
  const description = (input.description || '').trim().slice(0, 600) || null
  const db = useDb()
  if (input.id) {
    const rows = await db
      .update(schema.collections)
      .set({ name, description, updatedAt: sql`NOW()` })
      .where(eq(schema.collections.id, input.id))
      .returning({ id: schema.collections.id, slug: schema.collections.slug })
    const row = rows[0]
    if (!row) throw new Error('合集不存在或已被删除。')
    invalidateCollections()
    return row
  }
  const slug = await uniqueCollectionSlug(name)
  const rows = await db
    .insert(schema.collections)
    .values({ slug, name, description })
    .returning({ id: schema.collections.id, slug: schema.collections.slug })
  const row = rows[0]
  if (!row) throw new Error('创建合集失败。')
  invalidateCollections()
  return row
}

export async function deleteCollection(id: number): Promise<void> {
  await ensureSchema()
  await useDb().delete(schema.collections).where(eq(schema.collections.id, id))
  invalidateCollections()
}

/** 整表替换合集成员与顺序（后台拖拽/上下移动后一次保存） */
export async function setCollectionPosts(id: number, slugs: string[]): Promise<void> {
  await ensureSchema()
  const unique = [...new Set(slugs.map((slug) => slug.trim()).filter(Boolean))]
  const db = useDb()
  await db.delete(schema.collectionPosts).where(eq(schema.collectionPosts.collectionId, id))
  if (unique.length > 0) {
    await db.insert(schema.collectionPosts).values(
      unique.map((postSlug, position) => ({ collectionId: id, postSlug, position })),
    )
  }
  await db.update(schema.collections).set({ updatedAt: sql`NOW()` }).where(eq(schema.collections.id, id))
  invalidateCollections()
}

async function queryPublishedPostFromDb(slug: string): Promise<PostData | null> {
  return readWithSchemaFallback(async () => {
    const rows = await withDbRetry(
      () => useDb()
        .select()
        .from(schema.posts)
        .where(and(eq(schema.posts.slug, slug), eq(schema.posts.status, 'published')))
        .limit(1),
      // 公开 SSR 有界等待：暖态 <500ms；冷启动超过 4s 就交给 stale 快照
      { timeoutMs: 4_000 },
    )
    return rows[0] ? mapDbPost(rows[0]) : null
  })
}

/** 单篇 SWR 的后台刷新（不阻塞当前请求） */
async function refreshPublishedPost(slug: string): Promise<void> {
  try {
    const post = await queryPublishedPostFromDb(slug)
    if (!post) return
    singlePostCache.set(slug, post, SINGLE_POST_MEM_TTL)
    const kv = getEnv().SG_CACHE
    const payload = JSON.stringify(post)
    await safeKvPut(kv, `post:${slug}`, payload, 3600)
    await safeKvPut(kv, `post:stale:${slug}`, payload, PUBLISHED_STALE_TTL_SECONDS)
  } catch { /* 后台刷新失败保留旧快照 */ }
}

export async function getPublishedPost(slug: string): Promise<PostData | null> {
  // 优先查静态文章（构建时已编译入内存，零成本）
  const staticHit = allPosts.find((p) => p.slug === slug)
  if (staticHit) return mapStaticPost(staticHit)
  // 静态未命中再查库（仅按 slug + status='published' 单条查询，不拉全表）
  if (!isDbConfigured()) return null

  // L1：进程内存（同 isolate 5 分钟，零 KV 成本）
  const memHit = singlePostCache.get(slug)
  if (memHit) return memHit

  // L2：KV 单篇文章缓存（跨 colo，熔断时 safeKvGet 返回 null → 直接查 DB）
  const kv = getEnv().SG_CACHE
  const postKvKey = `post:${slug}`
  const cached = await safeKvGet(kv, postKvKey)
  if (cached) {
    try {
      const post = JSON.parse(cached) as PostData
      singlePostCache.set(slug, post, SINGLE_POST_MEM_TTL)
      return post
    } catch { /* 缓存内容损坏则忽略 */ }
  }

  // L2.5：长 TTL 快照存在时直接首屏，后台刷新（SWR）。
  // 冷 colo 首次访问不必等 Neon 冷启动，旧文章内容几秒内由后台更新。
  const longStale = await safeKvGet(kv, `post:stale:${slug}`)
  if (longStale) {
    try {
      const post = JSON.parse(longStale) as PostData
      singlePostCache.set(slug, post, SINGLE_POST_MEM_TTL)
      runInBackground(refreshPublishedPost(slug))
      return post
    } catch { /* 快照损坏则继续查 DB */ }
  }

  // L3：直接 SELECT，表不存在才建表重试（4s 有界等待）
  const post = await queryPublishedPostFromDb(slug).catch(async () => {
    // DB 超时/故障：强制读一次 KV 过期快照（stale-while-error）。
    // force=true 即使读熔断器打开也尝试，这是数据层最后防线（失败不产生费用）。
    const stale = await safeKvGet(kv, postKvKey, true)
    if (stale) {
      try { return JSON.parse(stale) as PostData } catch { /* ignore */ }
    }
    // 再退一步：长 TTL 断库快照（7 天），让只存在于 DB 的文章在额度耗尽期间仍可阅读
    const longStale = await safeKvGet(kv, `post:stale:${slug}`, true)
    if (longStale) {
      try { return JSON.parse(longStale) as PostData } catch { /* ignore */ }
    }
    return null
  })
  // 回填内存 + KV（仅成功结果；KV 写经熔断器，限额用尽时静默跳过）
  if (post) {
    singlePostCache.set(slug, post, SINGLE_POST_MEM_TTL)
    const payload = JSON.stringify(post)
    await safeKvPut(kv, postKvKey, payload, 3600)
    await safeKvPut(kv, `post:stale:${slug}`, payload, PUBLISHED_STALE_TTL_SECONDS)
  }
  return post
}

export async function getDbPostById(id: number): Promise<PostData | null> {
  if (!isDbConfigured()) return null
  return withDegradedRead(
    () =>
      readWithSchemaFallback(async () => {
        const rows = await withDbRetry(
          () => useDb().select().from(schema.posts).where(eq(schema.posts.id, id)).limit(1),
          { timeoutMs: 7000 },
        )
        return rows[0] ? mapDbPost(rows[0]) : null
      }),
    async () => {
      const all = await degradedGet<PostData[]>('posts', [])
      return all.find((p) => p.id === id) ?? null
    },
  )
}

/** 按 slug 取库内文章（含草稿）；调用方自行做管理员鉴权 */
export async function getDbPostBySlug(slug: string): Promise<PostData | null> {
  if (!isDbConfigured()) return null
  return readWithSchemaFallback(async () => {
    const rows = await withDbRetry(
      () => useDb().select().from(schema.posts).where(eq(schema.posts.slug, slug)).limit(1),
      { timeoutMs: 7000 },
    )
    return rows[0] ? mapDbPost(rows[0]) : null
  })
}

export function staticSlugs(): Set<string> {
  return new Set(allPosts.map((p) => p.slug))
}

export type PostSaveInput = {
  id?: number | null
  slug: string
  title: string
  summary: string
  content: string
  categories: string[]
  status: PostStatus
  date: string
  language?: PostLanguage
  /** 翻译组键；空串/省略视为独立文章 */
  translationKey?: string | null
  /** 访客可见的下载/导出入口开关 */
  downloadable?: boolean
  /** 文章署名；空串/省略 = 回落站点默认作者（更新时省略则保持原值） */
  author?: string | null
  /** 显式合集名；空串/省略 = 不属于任何合集 */
  series?: string | null
  /** 合集内顺序：越小越靠前；省略按 0 处理 */
  seriesOrder?: number
}

async function savePostNeon(input: PostSaveInput): Promise<{ id: number; slug: string }> {
  await ensureSchema()

  const slug = input.slug
    .toLowerCase()
    .trim()
    .replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 160)
  if (!slug) throw new Error('路径（slug）不能为空。')
  const title = input.title.trim()
  if (!title) throw new Error('文章标题不能为空。')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('日期格式必须为 YYYY-MM-DD。')
  const categories = Array.from(new Set(input.categories.map((c) => c.trim()).filter(Boolean))).slice(0, 20)
  const language: PostLanguage = isPostLanguage(input.language) ? input.language : 'zh'
  const translationKey = (input.translationKey || '').trim().slice(0, 160) || null
  const series = (input.series || '').trim().slice(0, 80) || null
  const seriesOrder = Math.max(0, Math.min(9999, Math.floor(Number(input.seriesOrder) || 0)))

  // 静态文章 slug 不可占用
  if (staticSlugs().has(slug) && !input.id) {
    throw new Error(`该路径「${slug}」已被静态文章占用，请换一个。`)
  }

  // slug 唯一性校验 + 翻译组同语言查重：两条件独立，并行化省一次往返
  const slugConflictPromise = useDb()
    .select({ id: schema.posts.id })
    .from(schema.posts)
    .where(and(eq(schema.posts.slug, slug), input.id ? ne(schema.posts.id, input.id) : undefined))
    .limit(1)
  const dupLangPromise = translationKey
    ? useDb()
        .select({ id: schema.posts.id })
        .from(schema.posts)
        .where(and(
          eq(schema.posts.translationKey, translationKey),
          eq(schema.posts.language, language),
          input.id ? ne(schema.posts.id, input.id) : undefined,
        ))
        .limit(1)
    : Promise.resolve([])
  const [conflict, dupLang] = await Promise.all([slugConflictPromise, dupLangPromise])
  if (conflict.length) throw new Error(`路径「${slug}」已存在，请换一个。`)
  if (translationKey && dupLang.length) throw new Error(`该语言版本已存在于翻译组「${translationKey}」中。`)

  // 自动登记分类到 categories 表：批量插入而非逐条 await
  for (const name of categories) {
    if (name.length > 40) throw new Error(`分类名「${name}」过长（≤40 字符）。`)
  }
  if (categories.length) {
    await useDb().insert(schema.categories).values(categories.map((name) => ({ name }))).onConflictDoNothing()
  }

  // 翻译组键约定为原文 slug：首次关联时把锚点文章补进同一组（与文章写入无依赖，并行）
  const anchorPromise = translationKey
    ? useDb()
        .update(schema.posts)
        .set({ translationKey })
        .where(and(eq(schema.posts.slug, translationKey), isNull(schema.posts.translationKey)))
    : Promise.resolve()
  if (input.id) {
    // 带出旧分类：编辑时被移除的分类页同样要失效（否则该页仍留旧文章条目）
    const oldRows = await useDb()
      .select({ categories: schema.posts.categories })
      .from(schema.posts)
      .where(eq(schema.posts.id, input.id))
      .limit(1)
    const allCats = Array.from(new Set([...categories, ...(oldRows[0]?.categories ?? [])]))
    await Promise.all([
      useDb()
        .update(schema.posts)
        .set({
          slug,
          title,
          summary: input.summary.slice(0, 1000),
          content: input.content,
          categories,
          status: input.status,
          date: input.date,
          language,
          translationKey,
          downloadable: input.downloadable === true,
          ...(input.author !== undefined ? { author: storedAuthor(input.author) } : {}),
          series,
          seriesOrder,
          updatedAt: sql`NOW()`,
        })
        .where(eq(schema.posts.id, input.id)),
      anchorPromise,
    ])
    invalidatePublishedCache(slug, allCats)
    return { id: input.id, slug }
  }
  const [ins] = await useDb()
    .insert(schema.posts)
    .values({
      slug,
      title,
      summary: input.summary.slice(0, 1000),
      content: input.content,
      categories,
      status: input.status,
      date: input.date,
      language,
      translationKey,
      downloadable: input.downloadable === true,
      author: storedAuthor(input.author),
      series,
      seriesOrder,
    })
    .returning({ id: schema.posts.id, slug: schema.posts.slug })
  await anchorPromise
  invalidatePublishedCache(ins.slug, categories)
  return { id: ins.id, slug: ins.slug }
}

/**
 * 只切换发布状态（draft ↔ published），不重写正文。
 * 供 /api/bot 的 posts.publish / posts.unpublish 使用：把「发表」做成独立一步，
 * 避免外部调用方一条请求就能「写内容 + 直接上线」。
 */
export async function setPostStatus(id: number, status: PostStatus, actor?: string): Promise<{ slug: string }> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  await ensureSchema()
  const [row] = await useDb()
    .select({ slug: schema.posts.slug, categories: schema.posts.categories })
    .from(schema.posts)
    .where(eq(schema.posts.id, id))
    .limit(1)
  if (!row) throw new Error('文章不存在。')
  await useDb()
    .update(schema.posts)
    .set({ status, updatedAt: sql`NOW()` })
    .where(eq(schema.posts.id, id))
  invalidatePublishedCache(row.slug, row.categories ?? [])
  return { slug: row.slug }
}

async function deletePostNeon(id: number): Promise<void> {
  await ensureSchema()
  const rows = await useDb()
    .select({
      postSlug: schema.posts.slug,
      categories: schema.posts.categories,
    })
    .from(schema.posts)
    .where(eq(schema.posts.id, id))
    .limit(1)
  if (!rows.length) return
  // 删除附件（R2 对象 + DB 元数据）
  const atts = await useDb()
    .select({ id: schema.attachments.id, storageKey: schema.attachments.storageKey })
    .from(schema.attachments)
    .where(eq(schema.attachments.postSlug, rows[0]!.postSlug))
  for (const a of atts) {
    await deleteAttachmentFiles(a.storageKey)
    await useDb().delete(schema.attachments).where(eq(schema.attachments.id, a.id))
  }
  await useDb().delete(schema.posts).where(eq(schema.posts.id, id))
  // 彩蛋随文章一并删除（表可能尚未建立，忽略错误）
  await useDb().delete(schema.postEggs).where(eq(schema.postEggs.postSlug, rows[0]!.postSlug)).catch(() => undefined)
  invalidatePublishedCache(rows[0]!.postSlug, rows[0]!.categories)
}

// ──────────────── 降级库文章读写（Level 2） ────────────────
const DEGRADED_POSTS_NS = 'posts'

/** 降级模式下改稿后，把最新已发布列表写回 KV 快照，访客无需等回灌即可看到 */
async function publishDegradedSnapshots(all: PostData[], changedSlug?: string): Promise<void> {
  const dbPublished = all.filter((p) => p.status === 'published')
  const seen = new Set(dbPublished.map((p) => p.slug))
  const merged = [
    ...dbPublished,
    ...allPosts.filter((p) => !seen.has(p.slug)).map(mapStaticPost),
  ]
  merged.sort((a, b) => b.date.localeCompare(a.date))
  const kv = getEnv().SG_CACHE
  const payload = JSON.stringify({ posts: merged, dbOk: true, at: Date.now() })
  await safeKvPut(kv, 'posts:published', payload, Math.ceil(PUBLISHED_KV_TTL / 1000))
  await safeKvPut(kv, PUBLISHED_STALE_KEY, payload, PUBLISHED_STALE_TTL_SECONDS)
  publishedCache = null
  singlePostCache.clear()
  if (changedSlug) {
    const changed = all.find((p) => p.slug === changedSlug)
    if (changed && changed.status === 'published') {
      await safeKvPut(kv, `post:stale:${changedSlug}`, JSON.stringify(changed), PUBLISHED_STALE_TTL_SECONDS)
      await safeKvPut(kv, `post:${changedSlug}`, JSON.stringify(changed), 3600)
    } else {
      await safeKvDelete(kv, `post:stale:${changedSlug}`)
      await safeKvDelete(kv, `post:${changedSlug}`)
    }
  }
}

function validatePostInput(input: PostSaveInput): {
  slug: string
  title: string
  categories: string[]
  language: PostLanguage
  translationKey: string | null
  series: string | null
  seriesOrder: number
} {
  const slug = input.slug
    .toLowerCase()
    .trim()
    .replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 160)
  if (!slug) throw new Error('路径（slug）不能为空。')
  const title = input.title.trim()
  if (!title) throw new Error('文章标题不能为空。')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('日期格式必须为 YYYY-MM-DD。')
  const categories = Array.from(new Set(input.categories.map((c) => c.trim()).filter(Boolean))).slice(0, 20)
  for (const name of categories) {
    if (name.length > 40) throw new Error(`分类名「${name}」过长（≤40 字符）。`)
  }
  const language: PostLanguage = isPostLanguage(input.language) ? input.language : 'zh'
  const translationKey = (input.translationKey || '').trim().slice(0, 160) || null
  const series = (input.series || '').trim().slice(0, 80) || null
  const seriesOrder = Math.max(0, Math.min(9999, Math.floor(Number(input.seriesOrder) || 0)))
  if (staticSlugs().has(slug) && !input.id) {
    throw new Error(`该路径「${slug}」已被静态文章占用，请换一个。`)
  }
  return { slug, title, categories, language, translationKey, series, seriesOrder }
}

async function savePostDegraded(input: PostSaveInput): Promise<{ id: number; slug: string }> {
  const { slug, title, categories, language, translationKey, series, seriesOrder } = validatePostInput(input)
  const all = await degradedGet<PostData[]>(DEGRADED_POSTS_NS, [])
  if (all.some((p) => p.slug === slug && p.id !== input.id)) {
    throw new Error(`路径「${slug}」已存在，请换一个。`)
  }
  if (translationKey && all.some((p) => p.translationKey === translationKey && p.language === language && p.id !== input.id)) {
    throw new Error(`该语言版本已存在于翻译组「${translationKey}」中。`)
  }
  const content = input.content || ''
  const now = new Date().toISOString()
  const next: PostData = {
    id: input.id ?? null,
    slug,
    title,
    summary: input.summary.slice(0, 1000),
    content,
    categories,
    date: input.date,
    readingTime: readingTime(content),
    status: input.status,
    source: 'db',
    updatedAt: now,
    language,
    translationKey,
    downloadable: input.downloadable === true,
    author: resolveAuthor(input.author),
    series,
    seriesOrder,
  }
  let idx = input.id != null ? all.findIndex((p) => p.id === input.id) : all.findIndex((p) => p.slug === slug)
  if (idx >= 0) {
    next.id = all[idx]!.id ?? nextIdOf(all)
    all[idx] = next
  } else {
    next.id = nextIdOf(all)
    all.push(next)
  }
  await degradedPut(DEGRADED_POSTS_NS, all)
  await publishDegradedSnapshots(all, slug)
  return { id: next.id as number, slug }
}

function nextIdOf(all: PostData[]): number {
  return all.reduce((max, p) => Math.max(max, Number(p.id) || 0), 0) + 1
}

async function deletePostDegraded(id: number): Promise<void> {
  const all = await degradedGet<PostData[]>(DEGRADED_POSTS_NS, [])
  const hit = all.find((p) => p.id === id)
  if (!hit) return
  const rest = all.filter((p) => p.id !== id)
  await degradedPut(DEGRADED_POSTS_NS, rest)
  await publishDegradedSnapshots(rest, hit.slug)
}

export async function savePost(input: PostSaveInput, actor?: string): Promise<{ id: number; slug: string }> {
  // actor：已由 /api/bot 的 Bearer 令牌认证的服务身份；不传则走浏览器 cookie 鉴权
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  return withDegradedWrite(
    () => savePostNeon(input),
    () => savePostDegraded(input),
  )
}

export async function deletePost(id: number, actor?: string): Promise<void> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  await withDegradedWrite(
    () => deletePostNeon(id),
    () => deletePostDegraded(id),
  )
}

// ============================================================
// 文章彩蛋（单篇文章的整页静态 HTML；管理员写入，公开读取受
// enabled + 文章已发布双重门控，/egg/:slug 路由以此为数据源）
// ============================================================

export type PostEgg = { postSlug: string; html: string; renderMd: boolean; enabled: boolean; updatedAt: string | null }

/** 彩蛋 HTML 体积上限：512KB（约 10 倍于典型单页攻略，超出说明塞入了应走附件的资源） */
export const POST_EGG_MAX_BYTES = 512 * 1024

export async function savePostEgg(input: { slug: string; html: string; renderMd: boolean; enabled: boolean }, actor?: string): Promise<PostEgg> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  await ensureSchema()
  const slug = input.slug.trim()
  if (!slug) throw new Error('路径（slug）不能为空。')
  const html = input.html
  if (!html.trim()) throw new Error(input.renderMd ? '彩蛋 Markdown 不能为空。' : '彩蛋 HTML 不能为空。')
  if (new TextEncoder().encode(html).byteLength > POST_EGG_MAX_BYTES) {
    throw new Error(input.renderMd ? '彩蛋 Markdown 超过 512KB 上限，请精简或改走附件。' : '彩蛋 HTML 超过 512KB 上限，请精简或改走附件。')
  }
  // 目标文章必须存在于 DB（彩蛋依附于已保存的文章）
  const post = await useDb()
    .select({ id: schema.posts.id })
    .from(schema.posts)
    .where(eq(schema.posts.slug, slug))
    .limit(1)
  if (!post.length) throw new Error('文章不存在，请先保存文章再设置彩蛋。')
  const now = new Date()
  await useDb()
    .insert(schema.postEggs)
    .values({ postSlug: slug, html, renderMd: input.renderMd, enabled: input.enabled, updatedAt: now })
    .onConflictDoUpdate({
      target: schema.postEggs.postSlug,
      set: { html, renderMd: input.renderMd, enabled: input.enabled, updatedAt: now },
    })
  return { postSlug: slug, html, renderMd: input.renderMd, enabled: input.enabled, updatedAt: now.toISOString() }
}

export async function deletePostEgg(slug: string, actor?: string): Promise<void> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  await ensureSchema()
  await useDb().delete(schema.postEggs).where(eq(schema.postEggs.postSlug, slug))
}

/** 后台编辑器读取（含未启用版本）；仅管理员 */
export async function getPostEggAdmin(slug: string, actor?: string): Promise<PostEgg | null> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  if (!isDbConfigured()) return null
  return readWithSchemaFallback(async () => {
    const rows = await withDbRetry(
      () => useDb().select().from(schema.postEggs).where(eq(schema.postEggs.postSlug, slug)).limit(1),
      { timeoutMs: 7000 },
    )
    const r = rows[0]
    return r ? { postSlug: r.postSlug, html: r.html, renderMd: r.renderMd === true, enabled: r.enabled, updatedAt: r.updatedAt?.toISOString() ?? null } : null
  })
}

/** 文章页用轻量元信息（不含 html 本体）：彩蛋是否对访客可见 */
export async function getPostEggMeta(slug: string): Promise<{ enabled: boolean }> {
  if (!isDbConfigured()) return { enabled: false }
  try {
    return await readWithSchemaFallback(async () => {
      const rows = await withDbRetry(
        () => useDb()
          .select({ enabled: schema.postEggs.enabled })
          .from(schema.postEggs)
          .where(eq(schema.postEggs.postSlug, slug))
          .limit(1),
        { timeoutMs: 5000 },
      )
      return { enabled: rows[0]?.enabled === true }
    })
  } catch {
    return { enabled: false }
  }
}

/** /egg/:slug 公开输出：仅当彩蛋已启用且对应文章已发布；返回 null 表示不可见。
 *  renderMd=true 时 html 字段存的是 Markdown 源，由路由层渲染后输出。 */
export async function getPublicPostEgg(slug: string): Promise<{ html: string; renderMd: boolean } | null> {
  if (!isDbConfigured()) return null
  return readWithSchemaFallback(async () => {
    const rows = await withDbRetry(
      () => useDb()
        .select({
          html: schema.postEggs.html,
          renderMd: schema.postEggs.renderMd,
          postStatus: schema.posts.status,
        })
        .from(schema.postEggs)
        .innerJoin(schema.posts, eq(schema.posts.slug, schema.postEggs.postSlug))
        .where(and(eq(schema.postEggs.postSlug, slug), eq(schema.postEggs.enabled, true)))
        .limit(1),
      { timeoutMs: 7000 },
    )
    const r = rows[0]
    return r && r.postStatus === 'published' ? { html: r.html, renderMd: r.renderMd === true } : null
  })
}

// ============================================================
// 分类
// ============================================================
export function listAllStaticCategoryNames(): string[] {
  const names = allPosts.flatMap((p: { categories: string[] }) => p.categories as string[]) as string[]
  return Array.from(new Set(names)).sort()
}

const CATEGORY_STATS_KEY = 'stats:categories:v1'
const CATEGORY_STATS_TTL_MS = 6 * 60 * 60 * 1000
const CATEGORY_STATS_KV_TTL_SECONDS = 24 * 60 * 60
const CATEGORY_STATS_MEM_TTL = 60_000
let categoryStatsCache: { at: number; data: CategoryInfo[] } | null = null

/** 预计算分类统计并写入 KV（cron / 手动刷新用；失败返回 null 保留旧值） */
export async function refreshCategoryStats(force = false, timeoutMs = 8_000): Promise<CategoryInfo[] | null> {
  if (!isDbConfigured()) return null
  const kv = getEnv().SG_CACHE
  if (!force) {
    const raw = await safeKvGet(kv, CATEGORY_STATS_KEY)
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { at?: number; data?: CategoryInfo[] }
        if (Array.isArray(parsed.data) && Date.now() - (parsed.at || 0) < CATEGORY_STATS_TTL_MS) {
          categoryStatsCache = { at: Date.now(), data: parsed.data }
          return parsed.data
        }
      } catch { /* 损坏则重建 */ }
    }
  }
  try {
    const data = await withDbTimeout(readWithSchemaFallback(listCategoryInfoFromDb), timeoutMs, '刷新分类统计')
    categoryStatsCache = { at: Date.now(), data }
    await safeKvPut(
      kv,
      CATEGORY_STATS_KEY,
      JSON.stringify({ at: Date.now(), data }),
      CATEGORY_STATS_KV_TTL_SECONDS,
    )
    return data
  } catch {
    return null
  }
}

export async function listCategoryInfo(): Promise<CategoryInfo[]> {
  // 纯静态分类（零 DB），作为未配置 DB 或冷启动超时时的降级
  const buildStatic = (): CategoryInfo[] => {
    const staticCountBy = new Map<string, number>()
    for (const p of allPosts) for (const c of p.categories) {
      staticCountBy.set(c, (staticCountBy.get(c) || 0) + 1)
    }
    return Array.from(new Set([...staticCountBy.keys(), ...listAllStaticCategoryNames()]))
      .sort()
      .map((name) => ({ id: 0, name, nameEn: null, nameRu: null, dbCount: 0, staticCount: staticCountBy.get(name) || 0, builtin: staticCountBy.has(name) }))
  }

  // 本地无 DB：仅静态分类
  if (!isDbConfigured()) return buildStatic()

  if (categoryStatsCache && Date.now() - categoryStatsCache.at < CATEGORY_STATS_MEM_TTL) {
    return categoryStatsCache.data
  }

  // KV 预计算结果：root loader 不再为分类计数扫 posts 表
  const kv = getEnv().SG_CACHE
  const raw = await safeKvGet(kv, CATEGORY_STATS_KEY)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { at?: number; data?: CategoryInfo[] }
      if (Array.isArray(parsed.data) && parsed.data.length > 0) {
        categoryStatsCache = { at: Date.now(), data: parsed.data }
        if (Date.now() - (parsed.at || 0) >= CATEGORY_STATS_TTL_MS) {
          runInBackground(refreshCategoryStats(true).then(() => undefined))
        }
        return parsed.data
      }
    } catch { /* 损坏则重建 */ }
  }

  // 冷缓存：有界等待一次（4s），超时走静态 + 降级库
  const fresh = await refreshCategoryStats(true, 4_000)
  if (fresh) return fresh

  const base = buildStatic()
  const stored = await degradedGet<CategoryInfo[]>('categories', [])
  if (!stored.length) return base
  const storedByName = new Map(stored.map((c) => [c.name, c]))
  const names = Array.from(new Set([...base.map((c) => c.name), ...stored.map((c) => c.name)])).sort()
  const baseByName = new Map(base.map((c) => [c.name, c]))
  return names.map((name) => {
    const row = storedByName.get(name)
    const staticRow = baseByName.get(name)
    return {
      id: row?.id || 0,
      name,
      nameEn: row?.nameEn ?? null,
      nameRu: row?.nameRu ?? null,
      dbCount: row?.dbCount ?? 0,
      staticCount: staticRow?.staticCount ?? 0,
      builtin: !!staticRow,
    }
  })
}

async function listCategoryInfoFromDb(): Promise<CategoryInfo[]> {
  // 读优先：两条 SELECT 直接执行，表不存在才整体建表重试（由调用处 listCategoryInfo 不再包 ensure）
  const dbCountBy = new Map<string, number>()
  const dbRows = await useDb()
    .select({
      name: sql<string>`unnest(${schema.posts.categories})`,
    })
    .from(schema.posts)
  for (const r of dbRows) {
    dbCountBy.set(r.name, (dbCountBy.get(r.name) || 0) + 1)
  }
  const staticCountBy = new Map<string, number>()
  for (const p of allPosts) for (const c of p.categories) {
    staticCountBy.set(c, (staticCountBy.get(c) || 0) + 1)
  }
  const categoryRows = await useDb()
    .select({
      id: schema.categories.id,
      name: schema.categories.name,
      nameEn: schema.categories.nameEn,
      nameRu: schema.categories.nameRu,
    })
    .from(schema.categories)
  const rowByName = new Map(categoryRows.map((r) => [r.name, r]))
  const allNames = Array.from(new Set([...categoryRows.map((r) => r.name), ...listAllStaticCategoryNames()])).sort()
  return allNames.map((name) => {
    const row = rowByName.get(name)
    return {
      id: row?.id || 0,
      name,
      nameEn: row?.nameEn || null,
      nameRu: row?.nameRu || null,
      dbCount: dbCountBy.get(name) || 0,
      staticCount: staticCountBy.get(name) || 0,
      // 静态文件衍生的分类恒为 builtin：即便已登记入 categories 表补译名，
      // 也不可改名/删除（改名会与 Markdown frontmatter 脱节）
      builtin: staticCountBy.has(name),
    }
  })
}

/** 规范化译名输入：去空白、空串 → null、限长 */
function normTranslation(v: string | null | undefined): string | null {
  const s = (v ?? '').trim()
  if (!s) return null
  return s.slice(0, 40)
}

async function createCategoryNeon(
  name: string,
  translations?: { nameEn?: string | null; nameRu?: string | null },
): Promise<{ id: number; name: string }> {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('分类名不能为空。')
  if (trimmed.length > 40) throw new Error('分类名长度需 ≤ 40 字符。')
  await ensureSchema()
  await useDb()
    .insert(schema.categories)
    .values({ name: trimmed, nameEn: normTranslation(translations?.nameEn), nameRu: normTranslation(translations?.nameRu) })
    .onConflictDoNothing()
  const row = (await useDb().select({ id: schema.categories.id, name: schema.categories.name }).from(schema.categories).where(eq(schema.categories.name, trimmed)).limit(1))[0]
  if (!row) throw new Error('分类创建失败。')
  invalidateCategoryHtml([trimmed])
  return row
}

/**
 * 新建/编辑分类（含三语译名）。
 * - id 为空：按权威名 name upsert（静态衍生分类也由此“登记入行”，随后可写译名）；
 * - id 存在且 name 改变：同步 array_replace 所有 DB 文章的分类数组；
 *   静态 Markdown 衍生的分类（builtin）禁止改权威名，只能改译名。
 */
async function saveCategoryNeon(input: {
  id?: number | null
  name: string
  nameEn?: string | null
  nameRu?: string | null
}): Promise<{ id: number; name: string }> {
  await ensureSchema()
  const name = input.name.trim()
  if (!name) throw new Error('分类名不能为空。')
  if (name.length > 40) throw new Error('分类名长度需 ≤ 40 字符。')
  const nameEn = normTranslation(input.nameEn)
  const nameRu = normTranslation(input.nameRu)
  const db = useDb()

  if (input.id) {
    const rows = await db
      .select({ id: schema.categories.id, name: schema.categories.name })
      .from(schema.categories)
      .where(eq(schema.categories.id, input.id))
      .limit(1)
    const current = rows[0]
    if (!current) throw new Error('分类不存在或已被删除。')
    if (current.name === name) {
      await db.update(schema.categories).set({ nameEn, nameRu }).where(eq(schema.categories.id, current.id))
      invalidateCategoryHtml([name])
      return { id: current.id, name }
    }
    // 权威名变更：静态文章仍引用旧名时禁止（会与 Markdown frontmatter 脱节）
    if (listAllStaticCategoryNames().includes(current.name)) {
      throw new Error('静态文章内置分类的中文名不可修改，只能补充英文/俄文译名。')
    }
    const dup = await db
      .select({ id: schema.categories.id })
      .from(schema.categories)
      .where(and(eq(schema.categories.name, name), ne(schema.categories.id, current.id)))
      .limit(1)
    if (dup.length) throw new Error(`分类「${name}」已存在。`)
    // 同步 DB 文章分类数组中的旧名
    await db.execute(
      sql`UPDATE posts SET categories = array_replace(categories, ${current.name}, ${name}) WHERE ${current.name} = ANY(categories)`,
    )
    await db.update(schema.categories).set({ name, nameEn, nameRu }).where(eq(schema.categories.id, current.id))
    // 权威名变更：新旧分类页 + 首页/归档侧边栏都要失效
    invalidateCategoryHtml([current.name, name])
    return { id: current.id, name }
  }

  // id 为空：若同名行已存在（含静态衍生分类首次补译名），只更新译名
  const existing = (await db
    .select({ id: schema.categories.id })
    .from(schema.categories)
    .where(eq(schema.categories.name, name))
    .limit(1))[0]
  if (existing) {
    await db.update(schema.categories).set({ nameEn, nameRu }).where(eq(schema.categories.id, existing.id))
    invalidateCategoryHtml([name])
    return { id: existing.id, name }
  }
  const [ins] = await db
    .insert(schema.categories)
    .values({ name, nameEn, nameRu })
    .returning({ id: schema.categories.id, name: schema.categories.name })
  if (!ins) throw new Error('分类创建失败。')
  invalidateCategoryHtml([ins.name])
  return ins
}

async function deleteCategoryNeon(id: number): Promise<void> {
  await ensureSchema()
  const rows = await useDb().select({ name: schema.categories.name }).from(schema.categories).where(eq(schema.categories.id, id)).limit(1)
  if (!rows.length) return
  // 静态文章衍生的分类不可删除（即便已登记行补译名；删除行只会丢译名且与前端门禁矛盾）
  if (listAllStaticCategoryNames().includes(rows[0]!.name)) {
    throw new Error('静态文章内置分类不可删除；删除对应静态文件即可。')
  }
  // 从 DB 文章的分类数组中剔除
  await useDb().execute(sql`UPDATE posts SET categories = array_remove(categories, ${rows[0]!.name}) WHERE ${rows[0]!.name} = ANY(categories)`)
  await useDb().delete(schema.categories).where(eq(schema.categories.id, id))
  invalidateCategoryHtml([rows[0]!.name])
}

// ──────────────── 降级库分类读写（Level 2） ────────────────
const DEGRADED_CATEGORIES_NS = 'categories'

async function degradedCategories(): Promise<CategoryInfo[]> {
  return degradedGet<CategoryInfo[]>(DEGRADED_CATEGORIES_NS, [])
}

function nextCategoryId(list: CategoryInfo[]): number {
  return list.reduce((max, c) => Math.max(max, Number(c.id) || 0), 0) + 1
}

async function createCategoryDegraded(
  name: string,
  translations?: { nameEn?: string | null; nameRu?: string | null },
): Promise<{ id: number; name: string }> {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('分类名不能为空。')
  if (trimmed.length > 40) throw new Error('分类名长度需 ≤ 40 字符。')
  const list = await degradedCategories()
  const existing = list.find((c) => c.name === trimmed)
  if (existing) return { id: existing.id, name: trimmed }
  const row: CategoryInfo = {
    id: nextCategoryId(list),
    name: trimmed,
    nameEn: normTranslation(translations?.nameEn),
    nameRu: normTranslation(translations?.nameRu),
    dbCount: 0,
    staticCount: 0,
    builtin: false,
  }
  list.push(row)
  await degradedPut(DEGRADED_CATEGORIES_NS, list)
  return { id: row.id, name: row.name }
}

async function saveCategoryDegraded(input: {
  id?: number | null
  name: string
  nameEn?: string | null
  nameRu?: string | null
}): Promise<{ id: number; name: string }> {
  const name = input.name.trim()
  if (!name) throw new Error('分类名不能为空。')
  if (name.length > 40) throw new Error('分类名长度需 ≤ 40 字符。')
  const nameEn = normTranslation(input.nameEn)
  const nameRu = normTranslation(input.nameRu)
  const list = await degradedCategories()

  if (input.id) {
    const cur = list.find((c) => c.id === input.id)
    if (!cur) throw new Error('分类不存在或已被删除。')
    if (cur.name !== name) {
      if (listAllStaticCategoryNames().includes(cur.name)) {
        throw new Error('静态文章内置分类的中文名不可修改，只能补充英文/俄文译名。')
      }
      if (list.some((c) => c.name === name && c.id !== cur.id)) {
        throw new Error(`分类「${name}」已存在。`)
      }
      const posts = await degradedGet<PostData[]>('posts', [])
      const nextPosts = posts.map((p) => ({
        ...p,
        categories: p.categories.map((c) => (c === cur.name ? name : c)),
      }))
      await degradedPut('posts', nextPosts)
      await publishDegradedSnapshots(nextPosts)
      cur.name = name
    }
    cur.nameEn = nameEn
    cur.nameRu = nameRu
    await degradedPut(DEGRADED_CATEGORIES_NS, list)
    return { id: cur.id, name }
  }

  const existing = list.find((c) => c.name === name)
  if (existing) {
    existing.nameEn = nameEn
    existing.nameRu = nameRu
    await degradedPut(DEGRADED_CATEGORIES_NS, list)
    return { id: existing.id, name }
  }
  const row: CategoryInfo = { id: nextCategoryId(list), name, nameEn, nameRu, dbCount: 0, staticCount: 0, builtin: false }
  list.push(row)
  await degradedPut(DEGRADED_CATEGORIES_NS, list)
  return { id: row.id, name }
}

async function deleteCategoryDegraded(id: number): Promise<void> {
  const list = await degradedCategories()
  const hit = list.find((c) => c.id === id)
  if (!hit) return
  if (listAllStaticCategoryNames().includes(hit.name)) {
    throw new Error('静态文章内置分类不可删除；删除对应静态文件即可。')
  }
  await degradedPut(DEGRADED_CATEGORIES_NS, list.filter((c) => c.id !== id))
  const posts = await degradedGet<PostData[]>('posts', [])
  const nextPosts = posts.map((p) => ({ ...p, categories: p.categories.filter((c) => c !== hit.name) }))
  await degradedPut('posts', nextPosts)
  await publishDegradedSnapshots(nextPosts)
}

export async function createCategory(
  name: string,
  translations?: { nameEn?: string | null; nameRu?: string | null },
): Promise<{ id: number; name: string }> {
  await requireAdmin()
  return withDegradedWrite(
    () => createCategoryNeon(name, translations),
    () => createCategoryDegraded(name, translations),
  )
}

export async function saveCategory(input: {
  id?: number | null
  name: string
  nameEn?: string | null
  nameRu?: string | null
}, actor?: string): Promise<{ id: number; name: string }> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  return withDegradedWrite(
    () => saveCategoryNeon(input),
    () => saveCategoryDegraded(input),
  )
}

export async function deleteCategory(id: number, actor?: string): Promise<void> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  await withDegradedWrite(
    () => deleteCategoryNeon(id),
    () => deleteCategoryDegraded(id),
  )
}

// ============================================================
// 附件（二进制对象存 R2；storage_key 为空的旧记录走 content 列 base64）
// ============================================================
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024 // 4MB（反馈附件 / 无 R2 时的旧路径上限）

/**
 * 是否必须走前端 Range 并发下载器：
 * - mt1 直传：Worker 单响应只回 256KiB 窗口；
 * - tg1 bot 分片：任一分片 >20MB（bot getFile 硬顶），下载须经 MTProto 窗口。
 */
function attachmentNeedsStream(storageKey?: string | null): boolean {
  if (!storageKey) return false
  if (storageKey.startsWith('mt1:')) return true
  if (storageKey.startsWith('tg1:')) {
    try {
      const j = JSON.parse(storageKey.slice(4)) as { p?: Array<{ s?: number }> }
      return !!j.p?.some((p) => typeof p.s === 'number' && p.s > 20 * 1000 * 1000)
    } catch {
      return false
    }
  }
  return false
}

function toPublic(row: {
  id: number
  postSlug: string
  filename: string
  mimeType: string
  sizeBytes: number
  downloads: number
  createdAt: Date | string
  passwordHash: string | null
  guestVisible?: boolean | null
  storageKey?: string | null
  previewState?: string | null
}): AttachmentPublic {
  return {
    id: row.id,
    postSlug: row.postSlug,
    filename: row.filename,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    downloads: row.downloads,
    createdAt: new Date(row.createdAt).toISOString(),
    locked: !!row.passwordHash,
    guestVisible: !!row.guestVisible,
    previewState: row.previewState ?? null,
    // 大窗口/小窗口回源都由前端 Range 下载器拼接（见 attachment-download.ts）
    ...(attachmentNeedsStream(row.storageKey) ? { stream: true as const } : {}),
  }
}

export async function listAttachmentsPublic(
  postSlug: string,
  opts: { guestOnly?: boolean } = {},
): Promise<AttachmentPublic[]> {
  // 本地无 DB：附件面板隐藏
  if (!isDbConfigured()) return []
  // 读优先（稳态零 DDL）+ 超时重试
  const rows = await readWithSchemaFallback(() =>
    withDbRetry(
      () =>
        useDb()
          .select({
            id: schema.attachments.id,
            postSlug: schema.attachments.postSlug,
            filename: schema.attachments.filename,
            mimeType: schema.attachments.mimeType,
            sizeBytes: schema.attachments.sizeBytes,
            downloads: schema.attachments.downloads,
            guestVisible: schema.attachments.guestVisible,
            previewState: schema.attachments.previewState,
            createdAt: schema.attachments.createdAt,
            passwordHash: schema.attachments.passwordHash,
            storageKey: schema.attachments.storageKey,
          })
          .from(schema.attachments)
          .where(eq(schema.attachments.postSlug, postSlug))
          .orderBy(schema.attachments.id),
      { timeoutMs: 7000 },
    ),
  )
  // 游客只能看到显式开放的附件；务必先过滤再签发网关直链（避免为隐藏附件签名 URL）。
  const visibleRows = opts.guestOnly ? rows.filter((r) => r.guestVisible) : rows
  // 网关已配置时，为非密码锁的 tg1 附件签发整文件直连地址，随列表下发。
  // 手机浏览器直接导航到 gw 域名可由系统下载器接管；Worker 跨站 302 链在
  // 部分移动浏览器上无法唤起下载。密码锁附件解锁前不下发（门禁不绕过）。
  const gw = gatewayConfig()
  const list = visibleRows.map(toPublic)
  if (gw) {
    await Promise.all(
      list.map(async (item, i) => {
        if (item.locked) return
        const manifest = decodeAttachmentManifest(visibleRows[i].storageKey)
        if (!manifest) return
        try {
          item.gwDl = await gwDlUrl(
            item.filename,
            item.mimeType || 'application/octet-stream',
            manifest.p.map((p) => ({ f: p.f, s: p.s })),
          )
        } catch { /* 网关临时异常：前端回退 Worker 302 路径 */ }
      }),
    )
  }
  return list
}

export async function listAttachmentsAdmin(postSlug?: string): Promise<AttachmentPublic[]> {
  // 读优先：直接 SELECT，表不存在(42P01)才建表重试（稳态零 DDL）。
  // Neon 冷启动偶发查询失败时，额外整体重试一次（冷启动错误第二次通常成功）。
  const query = () => {
    const q = useDb()
      .select({
        id: schema.attachments.id,
        postSlug: schema.attachments.postSlug,
        filename: schema.attachments.filename,
        mimeType: schema.attachments.mimeType,
        sizeBytes: schema.attachments.sizeBytes,
        downloads: schema.attachments.downloads,
        guestVisible: schema.attachments.guestVisible,
        createdAt: schema.attachments.createdAt,
        passwordHash: schema.attachments.passwordHash,
        storageKey: schema.attachments.storageKey,
      })
      .from(schema.attachments)
    return (postSlug
      ? q.where(eq(schema.attachments.postSlug, postSlug)).orderBy(schema.attachments.id)
      : q.orderBy(desc(schema.attachments.id)))
  }

  return readWithSchemaFallback(() =>
    // 每次尝试带 7s 硬超时：原来"先等失败再重试"在首查挂起 90s 时重试永不启动
    withDbRetry(() => query().then((rows) => rows.map(toPublic)), { timeoutMs: 7000 }))
}

export async function insertAttachment(params: {
  postSlug: string
  filename: string
  mimeType: string
  sizeBytes: number
  /** R2 对象键；提供时 content 留空（二进制在 R2） */
  storageKey?: string | null
  /** 无 R2 绑定时的降级路径：base64 直接入库 */
  base64Content?: string
  password?: string
}, actor?: string): Promise<AttachmentPublic> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  await ensureSchema()
  const passwordRow = params.password && params.password.length > 0 ? await hashPassword(params.password) : null
  // Office 系且网关可整流回源（tg1）的附件上传后即进入 PDF 转换队列；
  // 其余格式不需要服务端产物（浏览器直渲），标 unsupported 让轮询回填跳过。
  const storageKey = params.storageKey || null
  const initialPreviewState = isConvertibleForPreview({
    filename: params.filename,
    storageKey,
    sizeBytes: params.sizeBytes,
  })
    ? 'pending'
    : 'unsupported'
  const [row] = await useDb()
    .insert(schema.attachments)
    .values({
      postSlug: params.postSlug,
      filename: params.filename,
      mimeType: params.mimeType || 'application/octet-stream',
      sizeBytes: params.sizeBytes,
      content: params.storageKey ? '' : params.base64Content ?? '',
      storageKey,
      passwordHash: passwordRow?.hash || null,
      passwordSalt: passwordRow?.salt || null,
      previewState: initialPreviewState,
    })
    .returning({
      id: schema.attachments.id,
      postSlug: schema.attachments.postSlug,
      filename: schema.attachments.filename,
      mimeType: schema.attachments.mimeType,
      sizeBytes: schema.attachments.sizeBytes,
      downloads: schema.attachments.downloads,
      guestVisible: schema.attachments.guestVisible,
      createdAt: schema.attachments.createdAt,
      passwordHash: schema.attachments.passwordHash,
      storageKey: schema.attachments.storageKey,
    })
  // 标记队列非空，converter 的 5 秒轮询才会真正查 Neon
  if (initialPreviewState === 'pending') markPreviewPending()
  return toPublic(row!)
}

/** 按 R2 对象键查已登记附件（multipart complete 防重放/重复落库） */
export async function getAttachmentByStorageKey(storageKey: string): Promise<AttachmentPublic | null> {
  return readWithSchemaFallback(() =>
    withDbRetry(
      () =>
        useDb()
          .select({
            id: schema.attachments.id,
            postSlug: schema.attachments.postSlug,
            filename: schema.attachments.filename,
            mimeType: schema.attachments.mimeType,
            sizeBytes: schema.attachments.sizeBytes,
            downloads: schema.attachments.downloads,
            guestVisible: schema.attachments.guestVisible,
            previewState: schema.attachments.previewState,
            createdAt: schema.attachments.createdAt,
            passwordHash: schema.attachments.passwordHash,
            storageKey: schema.attachments.storageKey,
          })
          .from(schema.attachments)
          .where(eq(schema.attachments.storageKey, storageKey))
          .limit(1)
          .then((rows) => (rows[0] ? toPublic(rows[0]) : null)),
      { timeoutMs: 7000 },
    ),
  )
}

export async function getAttachmentFullRow(id: number): Promise<{
  id: number
  postSlug: string
  filename: string
  content: string
  storageKey: string | null
  mimeType: string
  sizeBytes: number
  passwordHash: string | null
  passwordSalt: string | null
  guestVisible: boolean
  previewState: string | null
} | null> {
  // 读优先（稳态零 DDL）；content 为 base64 大字段，超时给足 9s
  return readWithSchemaFallback(() =>
    withDbRetry(
      () =>
        useDb()
          .select({
            id: schema.attachments.id,
            postSlug: schema.attachments.postSlug,
            filename: schema.attachments.filename,
            content: schema.attachments.content,
            storageKey: schema.attachments.storageKey,
            mimeType: schema.attachments.mimeType,
            sizeBytes: schema.attachments.sizeBytes,
            passwordHash: schema.attachments.passwordHash,
            passwordSalt: schema.attachments.passwordSalt,
            guestVisible: schema.attachments.guestVisible,
            previewState: schema.attachments.previewState,
          })
          .from(schema.attachments)
          .where(eq(schema.attachments.id, id))
          .limit(1)
          .then((rows) => rows[0] || null),
      { timeoutMs: 9000 },
    ),
  )
}

export async function setAttachmentPassword(id: number, password: string | null, actor?: string): Promise<void> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  if (!password || password.trim() === '') {
    await useDb()
      .update(schema.attachments)
      .set({ passwordHash: null, passwordSalt: null })
      .where(eq(schema.attachments.id, id))
    return
  }
  const { salt, hash } = await hashPassword(password)
  await useDb()
    .update(schema.attachments)
    .set({ passwordHash: hash, passwordSalt: salt })
    .where(eq(schema.attachments.id, id))
}

/** 切换附件「游客可见」：默认 false（需登录）。ensureSchema 兜底补列（新部署首调）。 */
export async function setAttachmentGuestVisible(id: number, visible: boolean, actor?: string): Promise<void> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  await ensureSchema()
  await useDb()
    .update(schema.attachments)
    .set({ guestVisible: visible })
    .where(eq(schema.attachments.id, id))
}

export async function deleteAttachment(id: number, actor?: string): Promise<void> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  await ensureSchema()
  // 先取 R2 对象键，删元数据后同步删对象（对象存储失败由后台重试/生命周期兜底）
  const rows = await useDb()
    .select({ storageKey: schema.attachments.storageKey })
    .from(schema.attachments)
    .where(eq(schema.attachments.id, id))
    .limit(1)
  await useDb().delete(schema.attachments).where(eq(schema.attachments.id, id))
  if (rows[0]?.storageKey) await deleteAttachmentFiles(rows[0].storageKey)
  // 删除网关上已转换的预览 PDF（尽力而为；孤儿文件不影响业务）
  if (gatewayConfig()) {
    gwPreviewDeleteUrl(id)
      .then((u) => fetch(u, { method: 'DELETE' }))
      .catch(() => undefined)
  }
}

export async function recordDownload(id: number) {
  try {
    await useDb()
      .update(schema.attachments)
      .set({ downloads: sql`${schema.attachments.downloads} + 1` })
      .where(eq(schema.attachments.id, id))
  } catch {
    // 记录下载次数失败不影响下载本身
  }
}

// ============================================================
// 附件预览：Office → PDF 转换队列（网关 converter 轮询）
// ============================================================

export interface PreviewJob {
  id: number
  postSlug: string
  filename: string
  storageKey: string
  mimeType: string
  sizeBytes: number
  attempts: number
}

// ── 预览转换队列的 KV 标记（Neon 免费额度保护）──
// converter 每 5 秒轮询 /api/comments?action=convert-poll。若每次轮询都查 Neon
// （backfillPreviewStates + claimPreviewJob），compute 就永远不会进入 auto-suspend：
// 实测 2026-11 前 13 天烧掉 80.56 CU-h（免费额度 100 CU-h/月），并在上个月直接耗尽。
// 因此入队时写标记 '1'；队列空时写 '0'（15 分钟过期，保留 processing 超时重领窗口）。
// 空闲轮询看到非 '1' 直接 204，不碰数据库。
const PREVIEW_PENDING_KEY = 'preview:pending'
const PREVIEW_PENDING_TTL = 7 * 24 * 3600
const PREVIEW_DRAINED_TTL = 15 * 60

/** 入队 / 重新入队时调用 */
function markPreviewPending(): void {
  void safeKvPut(getEnv().SG_CACHE, PREVIEW_PENDING_KEY, '1', PREVIEW_PENDING_TTL)
}

/** 轮询用：无 KV 绑定时返回 true，保持旧行为（本地 dev / 未配置） */
export async function hasPreviewPending(): Promise<boolean> {
  const kv = getEnv().SG_CACHE
  if (!kv) return true
  return (await safeKvGet(kv, PREVIEW_PENDING_KEY)) === '1'
}

/** 队列已空：15 分钟内不再查库（覆盖 processing 任务 15 分钟超时重领窗口） */
export function markPreviewQueueDrained(): void {
  void safeKvPut(getEnv().SG_CACHE, PREVIEW_PENDING_KEY, '0', PREVIEW_DRAINED_TTL)
}

/**
 * 旧附件回填：把 preview_state 为 NULL 的行按格式判定翻成
 * pending（可转换）/ unsupported（浏览器直渲或不支持）。每次轮询处理一小批，
 * 稳态后 NULL 集合归零，开销趋近于零。
 */
export async function backfillPreviewStates(batchSize = 20): Promise<void> {
  const rows = await useDb()
    .select({
      id: schema.attachments.id,
      filename: schema.attachments.filename,
      storageKey: schema.attachments.storageKey,
      sizeBytes: schema.attachments.sizeBytes,
    })
    .from(schema.attachments)
    .where(isNull(schema.attachments.previewState))
    .orderBy(schema.attachments.id)
    .limit(batchSize)
  let queued = false
  for (const r of rows) {
    const target = isConvertibleForPreview({
      filename: r.filename,
      storageKey: r.storageKey,
      sizeBytes: r.sizeBytes,
    })
      ? 'pending'
      : 'unsupported'
    if (target === 'pending') queued = true
    await useDb()
      .update(schema.attachments)
      .set({ previewState: target })
      .where(and(
        eq(schema.attachments.id, r.id),
        isNull(schema.attachments.previewState),
      ))
  }
  if (queued) markPreviewPending()
}

/**
 * 原子认领一个转换任务：pending 直接领；processing 超时 15 分钟（worker
 * 崩溃/被杀）可被重新领取，最多尝试 3 次。返回 null 表示队列空。
 */
export async function claimPreviewJob(): Promise<PreviewJob | null> {
  const res = await useDb().execute(sql`
    UPDATE attachments
    SET preview_state = 'processing',
        preview_attempts = preview_attempts + 1,
        preview_at = NOW()
    WHERE id = (
      SELECT id FROM attachments
      WHERE preview_attempts < 3
        AND ( preview_state = 'pending'
           OR (preview_state = 'processing' AND preview_at < NOW() - INTERVAL '15 minutes') )
      ORDER BY id
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, post_slug, filename, storage_key, mime_type, size_bytes, preview_attempts
  `)
  const rows = (res as unknown as { rows?: Array<Record<string, unknown>> }).rows || []
  const r = rows[0]
  if (!r) return null
  return {
    id: Number(r.id),
    postSlug: String(r.post_slug),
    filename: String(r.filename),
    storageKey: String(r.storage_key),
    mimeType: String(r.mime_type),
    sizeBytes: Number(r.size_bytes),
    attempts: Number(r.preview_attempts),
  }
}

/** converter 回报：成功置 ready；失败且未到上限回到 pending 等重试，否则 failed */
export async function completePreviewJob(
  id: number,
  ok: boolean,
  sizeBytes?: number,
): Promise<void> {
  if (ok) {
    await useDb()
      .update(schema.attachments)
      .set({
        previewState: 'ready',
        previewSize: Number.isFinite(sizeBytes) ? Math.max(0, Math.trunc(sizeBytes as number)) : null,
        previewAt: new Date(),
      })
      .where(eq(schema.attachments.id, id))
    return
  }
  const [row] = await useDb()
    .select({ attempts: schema.attachments.previewAttempts })
    .from(schema.attachments)
    .where(eq(schema.attachments.id, id))
    .limit(1)
  const giveUp = (row?.attempts ?? 3) >= 3
  await useDb()
    .update(schema.attachments)
    .set({ previewState: giveUp ? 'failed' : 'pending', previewAt: new Date() })
    .where(eq(schema.attachments.id, id))
  if (!giveUp) markPreviewPending()
}

/** 手动重新入队（预览页「重新转换」）：仅对可转换且已失败的附件生效 */
export async function requeuePreview(id: number): Promise<'queued' | 'notfound' | 'notconvertible'> {
  const rows = await useDb()
    .select({
      filename: schema.attachments.filename,
      storageKey: schema.attachments.storageKey,
      sizeBytes: schema.attachments.sizeBytes,
      previewState: schema.attachments.previewState,
    })
    .from(schema.attachments)
    .where(eq(schema.attachments.id, id))
    .limit(1)
  const row = rows[0]
  if (!row) return 'notfound'
  if (!isConvertibleForPreview({
    filename: row.filename,
    storageKey: row.storageKey,
    sizeBytes: row.sizeBytes,
  })) return 'notconvertible'
  await useDb()
    .update(schema.attachments)
    .set({ previewState: 'pending', previewAttempts: 0, previewAt: new Date() })
    .where(eq(schema.attachments.id, id))
  markPreviewPending()
  return 'queued'
}

/**
 * cron 自动重试：failed 且未到 3 次上限、失败已超 10 分钟的任务回到 pending。
 * 保留 attempts（由 claimPreviewJob 的 <3 上限封顶）避免无限循环；行必然经过
 * 可转换校验才会进入转换队列，此处无需再查 isConvertibleForPreview。
 */
export async function autoRequeuePreviewFailed(limit = 10): Promise<number> {
  const res = await useDb().execute(sql`
    UPDATE attachments
    SET preview_state = 'pending', preview_at = NOW()
    WHERE id IN (
      SELECT id FROM attachments
      WHERE preview_state = 'failed' AND preview_attempts < 3
        AND preview_at < NOW() - INTERVAL '10 minutes'
      ORDER BY id
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id
  `)
  const rows = (res as unknown as { rows?: Array<Record<string, unknown>> }).rows || []
  if (rows.length) markPreviewPending()
  return rows.length
}

// ============================================================
// 用户系统：资料（个签）/ 警告 / 反馈 / 注销
// ============================================================

export const MAX_SIGNATURE_CHARS = 500
export const MAX_FEEDBACK_BODY_CHARS = 4000
// 昵称：2–20 字符。过长会撑破评论头部、挤压日期与个签，故收紧上限。
export const MAX_DISPLAY_NAME_CHARS = 20

// 内置违禁词兜底表（与 settings.banned_words 合并；不区分大小写、子串匹配）
const DEFAULT_BANNED_WORDS = [
  '赌博', '博彩', '色情', '代开发票', '刷单', '私服', '外挂',
  'fuck', 'shit', 'cunt', 'nigger',
]

export type MyProfileView = {
  userId: string
  email: string
  displayName: string
  signature: string
  signatureUpdatedBy: string | null
  tags: number[]
  fontPref: string
  unreadWarnings: number
  commentsCount: number
  feedbackCount: number
}

export type WarningItem = {
  id: number
  message: string
  issuedBy: string
  readAt: string | null
  createdAt: string
}

export type CommenterAdminView = {
  userId: string
  email: string
  displayName: string
  signature: string
  signatureUpdatedBy: string | null
  tags: number[]
  commentCount: number
  warningCount: number
  createdAt: string | null
  /** 邮箱是否已验证（false = 注册后未点验证链接） */
  confirmed: boolean
}

export type FeedbackAdminItem = {
  id: number
  userId: string
  email: string
  subject: string
  body: string
  status: string
  createdAt: string
  resolvedAt: string | null
  attachments: { id: number; filename: string; mimeType: string; sizeBytes: number }[]
}

/** 读取全部违禁词（内置 + 站点设置），供写操作前校验 */
export async function getBannedWords(): Promise<string[]> {
  try {
    const row = await getSettingsRow()
    const custom = (row.bannedWords || '')
      .split(/[,，、\n\r;；\t]+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 2)
    return [...new Set([...DEFAULT_BANNED_WORDS, ...custom])]
  } catch {
    return DEFAULT_BANNED_WORDS
  }
}

/** 命中违禁词则返回该词（小写），否则 null */
export async function containsBannedWord(text: string): Promise<string | null> {
  const lower = text.toLowerCase()
  for (const word of await getBannedWords()) {
    if (lower.includes(word.toLowerCase())) return word
  }
  return null
}

// ---------- 资料 / 个签 ----------

async function upsertProfile(user: { id: string; email: string; name: string }, displayName?: string) {
  await ensureSchema()
  const name = (displayName ?? user.name ?? '').slice(0, MAX_DISPLAY_NAME_CHARS)
  // 首次插入写入昵称；冲突时只同步邮箱——昵称归 syncDisplayName 单独管理，
  // 不能在这里用登录快照覆盖用户/管理员已改的昵称。
  await useDb()
    .insert(schema.profiles)
    .values({ userId: user.id, email: user.email.toLowerCase(), displayName: name })
    .onConflictDoUpdate({
      target: schema.profiles.userId,
      set: { email: user.email.toLowerCase(), updatedAt: sql`NOW()` },
    })
}

/**
 * 当前用户的资料面板数据（含未读警告数等）。
 * 性能：原实现 = ensureSchema DDL + 一次 upsert 写入 + 4 个串行 SELECT（≈6 个 Neon 往返）。
 * 现在：① 三个计数合并为一条 SQL（子查询），与资料行查询并行（≈1 个往返）；
 * ② 仅当资料行不存在（首次打开面板）才走 ensureSchema + upsert 写路径。
 */
export async function getMyProfile(): Promise<MyProfileView> {
  const user = await getCurrentUser()
  if (!user?.email) throw new Error('请先登录。')

  const profileQuery = () =>
    withDbRetry(
      () => useDb().select().from(schema.profiles).where(eq(schema.profiles.userId, user.id)).limit(1),
      { timeoutMs: 7000 },
    )
  // 三个 count 合并为单条 SQL（一次往返；各子查询互不相关，PG 内部可并行扫）
  const countsQuery = () =>
    withDbRetry(
      () =>
        useDb()
          .select({
            commentsCount: sql<number>`(SELECT count(*)::int FROM comments WHERE user_id = ${user.id} AND status = 'published')`,
            feedbackCount: sql<number>`(SELECT count(*)::int FROM feedback WHERE user_id = ${user.id})`,
            unreadWarnings: sql<number>`(SELECT count(*)::int FROM warnings WHERE user_id = ${user.id} AND read_at IS NULL)`,
          })
          .from(sql`(VALUES (1)) AS v(x)`),
      { timeoutMs: 7000 },
    )

  let profileRows
  let counts: { commentsCount: number; feedbackCount: number; unreadWarnings: number }[]
  try {
    ;[profileRows, counts] = await Promise.all([
      readWithSchemaFallback(profileQuery),
      readWithSchemaFallback(countsQuery),
    ])
  } catch {
    // 极端情况下（如全新库刚部署）读优先重试仍失败：走建表写路径兜底一次
    await ensureSchema()
    await upsertProfile(user)
    ;[profileRows, counts] = await Promise.all([profileQuery(), countsQuery()])
  }
  let profile = profileRows[0]
  if (!profile) {
    // 首次打开面板：创建资料行（写路径，含幂等建表）
    await ensureSchema()
    await upsertProfile(user)
    ;[profile] = await profileQuery()
  }
  const agg = counts[0] ?? { commentsCount: 0, feedbackCount: 0, unreadWarnings: 0 }

  return {
    userId: user.id,
    email: user.email,
    displayName: profile?.displayName || user.name,
    signature: profile?.signature || '',
    signatureUpdatedBy: profile?.signatureUpdatedBy ?? null,
    tags: parseTagIds(profile?.tags || ''),
    fontPref: profile?.fontPref || '',
    unreadWarnings: agg.unreadWarnings ?? 0,
    commentsCount: agg.commentsCount ?? 0,
    feedbackCount: agg.feedbackCount ?? 0,
  }
}

/** 保存本人个签（Markdown；违禁词检测；长度上限） */
export async function saveMySignature(signatureRaw: string): Promise<{ signature: string; updatedBy: string | null }> {
  const user = await getCurrentUser()
  if (!user?.email) throw new Error('请先登录。')
  const signature = signatureRaw.slice(0, MAX_SIGNATURE_CHARS)
  const banned = await containsBannedWord(signature)
  if (banned) throw new Error(`个签包含违禁内容（命中词：${banned}），请修改后重试。`)
  await ensureSchema()
  await upsertProfile(user)
  await useDb()
    .update(schema.profiles)
    .set({ signature, signatureUpdatedBy: null, updatedAt: sql`NOW()` })
    .where(eq(schema.profiles.userId, user.id))
  return { signature, updatedBy: null }
}

/** 合法字体偏好 id 白名单（'' = 网站默认；与 src/lib/font-prefs.ts 保持一致） */
const FONT_PREF_IDS = new Set([
  'zh-sans', 'zh-serif', 'zh-wenkai',
  'zh-smiley', 'zh-kuaile', 'zh-mashan', 'zh-lisu',
  'en-inter', 'en-lora',
  'en-playfair', 'en-syne', 'en-caveat',
  'ru-inter', 'ru-manrope', 'ru-ptserif',
  'ru-yeseva', 'ru-marck',
])

/** 保存本人字体偏好（白名单校验；'' 即取消字体、恢复默认） */
export async function saveMyFontPref(fontPrefRaw: string): Promise<{ fontPref: string }> {
  const user = await getCurrentUser()
  if (!user?.email) throw new Error('请先登录。')
  const fontPref = fontPrefRaw || ''
  if (fontPref && !FONT_PREF_IDS.has(fontPref)) throw new Error('不支持的字体选项。')
  await ensureSchema()
  await upsertProfile(user)
  await useDb()
    .update(schema.profiles)
    .set({ fontPref, updatedAt: sql`NOW()` })
    .where(eq(schema.profiles.userId, user.id))
  return { fontPref }
}

/**
 * 修改昵称：同步 users.displayName、profiles 与全部历史评论署名。
 * 服务端做长度与违禁词校验，并刷新当前请求的用户缓存。
 */
export async function syncDisplayName(displayName?: string): Promise<{ displayName: string; updatedComments: number }> {
  const user = await getCurrentUser()
  if (!user?.email) throw new Error('请先登录。')
  const name = (displayName?.trim() || user.name || '').slice(0, MAX_DISPLAY_NAME_CHARS)
  if (!name) throw new Error('昵称不能为空。')
  const banned = await containsBannedWord(name)
  if (banned) throw new Error(`昵称包含违禁内容（命中词：${banned}）。`)
  await ensureSchema()
  await upsertProfile(user, name)
  // 账户表昵称（getCurrentUser 的权威来源）
  await useDb()
    .update(schema.users)
    .set({ displayName: name })
    .where(eq(schema.users.id, user.id))
  invalidateUserCache(user.id)
  // upsert 冲突时不覆盖昵称，这里显式同步（新插入行本就是该值，幂等）
  await useDb()
    .update(schema.profiles)
    .set({ displayName: name, updatedAt: sql`NOW()` })
    .where(eq(schema.profiles.userId, user.id))
  const updated = await useDb()
    .update(schema.comments)
    .set({ userName: name })
    .where(sql`${schema.comments.userId} = ${user.id} OR LOWER(${schema.comments.userEmail}) = LOWER(${user.email})`)
  return { displayName: name, updatedComments: updated.rowCount ?? 0 }
}

/**
 * 评论者资料注入：个签 + 身份标签合并为【单条】profiles 查询。
 * 此前评论列表/发表/编辑各发两条串行 SQL（getSignatureMap + getTagsMap），
 * CF→Neon 每个串行往返 200ms+，合并后省下一整次往返。
 * 读优先（稳态零 DDL）+ 硬超时重试。
 */
export async function getCommenterMaps(userIds: string[]): Promise<{
  signatureMap: Record<string, string>
  tagsMap: Record<string, number[]>
}> {
  const ids = [...new Set(userIds.filter((id) => id && !id.startsWith('deleted')))]
  if (ids.length === 0) return { signatureMap: {}, tagsMap: {} }
  const rows = await readWithSchemaFallback(() =>
    withDbRetry(
      () =>
        useDb()
          .select({ userId: schema.profiles.userId, signature: schema.profiles.signature, tags: schema.profiles.tags })
          .from(schema.profiles)
          .where(inArray(schema.profiles.userId, ids)),
      { timeoutMs: 7000 },
    ),
  )
  const signatureMap: Record<string, string> = {}
  const tagsMap: Record<string, number[]> = {}
  for (const r of rows) {
    if (r.signature) signatureMap[r.userId] = r.signature
    tagsMap[r.userId] = parseTagIds(r.tags)
  }
  return { signatureMap, tagsMap }
}

export async function getSignatureMap(userIds: string[]): Promise<Record<string, string>> {
  return (await getCommenterMaps(userIds)).signatureMap
}

// ---------- 警告 ----------

export async function listMyWarnings(): Promise<WarningItem[]> {
  const user = await getCurrentUser()
  if (!user?.email) throw new Error('请先登录。')
  const rows = await readWithSchemaFallback(() =>
    withDbRetry(
      () =>
        useDb()
          .select()
          .from(schema.warnings)
          .where(eq(schema.warnings.userId, user.id))
          .orderBy(desc(schema.warnings.createdAt))
          .limit(100),
      { timeoutMs: 7000 },
    ),
  )
  return rows.map((r) => ({
    id: r.id,
    message: r.message,
    issuedBy: r.issuedBy,
    readAt: r.readAt ? new Date(r.readAt).toISOString() : null,
    createdAt: new Date(r.createdAt).toISOString(),
  }))
}

export async function markMyWarningsRead(): Promise<{ ok: true }> {
  const user = await getCurrentUser()
  if (!user?.email) throw new Error('请先登录。')
  await useDb()
    .update(schema.warnings)
    .set({ readAt: sql`NOW()` })
    .where(and(eq(schema.warnings.userId, user.id), isNull(schema.warnings.readAt)))
  return { ok: true }
}

// ---------- 反馈 ----------

export async function insertFeedbackAttachment(input: {
  filename: string
  mimeType: string
  sizeBytes: number
  base64Content: string
}): Promise<{ id: number; filename: string; sizeBytes: number }> {
  const user = await getCurrentUser()
  if (!user?.email) throw new Error('请先登录后再上传附件。')
  if (input.sizeBytes === 0) throw new Error('文件为空。')
  if (input.sizeBytes > MAX_ATTACHMENT_BYTES) {
    throw new Error(`附件超过大小上限（${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB）。`)
  }
  // 类型白名单：截图/文档/压缩包
  const allowed = /^(image\/|application\/pdf|application\/zip|text\/|application\/octet-stream)/i
  if (!allowed.test(input.mimeType)) {
    throw new Error('仅支持图片、PDF、文本或压缩包附件。')
  }
  await ensureSchema()
  const [row] = await useDb()
    .insert(schema.feedbackAttachments)
    .values({
      feedbackId: null,
      filename: input.filename.slice(0, 200),
      content: input.base64Content,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      ownerId: user.id,
    })
    .returning({ id: schema.feedbackAttachments.id })
  return { id: row.id, filename: input.filename, sizeBytes: input.sizeBytes }
}

/** 反馈附件下载鉴权：仅附件所属反馈的提交人或管理员可取 */
export async function getFeedbackAttachmentRow(id: number): Promise<{
  filename: string
  mimeType: string
  content: string
  sizeBytes: number
} | null> {
  const user = await getCurrentUser()
  if (!user?.email) throw new Error('请先登录。')
  const [row] = await useDb()
    .select()
    .from(schema.feedbackAttachments)
    .where(eq(schema.feedbackAttachments.id, id))
    .limit(1)
  if (!row) return null
  const status = await getAdminStatus()
  const owner = row.ownerId === user.id
  if (!status.isAdmin && !owner) throw new Error('无权访问该附件。')
  return { filename: row.filename, mimeType: row.mimeType, content: row.content, sizeBytes: row.sizeBytes }
}

/** 移除"已上传但尚未随反馈提交"的附件（仅限本人的孤儿行；已归属反馈的不可删） */
export async function discardFeedbackAttachment(id: number): Promise<{ ok: true }> {
  const user = await getCurrentUser()
  if (!user?.email) throw new Error('请先登录。')
  await ensureSchema()
  await useDb()
    .delete(schema.feedbackAttachments)
    .where(and(
      eq(schema.feedbackAttachments.id, id),
      eq(schema.feedbackAttachments.ownerId, user.id),
      isNull(schema.feedbackAttachments.feedbackId),
    ))
  return { ok: true }
}

export async function submitFeedback(input: { subject: string; body: string; attachmentIds: number[] }): Promise<{ id: number }> {
  const user = await getCurrentUser()
  if (!user?.email) throw new Error('请先登录。')
  const subject = input.subject.trim().slice(0, 120)
  const body = input.body.trim().slice(0, MAX_FEEDBACK_BODY_CHARS)
  if (!subject) throw new Error('请填写反馈标题。')
  if (body.length < 2) throw new Error('请填写反馈内容（至少 2 个字符）。')
  const banned = await containsBannedWord(`${subject}\n${body}`)
  if (banned) throw new Error(`反馈内容包含违禁内容（命中词：${banned}），请修改后重试。`)
  const ids = input.attachmentIds.filter((n) => Number.isInteger(n) && n > 0).slice(0, 6)
  await ensureSchema()
  const [row] = await useDb()
    .insert(schema.feedback)
    .values({ userId: user.id, email: user.email.toLowerCase(), subject, body })
    .returning({ id: schema.feedback.id })
  if (ids.length > 0) {
    // 仅绑定本人上传且尚未归属的附件，防止 IDOR 绑定他人附件
    await useDb()
      .update(schema.feedbackAttachments)
      .set({ feedbackId: row.id })
      .where(and(inArray(schema.feedbackAttachments.id, ids), eq(schema.feedbackAttachments.ownerId, user.id), isNull(schema.feedbackAttachments.feedbackId)))
  }
  return { id: row.id }
}

// ---------- 注销（内容保留 + 身份断联） ----------

export async function anonymizeAccount(): Promise<{
  anonymizedComments: number
  deletedFeedback: number
  accountDeleted: boolean
}> {
  const user = await getCurrentUser()
  if (!user?.email) throw new Error('请先登录。')
  await ensureSchema()
  // 1) 评论内容保留（讨论结构完整），身份信息断联：署名匿名、邮箱清空、归属改为 'deleted'
  const updated = await useDb()
    .update(schema.comments)
    .set({ userName: '已注销用户', userEmail: '', userId: 'deleted' })
    .where(sql`${schema.comments.userId} = ${user.id} OR LOWER(${schema.comments.userEmail}) = LOWER(${user.email})`)
  // 2) 个人资料与警告删除
  await useDb().delete(schema.profiles).where(eq(schema.profiles.userId, user.id))
  await useDb().delete(schema.warnings).where(eq(schema.warnings.userId, user.id))
  // 3) 反馈及其附件、未提交的孤儿附件全部删除
  const fbRows = await useDb().select({ id: schema.feedback.id }).from(schema.feedback).where(eq(schema.feedback.userId, user.id))
  const fbIds = fbRows.map((r) => r.id)
  if (fbIds.length > 0) {
    await useDb().delete(schema.feedbackAttachments).where(inArray(schema.feedbackAttachments.feedbackId, fbIds))
  }
  const deletedFeedback = await useDb().delete(schema.feedback).where(eq(schema.feedback.userId, user.id))
  await useDb().delete(schema.feedbackAttachments).where(eq(schema.feedbackAttachments.ownerId, user.id))

  // 4) 删除自建账户（评论已断联，users 行可以直接删）
  await useDb().delete(schema.users).where(eq(schema.users.id, user.id))
  invalidateUserCache(user.id)
  return { anonymizedComments: updated.rowCount ?? 0, deletedFeedback: deletedFeedback.rowCount ?? 0, accountDeleted: true }
}

// ============================================================
// 管理员：评论者管理 / 警告 / 反馈处理
// ============================================================

export async function adminListCommenters(actor?: string): Promise<CommenterAdminView[]> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  // 读优先（稳态零 DDL）+ 超时重试
  // 以 users 表为主（含未验证账号），再合并历史上没有 users 行的评论者
  const { userRows, agg, profileRows, warnRows } = await readWithSchemaFallback(() =>
    withDbRetry(
      async () => {
        const db = useDb()
        const [users, commentsAgg, profiles, warningsAgg] = await Promise.all([
          db
            .select({
              userId: schema.users.id,
              email: schema.users.email,
              displayName: schema.users.displayName,
              confirmedAt: schema.users.confirmedAt,
              createdAt: schema.users.createdAt,
            })
            .from(schema.users),
          db
            .select({
              userId: schema.comments.userId,
              userName: sql<string>`max(${schema.comments.userName})`,
              email: sql<string>`max(${schema.comments.userEmail})`,
              commentCount: sql<number>`count(*)::int`,
            })
            .from(schema.comments)
            .where(and(eq(schema.comments.status, 'published'), sql`${schema.comments.userId} NOT LIKE 'deleted%'`))
            .groupBy(schema.comments.userId),
          db.select().from(schema.profiles),
          db
            .select({ userId: schema.warnings.userId, n: sql<number>`count(*)::int` })
            .from(schema.warnings)
            .groupBy(schema.warnings.userId),
        ])
        return { userRows: users, agg: commentsAgg, profileRows: profiles, warnRows: warningsAgg }
      },
      { timeoutMs: 8000 },
    ),
  )
  const profileMap = new Map(profileRows.map((p) => [p.userId, p]))
  const warnMap = new Map(warnRows.map((w) => [w.userId, w.n]))
  const aggMap = new Map(agg.map((r) => [r.userId, r]))
  const rows: CommenterAdminView[] = []
  const seen = new Set<string>()
  for (const u of userRows) {
    const p = profileMap.get(u.userId)
    const a = aggMap.get(u.userId)
    rows.push({
      userId: u.userId,
      email: (p?.email || u.email || a?.email || '').toLowerCase(),
      displayName: p?.displayName || u.displayName || a?.userName || '',
      signature: p?.signature || '',
      signatureUpdatedBy: p?.signatureUpdatedBy ?? null,
      tags: parseTagIds(p?.tags || ''),
      commentCount: a?.commentCount ?? 0,
      warningCount: warnMap.get(u.userId) ?? 0,
      createdAt: u.createdAt ? new Date(u.createdAt).toISOString() : null,
      confirmed: u.confirmedAt != null,
    })
    seen.add(u.userId)
  }
  // 历史评论者（没有对应 users 行，例如早期迁移数据）：仍然列出，视为已验证
  for (const a of agg) {
    if (seen.has(a.userId)) continue
    const p = profileMap.get(a.userId)
    rows.push({
      userId: a.userId,
      email: (p?.email || a.email || '').toLowerCase(),
      displayName: p?.displayName || a.userName,
      signature: p?.signature || '',
      signatureUpdatedBy: p?.signatureUpdatedBy ?? null,
      tags: parseTagIds(p?.tags || ''),
      commentCount: a.commentCount,
      warningCount: warnMap.get(a.userId) ?? 0,
      createdAt: p?.createdAt ? new Date(p.createdAt).toISOString() : null,
      confirmed: true,
    })
  }
  // 未验证账号排在最前，方便管理员处理；其余按评论数降序
  return rows.sort((a, b) => Number(a.confirmed) - Number(b.confirmed) || b.commentCount - a.commentCount)
}

/** 管理员修改/清空他人个签（管理行为不做违禁词拦截——用于处置违规内容） */
export async function adminSetSignature(userId: string, signature: string, actor?: string): Promise<{ signature: string; updatedBy: string }> {
  const admin = actor ? { email: actor } : await requireAdmin()
  if (!userId || userId.startsWith('deleted')) throw new Error('目标用户不存在。')
  await ensureSchema()
  const sig = signature.slice(0, MAX_SIGNATURE_CHARS)
  // upsert 后再更新：用户可能从未打开过资料面板
  await useDb()
    .insert(schema.profiles)
    .values({ userId, email: '', displayName: '' })
    .onConflictDoNothing({ target: schema.profiles.userId })
  await useDb()
    .update(schema.profiles)
    .set({ signature: sig, signatureUpdatedBy: admin.email, updatedAt: sql`NOW()` })
    .where(eq(schema.profiles.userId, userId))
  return { signature: sig, updatedBy: admin.email }
}

export async function adminIssueWarning(input: { userId: string; message: string }, actor?: string): Promise<{ id: number }> {
  const admin = actor ? { email: actor } : await requireAdmin()
  const userId = input.userId.trim()
  const message = input.message.trim().slice(0, 500)
  if (!userId || userId.startsWith('deleted')) throw new Error('目标用户不存在。')
  if (message.length < 2) throw new Error('警告内容至少 2 个字符。')
  await ensureSchema()
  // 目标邮箱取资料表或评论表（profiles 可能不存在）
  let email = ''
  const [p] = await useDb().select().from(schema.profiles).where(eq(schema.profiles.userId, userId)).limit(1)
  if (p?.email) email = p.email
  if (!email) {
    const [c] = await useDb().select().from(schema.comments).where(eq(schema.comments.userId, userId)).limit(1)
    email = (c?.userEmail || '').toLowerCase()
  }
  const [row] = await useDb()
    .insert(schema.warnings)
    .values({ userId, email, message, issuedBy: admin.email })
    .returning({ id: schema.warnings.id })
  return { id: row.id }
}

/** 管理员手动将账号标记为已验证（验证邮件丢失或无法送达时的兜底） */
export async function adminConfirmUser(userId: string, actor?: string): Promise<{ ok: true }> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  if (!userId || userId.startsWith('deleted')) throw new Error('目标用户不存在。')
  await ensureSchema()
  const updated = await useDb()
    .update(schema.users)
    .set({ confirmedAt: sql`NOW()`, confirmTokenHash: null, confirmExpires: null })
    .where(and(eq(schema.users.id, userId), isNull(schema.users.confirmedAt)))
    .returning({ id: schema.users.id })
  if (updated.length === 0) {
    const [exists] = await useDb().select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, userId)).limit(1)
    if (!exists) throw new Error('目标用户不存在。')
  }
  return { ok: true }
}

export async function adminListFeedback(actor?: string): Promise<FeedbackAdminItem[]> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  // 读优先（稳态零 DDL）+ 超时重试
  const rows = await readWithSchemaFallback(() =>
    withDbRetry(
      () =>
        useDb()
          .select()
          .from(schema.feedback)
          .orderBy(desc(schema.feedback.createdAt))
          .limit(200),
      { timeoutMs: 8000 },
    ),
  )
  if (rows.length === 0) return []
  const fbIds = rows.map((r) => r.id)
  // 只取元数据列：content 是 base64 大字段，列表不需要（原 .select() 会把附件内容全量拉回）
  const atts = await readWithSchemaFallback(() =>
    withDbRetry(
      () =>
        useDb()
          .select({
            id: schema.feedbackAttachments.id,
            feedbackId: schema.feedbackAttachments.feedbackId,
            filename: schema.feedbackAttachments.filename,
            mimeType: schema.feedbackAttachments.mimeType,
            sizeBytes: schema.feedbackAttachments.sizeBytes,
          })
          .from(schema.feedbackAttachments)
          .where(inArray(schema.feedbackAttachments.feedbackId, fbIds)),
      { timeoutMs: 7000 },
    ),
  )
  return rows.map((r) => ({
    id: r.id,
    userId: r.userId,
    email: r.email,
    subject: r.subject,
    body: r.body,
    status: r.status,
    createdAt: new Date(r.createdAt).toISOString(),
    resolvedAt: r.resolvedAt ? new Date(r.resolvedAt).toISOString() : null,
    attachments: atts
      .filter((a) => a.feedbackId === r.id)
      .map((a) => ({ id: a.id, filename: a.filename, mimeType: a.mimeType, sizeBytes: a.sizeBytes })),
  }))
}

export async function adminSetFeedbackStatus(id: number, status: 'open' | 'resolved' | 'dismissed', actor?: string): Promise<{ ok: true }> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  await useDb()
    .update(schema.feedback)
    .set({ status, resolvedAt: status === 'open' ? null : sql`NOW()` })
    .where(eq(schema.feedback.id, id))
  return { ok: true }
}

/** 反馈附件下载 URL（复用 /api/comments 路由分发） */
export function feedbackFileUrl(id: number) {
  return `/api/comments?action=feedbackFile&id=${encodeURIComponent(id)}`
}

// ============================================================
// 身份标签
// ============================================================

export type UserTag = { id: number; name: string; color: string; effect: 'solid' | 'glow' | 'gradient' | 'outline' }

const TAG_EFFECTS = new Set(['solid', 'glow', 'gradient', 'outline'])

function parseTagIds(raw: string): number[] {
  return raw.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n) && n > 0)
}

/** 全部标签定义（公开：评论区/用户中心渲染标签时需要） */
export async function listUserTags(): Promise<UserTag[]> {
  if (!isDbConfigured()) return []
  const rows = await readWithSchemaFallback(() =>
    withDbRetry(() => useDb().select().from(schema.userTags).orderBy(schema.userTags.id), { timeoutMs: 7000 }),
  ).catch(() => [])
  return rows.map((r) => ({ id: r.id, name: r.name, color: r.color, effect: (r.effect as UserTag['effect']) || 'solid' }))
}

export async function createUserTag(input: { name: string; color: string; effect: string }, actor?: string): Promise<UserTag> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  await ensureSchema()
  const name = input.name.trim().slice(0, 20)
  if (!name) throw new Error('标签名不能为空。')
  const effect = TAG_EFFECTS.has(input.effect) ? input.effect : 'solid'
  const color = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(input.color) ? input.color : '#7c3aed'
  const [row] = await useDb()
    .insert(schema.userTags)
    .values({ name, color, effect })
    .onConflictDoNothing({ target: schema.userTags.name })
    .returning()
  if (!row) throw new Error('标签名已存在。')
  return { id: row.id, name: row.name, color: row.color, effect: row.effect as UserTag['effect'] }
}

export async function updateUserTag(id: number, input: { name?: string; color?: string; effect?: string }, actor?: string): Promise<UserTag> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  await ensureSchema()
  const set: Record<string, unknown> = {}
  if (input.name !== undefined) {
    const name = input.name.trim().slice(0, 20)
    if (!name) throw new Error('标签名不能为空。')
    set.name = name
  }
  if (input.color !== undefined) set.color = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(input.color) ? input.color : '#7c3aed'
  if (input.effect !== undefined) set.effect = TAG_EFFECTS.has(input.effect) ? input.effect : 'solid'
  if (Object.keys(set).length === 0) throw new Error('没有需要更新的字段。')
  const [row] = await useDb().update(schema.userTags).set(set).where(eq(schema.userTags.id, id)).returning()
  if (!row) throw new Error('标签不存在。')
  return { id: row.id, name: row.name, color: row.color, effect: row.effect as UserTag['effect'] }
}

export async function deleteUserTag(id: number, actor?: string): Promise<{ ok: true }> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  await ensureSchema()
  await useDb().delete(schema.userTags).where(eq(schema.userTags.id, id))
  // 同步清理所有用户资料中对该标签的引用
  const all = await useDb().select({ userId: schema.profiles.userId, tags: schema.profiles.tags }).from(schema.profiles)
  for (const p of all) {
    const ids = parseTagIds(p.tags).filter((t) => t !== id)
    await useDb().update(schema.profiles).set({ tags: ids.join(',') }).where(eq(schema.profiles.userId, p.userId))
  }
  return { ok: true }
}

/** 给用户设置标签（覆盖式；tagIds 为空表示清空） */
export async function setUserTags(userId: string, tagIds: number[], actor?: string): Promise<{ tags: number[] }> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  if (!userId || userId.startsWith('deleted')) throw new Error('目标用户不存在。')
  await ensureSchema()
  const valid = Array.from(new Set(tagIds.filter((n) => Number.isFinite(n) && n > 0)))
  await useDb()
    .insert(schema.profiles)
    .values({ userId, email: '', displayName: '' })
    .onConflictDoNothing({ target: schema.profiles.userId })
  await useDb()
    .update(schema.profiles)
    .set({ tags: valid.join(','), updatedAt: sql`NOW()` })
    .where(eq(schema.profiles.userId, userId))
  return { tags: valid }
}

/** 批量取用户的标签 id 列表（评论注入用；走合并后的单查询 getCommenterMaps） */
export async function getTagsMap(userIds: string[]): Promise<Record<string, number[]>> {
  if (userIds.length === 0) return {}
  return (await getCommenterMaps(userIds)).tagsMap
}

// ============================================================
// 个人评论管理 / 管理员评论搜索
// ============================================================

export type UserComment = {
  id: number
  postSlug: string
  postTitle: string
  body: string
  createdAt: string
  editedAt: string | null
  status: string
  userName: string
  userId: string
}

/** 静态文章标题表（构建时常量，零 DB 往返） */
const STATIC_TITLE_MAP: Record<string, string> = Object.fromEntries(allPosts.map((p) => [p.slug, p.title]))

/**
 * 批量取文章标题（静态 + 数据库）。
 * 性能：此前每次都调 listPublishedPosts() 拉全量文章（含 content 正文大字段，
 * 实测 payload 166～480ms），而评论搜索只需要 slug→title。
 * 现在静态标题直接命中内存；DB 仅对缺失 slug 做一次两列 inArray 查询。
 */
async function getPostTitleMap(slugs: string[]): Promise<Record<string, string>> {
  const map: Record<string, string> = {}
  const uniq = [...new Set(slugs.filter(Boolean))]
  if (uniq.length === 0) return map
  const missing: string[] = []
  for (const s of uniq) {
    if (STATIC_TITLE_MAP[s]) map[s] = STATIC_TITLE_MAP[s]
    else missing.push(s)
  }
  if (missing.length > 0 && isDbConfigured()) {
    const rows = await readWithSchemaFallback(() =>
      withDbRetry(
        () =>
          useDb()
            .select({ slug: schema.posts.slug, title: schema.posts.title })
            .from(schema.posts)
            .where(and(eq(schema.posts.status, 'published'), inArray(schema.posts.slug, missing)))
            .limit(500),
        { timeoutMs: 7000 },
      ),
    ).catch(() => [])
    for (const r of rows) map[r.slug] = r.title
  }
  return map
}

// ============================================================
// 网络工具分享：多 IP 链接
// 每条链接允许 N 个不同 IP（默认 10）"同时"访问；同一 IP（如校园 NAT）
// 下设备数不限。cookie 绑定「IP + 设备密钥」，离开该 IP 即失效；
// 超过 NET_SHARE_STALE_DAYS 未访问的 IP 自动释放槽位
// ============================================================

export const SHARE_COOKIE_NAME = 'sg_share'
export const SHARE_COOKIE_MAX_AGE = 30 * 24 * 60 * 60 // 30 天
const NET_SHARE_STALE_DAYS = 60

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return toHex(new Uint8Array(buf))
}

function normalizeClientIp(raw: string | null | undefined): string {
  const ip = (raw || '').trim()
  return ip || 'unknown'
}

/** IP 加盐哈希：盐为站点 tokenSecret，防止 IPv4 空间小被暴力反查 */
async function clientIpHash(ip: string): Promise<string> {
  const salt = await getTokenSecret()
  return sha256Hex(`${ip}|${salt}`)
}

export async function getNetShareEnabled(): Promise<boolean> {
  if (!isDbConfigured()) return false
  const rows = await readWithSchemaFallback(() =>
    useDb()
      .select({ v: schema.settings.netShareEnabled })
      .from(schema.settings)
      .where(eq(schema.settings.id, 1))
      .limit(1),
  )
  return rows[0]?.v === true
}

export type NetShareLinkInfo = {
  id: string
  createdAt: string
  lastUsedAt: string | null
  maxIps: number
  ipCount: number
}

/** 各链接的唯一 IP 计数：单条分组查询，避免 N+1 */
async function getNetIpCounts(): Promise<Record<string, number>> {
  // raw execute 返回 QueryResult 对象（fullResults），行在 .rows 里——不能直接当数组遍历
  const res = await useDb().execute(sql`
    SELECT link_id AS "linkId", COUNT(DISTINCT ip_hash)::int AS "ipCount"
    FROM net_share_bindings GROUP BY link_id
  `)
  const rows = (res as unknown as { rows?: Array<{ linkId: string; ipCount: number }> }).rows || []
  const out: Record<string, number> = {}
  for (const r of rows) out[r.linkId] = r.ipCount
  return out
}

export async function listNetShareLinks(): Promise<{ enabled: boolean; links: NetShareLinkInfo[] }> {
  await requireAdmin()
  const [enabled, rows, counts] = await Promise.all([
    getNetShareEnabled(),
    readWithSchemaFallback(() => useDb().select().from(schema.netShareLinks).orderBy(schema.netShareLinks.createdAt)),
    getNetIpCounts().catch(() => ({}) as Record<string, number>),
  ])
  return {
    enabled,
    links: rows.map((r) => ({
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      lastUsedAt: r.lastUsedAt ? r.lastUsedAt.toISOString() : null,
      maxIps: r.maxIps,
      ipCount: counts[r.id] ?? 0,
    })),
  }
}

/** 新建分享链接。明文 token 仅在此返回一次（DB 只存哈希），供管理员复制分发。 */
export async function createNetShareLink(maxIps = 10): Promise<{ id: string; token: string }> {
  await requireAdmin()
  const n = Math.min(100, Math.max(1, Math.floor(maxIps) || 10))
  const id = randomHex(6)
  const token = randomHex(32)
  const tokenHash = await sha256Hex(token)
  await readWithSchemaFallback(() => useDb().insert(schema.netShareLinks).values({ id, tokenHash, maxIps: n }))
  return { id, token }
}

export async function deleteNetShareLink(id: string): Promise<void> {
  await requireAdmin()
  await useDb().delete(schema.netShareLinks).where(eq(schema.netShareLinks.id, id))
}

/** 重置全部绑定：所有已访问 IP 的 cookie 立即失效，槽位全部释放 */
export async function resetNetShareLink(id: string): Promise<void> {
  await requireAdmin()
  await useDb().delete(schema.netShareBindings).where(eq(schema.netShareBindings.linkId, id))
}

/** 修改链接的 IP 上限（调小不会立即踢人，只阻止新 IP） */
export async function setNetShareMaxIps(id: string, maxIps: number): Promise<void> {
  await requireAdmin()
  const n = Math.min(100, Math.max(1, Math.floor(maxIps) || 10))
  await useDb()
    .update(schema.netShareLinks)
    .set({ maxIps: n })
    .where(eq(schema.netShareLinks.id, id))
}

/** 分享模式总开关；关闭时删除全部链接（cascade 删绑定），开启且无链接时自动补一条。 */
export async function setNetShareEnabled(enabled: boolean): Promise<{ token?: string }> {
  await requireAdmin()
  await readWithSchemaFallback(() =>
    useDb()
      .update(schema.settings)
      .set({ netShareEnabled: enabled, updatedAt: sql`NOW()` })
      .where(eq(schema.settings.id, 1)),
  )
  _settingsCache = null
  if (!enabled) {
    await useDb().delete(schema.netShareLinks)
    return {}
  }
  const existing = await useDb().select({ id: schema.netShareLinks.id }).from(schema.netShareLinks).limit(1)
  if (existing.length > 0) return {}
  const id = randomHex(6)
  const token = randomHex(32)
  const tokenHash = await sha256Hex(token)
  await useDb().insert(schema.netShareLinks).values({ id, tokenHash })
  return { token }
}

/** 链接级最近使用时间（低频更新） */
async function touchNetShareLink(linkId: string): Promise<void> {
  await useDb()
    .update(schema.netShareLinks)
    .set({ lastUsedAt: sql`NOW()` })
    .where(eq(schema.netShareLinks.id, linkId))
}

/** 删除长期未访问的绑定，释放 IP 槽位 */
async function pruneStaleNetBindings(linkId: string): Promise<void> {
  const days = Math.floor(NET_SHARE_STALE_DAYS)
  await useDb().execute(sql`
    DELETE FROM net_share_bindings
    WHERE link_id = ${linkId}
      AND last_used_at < NOW() - INTERVAL '${sql.raw(String(days))} days'
  `)
}

async function countDistinctNetIps(linkId: string): Promise<number> {
  const res = await useDb().execute(sql`
    SELECT COUNT(DISTINCT ip_hash)::int AS "ipCount"
    FROM net_share_bindings WHERE link_id = ${linkId}
  `)
  const rows = (res as unknown as { rows?: Array<{ ipCount: number }> }).rows || []
  return rows[0]?.ipCount ?? 0
}

/** 校验某 cookie 是否为该链接、该 IP 下的有效设备；低频刷新使用时间 */
async function verifyNetShareBinding(linkId: string, cookieValue: string | null, ip: string): Promise<boolean> {
  const [id, secret] = (cookieValue || '').split('.')
  if (id !== linkId || !secret || !/^[0-9a-f]{64}$/.test(secret)) return false
  const rows = await useDb()
    .select({ id: schema.netShareBindings.id, lastUsedAt: schema.netShareBindings.lastUsedAt })
    .from(schema.netShareBindings)
    .where(
      and(
        eq(schema.netShareBindings.linkId, linkId),
        eq(schema.netShareBindings.ipHash, await clientIpHash(ip)),
        eq(schema.netShareBindings.secretHash, await sha256Hex(secret)),
      ),
    )
    .limit(1)
  const b = rows[0]
  if (!b) return false
  if (Date.now() - b.lastUsedAt.getTime() > 5 * 60_000) {
    await useDb()
      .update(schema.netShareBindings)
      .set({ lastUsedAt: sql`NOW()` })
      .where(eq(schema.netShareBindings.id, b.id))
      .catch(() => undefined)
    await touchNetShareLink(linkId).catch(() => undefined)
  }
  return true
}

export type NetShareClaimResult =
  | { status: 'bound'; id: string; secret: string } // 新设备绑定成功，需种 cookie
  | { status: 'ok' } // cookie 有效
  | { status: 'invalid' } // token 无效/链接已删除
  | { status: 'disabled' } // 分享模式已关闭
  | { status: 'full'; used: number; max: number } // IP 槽位已满

/** 打开分享链接：校验 token，按 IP 绑定设备密钥 */
export async function claimNetShareLink(
  token: string,
  cookieValue: string | null,
  clientIpRaw: string | null,
): Promise<NetShareClaimResult> {
  if (!isDbConfigured()) return { status: 'invalid' }
  if (!/^[0-9a-f]{64}$/.test(token)) return { status: 'invalid' }
  const ip = normalizeClientIp(clientIpRaw)
  const rows = await readWithSchemaFallback(async () =>
    useDb()
      .select()
      .from(schema.netShareLinks)
      .where(eq(schema.netShareLinks.tokenHash, await sha256Hex(token)))
      .limit(1),
  )
  const link = rows[0]
  if (!link) return { status: 'invalid' }
  if (!(await getNetShareEnabled())) return { status: 'disabled' }

  // 已持有有效 cookie（同 IP）→ 放行
  if (await verifyNetShareBinding(link.id, cookieValue, ip)) return { status: 'ok' }

  const ipHash = await clientIpHash(ip)
  const sameIp = await useDb()
    .select({ id: schema.netShareBindings.id })
    .from(schema.netShareBindings)
    .where(and(eq(schema.netShareBindings.linkId, link.id), eq(schema.netShareBindings.ipHash, ipHash)))
    .limit(1)
  let admitted = sameIp.length > 0 // 同 IP 新设备/cookie 丢失：不占新槽位

  if (!admitted) {
    await pruneStaleNetBindings(link.id)
    const ipCount = await countDistinctNetIps(link.id)
    if (ipCount >= link.maxIps) return { status: 'full', used: ipCount, max: link.maxIps }
    admitted = true
  }

  const secret = randomHex(32)
  await useDb().insert(schema.netShareBindings).values({
    linkId: link.id,
    ipHash,
    secretHash: await sha256Hex(secret),
  })
  await touchNetShareLink(link.id).catch(() => undefined)
  return { status: 'bound', id: link.id, secret }
}

/** /share 页面自检：cookie 是本 IP 下该链接的有效设备 */
export async function verifyNetShareCookie(
  cookieValue: string | null,
  clientIpRaw: string | null,
): Promise<boolean> {
  if (!isDbConfigured()) return false
  const [id, secret] = (cookieValue || '').split('.')
  if (!id || !secret || !/^[0-9a-f]{12}$/.test(id) || !/^[0-9a-f]{64}$/.test(secret)) return false
  if (!(await getNetShareEnabled())) return false
  return verifyNetShareBinding(id, cookieValue, normalizeClientIp(clientIpRaw))
}

/** 当前用户的评论列表（不含个签；支持关键词搜正文） */
export async function listMyComments(keyword = ''): Promise<UserComment[]> {
  const user = await getCurrentUser()
  if (!user?.email) throw new Error('请先登录。')
  const kw = keyword.trim()
  // 读优先（稳态零 DDL）+ 硬超时重试：搜索面板每次击键防抖后都会打一次，不能挂死
  const rows = await readWithSchemaFallback(() =>
    withDbRetry(
      () => {
        const conds = [eq(schema.comments.userId, user.id), eq(schema.comments.status, 'published')]
        if (kw) conds.push(ilike(schema.comments.body, `%${kw}%`))
        return useDb()
          .select()
          .from(schema.comments)
          .where(and(...conds))
          .orderBy(desc(schema.comments.createdAt))
          .limit(200)
      },
      { timeoutMs: 8000 },
    ),
  )
  const titleMap = await getPostTitleMap(rows.map((r) => r.postSlug))
  return rows.map((r) => ({
    id: r.id,
    postSlug: r.postSlug,
    postTitle: titleMap[r.postSlug] || r.postSlug,
    body: r.body,
    createdAt: new Date(r.createdAt).toISOString(),
    editedAt: r.editedAt ? new Date(r.editedAt).toISOString() : null,
    status: r.status,
    userName: r.userName,
    userId: r.userId,
  }))
}

/** 管理员评论搜索：scope=mine|all|user；普通用户仅 mine */
export async function adminListComments(input: {
  scope: 'mine' | 'all' | 'user'
  userId?: string
  keyword?: string
}): Promise<UserComment[]> {
  const admin = await requireAdmin()
  const kw = (input.keyword || '').trim()
  const neon = async () => {
    const rows = await readWithSchemaFallback(() =>
      withDbRetry(
        () => {
          const conds = [eq(schema.comments.status, 'published')]
          if (input.scope === 'mine') conds.push(eq(schema.comments.userId, admin.id))
          else if (input.scope === 'user' && input.userId) conds.push(eq(schema.comments.userId, input.userId))
          if (kw) conds.push(ilike(schema.comments.body, `%${kw}%`))
          return useDb()
            .select()
            .from(schema.comments)
            .where(and(...conds))
            .orderBy(desc(schema.comments.createdAt))
            .limit(300)
        },
        { timeoutMs: 8000 },
      ),
    )
    const titleMap = await getPostTitleMap(rows.map((r) => r.postSlug))
    return rows.map((r) => ({
      id: r.id,
      postSlug: r.postSlug,
      postTitle: titleMap[r.postSlug] || r.postSlug,
      body: r.body,
      createdAt: new Date(r.createdAt).toISOString(),
      editedAt: r.editedAt ? new Date(r.editedAt).toISOString() : null,
      status: r.status,
      userName: r.userName,
      userId: r.userId,
    }))
  }
  return withDegradedRead(neon, async () => {
    const all = await degradedGet<UserComment[]>('comments', [])
    const posts = await degradedGet<PostData[]>('posts', [])
    const titleMap = new Map(posts.map((p) => [p.slug, p.title]))
    const needle = kw.toLowerCase()
    return all
      .filter((c) => c.status === 'published')
      .filter((c) => (input.scope === 'mine' ? c.userId === admin.id : input.scope === 'user' && input.userId ? c.userId === input.userId : true))
      .filter((c) => (needle ? c.body.toLowerCase().includes(needle) : true))
      .slice(0, 300)
      .map((c) => ({ ...c, postTitle: titleMap.get(c.postSlug) || STATIC_TITLE_MAP[c.postSlug] || c.postSlug }))
  })
}

/**
 * 页内评论邮箱搜索：单条 SQL 返回命中的评论 id（邮箱绝不下发到前台）。
 * 此前每次击键都重跑整个评论列表（鉴权 + 评论 + 个签 + 标签 4 个串行往返 + 全量 payload），
 * 这里短路为 1 次索引查询。正则模式交 Postgres ~* 执行，非法正则（2201B）按无命中处理。
 */
export async function matchCommentEmails(input: {
  postSlug: string
  q: string
  isRegex: boolean
}): Promise<number[]> {
  if (!isDbConfigured()) return []
  const needle = input.q.trim()
  if (!needle) return []
  // 正则模式：先在 JS 侧快速拒绝非法表达式（Postgres 2201B 不应触发重试/建表）
  if (input.isRegex) {
    try { new RegExp(needle) } catch { return [] }
  }
  const runQuery = () => {
    const conds = [
      eq(schema.comments.postSlug, input.postSlug),
      eq(schema.comments.status, 'published'),
      input.isRegex
        ? sql`${schema.comments.userEmail} ~* ${needle}`
        : ilike(schema.comments.userEmail, `%${needle}%`),
    ]
    return useDb()
      .select({ id: schema.comments.id })
      .from(schema.comments)
      .where(and(...conds))
      .then((rows) => rows.map((r) => r.id))
  }
  try {
    // 正则模式的错误只可能是表达式本身非法（快速失败，不重试）；
    // 文本模式保留超时重试以对冲网络长尾
    return await readWithSchemaFallback(() =>
      input.isRegex
        ? withDbTimeout(runQuery(), 7000, 'DB 查询')
        : withDbRetry(runQuery, { timeoutMs: 7000 }),
    )
  } catch {
    // 非法正则 / DB 不可用：无命中（前台也会同步提示正则无效）
    return []
  }
}

// ============================================================
// 站点内容块：网站简介(about) / 友情链接(links)，三语 Markdown
// ============================================================

export const SITE_CONTENT_KEYS = ['about', 'links'] as const
export type SiteContentKey = (typeof SITE_CONTENT_KEYS)[number]
export const SITE_CONTENT_LANGS = ['zh', 'en', 'ru'] as const
export type SiteContentLang = (typeof SITE_CONTENT_LANGS)[number]

export type SiteContentRow = { key: string; lang: string; body: string; updatedAt: string | null }

/** 读取全部站点内容块（公开；不存在的块返回空串） */
export async function listSiteContent(): Promise<SiteContentRow[]> {
  if (!isDbConfigured()) return []
  const rows = await readWithSchemaFallback(() =>
    withDbRetry(() => useDb().select().from(schema.siteContent), { timeoutMs: 7000 }),
  ).catch(() => [])
  return rows.map((r) => ({
    key: r.key,
    lang: r.lang,
    body: r.body || '',
    updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
  }))
}

/** 保存单个内容块（管理员；键/语言白名单；长度上限；upsert） */
export async function saveSiteContent(input: {
  key: string
  lang: string
  body: string
}, actor?: string): Promise<{ key: string; lang: string; body: string }> {
  if (actor) await requireAdminEmail(actor)
  else await requireAdmin()
  if (!SITE_CONTENT_KEYS.includes(input.key as SiteContentKey)) throw new Error('不支持的内容块。')
  if (!SITE_CONTENT_LANGS.includes(input.lang as SiteContentLang)) throw new Error('不支持的语言。')
  const body = (input.body || '').slice(0, 20000)
  await ensureSchema()
  await useDb()
    .insert(schema.siteContent)
    .values({ key: input.key, lang: input.lang, body, updatedAt: sql`NOW()` })
    .onConflictDoUpdate({
      target: [schema.siteContent.key, schema.siteContent.lang],
      set: { body, updatedAt: sql`NOW()` },
    })
  return { key: input.key, lang: input.lang, body }
}

// ────────────────────────────────────────────────────────────
// X 岛匿名版（/admin/xdnmb）：饼干设置、收藏、订阅
// ────────────────────────────────────────────────────────────

export type XdnmbTrackInfo = {
  id: number
  fid: number | null
  title: string
  createdAt: string
  /** 订阅才有：已知最后回复 ID / 回复总数 */
  lastReplyId?: number
  lastReplyCount?: number
}

export async function getXdnmbSettings(): Promise<{ userhash: string; cookieName: string; feedUuid: string; tgChat: string }> {
  const empty = { userhash: '', cookieName: '', feedUuid: '', tgChat: '' }
  if (!isDbConfigured()) return applySettingsOps(empty, await readXdnmbPending())
  try {
    const rows = await readWithSchemaFallback(() =>
      useDb()
        .select({
          u: schema.settings.xdnmbUserhash,
          n: schema.settings.xdnmbCookieName,
          f: schema.settings.xdnmbFeedUuid,
          c: schema.settings.xdnmbTgChat,
        })
        .from(schema.settings)
        .where(eq(schema.settings.id, 1))
        .limit(1),
    )
    const value = applySettingsOps(
      {
        userhash: rows[0]?.u || '',
        cookieName: rows[0]?.n || '',
        feedUuid: rows[0]?.f || '',
        tgChat: rows[0]?.c || '',
      },
      await readXdnmbPending(),
    )
    void mirrorXdnmbSettings(value)
    // 恢复后把降级期的离线修改补写回 Neon
    runInBackground(flushXdnmbPending())
    return value
  } catch {
    // Neon 不可达：用 KV 镜像 + 待回灌操作继续提供设置，避免 X 岛工具整体不可用
    const mirrored = (await readXdnmbSettingsMirror()) ?? empty
    return applySettingsOps(mirrored, await readXdnmbPending())
  }
}

// ── X 岛设置 KV 镜像（Neon 额度耗尽时仍可读取）──
const XDNMB_SETTINGS_MIRROR_KEY = 'xdnmb:settings:v1'
const XDNMB_MIRROR_TTL = 90 * 24 * 60 * 60
let xdnmbMirrorAt = 0

function readXdnmbSettingsMirror(): Promise<{ userhash: string; cookieName: string; feedUuid: string; tgChat: string } | null> {
  return (async () => {
    try {
      const raw = await safeKvGet(getEnv().SG_CACHE, XDNMB_SETTINGS_MIRROR_KEY, true)
      if (!raw) return null
      const j = JSON.parse(raw) as Record<string, unknown>
      return {
        userhash: typeof j.userhash === 'string' ? j.userhash : '',
        cookieName: typeof j.cookieName === 'string' ? j.cookieName : '',
        feedUuid: typeof j.feedUuid === 'string' ? j.feedUuid : '',
        tgChat: typeof j.tgChat === 'string' ? j.tgChat : '',
      }
    } catch {
      return null
    }
  })()
}

/** 每小时最多镜像一次，避免每次读取都产生 KV 写 */
async function mirrorXdnmbSettings(value: { userhash: string; cookieName: string; feedUuid: string; tgChat: string }): Promise<void> {
  if (Date.now() - xdnmbMirrorAt < 3_600_000) return
  xdnmbMirrorAt = Date.now()
  try {
    await safeKvPut(getEnv().SG_CACHE, XDNMB_SETTINGS_MIRROR_KEY, JSON.stringify({ ...value, at: Date.now() }), XDNMB_MIRROR_TTL)
  } catch { /* 镜像失败不影响主流程 */ }
}

/** 设置变更后立即刷新镜像（四个 setter 共用） */
async function refreshXdnmbSettingsMirror(): Promise<void> {
  try {
    const row = await getSettingsRowInternal(false)
    xdnmbMirrorAt = Date.now()
    await safeKvPut(
      getEnv().SG_CACHE,
      XDNMB_SETTINGS_MIRROR_KEY,
      JSON.stringify({
        userhash: row.xdnmbUserhash || '',
        cookieName: row.xdnmbCookieName || '',
        feedUuid: row.xdnmbFeedUuid || '',
        tgChat: row.xdnmbTgChat || '',
        at: Date.now(),
      }),
      XDNMB_MIRROR_TTL,
    )
  } catch { /* 下次读取时再补 */ }
}

// ── X 岛降级镜像 ─────────────────────────────────────────────
// Neon 计算额度耗尽时，X 岛浏览本身不依赖数据库；但收藏/订阅/饼干/设置原先只存 Neon。
// 这里为这四类小数据维护 KV 镜像 + 离线操作日志（pending）：
//   - 读：Neon 成功时回写镜像；失败时读镜像并叠加 pending；
//   - 写：Neon 成功时直接写并刷新镜像；失败时改镜像并记录 pending；
//   - 恢复后任意一次成功读取会触发 flush，把 pending 补写回 Neon。
type XdnmbSettingsValue = { userhash: string; cookieName: string; feedUuid: string; tgChat: string }
type XdnmbCookieInfo = { userhash: string; alias: string; cookieName: string }
type XdnmbPendingOp =
  | { t: 'settings'; field: keyof XdnmbSettingsValue; value: string }
  | { t: 'cookie_add'; userhash: string; alias: string; cookieName: string }
  | { t: 'cookie_alias'; userhash: string; alias: string }
  | { t: 'cookie_del'; userhash: string }
  | { t: 'fav_add'; id: number; fid: number | null; title: string; createdAt: string }
  | { t: 'fav_del'; id: number }
  | { t: 'sub_add'; id: number; fid: number | null; title: string; createdAt: string }
  | { t: 'sub_del'; id: number }

const XDNMB_COOKIES_MIRROR_KEY = 'xdnmb:cookies:v1'
const XDNMB_FAVS_MIRROR_KEY = 'xdnmb:favs:v1'
const XDNMB_SUBS_MIRROR_KEY = 'xdnmb:subs:v1'
const XDNMB_PENDING_KEY = 'xdnmb:pending:v1'
const XDNMB_PENDING_MEM_TTL = 10_000

let xdnmbPendingCache: { at: number; ops: XdnmbPendingOp[] } | null = null
let xdnmbFlushInflight: Promise<void> | null = null

async function readKvMirror<T>(key: string, fallback: T): Promise<T> {
  const raw = await safeKvGet(getEnv().SG_CACHE, key, true)
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

async function writeKvMirror(key: string, value: unknown): Promise<void> {
  await safeKvPut(getEnv().SG_CACHE, key, JSON.stringify(value), XDNMB_MIRROR_TTL)
}

async function readXdnmbPending(): Promise<XdnmbPendingOp[]> {
  if (xdnmbPendingCache && Date.now() - xdnmbPendingCache.at < XDNMB_PENDING_MEM_TTL) return xdnmbPendingCache.ops
  const ops = await readKvMirror<XdnmbPendingOp[]>(XDNMB_PENDING_KEY, [])
  const safe = Array.isArray(ops) ? ops : []
  xdnmbPendingCache = { at: Date.now(), ops: safe }
  return safe
}

async function writeXdnmbPending(ops: XdnmbPendingOp[]): Promise<void> {
  const next = ops.slice(-300)
  xdnmbPendingCache = { at: Date.now(), ops: next }
  await writeKvMirror(XDNMB_PENDING_KEY, next)
}

function pendingOpKey(op: XdnmbPendingOp): string {
  switch (op.t) {
    case 'settings': return `settings:${op.field}`
    case 'cookie_add':
    case 'cookie_alias':
    case 'cookie_del': return `cookie:${op.userhash}`
    case 'fav_add':
    case 'fav_del': return `fav:${op.id}`
    case 'sub_add':
    case 'sub_del': return `sub:${op.id}`
  }
}

async function queueXdnmbPending(op: XdnmbPendingOp): Promise<void> {
  const ops = await readXdnmbPending()
  const key = pendingOpKey(op)
  // 同一目标只保留最后一次操作，避免连续操作（或 feed 自动镜像）把日志撑大
  await writeXdnmbPending([...ops.filter((o) => pendingOpKey(o) !== key), op])
}

function applySettingsOps(base: XdnmbSettingsValue, ops: XdnmbPendingOp[]): XdnmbSettingsValue {
  const out = { ...base }
  for (const op of ops) {
    if (op.t === 'settings') out[op.field] = op.value
  }
  return out
}

function applyCookieOps(base: XdnmbCookieInfo[], ops: XdnmbPendingOp[]): XdnmbCookieInfo[] {
  let list = base.map((c) => ({ ...c }))
  for (const op of ops) {
    if (op.t === 'cookie_add') {
      if (!list.some((c) => c.userhash === op.userhash)) {
        list.push({ userhash: op.userhash, alias: op.alias, cookieName: op.cookieName })
      }
    } else if (op.t === 'cookie_alias') {
      list = list.map((c) => (c.userhash === op.userhash ? { ...c, alias: op.alias } : c))
    } else if (op.t === 'cookie_del') {
      list = list.filter((c) => c.userhash !== op.userhash)
    }
  }
  return list
}

function applyTrackOps(base: XdnmbTrackInfo[], ops: XdnmbPendingOp[], kind: 'fav' | 'sub'): XdnmbTrackInfo[] {
  let list = base.map((x) => ({ ...x }))
  for (const op of ops) {
    if (kind === 'fav' && op.t === 'fav_add') {
      if (!list.some((x) => x.id === op.id)) {
        list.unshift({ id: op.id, fid: op.fid, title: op.title, createdAt: op.createdAt })
      }
    } else if (kind === 'fav' && op.t === 'fav_del') {
      list = list.filter((x) => x.id !== op.id)
    } else if (kind === 'sub' && op.t === 'sub_add') {
      if (!list.some((x) => x.id === op.id)) {
        list.unshift({ id: op.id, fid: op.fid, title: op.title, createdAt: op.createdAt })
      }
    } else if (kind === 'sub' && op.t === 'sub_del') {
      list = list.filter((x) => x.id !== op.id)
    }
  }
  return list
}

async function patchXdnmbSettingsMirror(patch: Partial<XdnmbSettingsValue>): Promise<void> {
  const cur = (await readXdnmbSettingsMirror()) ?? { userhash: '', cookieName: '', feedUuid: '', tgChat: '' }
  const next = { ...cur, ...patch }
  xdnmbMirrorAt = Date.now()
  await writeKvMirror(XDNMB_SETTINGS_MIRROR_KEY, { ...next, at: Date.now() })
}

/** 把降级期积压的 X 岛操作补写回 Neon（仅在 Neon 可用时执行；失败保留待下次） */
async function flushXdnmbPending(): Promise<void> {
  if (!isDbConfigured()) return
  if (xdnmbFlushInflight) return xdnmbFlushInflight
  xdnmbFlushInflight = (async () => {
    const ops = await readXdnmbPending()
    if (!ops.length) return
    try {
      for (const op of ops) {
        if (op.t === 'settings') {
          const value = op.value || null
          const where = eq(schema.settings.id, 1)
          if (op.field === 'userhash') {
            await useDb().update(schema.settings).set({ xdnmbUserhash: value, updatedAt: sql`NOW()` }).where(where)
          } else if (op.field === 'cookieName') {
            await useDb().update(schema.settings).set({ xdnmbCookieName: value, updatedAt: sql`NOW()` }).where(where)
          } else if (op.field === 'feedUuid') {
            await useDb().update(schema.settings).set({ xdnmbFeedUuid: value, updatedAt: sql`NOW()` }).where(where)
          } else {
            await useDb().update(schema.settings).set({ xdnmbTgChat: value, updatedAt: sql`NOW()` }).where(where)
          }
        } else if (op.t === 'cookie_add') {
          await useDb()
            .insert(schema.xdnmbCookies)
            .values({ userhash: op.userhash, alias: op.alias.slice(0, 32), cookieName: op.cookieName.slice(0, 16) })
            .onConflictDoNothing()
        } else if (op.t === 'cookie_alias') {
          await useDb()
            .update(schema.xdnmbCookies)
            .set({ alias: op.alias.slice(0, 32) })
            .where(eq(schema.xdnmbCookies.userhash, op.userhash))
        } else if (op.t === 'cookie_del') {
          await useDb().delete(schema.xdnmbCookies).where(eq(schema.xdnmbCookies.userhash, op.userhash))
        } else if (op.t === 'fav_add') {
          await useDb()
            .insert(schema.xdnmbFavs)
            .values({ id: op.id, fid: op.fid, title: op.title.slice(0, 200), createdAt: sql`NOW()` })
            .onConflictDoNothing()
        } else if (op.t === 'fav_del') {
          await useDb().delete(schema.xdnmbFavs).where(eq(schema.xdnmbFavs.id, op.id))
        } else if (op.t === 'sub_add') {
          await useDb()
            .insert(schema.xdnmbSubs)
            .values({ id: op.id, fid: op.fid, title: op.title.slice(0, 200), createdAt: sql`NOW()` })
            .onConflictDoNothing()
        } else if (op.t === 'sub_del') {
          await useDb().delete(schema.xdnmbSubs).where(eq(schema.xdnmbSubs.id, op.id))
        }
      }
      await writeXdnmbPending([])
      _settingsCache = null
      await refreshXdnmbSettingsMirror()
    } catch {
      // Neon 仍不可用：保留 pending，等下一次成功读取/写入再试
    }
  })().finally(() => {
    xdnmbFlushInflight = null
  })
  return xdnmbFlushInflight
}

/** 统一的「先试 Neon，失败落镜像」写入包装 */
async function xdnmbWrite(neon: () => Promise<void>, fallback: () => Promise<void>): Promise<void> {
  try {
    await neon()
  } catch (e) {
    if (!isDbUnavailableError(e)) throw e
    await fallback()
  }
}

export async function setXdnmbUserhash(v: string): Promise<void> {
  await requireAdmin()
  // 饼干只接受可见 ASCII 片段，去掉前后空白与可能误粘的 "userhash=" 前缀
  const userhash = v.trim().replace(/^userhash=/, '').trim()
  await xdnmbWrite(
    async () => {
      await readWithSchemaFallback(() =>
        useDb()
          .update(schema.settings)
          .set({ xdnmbUserhash: userhash || null, updatedAt: sql`NOW()` })
          .where(eq(schema.settings.id, 1)),
      )
      _settingsCache = null
      await refreshXdnmbSettingsMirror()
    },
    async () => {
      await patchXdnmbSettingsMirror({ userhash })
      await queueXdnmbPending({ t: 'settings', field: 'userhash', value: userhash })
    },
  )
  // 双写 D1 settings：爬虫 Worker 从 D1 读 userhash，不依赖 Neon
  const d1 = getXdnmbD1()
  if (d1) {
    try { await settingsSetUserhashD1(d1, userhash) } catch { /* D1 写失败不阻断主站 */ }
  }
}

// ──────────────── X岛本地搜索索引（D1，主站只读） ────────────────

/** D1 binding：未配置时索引相关功能回退（搜索走外部 nmb-search） */
function getXdnmbD1(): XdnmbD1Database | null {
  return (getEnv() as { XDNMB_DB?: XdnmbD1Database }).XDNMB_DB ?? null
}

/** 全文搜索：FTS5 倒排，按串去重，已删楼层自动过滤 */
export async function searchXdnmbIndex(q: string, limit = 50) {
  const d1 = getXdnmbD1()
  if (!d1 || !q.trim()) return []
  return searchXdnmbIndexD1(d1, q, limit)
}

/** >>No.xxx 直跳核心：从楼层 ID 反查父串 ID */
export async function findXdnmbThreadByPostId(postId: number) {
  const d1 = getXdnmbD1()
  if (!d1) return null
  return findXdnmbThreadByPostIdD1(d1, postId)
}

/** 索引覆盖量统计（前端显示已索引串/楼数） */
export async function getXdnmbIndexStats() {
  const d1 = getXdnmbD1()
  if (!d1) return { threads: 0, posts: 0, cursors: 0, recrawlPending: 0, deletedThreads: 0, deletedPosts: 0 }
  return getXdnmbIndexStatsD1(d1)
}

/** 饼干显示名（7 位红叉 ID）：仅字母数字，用于识别本人发言；与饼干值成对保存 */
export async function setXdnmbCookieName(v: string): Promise<void> {
  await requireAdmin()
  const cookieName = v.trim().replace(/[^A-Za-z0-9]/g, '').slice(0, 16)
  await xdnmbWrite(
    async () => {
      await readWithSchemaFallback(() =>
        useDb()
          .update(schema.settings)
          .set({ xdnmbCookieName: cookieName || null, updatedAt: sql`NOW()` })
          .where(eq(schema.settings.id, 1)),
      )
      _settingsCache = null
      await refreshXdnmbSettingsMirror()
    },
    async () => {
      await patchXdnmbSettingsMirror({ cookieName })
      await queueXdnmbPending({ t: 'settings', field: 'cookieName', value: cookieName })
    },
  )
}

export async function setXdnmbTgChat(v: string): Promise<void> {
  await requireAdmin()
  const tgChat = v.trim().replace(/^@/, '').slice(0, 64)
  await xdnmbWrite(
    async () => {
      await readWithSchemaFallback(() =>
        useDb()
          .update(schema.settings)
          .set({ xdnmbTgChat: tgChat || null, updatedAt: sql`NOW()` })
          .where(eq(schema.settings.id, 1)),
      )
      _settingsCache = null
      await refreshXdnmbSettingsMirror()
    },
    async () => {
      await patchXdnmbSettingsMirror({ tgChat })
      await queueXdnmbPending({ t: 'settings', field: 'tgChat', value: tgChat })
    },
  )
}

/** 订阅 ID（官方 feed uuid）：与饼干独立，允许字母数字与连字符（UUID 形态），上限 64 */
export async function setXdnmbFeedUuid(v: string): Promise<void> {
  await requireAdmin()
  const feedUuid = v.trim().slice(0, 64)
  await xdnmbWrite(
    async () => {
      await readWithSchemaFallback(() =>
        useDb()
          .update(schema.settings)
          .set({ xdnmbFeedUuid: feedUuid || null, updatedAt: sql`NOW()` })
          .where(eq(schema.settings.id, 1)),
      )
      _settingsCache = null
      await refreshXdnmbSettingsMirror()
    },
    async () => {
      await patchXdnmbSettingsMirror({ feedUuid })
      await queueXdnmbPending({ t: 'settings', field: 'feedUuid', value: feedUuid })
    },
  )
}

// ── X 岛饼干管理（订阅 ID 在官网用户中心获取，最多 5 个；active 存 settings.xdnmb_userhash）──

async function snapshotCookiesMirror(): Promise<void> {
  try {
    const rows = await useDb().select().from(schema.xdnmbCookies).orderBy(sql`created_at ASC`)
    await writeKvMirror(
      XDNMB_COOKIES_MIRROR_KEY,
      rows.map((r) => ({ userhash: r.userhash, alias: r.alias || '', cookieName: r.cookieName || '' })),
    )
  } catch { /* 镜像失败不影响主流程 */ }
}

export async function listXdnmbCookies(): Promise<Array<{ userhash: string; alias: string; cookieName: string }>> {
  const ops = await readXdnmbPending()
  if (!isDbConfigured()) return applyCookieOps(await readKvMirror<XdnmbCookieInfo[]>(XDNMB_COOKIES_MIRROR_KEY, []), ops)
  try {
    const rows = await readWithSchemaFallback(() =>
      useDb().select().from(schema.xdnmbCookies).orderBy(sql`created_at ASC`),
    )
    const list = applyCookieOps(
      rows.map((r) => ({ userhash: r.userhash, alias: r.alias || '', cookieName: r.cookieName || '' })),
      ops,
    )
    void writeKvMirror(XDNMB_COOKIES_MIRROR_KEY, list)
    runInBackground(flushXdnmbPending())
    return list
  } catch {
    return applyCookieOps(await readKvMirror<XdnmbCookieInfo[]>(XDNMB_COOKIES_MIRROR_KEY, []), ops)
  }
}

export async function addXdnmbCookie(input: { userhash: string; alias?: string; cookieName?: string }): Promise<void> {
  await requireAdmin()
  const alias = (input.alias || '').slice(0, 32)
  const cookieName = (input.cookieName || '').slice(0, 16)
  await xdnmbWrite(
    async () => {
      await readWithSchemaFallback(() =>
        useDb()
          .insert(schema.xdnmbCookies)
          .values({ userhash: input.userhash, alias, cookieName })
          .onConflictDoNothing(),
      )
      await snapshotCookiesMirror()
    },
    async () => {
      const list = applyCookieOps(await readKvMirror<XdnmbCookieInfo[]>(XDNMB_COOKIES_MIRROR_KEY, []), await readXdnmbPending())
      if (!list.some((c) => c.userhash === input.userhash)) {
        list.push({ userhash: input.userhash, alias, cookieName })
      }
      await writeKvMirror(XDNMB_COOKIES_MIRROR_KEY, list)
      await queueXdnmbPending({ t: 'cookie_add', userhash: input.userhash, alias, cookieName })
    },
  )
}

export async function setXdnmbCookieAlias(userhash: string, alias: string): Promise<void> {
  await requireAdmin()
  const nextAlias = alias.slice(0, 32)
  await xdnmbWrite(
    async () => {
      await readWithSchemaFallback(() =>
        useDb()
          .update(schema.xdnmbCookies)
          .set({ alias: nextAlias })
          .where(eq(schema.xdnmbCookies.userhash, userhash)),
      )
      await snapshotCookiesMirror()
    },
    async () => {
      const list = applyCookieOps(await readKvMirror<XdnmbCookieInfo[]>(XDNMB_COOKIES_MIRROR_KEY, []), await readXdnmbPending())
      await writeKvMirror(
        XDNMB_COOKIES_MIRROR_KEY,
        list.map((c) => (c.userhash === userhash ? { ...c, alias: nextAlias } : c)),
      )
      await queueXdnmbPending({ t: 'cookie_alias', userhash, alias: nextAlias })
    },
  )
}

export async function delXdnmbCookie(userhash: string): Promise<void> {
  await requireAdmin()
  await xdnmbWrite(
    async () => {
      await readWithSchemaFallback(() =>
        useDb().delete(schema.xdnmbCookies).where(eq(schema.xdnmbCookies.userhash, userhash)),
      )
      await snapshotCookiesMirror()
    },
    async () => {
      const list = applyCookieOps(await readKvMirror<XdnmbCookieInfo[]>(XDNMB_COOKIES_MIRROR_KEY, []), await readXdnmbPending())
      await writeKvMirror(
        XDNMB_COOKIES_MIRROR_KEY,
        list.filter((c) => c.userhash !== userhash),
      )
      await queueXdnmbPending({ t: 'cookie_del', userhash })
    },
  )
}

function mapTrackRow(r: { id: number; fid: number | null; title: string; createdAt: Date | string; lastReplyId?: number; lastReplyCount?: number }): XdnmbTrackInfo {
  return {
    id: Number(r.id),
    fid: r.fid == null ? null : Number(r.fid),
    title: r.title || '',
    createdAt: new Date(r.createdAt).toISOString(),
    ...(r.lastReplyId !== undefined
      ? { lastReplyId: Number(r.lastReplyId ?? 0), lastReplyCount: Number(r.lastReplyCount ?? 0) }
      : {}),
  }
}

async function snapshotTrackMirror(kind: 'fav' | 'sub'): Promise<void> {
  try {
    const table = kind === 'fav' ? schema.xdnmbFavs : schema.xdnmbSubs
    const rows = await useDb().select().from(table).orderBy(sql`created_at DESC`)
    await writeKvMirror(
      kind === 'fav' ? XDNMB_FAVS_MIRROR_KEY : XDNMB_SUBS_MIRROR_KEY,
      rows.map((r) => mapTrackRow(r)),
    )
  } catch { /* 镜像失败不影响主流程 */ }
}

async function listXdnmbTable(
  table: typeof schema.xdnmbFavs | typeof schema.xdnmbSubs,
  mirrorKey: string,
  kind: 'fav' | 'sub',
): Promise<XdnmbTrackInfo[]> {
  const ops = await readXdnmbPending()
  if (!isDbConfigured()) return applyTrackOps(await readKvMirror<XdnmbTrackInfo[]>(mirrorKey, []), ops, kind)
  try {
    const rows = await readWithSchemaFallback(() =>
      useDb().select().from(table).orderBy(sql`created_at DESC`),
    )
    const list = applyTrackOps(rows.map((r) => mapTrackRow(r)), ops, kind)
    void writeKvMirror(mirrorKey, list)
    runInBackground(flushXdnmbPending())
    return list
  } catch {
    return applyTrackOps(await readKvMirror<XdnmbTrackInfo[]>(mirrorKey, []), ops, kind)
  }
}

export const listXdnmbFavs = (): Promise<XdnmbTrackInfo[]> =>
  listXdnmbTable(schema.xdnmbFavs, XDNMB_FAVS_MIRROR_KEY, 'fav')
export const listXdnmbSubs = (): Promise<XdnmbTrackInfo[]> =>
  listXdnmbTable(schema.xdnmbSubs, XDNMB_SUBS_MIRROR_KEY, 'sub')

/** 收藏 + 订阅的 ID 集合（前端高亮星标/铃铛用，一次取回） */
export async function getXdnmbTrackedIds(): Promise<{ favs: XdnmbTrackInfo[]; subs: XdnmbTrackInfo[] }> {
  const [favs, subs] = await Promise.all([listXdnmbFavs(), listXdnmbSubs()])
  return { favs, subs }
}

export async function addXdnmbFav(input: { id: number; fid?: number | null; title?: string }): Promise<void> {
  await requireAdmin()
  const title = (input.title || '').slice(0, 200)
  await xdnmbWrite(
    async () => {
      await readWithSchemaFallback(() =>
        useDb()
          .insert(schema.xdnmbFavs)
          .values({ id: input.id, fid: input.fid ?? null, title })
          .onConflictDoNothing(),
      )
      await snapshotTrackMirror('fav')
    },
    async () => {
      const list = applyTrackOps(await readKvMirror(XDNMB_FAVS_MIRROR_KEY, []), await readXdnmbPending(), 'fav')
      if (!list.some((x) => x.id === input.id)) {
        list.unshift({ id: input.id, fid: input.fid ?? null, title, createdAt: new Date().toISOString() })
      }
      await writeKvMirror(XDNMB_FAVS_MIRROR_KEY, list)
      await queueXdnmbPending({ t: 'fav_add', id: input.id, fid: input.fid ?? null, title, createdAt: new Date().toISOString() })
    },
  )
}

export async function delXdnmbFav(id: number): Promise<void> {
  await requireAdmin()
  await xdnmbWrite(
    async () => {
      await useDb().delete(schema.xdnmbFavs).where(eq(schema.xdnmbFavs.id, id))
      await snapshotTrackMirror('fav')
    },
    async () => {
      const list = applyTrackOps(await readKvMirror(XDNMB_FAVS_MIRROR_KEY, []), await readXdnmbPending(), 'fav')
      await writeKvMirror(XDNMB_FAVS_MIRROR_KEY, list.filter((x) => x.id !== id))
      await queueXdnmbPending({ t: 'fav_del', id })
    },
  )
}

/** 订阅：初始游标为 0，cron 首次检查只记录现状不推送（避免订阅瞬间刷屏） */
export async function addXdnmbSub(input: { id: number; fid?: number | null; title?: string }): Promise<void> {
  await requireAdmin()
  const title = (input.title || '').slice(0, 200)
  await xdnmbWrite(
    async () => {
      await readWithSchemaFallback(() =>
        useDb()
          .insert(schema.xdnmbSubs)
          .values({ id: input.id, fid: input.fid ?? null, title })
          .onConflictDoNothing(),
      )
      await snapshotTrackMirror('sub')
    },
    async () => {
      const list = applyTrackOps(await readKvMirror(XDNMB_SUBS_MIRROR_KEY, []), await readXdnmbPending(), 'sub')
      if (!list.some((x) => x.id === input.id)) {
        list.unshift({ id: input.id, fid: input.fid ?? null, title, createdAt: new Date().toISOString() })
      }
      await writeKvMirror(XDNMB_SUBS_MIRROR_KEY, list)
      await queueXdnmbPending({ t: 'sub_add', id: input.id, fid: input.fid ?? null, title, createdAt: new Date().toISOString() })
    },
  )
}

export async function delXdnmbSub(id: number): Promise<void> {
  await requireAdmin()
  await xdnmbWrite(
    async () => {
      await useDb().delete(schema.xdnmbSubs).where(eq(schema.xdnmbSubs.id, id))
      await snapshotTrackMirror('sub')
    },
    async () => {
      const list = applyTrackOps(await readKvMirror(XDNMB_SUBS_MIRROR_KEY, []), await readXdnmbPending(), 'sub')
      await writeKvMirror(XDNMB_SUBS_MIRROR_KEY, list.filter((x) => x.id !== id))
      await queueXdnmbPending({ t: 'sub_del', id })
    },
  )
}

/** cron 用：全量订阅（不经 requireAdmin，scheduled 事件无用户会话） */
export async function listXdnmbSubsForCron(): Promise<XdnmbTrackInfo[]> {
  if (!isDbConfigured()) return []
  try {
    const rows = await readWithSchemaFallback(() => useDb().select().from(schema.xdnmbSubs))
    return rows.map((r) => mapTrackRow(r))
  } catch {
    // Neon 不可用：cron 本轮跳过，降级期收藏/订阅的读写由 KV 镜像承载
    return []
  }
}

/** cron 用：推进订阅游标 */
export async function updateXdnmbCursor(id: number, lastReplyId: number, lastReplyCount: number): Promise<void> {
  if (!isDbConfigured()) return
  try {
    await useDb()
      .update(schema.xdnmbSubs)
      .set({ lastReplyId, lastReplyCount, updatedAt: sql`NOW()` })
      .where(eq(schema.xdnmbSubs.id, id))
  } catch { /* Neon 不可用时跳过 */ }
}

// ──────────────── 我的发言（浏览时被动采集） ────────────────

export type XdnmbMyPostInfo = {
  id: number
  tid: number
  fid: number | null
  isPo: boolean
  threadTitle: string
  content: string
  img: string
  ext: string
  now: string
  userHash: string
  seenAt: string
}

const MY_POST_PAGE_SIZE = 30

export async function listXdnmbMyPosts(page = 1): Promise<{ items: XdnmbMyPostInfo[]; total: number }> {
  if (!isDbConfigured()) return { items: [], total: 0 }
  const p = Math.max(1, page | 0 || 1)
  const offset = (p - 1) * MY_POST_PAGE_SIZE
  const [rows, cnt] = await Promise.all([
    readWithSchemaFallback(() =>
      useDb().select().from(schema.xdnmbMyPosts).orderBy(sql`seen_at DESC`).limit(MY_POST_PAGE_SIZE).offset(offset),
    ),
    useDb().select({ c: sql<number>`count(*)::int` }).from(schema.xdnmbMyPosts),
  ])
  return {
    items: rows.map((r) => ({
      id: Number(r.id),
      tid: Number(r.tid),
      fid: r.fid == null ? null : Number(r.fid),
      isPo: !!r.isPo,
      threadTitle: r.threadTitle || '',
      content: r.content || '',
      img: r.img || '',
      ext: r.ext || '',
      now: r.now || '',
      userHash: r.userHash || '',
      seenAt: r.seenAt.toISOString(),
    })),
    total: Number(cnt[0]?.c ?? 0),
  }
}

/** 批量 upsert 浏览时发现的本人楼层（已存在的只更新最近见到时间与所属串快照） */
export async function upsertXdnmbMyPosts(input: {
  tid: number
  fid?: number | null
  threadTitle: string
  posts: Array<{ id: number; isPo: boolean; content: string; img?: string; ext?: string; now?: string; userHash: string }>
}): Promise<void> {
  await requireAdmin()
  const tid = Number(input.tid)
  if (!Number.isFinite(tid) || tid <= 0 || input.posts.length === 0) return
  const values = input.posts.slice(0, 40).map((p) => ({
    id: Number(p.id),
    tid,
    fid: input.fid ?? null,
    isPo: !!p.isPo,
    threadTitle: (input.threadTitle || '').slice(0, 200),
    content: (p.content || '').slice(0, 4000),
    img: (p.img || '').slice(0, 120),
    ext: (p.ext || '').slice(0, 16),
    now: (p.now || '').slice(0, 40),
    userHash: (p.userHash || '').slice(0, 24),
  }))
  await readWithSchemaFallback(() =>
    useDb()
      .insert(schema.xdnmbMyPosts)
      .values(values)
      .onConflictDoNothing(),
  )
}

export async function delXdnmbMyPost(id: number): Promise<void> {
  await requireAdmin()
  await useDb().delete(schema.xdnmbMyPosts).where(eq(schema.xdnmbMyPosts.id, id))
}

// ============================================================
// 降级库管理（后台状态条 / 快照 / 回灌）
// ============================================================
export type DegradedModule = 'posts' | 'categories' | 'settings' | 'comments'

async function touchDegradedMeta(modules: DegradedModule[]): Promise<void> {
  const meta = await degradedGet<{ updatedAt?: string; modules?: string[] }>('meta', {})
  await degradedPut('meta', {
    ...meta,
    updatedAt: new Date().toISOString(),
    modules: Array.from(new Set([...(meta.modules || []), ...modules])),
  })
}

/** 把 Neon 当前数据复制到降级库（Neon 可用时；也可在恢复后作为基线） */
export async function snapshotToDegraded(modules: DegradedModule[]): Promise<Record<string, number>> {
  await requireAdmin()
  const out: Record<string, number> = {}
  if (modules.includes('posts')) {
    const rows = await useDb().select().from(schema.posts).orderBy(desc(schema.posts.date), desc(schema.posts.id))
    const posts = rows.map(mapDbPost)
    if (!(await degradedPut('posts', posts))) throw new Error('降级库写入失败（检查 DEGRADED_DB_URL / 密钥）。')
    // 同时刷新前台断库快照：已发布列表 + 每篇单文，保证额度耗尽后文章页仍可阅读
    await publishDegradedSnapshots(posts)
    const kv = getEnv().SG_CACHE
    for (const p of posts) {
      if (p.status === 'published') {
        await safeKvPut(kv, `post:stale:${p.slug}`, JSON.stringify(p), PUBLISHED_STALE_TTL_SECONDS)
      }
    }
    out.posts = posts.length
  }
  if (modules.includes('categories')) {
    const cats = await listCategoryInfoFromDb()
    if (!(await degradedPut('categories', cats))) throw new Error('降级库写入失败。')
    out.categories = cats.length
  }
  if (modules.includes('settings')) {
    const row = await getSettingsRowInternal(false)
    const settings: AdminSettings = {
      siteTitle: row.siteTitle || DEFAULT_SITE_TITLE,
      siteDescription: row.siteDescription || DEFAULT_SITE_DESCRIPTION,
      customCss: row.customCss || '',
      adminEmails: row.adminEmails || '',
      bannedWords: row.bannedWords || '',
      beatsProvider: asBeatsProvider(row.beatsProvider),
      beatsBaseUrl: row.beatsBaseUrl || '',
      beatsModel: row.beatsModel || '',
      beatsApiKey: row.beatsApiKey || '',
      beatsSearch: Boolean(row.beatsSearch),
      beatsSearchEngines: row.beatsSearchEngines || '',
    }
    if (!(await degradedPut('settings', settings))) throw new Error('降级库写入失败。')
    out.settings = 1
  }
  if (modules.includes('comments')) {
    const rows = await useDb()
      .select()
      .from(schema.comments)
      .where(eq(schema.comments.status, 'published'))
      .orderBy(desc(schema.comments.createdAt))
      .limit(3000)
    const comments: UserComment[] = rows.map((r) => ({
      id: r.id,
      postSlug: r.postSlug,
      postTitle: '',
      body: r.body,
      createdAt: r.createdAt.toISOString(),
      editedAt: r.editedAt ? r.editedAt.toISOString() : null,
      status: r.status,
      userName: r.userName,
      userId: r.userId,
    }))
    if (!(await degradedPut('comments', comments))) throw new Error('降级库写入失败。')
    out.comments = comments.length
  }
  await touchDegradedMeta(modules)
  return out
}

/** 把降级库内容写回 Neon（Neon 恢复后手动触发） */
export async function backfillFromDegraded(modules: DegradedModule[]): Promise<Record<string, number>> {
  await requireAdmin()
  const out: Record<string, number> = {}
  if (modules.includes('settings')) {
    const s = await degradedGet<AdminSettings>('settings', DEFAULT_ADMIN_SETTINGS)
    await useDb()
      .insert(schema.settings)
      .values({
        id: 1,
        siteTitle: s.siteTitle?.trim().slice(0, 120) || null,
        siteDescription: s.siteDescription?.trim().slice(0, 500) || null,
        customCss: s.customCss?.slice(0, 100_000) || null,
        adminEmails: s.adminEmails?.trim().slice(0, 2000) || null,
        bannedWords: s.bannedWords?.trim().slice(0, 5000) || null,
        updatedAt: sql`NOW()`,
      })
      .onConflictDoUpdate({
        target: schema.settings.id,
        set: {
          siteTitle: s.siteTitle?.trim().slice(0, 120) || null,
          siteDescription: s.siteDescription?.trim().slice(0, 500) || null,
          customCss: s.customCss?.slice(0, 100_000) || null,
          adminEmails: s.adminEmails?.trim().slice(0, 2000) || null,
          bannedWords: s.bannedWords?.trim().slice(0, 5000) || null,
          updatedAt: sql`NOW()`,
        },
      })
    _settingsCache = null
    out.settings = 1
  }
  if (modules.includes('categories')) {
    const cats = await degradedGet<CategoryInfo[]>('categories', [])
    let n = 0
    for (const c of cats) {
      await useDb()
        .insert(schema.categories)
        .values({ name: c.name, nameEn: c.nameEn ?? null, nameRu: c.nameRu ?? null })
        .onConflictDoNothing()
      await useDb()
        .update(schema.categories)
        .set({ nameEn: c.nameEn ?? null, nameRu: c.nameRu ?? null })
        .where(eq(schema.categories.name, c.name))
      n++
    }
    out.categories = n
    invalidateCategoryHtml(cats.map((c) => c.name))
  }
  if (modules.includes('posts')) {
    const posts = await degradedGet<PostData[]>('posts', [])
    let n = 0
    for (const p of posts) {
      const values = {
        slug: p.slug,
        title: p.title,
        summary: p.summary || '',
        content: p.content || '',
        categories: p.categories || [],
        status: p.status,
        date: p.date,
        language: p.language,
        translationKey: p.translationKey,
        downloadable: !!p.downloadable,
        author: storedAuthor(p.author),
        updatedAt: sql`NOW()`,
      }
      const existing = await useDb()
        .select({ id: schema.posts.id })
        .from(schema.posts)
        .where(eq(schema.posts.slug, p.slug))
        .limit(1)
      if (existing.length) {
        await useDb().update(schema.posts).set(values).where(eq(schema.posts.slug, p.slug))
      } else {
        await useDb().insert(schema.posts).values(values)
      }
      n++
    }
    out.posts = n
    invalidatePublishedCache()
    await listPublishedPostsDetailed(10_000, false, true).catch(() => undefined)
  }
  return out
}

export type DbDegradedStatus = {
  configured: boolean
  forced: DegradedMode
  active: boolean
  neonOk: boolean
  degradedOk: boolean
  lastSyncedAt: string | null
  lastModules: string[]
}

export async function getDbDegradedStatus(): Promise<DbDegradedStatus> {
  await requireAdmin()
  const forced = await getForcedMode()
  const configured = degradedConfigured()
  let neonOk = false
  if (isDbConfigured()) {
    try {
      await withDbTimeout(useDb().execute(sql`SELECT 1`), 4_000, 'Neon 探活')
      neonOk = true
    } catch { /* 不可用 */ }
  }
  const degradedOk = configured ? await degradedHealth() : false
  const meta = configured ? await degradedGet<{ updatedAt?: string; modules?: string[] }>('meta', {}) : {}
  return {
    configured,
    forced,
    active: await isDegradedActive(),
    neonOk,
    degradedOk,
    lastSyncedAt: meta.updatedAt ?? null,
    lastModules: meta.modules || [],
  }
}

export async function setDbDegradedMode(mode: DegradedMode): Promise<DbDegradedStatus> {
  await requireAdmin()
  if (mode === 'auto') {
    await clearNeonDown()
    await setForcedMode('auto')
  } else {
    await setForcedMode(mode)
  }
  return getDbDegradedStatus()
}
