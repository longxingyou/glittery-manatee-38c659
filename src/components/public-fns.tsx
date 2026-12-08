import * as React from 'react'
import { createServerFn } from '@tanstack/react-start'
import { setResponseHeader } from '@tanstack/react-start/server'
import { onAuthChange } from '@/lib/auth-client'
import { z } from 'zod'
import { FileDown, Eye, Loader2, Lock, LockOpen } from 'lucide-react'
import { useT } from '@/lib/i18n'
import { previewKind, previewUiState } from '@/lib/preview'
import { schedulePreviewWarmup } from '@/lib/preview-warmup'
import { HoverReel, type ReelMedia } from '@/components/hover-reel'
import type { PostConnections } from '@/lib/post-links'

import {
  DEFAULT_SITE_DESCRIPTION,
  DEFAULT_SITE_TITLE,
  attachmentDownloadUrl,
  attachmentTokenUrl,
  formatBytes,
  type AdminSettings,
  type AdminStatus,
  type AttachmentPublic,
  type CategoryLabel,
  type PostData,
  type SiteSettings,
} from '@/lib/utils'
import {
  ATTACHMENT_DIRECT_LINK_MAX_BYTES,
  canStreamDownload,
  downloadAttachmentLarge,
  downloadAttachmentViaGateway,
  reportGatewayDownload,
} from '@/lib/attachment-download'

/** 附件下载入口：>380MiB 且浏览器支持 FS API 时走 Range 分段续传下载器（带进度），
 *  否则退化为普通链接（服务端窗口内的小文件不受影响；超大文件在不支持的浏览器
 *  上由服务端截断并附提示，建议换 Chrome/Edge）。
 *  配置本地 Bot API 网关时，大文件直连网关签名 URL（不经 Worker），失败回退。 */
export function AttachmentDownloadButton({
  att,
  token,
  gateway,
  className,
  label,
  pct,
  onPct,
  onError,
}: {
  att: AttachmentPublic
  token?: string
  gateway?: boolean
  className?: string
  label: string
  pct?: number
  onPct?: (id: number, pct: number) => void
  onError?: (msg: string) => void
}) {
  const t = useT()
  // MTProto 直传（stream）单响应窗口仅 16MiB，任何大小都必须走 Range 下载器；
  // tg1 bot 附件窗口 380MiB，仅超大文件需要
  const needStream = att.stream === true || att.sizeBytes > ATTACHMENT_DIRECT_LINK_MAX_BYTES
  if (!needStream || !canStreamDownload()) {
    // 大文件 + 不支持 FS API（主要是手机）：必须同标签导航。
    // target="_blank" 下部分移动浏览器对"新标签 → 跨站 302 → attachment"
    // 这一组合不会唤起系统下载（空白页一闪而过）。attachment 响应本身不会
    // 卸载当前页面，所以同标签导航是安全的；小文件仍保留新标签打开的旧行为。
    // 大文件优先直连网关（最终地址随附件列表下发，无需 Worker 302 跳转）；
    // 小文件 / 密码锁附件 / 网关不可用时走 Worker 下载地址
    const href = att.gwDl || attachmentDownloadUrl(att.id, token)
    return (
      <a
        className={className}
        href={href}
        // 网关直连不经 Worker，下载计数由信标补记（Worker 路径自带计数）
        onClick={att.gwDl ? () => reportGatewayDownload(att.id) : undefined}
        {...(needStream ? {} : { target: '_blank', rel: 'noreferrer' })}
        title={needStream ? t('attach.dl.big.hint') : undefined}
      >
        <FileDown size={13} />{label}
      </a>
    )
  }
  const running = pct !== undefined
  return (
    <button
      className={className}
      disabled={running}
      onClick={() => {
        const common = {
          id: att.id,
          token,
          filename: att.filename,
          sizeBytes: att.sizeBytes,
          onPct: (p: number) => onPct?.(att.id, p),
        }
        void (async () => {
          // 网关直连优先；清单获取/传输失败则静默回退 Worker 代理通道
          if (gateway) {
            try {
              return await downloadAttachmentViaGateway(common)
            } catch {
              /* 网关暂不可用：回退 */
            }
          }
          return downloadAttachmentLarge(common)
        })().then((r) => {
          if (r === 'done' || r === 'cancelled') onPct?.(att.id, -1)
        }).catch((e) => {
          onPct?.(att.id, -1)
          onError?.(t('attach.dl.fail', { msg: e instanceof Error ? e.message : String(e) }))
        })
      }}
    >
      <FileDown size={13} />{running ? t('attach.dl.progress', { pct }) : label}
    </button>
  )
}

/** 附件「预览」入口：直渲格式直接打开 /preview/$id；Office 显示转换状态。
 *  不支持或超限时返回 null（下载按钮不受影响）。 */
export function AttachmentPreviewButton({
  att,
  token,
  className,
}: {
  att: AttachmentPublic
  token?: string
  className?: string
}) {
  const t = useT()
  const kind = previewKind(att.filename)
  const ui = previewUiState(kind, att.previewState, att.sizeBytes)
  if (ui === 'none') return null
  const href = `/preview/${att.id}${token ? `?token=${encodeURIComponent(token)}` : ''}`
  if (ui === 'pending') {
    return (
      <span
        className={`${className || ''} is-busy`}
        aria-disabled="true"
        aria-busy="true"
        aria-label={t('preview.converting.a11y', { name: att.filename })}
        title={t('preview.converting.hint')}
      >
        <Loader2 size={13} className="pv-spin-inline" />{t('preview.converting')}
      </span>
    )
  }
  return (
    <a
      className={className}
      href={href}
      aria-label={ui === 'failed'
        ? t('preview.retry.a11y', { name: att.filename })
        : t('preview.open.a11y', { name: att.filename })}
      title={ui === 'failed' ? t('preview.failed.hint') : t('preview.open.hint')}
    >
      <Eye size={13} />{ui === 'failed' ? t('preview.retry') : t('preview.open')}
    </a>
  )
}

// =================================================================
// 公开 Server Functions（前台三条路由 + __root loader + 附件面板使用）
// 拆分到独立文件：避免因 card.tsx 同时被 lazy + static 引用导致 chunk 不拆分
// =================================================================

// 注意：createServerFn(...).handler(...) 链上不能包裹 `as unknown as` 类型断言，
// 否则 Start 编译器无法识别方法链（fast-path 要求声明初值为 CallExpression），
// 文件会被静默跳过编译，导致 SSR 下函数返回 undefined。
// 类型改用 handler 返回值注解表达。

export const adminStatusFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<AdminStatus> => {
    const mod = await import('../../db/index.js')
    return mod.getAdminStatus()
  },
)

export const settingsFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<{ public: SiteSettings; admin?: AdminSettings; isAdmin: boolean; adminStatus: AdminStatus | null; dbDegraded?: boolean }> => {
    const mod = await import('../../db/index.js')
    // root loader 是每个页面的关键路径。未登录访客（绝大多数）冷启动只需一次 settings 查询，
    // 不再像原来那样经 getAdminStatus 查一次 settings、再经 getPublicSettings 查一次（9+9=18s）。
    const DB_TIMEOUT = 7_000
    const fallbackPublic = { siteTitle: DEFAULT_SITE_TITLE, siteDescription: DEFAULT_SITE_DESCRIPTION, customCss: '' }
    // 只有明确的数据库不可达才显示降级横幅；Neon 冷启动造成的单次超时只静默使用默认值，
    // 避免「Neon 正常但首页弹出数据库不可用」的误报。
    let dbDegraded = false
    const markDbDegraded = (e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e ?? '')
      if (!/超时|timeout/i.test(msg)) dbDegraded = true
    }
    // 公开设置是首屏关键路径：Neon 唤醒窗口内失败时短暂等待再试一次，
    // 避免一次冷启动超时就把站点标题/描述替换成默认值。
    const readPublicSettings = () =>
      mod.withDbRetry(() => mod.getPublicSettings(), { timeoutMs: 5_000, retries: 1, delayMs: 400 })
    try {
      // 第一步：当前用户（无 cookie 时零 DB，立即返回 null）
      // 登录态读取失败按未登录处理，不单独触发数据库降级提示。
      const me = await mod.withDbTimeout(mod.getCurrentUser(), DB_TIMEOUT, '读取登录状态').catch(() => null)

      if (!me) {
        // 未登录：只查一次 public settings；未登录必非管理员，无需读 adminEmails
        const pub = await readPublicSettings().catch((e) => {
          markDbDegraded(e)
          return fallbackPublic
        })
        return {
          public: pub,
          isAdmin: false as const,
          adminStatus: { authed: false, email: null, isAdmin: false, adminConfigured: false },
          dbDegraded,
        }
      }

      // 已登录：走完整 adminStatus（内部合并 env + settings 的 adminEmails，有缓存）
      const status = await mod.withDbTimeout(mod.getAdminStatus(), DB_TIMEOUT, '读取管理员状态').catch((e) => {
        markDbDegraded(e)
        return { authed: true as const, email: me.email, isAdmin: false as const, adminConfigured: false }
      })
      if (status.isAdmin) {
        const [pub, adm] = await Promise.all([
          mod.withDbTimeout(mod.getPublicSettings(), DB_TIMEOUT, '读取站点设置'),
          mod.withDbTimeout(mod.getAdminSettings(), DB_TIMEOUT, '读取管理设置'),
        ])
        return { public: pub, admin: adm, isAdmin: true as const, adminStatus: status, dbDegraded }
      }
      const pub = await readPublicSettings().catch((e) => {
        markDbDegraded(e)
        return fallbackPublic
      })
      return { public: pub, isAdmin: false as const, adminStatus: status, dbDegraded }
    } catch (e) {
      // 超时或 DB 不可用：返回默认值，页面照常渲染
      markDbDegraded(e)
      return { public: fallbackPublic, isAdmin: false as const, adminStatus: null, dbDegraded }
    }
  },
)

export const allCategoriesFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<CategoryLabel[]> => {
    const mod = await import('../../db/index.js')
    const list = await mod.listCategoryInfo()
    return list
      .map((c) => ({ name: c.name, nameEn: c.nameEn, nameRu: c.nameRu, count: c.dbCount + c.staticCount }))
      .sort((a, b) => a.name.localeCompare(b.name))
  },
)

export const publishedPostsFn = createServerFn({ method: 'GET' })
  .inputValidator((input) =>
    z.object({
      timeoutMs: z.number().optional(),
      includeContent: z.boolean().optional(),
      // 管理员发文/改稿后的客户端补拉：绕过内存/KV 直查 Neon，
      // 避免跨 colo 5 分钟内存缓存导致"发完看不到"。普通访客不传，继续走缓存。
      fresh: z.boolean().optional(),
    }).parse(input ?? {}),
  )
  .handler(async ({ data }): Promise<PostData[]> => {
    const mod = await import('../../db/index.js')
    const { posts, dbOk } = await mod.listPublishedPostsDetailed(
      data?.timeoutMs ?? 15_000,
      data?.includeContent,
      data?.fresh === true,
    )
    if (!dbOk) {
      try { setResponseHeader('X-DB-Degraded', '1') } catch { /* 非 SSR 上下文忽略 */ }
    }
    return posts
  })

export const getPublishedPostFn = createServerFn({ method: 'GET' })
  .inputValidator((input) => z.object({ slug: z.string().min(1).max(160) }).parse(input))
  .handler(async ({ data }): Promise<PostData | null> => {
    const mod = await import('../../db/index.js')
    return mod.getPublishedPost(data.slug)
  })

// 草稿/改稿预览（仅管理员）：?preview=1 时 loader 优先调用本 fn，
// 返回 DB 中最新保存版本（无论 published/draft、无论是否已发布缓存），requireAdmin 拦截非管理员。
// X-Preview 头让 worker 对该响应绕过全部 HTML 缓存并标记 no-store（改稿即时可见、不被 CDN 固化）。
export const adminPostPreviewFn = createServerFn({ method: 'GET' })
  .inputValidator((input) => z.object({ slug: z.string().min(1).max(160) }).parse(input))
  .handler(async ({ data }): Promise<PostData | null> => {
    const mod = await import('../../db/index.js')
    await mod.requireAdmin()
    const post = await mod.getDbPostBySlug(data.slug)
    if (post) {
      try { setResponseHeader('X-Preview', '1') } catch { /* 非 SSR 上下文忽略 */ }
    }
    return post
  })

export const postAttachmentsFn = createServerFn({ method: 'GET' })
  .inputValidator((input) => z.object({ postSlug: z.string().min(1).max(160) }).parse(input))
  .handler(async ({ data }): Promise<AttachmentPublic[]> => {
    const mod = await import('../../db/index.js')
    // 登录用户取全部附件；游客只取标记为「游客可见」的附件（db 层先过滤再签直链）
    const user = await mod.getCurrentUser()
    return mod.listAttachmentsPublic(data.postSlug, { guestOnly: !user })
  })

/**
 * 当前构建的静态文章（无正文），用于合集页合并，避免 KV 里过期的静态元数据。
 */
export const staticPostsFn = createServerFn({ method: 'GET' })
  .handler(async (): Promise<PostData[]> => {
    const mod = await import('../../db/index.js')
    return mod.listStaticPosts()
  })

/**
 * 文章互链：引用 / 被引用 / 相关 / 上下篇。
 * 只读搜索索引（KV 或构建期静态兜底），不额外查 Neon；索引缺失时返回空关系，
 * 正文照常渲染。对于日常/工具/测试类文章，链接关系是“写到才出现”，不强制维护。
 */
export const postConnectionsFn = createServerFn({ method: 'GET' })
  .inputValidator((input) => z.object({ slug: z.string().min(1).max(160) }).parse(input))
  .handler(async ({ data }): Promise<PostConnections> => {
    const mod = await import('../../db/index.js')
    const { buildConnections } = await import('@/lib/post-links')
    const [items, collections] = await Promise.all([
      mod.readSearchIndexItems(),
      mod.readPublicCollections(),
    ])
    const collection = collections.find((item) => item.postSlugs.includes(data.slug))
    return buildConnections(
      items,
      data.slug,
      collection ? { name: collection.name, slug: collection.slug, slugs: collection.postSlugs } : null,
    )
  })

/** 公开合集（KV 缓存）：/series 与文章页合集导航共用 */
export const publicCollectionsFn = createServerFn({ method: 'GET' })
  .handler(async () => {
    const mod = await import('../../db/index.js')
    return mod.readPublicCollections()
  })

/** 后台合集列表：含每个合集的成员文章标题/日期/状态 */
export const adminCollectionsFn = createServerFn({ method: 'GET' })
  .handler(async () => {
    const mod = await import('../../db/index.js')
    await mod.requireAdmin()
    return mod.listAdminCollections()
  })

export const saveCollectionFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({
    id: z.number().int().positive().nullable().optional(),
    name: z.string().trim().min(1).max(80),
    description: z.string().max(600).nullable().optional(),
  }).parse(input))
  .handler(async ({ data }) => {
    const mod = await import('../../db/index.js')
    await mod.requireAdmin()
    return mod.saveCollection(data)
  })

export const deleteCollectionFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({ id: z.number().int().positive() }).parse(input))
  .handler(async ({ data }) => {
    const mod = await import('../../db/index.js')
    await mod.requireAdmin()
    await mod.deleteCollection(data.id)
  })

export const setCollectionPostsFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({
    id: z.number().int().positive(),
    slugs: z.array(z.string().min(1).max(160)).max(500),
  }).parse(input))
  .handler(async ({ data }) => {
    const mod = await import('../../db/index.js')
    await mod.requireAdmin()
    await mod.setCollectionPosts(data.id, data.slugs)
  })

/** /preview/$id 页面数据：门禁与附件下载同一套（登录 + 密码令牌） */
export type AttachmentPreviewInfo = {
  authRequired?: boolean
  found?: boolean
  locked?: boolean
  id?: number
  postSlug?: string
  filename?: string
  mimeType?: string
  sizeBytes?: number
  kind?: import('@/lib/preview').PreviewKind | null
  previewState?: string | null
  /** 转换后 PDF（office ready）或原始 PDF 的网关读取地址 */
  pdfUrl?: string | null
  /** 原始附件整文件地址（媒体直渲 / blob 拉取；tg1 网关系下发） */
  fileUrl?: string | null
  /** 非网关存储（旧 base64 / mt1）走同源 action=file（带 token） */
  sameOriginUrl?: string | null
}

export const attachmentPreviewFn = createServerFn({ method: 'GET' })
  .inputValidator((input) =>
    z.object({ id: z.number().int().positive(), token: z.string().max(1024).optional() }).parse(input),
  )
  .handler(async ({ data }): Promise<AttachmentPreviewInfo> => {
    const mod = await import('../../db/index.js')
    const user = await mod.getCurrentUser()
    const row = await mod.getAttachmentFullRow(data.id)
    if (!row) return { found: false }
    // 游客仅能预览「游客可见」附件；其后的密码锁令牌校验与用户身份无关
    if (!user && !row.guestVisible) return { authRequired: true }
    const { previewKind } = await import('@/lib/preview')
    const kind = previewKind(row.filename)
    if (row.passwordHash && row.passwordSalt) {
      const secret = await mod.getTokenSecret()
      const payload = await mod.verifyToken<{ aid: number }>(data.token || '', secret)
      if (!payload || payload.aid !== row.id) {
        return { found: true, locked: true, id: row.id, filename: row.filename, kind }
      }
    }
    const info: AttachmentPreviewInfo = {
      found: true,
      locked: false,
      id: row.id,
      postSlug: row.postSlug,
      filename: row.filename,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      kind,
      previewState: row.previewState,
      sameOriginUrl: !row.storageKey?.startsWith('tg1:')
        ? `/api/comments?action=file&id=${row.id}${data.token ? `&token=${encodeURIComponent(data.token)}` : ''}`
        : null,
    }
    const store = await import('@/lib/attachment-store')
    const manifest = store.decodeAttachmentManifest(row.storageKey)
    if (manifest && store.gatewayConfig()) {
      try {
        info.fileUrl = await store.gwDlUrl(
          row.filename,
          row.mimeType || 'application/octet-stream',
          manifest.p.map((p) => ({ f: p.f, s: p.s })),
        )
      } catch { /* 网关临时异常：前端回退同源地址（mt1/窗口路径不适用 tg1，报错由用户重试） */ }
    }
    if (kind === 'pdf') {
      // 原始 PDF：直接用整文件地址在 PDF.js 里 Range 渲染
      info.pdfUrl = info.fileUrl || info.sameOriginUrl || null
    } else if (kind === 'office' && row.previewState === 'ready') {
      try {
        info.pdfUrl = await store.gwPreviewGetUrl(row.id)
      } catch { /* 网关未配置/异常：pdfUrl 留空，页面显示下载提示 */ }
    }
    return info
  })

/** 转换失败后手动重新入队（登录门禁同预览；密码锁需携带有效令牌） */
export const attachmentPreviewRetryFn = createServerFn({ method: 'POST' })
  .inputValidator((input) =>
    z.object({ id: z.number().int().positive(), token: z.string().max(1024).optional() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: boolean; error?: string }> => {
    const mod = await import('../../db/index.js')
    const user = await mod.getCurrentUser()
    if (!user) return { ok: false, error: '请先登录。' }
    const row = await mod.getAttachmentFullRow(data.id)
    if (!row) return { ok: false, error: '附件不存在。' }
    if (row.passwordHash && row.passwordSalt) {
      const secret = await mod.getTokenSecret()
      const payload = await mod.verifyToken<{ aid: number }>(data.token || '', secret)
      if (!payload || payload.aid !== row.id) return { ok: false, error: '请先解锁附件。' }
    }
    const result = await mod.requeuePreview(data.id)
    return result === 'queued' ? { ok: true } : { ok: false, error: result }
  })

// 站点内容块（网站简介 / 友情链接；公开，用户中心展示）
export const siteContentFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<{ key: string; lang: string; body: string; updatedAt: string | null }[]> => {
    const mod = await import('../../db/index.js')
    return mod.listSiteContent()
  },
)

// 文章彩蛋开关（公开）：仅返回 {enabled}，不泄露 HTML 内容；正文页 loader 用它决定是否渲染 🥚
export const postEggMetaFn = createServerFn({ method: 'GET' })
  .inputValidator((input) => z.object({ slug: z.string().min(1).max(160) }).parse(input))
  .handler(async ({ data }): Promise<{ enabled: boolean }> => {
    const mod = await import('../../db/index.js')
    return mod.getPostEggMeta(data.slug)
  })

export const publicServerFns = {
  settingsFn,
  allCategoriesFn,
  publishedPostsFn,
  getPublishedPostFn,
  adminPostPreviewFn,
  postAttachmentsFn,
  postConnectionsFn,
  publicCollectionsFn,
  adminCollectionsFn,
  saveCollectionFn,
  deleteCollectionFn,
  setCollectionPostsFn,
  staticPostsFn,
  adminStatusFn,
  siteContentFn,
  postEggMetaFn,
}

// 保留 DEFAULT_SITE_* 以让调用方仍然从这里 import（未使用时不影响）
export { DEFAULT_SITE_DESCRIPTION, DEFAULT_SITE_TITLE }

// =================================================================
// 前台：文章页附件面板（访客可见，密码锁 UI）
// =================================================================
export function AttachmentPanel({ postSlug }: { postSlug: string }) {
  const t = useT()
  const [items, setItems] = React.useState<AttachmentPublic[] | null>(null)
  const [error, setError] = React.useState('')
  const [tokens, setTokens] = React.useState<Record<number, string>>({})
  const [passwordInputs, setPasswordInputs] = React.useState<Record<number, string>>({})
  const [busy, setBusy] = React.useState<number | null>(null)
  // 大文件 JS 下载器进度（>380MiB 走 Range 分段 + File System Access 直写磁盘）
  const [dlPct, setDlPct] = React.useState<Record<number, number>>({})
  // 附件登录门禁：guest 时仅展示引导登录面板，不拉取附件列表
  const [auth, setAuth] = React.useState<'checking' | 'authed' | 'guest'>('checking')
  // 自建本地 Bot API 网关是否可用（大文件直连网关，不经 Worker）
  const [gateway, setGateway] = React.useState(false)

  React.useEffect(() => {
    let alive = true
    const probe = async () => {
      try {
        const res = await fetch('/api/comments?action=adminStatus', { credentials: 'same-origin' })
        const data = await res.json()
        if (!alive) return
        setAuth(data?.status?.authed ? 'authed' : 'guest')
        setGateway(!!data?.gateway)
      } catch { if (alive) setAuth('guest') }
    }
    void probe()
    const unsubscribe = onAuthChange(() => { void probe() })
    return () => { alive = false; unsubscribe() }
  }, [])

  const load = React.useCallback(async () => {
    setError('')
    try { setItems(await postAttachmentsFn({ data: { postSlug } })) }
    catch (e) { setError(e instanceof Error ? e.message : t('attach.err.list')) }
  }, [postSlug, t])
  // 登录态明确后即加载：游客也会请求，但服务端只返回标记为「游客可见」的附件；
  // checking 阶段（adminStatus 探测中）不发起，避免无意义请求
  React.useEffect(() => { if (auth !== 'checking') void load() }, [auth, load])

  // 首屏后按附件类型空闲预热重预览器：PDF/Office 预热 pdfjs，
  // 思维导图预热 markmap，Markdown 在高端机预热 mermaid。
  React.useEffect(() => {
    if (!items?.length) return
    return schedulePreviewWarmup(items.map((item) => item.filename))
  }, [items])

  const tryUnlock = async (att: AttachmentPublic) => {
    const pwd = passwordInputs[att.id] || ''
    if (!pwd) { alert(t('attach.err.pwd.empty')); return }
    setBusy(att.id)
    try {
      const response = await fetch(`${attachmentTokenUrl(att.id)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pwd }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || t('attach.err.pwd.wrong'))
      setTokens((m) => ({ ...m, [att.id]: data.token as string }))
    } catch (e) { alert(e instanceof Error ? e.message : t('attach.err.check')) }
    finally { setBusy(null) }
  }

  const reelFor = (att: AttachmentPublic): ReelMedia | null => {
    const token = tokens[att.id]
    if (att.locked && !token) return null
    const kind = previewKind(att.filename)
    if (kind !== 'image' && kind !== 'video') return null
    return {
      kind,
      src: `/preview/${att.id}${token ? `?token=${encodeURIComponent(token)}` : ''}`,
      alt: att.filename,
    }
  }

  // 未登录且确认没有任何「游客可见」附件时，保留登录引导（与改造前观感一致）。
  // 加载中 items=null 走下方骨架，避免门禁一闪而过；有可见附件时与登录用户同列表 UI。
  if (auth === 'guest' && items !== null && items.length === 0 && !error) {
    return (
      <section className="attachment-panel comments-section">
        <div className="comments-heading">
          <div><FileDown size={18} /><h2>{t('attach.title')}</h2></div>
          <p>{t('attach.login.p')}</p>
        </div>
        <div className="attach-gate">
          <Lock size={18} />
          <span>{t('attach.login.span')}</span>
          <button onClick={() => window.dispatchEvent(new Event('open-auth'))}>{t('attach.login.btn')}</button>
        </div>
      </section>
    )
  }

  if (items && items.length === 0 && !error) return null
  return (
    <section className="attachment-panel comments-section">
      <div className="comments-heading">
        <div><FileDown size={18} /><h2>{t('attach.title')}</h2><span>{items?.length ?? 0}</span></div>
        <p>{t('attach.info')}</p>
      </div>
      {error && <div className="banner error small">{error} <button onClick={() => void load()}>{t('attach.retry')}</button></div>}
      {items === null ? <div className="skeleton-list" /> : (
        <ul className="attach-list public">
          {items.map((att) => (
            <HoverReel key={att.id} className="attach-row" media={reelFor(att)}>
              <div className="attach-main">
                <div className="attach-icon">{att.locked ? <Lock size={18} /> : <FileDown size={18} />}</div>
                <div className="attach-meta">
                  <strong>{att.filename}</strong>
                  <div className="attach-sub">
                    <span>{formatBytes(att.sizeBytes)}</span>
                    <span>{t('attach.downloads.pre')} <b>{att.downloads}</b> {t('attach.downloads.post')}</span>
                    <span className={att.locked ? 'chip lock' : 'chip unlock'}>
                      {att.locked ? <><Lock size={10} />{t('attach.locked')}</> : <><LockOpen size={10} />{t('attach.public')}</>}
                    </span>
                  </div>
                </div>
              </div>
              <div className="attach-actions">
                {att.locked ? (
                  tokens[att.id] ? (
                    <>
                      <span className="chip unlock"><LockOpen size={10} />{t('attach.unlocked')}</span>
                      <AttachmentPreviewButton att={att} token={tokens[att.id]} className="row-action" />
                      <AttachmentDownloadButton
                        att={att}
                        token={tokens[att.id]}
                        gateway={gateway}
                        className="row-action primary"
                        label={t('attach.download')}
                        pct={dlPct[att.id]}
                        onPct={(id, p) => setDlPct((m) => { const n = { ...m }; if (p < 0) delete n[id]; else n[id] = p; return n })}
                        onError={(msg) => setError(msg)}
                      />
                    </>
                  ) : (
                    <>
                      <input
                        type="password"
                        placeholder={t('attach.pwd.ph')}
                        value={passwordInputs[att.id] ?? ''}
                        onChange={(e) => setPasswordInputs((m) => ({ ...m, [att.id]: e.target.value }))}
                        onKeyDown={(e) => { if (e.key === 'Enter') void tryUnlock(att) }}
                      />
                      <button className="row-action primary" disabled={busy === att.id} onClick={() => void tryUnlock(att)}>
                        {busy === att.id ? t('attach.checking') : t('attach.unlock.download')}
                      </button>
                    </>
                  )
                ) : (
                  <>
                    <AttachmentPreviewButton att={att} className="row-action" />
                    <AttachmentDownloadButton
                      att={att}
                      gateway={gateway}
                      className="row-action primary"
                      label={t('attach.download')}
                      pct={dlPct[att.id]}
                      onPct={(id, p) => setDlPct((m) => { const n = { ...m }; if (p < 0) delete n[id]; else n[id] = p; return n })}
                      onError={(msg) => setError(msg)}
                    />
                  </>
                )}
              </div>
            </HoverReel>
          ))}
        </ul>
      )}
    </section>
  )
}
