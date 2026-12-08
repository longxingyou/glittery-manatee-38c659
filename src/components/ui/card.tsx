import '@/lib/i18n-messages/domains/admin'
import * as React from 'react'
import { createServerFn } from '@tanstack/react-start'
import { Link, Outlet, useLoaderData, useNavigate, useParams, useRouterState, useSearch } from '@tanstack/react-router'
import {
  Activity,
  BadgeCheck,
  Bold,
  BookOpen,
  ChevronDown,
  ChevronRight,
  CirclePlus,
  Code2,
  ExternalLink,
  Languages,
  Link2,
  Eye,
  FileDown,
  FileText,
  FolderTree,
  GripVertical,
  Loader2,
  Hash,
  Home,
  Globe,
  Italic,
  Layers,
  LayoutDashboard,
  List,
  ListOrdered,
  Lock,
  LockOpen,
  LogOut,
  Newspaper,
  Package,
  Quote,
  Save,
  Settings as SettingsIcon,
  ShieldAlert,
  ShieldCheck,
  Tags,
  TerminalSquare,
  Trash2,
  Upload,
  UserRound,
  Users,
  Inbox,
  MessageSquareWarning,
  Eraser,
  Egg,
  EyeOff,
  ImageIcon,
  Menu,
  Pencil,
  X,
  Flame,
  Gamepad2,
  Send,
  Sparkles,
} from 'lucide-react'
import { z } from 'zod'

import { cn, pickupCodeFromInput, pickupMarkdown } from '@/lib/utils'
import { Route as RootRoute } from '@/routes/__root'
import {
  DEFAULT_SITE_DESCRIPTION,
  DEFAULT_SITE_TITLE,
  attachmentUploadUrl,
  estimateReadingTime,
  feedbackFileUrl,
  formatBytes,
  isPostLanguage,
  POST_LANGUAGES,
  slugify,
  type AdminSettings,
  type AdminStatus,
  type AttachmentPublic,
  type CategoryInfo,
  type PostData,
  type PostLanguage,
  type PostStatus,
} from '@/lib/utils'
import { renderMarkdown } from '@/lib/markdown'
import { useMarkdownMath } from '@/lib/use-markdown-math'
import { StickerTrigger } from '@/components/sticker-picker'
import { ThemeToggle } from '@/components/theme-toggle'
import { LangSwitch } from '@/components/lang-switch'
import { categoryNameFor, useLang, useT } from '@/lib/i18n'
import {
  adminCommentsFn,
  adminConfirmUserFn,
  adminSetSignatureFn,
  createUserTagFn,
  deleteUserTagFn,
  feedbackStatusFn,
  issueWarningFn,
  listCommentersFn,
  listFeedbackFn,
  setUserTagsFn,
  updateUserTagFn,
} from '../admin-user-fns'
import { listUserTagsFn } from '../user-fns'
import { onAuthChange } from '@/lib/auth-client'
import { BOT_UPLOAD_CHUNK_BYTES } from '@/lib/attachment-download'
import { UserTagList } from '../user-tag-badge'
import type { UserTag } from '../../../db/index.js'

// =================================================================
// Server Functions（服务端处理；客户端只拿到 fetcher 桩）
// 公开读 server fns（前台用）+ AttachmentPanel 已抽到 ../public-fns.tsx，
// 这里仅保留管理员写操作相关 server fn，避免被前台路由把整个后台 bundle 拖进首屏。
// 注意：public-fns.tsx 与 card.tsx 都会各自通过 await import('../../../db/index.js')
// 动态引服务端代码，客户端 bundle 依然不会包含 db/index 内容。
// =================================================================

import {
  adminStatusFn as _pub_adminStatusFn,
  settingsFn as _pub_settingsFn,
  allCategoriesFn as _pub_allCategoriesFn,
  publishedPostsFn as _pub_publishedPostsFn,
  getPublishedPostFn as _pub_getPublishedPostFn,
  publicServerFns,
  AttachmentDownloadButton,
  AttachmentPreviewButton,
} from '../public-fns'

// 公开 fns 已在 public-fns.tsx 声明；此处仍按原名引用 adminStatusFn / settingsFn
// 以保留 admin 门控、设置页的内部调用。
const adminStatusFn = _pub_adminStatusFn
const settingsFn = _pub_settingsFn

// =================================================================
// 管理员端 Server Functions（仅 card.tsx 内部被 UI 调用；不在 publicServerFns 中暴露）
// =================================================================

type PostSaveInput = {
  id?: number | null
  slug: string
  title: string
  summary: string
  content: string
  categories: string[]
  status: PostStatus
  date: string
  language?: PostLanguage
  translationKey?: string | null
  downloadable?: boolean
  author?: string | null
  series?: string | null
  seriesOrder?: number
}
// 注意：handler 链上不能用 `as unknown as` 断言（会破坏 Start 编译器的链式识别，
// 导致文件被静默跳过编译）。类型用返回值注解表达。
const saveSettingsFn = createServerFn({ method: 'POST' })
  .inputValidator((input: AdminSettings) => input)
  .handler(async ({ data }): Promise<AdminSettings> => {
    const mod = await import('../../../db/index.js')
    return mod.saveAdminSettings(data)
  })

// 小游戏裁判连通性自测：用已保存的配置真打一轮（石头 ← 锤子），只回结果不回 key
const beatsTestFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({ lang: z.enum(['zh', 'en', 'ru']).optional() }).parse(input ?? {}))
  .handler(async ({ data }): Promise<{ ok: boolean; message: string; detail?: string }> => {
    const mod = await import('../../../db/index.js')
    await mod.requireAdmin()
    const cfg = await mod.getBeatsLlmConfig()
    if (!cfg.apiKey) return { ok: false, message: 'no-key' }
    const { judgeWithLlm } = await import('../../lib/beats-llm.js')
    const r = await judgeWithLlm(cfg, '石头', '锤子', data?.lang ?? 'zh')
    if (r.status !== 'ok') return { ok: false, message: r.status === 'unparsed' ? 'unparsed' : 'failed' }
    return { ok: true, message: 'ok', detail: `${r.verdict}${r.reason ? ' · ' + r.reason : ''}` }
  })

// 小游戏裁判模型列表：用表单当前的 provider/base/key 拉取；key 为空回退已保存配置
const beatsModelsFn = createServerFn({ method: 'POST' })
  .inputValidator((input) =>
    z
      .object({
        provider: z.enum(['openai', 'openai-completions', 'openai-responses', 'openai-azure', 'gemini', 'anthropic']),
        baseUrl: z.string().max(300).optional(),
        apiKey: z.string().max(500).optional(),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data }): Promise<{ ok: boolean; message: string; models?: string[]; baseUrl?: string }> => {
    const mod = await import('../../../db/index.js')
    await mod.requireAdmin()
    const saved = await mod.getBeatsLlmConfig()
    const { listModels } = await import('../../lib/beats-llm.js')
    const r = await listModels({
      provider: data.provider,
      baseUrl: (data.baseUrl || '').trim() || saved.baseUrl,
      model: '',
      apiKey: (data.apiKey || '').trim() || saved.apiKey,
    })
    return r.status === 'ok'
      ? { ok: true, message: 'ok', models: r.models, baseUrl: r.baseUrl }
      : { ok: false, message: r.status }
  })

const savePostFn = createServerFn({ method: 'POST' })
  .inputValidator((input: PostSaveInput) => input)
  .handler(async ({ data }): Promise<{ id: number; slug: string }> => {
    const mod = await import('../../../db/index.js')
    return mod.savePost(data)
  })

const deletePostFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({ id: z.number() }).parse(input))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const mod = await import('../../../db/index.js')
    await mod.deletePost(data.id)
    return { ok: true }
  })

// ── 降级库状态与管理（Neon 额度耗尽时后台仍可读写）──
type DegradedStatusView = {
  configured: boolean
  forced: 'auto' | 'degraded' | 'neon'
  active: boolean
  neonOk: boolean
  degradedOk: boolean
  lastSyncedAt: string | null
  lastModules: string[]
}
const degradedModules = ['posts', 'categories', 'settings', 'comments'] as const

const degradedStatusFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<DegradedStatusView> => {
    const mod = await import('../../../db/index.js')
    return mod.getDbDegradedStatus()
  },
)

const setDegradedModeFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({ mode: z.enum(['auto', 'degraded', 'neon']) }).parse(input))
  .handler(async ({ data }): Promise<DegradedStatusView> => {
    const mod = await import('../../../db/index.js')
    return mod.setDbDegradedMode(data.mode)
  })

const snapshotDegradedFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({ modules: z.array(z.enum(degradedModules)) }).parse(input))
  .handler(async ({ data }): Promise<Record<string, number>> => {
    const mod = await import('../../../db/index.js')
    return mod.snapshotToDegraded(data.modules)
  })

const backfillDegradedFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({ modules: z.array(z.enum(degradedModules)) }).parse(input))
  .handler(async ({ data }): Promise<Record<string, number>> => {
    const mod = await import('../../../db/index.js')
    return mod.backfillFromDegraded(data.modules)
  })

import { dashboardFn } from '@/lib/admin-dashboard-fn'

const getPostForEditFn = createServerFn({ method: 'GET' })
  .inputValidator((input) => z.object({ id: z.number() }).parse(input))
  .handler(async ({ data }): Promise<{ post: PostData; attachments: AttachmentPublic[]; categories: CategoryInfo[]; posts: PostData[] }> => {
    const mod = await import('../../../db/index.js')
    await mod.requireAdmin()
    // 文章详情、分类、全部文章列表三者独立，并行拉取；附件依赖文章 slug 串行在后
    const [post, categories, posts] = await Promise.all([
      mod.getDbPostById(data.id),
      mod.listCategoryInfo(),
      mod.listDbPosts(true),
    ])
    if (!post) throw new Error('文章不存在。')
    // 降级期附件元数据查不到不应阻断改稿
    const attachments = await mod.listAttachmentsAdmin(post.slug).catch(() => [] as AttachmentPublic[])
    return { post, attachments, categories, posts }
  })

const getEditorBootstrapFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<{ categories: CategoryInfo[]; posts: PostData[] }> => {
    const mod = await import('../../../db/index.js')
    await mod.requireAdmin()
    const [categories, posts] = await Promise.all([
      mod.listCategoryInfo(),
      mod.listDbPosts(true),
    ])
    return { categories, posts }
  },
)

const listCategoriesFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<CategoryInfo[]> => {
    const mod = await import('../../../db/index.js')
    await mod.requireAdmin()
    return mod.listCategoryInfo()
  },
)

const createCategoryFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({
    name: z.string().trim().min(1).max(40),
    nameEn: z.string().max(40).optional().nullable(),
    nameRu: z.string().max(40).optional().nullable(),
  }).parse(input))
  .handler(async ({ data }): Promise<{ id: number; name: string }> => {
    const mod = await import('../../../db/index.js')
    return mod.createCategory(data.name, { nameEn: data.nameEn ?? null, nameRu: data.nameRu ?? null })
  })

const saveCategoryFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({
    id: z.number().int().positive().optional().nullable(),
    name: z.string().trim().min(1).max(40),
    nameEn: z.string().max(40).optional().nullable(),
    nameRu: z.string().max(40).optional().nullable(),
  }).parse(input))
  .handler(async ({ data }): Promise<{ id: number; name: string }> => {
    const mod = await import('../../../db/index.js')
    return mod.saveCategory(data)
  })

const deleteCategoryFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({ id: z.number() }).parse(input))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const mod = await import('../../../db/index.js')
    await mod.deleteCategory(data.id)
    return { ok: true }
  })

const setAttachmentPasswordFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({ id: z.number(), password: z.string().max(256).nullable() }).parse(input))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const mod = await import('../../../db/index.js')
    await mod.setAttachmentPassword(data.id, data.password)
    return { ok: true }
  })

const setAttachmentGuestVisibleFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({ id: z.number(), visible: z.boolean() }).parse(input))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const mod = await import('../../../db/index.js')
    await mod.setAttachmentGuestVisible(data.id, data.visible)
    return { ok: true }
  })

const deleteAttachmentFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({ id: z.number() }).parse(input))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const mod = await import('../../../db/index.js')
    await mod.deleteAttachment(data.id)
    return { ok: true }
  })

// 站点内容块（网站简介 / 友情链接）管理员读取
const getSiteContentFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<{ key: string; lang: string; body: string; updatedAt: string | null }[]> => {
    const mod = await import('../../../db/index.js')
    await mod.requireAdmin()
    return mod.listSiteContent()
  },
)

// 站点内容块保存（key/lang 枚举校验，db 层二次校验管理员身份）
const saveSiteContentFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({
    key: z.enum(['about', 'links']),
    lang: z.enum(['zh', 'en', 'ru']),
    body: z.string().max(20000),
  }).parse(input))
  .handler(async ({ data }): Promise<{ key: string; lang: string; body: string }> => {
    const mod = await import('../../../db/index.js')
    return mod.saveSiteContent(data)
  })

// ── 文章彩蛋（后台）────────────────────────────────────────────
// db 层 savePostEgg/deletePostEgg/getPostEggAdmin 内部均 requireAdmin；
// zod 字符数上限给 60 万（宽松兜底），精确的 512KB 字节校验在 db 层。
type PostEggPayload = { postSlug: string; html: string; renderMd: boolean; enabled: boolean; updatedAt: string | null }

const getPostEggFn = createServerFn({ method: 'GET' })
  .inputValidator((input) => z.object({ slug: z.string().min(1).max(160) }).parse(input))
  .handler(async ({ data }): Promise<PostEggPayload | null> => {
    const mod = await import('../../../db/index.js')
    return mod.getPostEggAdmin(data.slug)
  })

const savePostEggFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({
    slug: z.string().min(1).max(160),
    html: z.string().min(1).max(600_000),
    renderMd: z.boolean(),
    enabled: z.boolean(),
  }).parse(input))
  .handler(async ({ data }): Promise<PostEggPayload> => {
    const mod = await import('../../../db/index.js')
    return mod.savePostEgg(data)
  })

const deletePostEggFn = createServerFn({ method: 'POST' })
  .inputValidator((input) => z.object({ slug: z.string().min(1).max(160) }).parse(input))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const mod = await import('../../../db/index.js')
    await mod.deletePostEgg(data.slug)
    return { ok: true }
  })

// 彩蛋 HTML 字节上限（与 db 层 POST_EGG_MAX_BYTES 一致；权威校验在 db 层）
const EGG_MAX_BYTES = 512 * 1024

// 保证公开别名不会因 noUnusedLocals 告警（实际已通过同名 const 引用）
void _pub_adminStatusFn; void _pub_settingsFn; void _pub_allCategoriesFn
void _pub_publishedPostsFn; void _pub_getPublishedPostFn

export { publicServerFns }

// =================================================================
// 共享 Hook：管理员门控
// =================================================================
function useAdminStatus(initial?: AdminStatus | null): {
  loading: boolean
  status: AdminStatus | null
  error: string
  refresh: () => Promise<void>
} {
  const t = useT()
  // SSR root loader 已鉴权时直接用，跳过客户端 adminStatusFn 往返
  const [status, setStatus] = React.useState<AdminStatus | null>(initial ?? null)
  const [loading, setLoading] = React.useState(!initial)
  const [error, setError] = React.useState('')
  const refresh = React.useCallback(async () => {
    setLoading(true); setError('')
    try {
      const next = await adminStatusFn()
      setStatus(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : t('admin.auth.fail'))
    }
    finally { setLoading(false) }
  }, [t])
  // 挂载后对账：本 hook 在多个层级各有实例（外层门禁、AdminLayout、子路由的
  // 内层门禁）。后挂载的实例会【错过登录时已派发的 onAuthChange】，若 SSR
  // initialStatus 是未登录、又跳过首次刷新，就会永远显示"请先登录"。
  // 仅当初始非"已鉴权"时刷新（SSR authed=true 可信，避免已登录管理员每次
  // 进页面都闪一次加载/重挂子树）。首帧仍用 initial，随后对账。
  React.useEffect(() => {
    if (!initial || !initial.authed) void refresh()
  }, [initial, refresh])
  // 登录/登出后自动重新鉴权：门禁页通过弹框登录成功后，无需手动刷新即可进入后台
  React.useEffect(() => onAuthChange(() => { void refresh() }), [refresh])
  return { loading, status, error, refresh }
}

// =================================================================
// 门控包装（router.tsx 引用）
// =================================================================
export function AdminGateWrap({ children, initialStatus }: { children: React.ReactNode; initialStatus?: AdminStatus | null }) {
  const t = useT()
  // 后台内容在水合后加载；KaTeX 就绪后重渲染一次，预览/签名里的公式才成型
  useMarkdownMath()
  const { loading, status, error, refresh } = useAdminStatus(initialStatus)
  if (loading) return <div className="admin-loading">{t('admin.gate.checking')}</div>
  if (error) return <div className="admin-error">{t('admin.gate.fail')}{error} <button onClick={() => void refresh()}>{t('admin.retry')}</button></div>
  if (!status) return null
  if (!status.authed) {
    return (
      <main className="admin-gate-card">
        <div className="gate-icon"><UserRound size={48} /></div>
        <h2>{t('admin.gate.login.title')}</h2>
        <p>{t('admin.gate.login.p')}</p>
        <button
          className="primary-button"
          onClick={() => window.dispatchEvent(new Event('open-auth'))}
        >
          {t('admin.gate.login.btn')}
        </button>
        {status.email ? <small>{t('admin.gate.login.current', { email: status.email })}</small> : null}
      </main>
    )
  }
  if (!status.isAdmin) {
    return (
      <main className="admin-gate-card">
        <div className="gate-icon alert"><ShieldAlert size={48} /></div>
        <h2>{t('admin.gate.deny.title')}</h2>
        <p>{t('admin.gate.deny.pre')}<b>{status.email}</b>{t('admin.gate.deny.post')}</p>
        {!status.adminConfigured && (
          <p className="gate-warn">
            {t('admin.gate.deny.warn.a')}<code>ADMIN_EMAILS</code>{t('admin.gate.deny.warn.b')}<code>admin_emails</code>{t('admin.gate.deny.warn.c')}
          </p>
        )}
        <button className="text-button" onClick={() => void refresh()}>{t('admin.gate.refresh')}</button>
      </main>
    )
  }
  return <>{children}</>
}

// =================================================================
// 管理后台 Layout（侧边栏 + 内容区）
// =================================================================
export function AdminLayout() {
  const t = useT()
  // 复用 root loader SSR 已有的管理员状态，避免客户端二次 adminStatusFn 往返
  const { adminStatus: rootAdminStatus } = RootRoute.useLoaderData()
  const { status } = useAdminStatus(rootAdminStatus ?? undefined)
  // 移动端侧边栏抽屉开关；路由变化后自动关闭
  const [sideOpen, setSideOpen] = React.useState(false)
  const closeOnNav = () => setSideOpen(false)
  // 面包屑当前段：取路由器状态（SSR 与客户端首帧一致）。
  // 不能直接读 window.location.pathname：workerd 无 location 全局，
  // SSR 会回退成 'dashboard'，客户端首帧却是真实路径 → React #418 水合不匹配
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  // 面包屑用可读标签，不直接暴露 /posts、/settings 等原始路径
  const currentCrumb = React.useMemo(() => {
    const rest = pathname.replace(/^\/admin\/?/, '')
    if (!rest) return t('admin.nav.posts')
    if (rest === 'posts') return t('admin.nav.posts')
    if (rest === 'posts/new') return t('admin.nav.new')
    if (rest.startsWith('posts/')) return t('admin.crumb.edit')
    const labels: Record<string, string> = {
      categories: 'admin.nav.categories',
      collections: 'admin.nav.collections',
      users: 'admin.nav.users',
      feedback: 'admin.nav.feedback',
      content: 'admin.nav.content',
      network: 'admin.nav.network',
      traffic: 'admin.nav.traffic',
      beats: 'admin.nav.beats',
      xdnmb: 'admin.nav.xdnmb',
      study: 'admin.nav.study',
      settings: 'admin.nav.settings',
      cabin: 'admin.nav.cabin',
    }
    return labels[rest] ? t(labels[rest]) : rest
  }, [pathname, t])

  return (
    <div className="admin-shell">
      {/* 移动端遮罩层 */}
      {sideOpen && <button className="admin-side-scrim" onClick={() => setSideOpen(false)} aria-label={t('admin.side.scrim')} />}
      <aside className={`admin-side${sideOpen ? ' open' : ''}`}>
        <div className="admin-side-head">
          <div className="brand-mark" style={{ color: 'var(--accent)' }}><TerminalSquare size={18} /><span>admin.panel</span></div>
          <small className="admin-subtitle">{t('admin.subtitle')}</small>
        </div>
        <nav className="admin-nav">
          <div className="admin-nav-group">
            <span className="admin-nav-label">{t('admin.group.content')}</span>
            <Link to="/admin/posts" className="admin-nav-item" onClick={closeOnNav}><LayoutDashboard size={17} /><span>{t('admin.nav.posts')}</span></Link>
            <Link to="/admin/posts/new" className="admin-nav-item" onClick={closeOnNav}><Newspaper size={17} /><span>{t('admin.nav.new')}</span></Link>
            <Link to="/admin/categories" className="admin-nav-item" onClick={closeOnNav}><FolderTree size={17} /><span>{t('admin.nav.categories')}</span></Link>
            <Link to="/admin/collections" className="admin-nav-item" onClick={closeOnNav}><Layers size={17} /><span>{t('admin.nav.collections')}</span></Link>
            <Link to="/admin/content" className="admin-nav-item" onClick={closeOnNav}><FileText size={17} /><span>{t('admin.nav.content')}</span></Link>
          </div>
          <div className="admin-nav-group">
            <span className="admin-nav-label">{t('admin.group.users')}</span>
            <Link to="/admin/users" className="admin-nav-item" onClick={closeOnNav}><Users size={17} /><span>{t('admin.nav.users')}</span></Link>
            <Link to="/admin/feedback" className="admin-nav-item" onClick={closeOnNav}><Inbox size={17} /><span>{t('admin.nav.feedback')}</span></Link>
          </div>
          <div className="admin-nav-group">
            <span className="admin-nav-label">{t('admin.group.tools')}</span>
            <Link to="/admin/traffic" className="admin-nav-item" onClick={closeOnNav}><Activity size={17} /><span>{t('admin.nav.traffic')}</span></Link>
            <Link to="/admin/network" className="admin-nav-item" onClick={closeOnNav}><Globe size={17} /><span>{t('admin.nav.network')}</span></Link>
            <Link to="/admin/beats" className="admin-nav-item" onClick={closeOnNav}><Gamepad2 size={17} /><span>{t('admin.nav.beats')}</span></Link>
            <Link to="/admin/xdnmb" className="admin-nav-item" onClick={closeOnNav}><Flame size={17} /><span>{t('admin.nav.xdnmb')}</span></Link>
            <Link to="/admin/study" className="admin-nav-item" onClick={closeOnNav}><BookOpen size={17} /><span>{t('admin.nav.study')}</span></Link>
            <Link to="/admin/cabin" className="admin-nav-item" onClick={closeOnNav}><Sparkles size={17} /><span>{t('admin.nav.cabin')}</span></Link>
          </div>
          <div className="admin-nav-group">
            <span className="admin-nav-label">{t('admin.group.site')}</span>
            <Link to="/admin/settings" className="admin-nav-item" onClick={closeOnNav}><SettingsIcon size={17} /><span>{t('admin.nav.settings')}</span></Link>
            <a className="admin-nav-item" href="/" target="_blank" rel="noreferrer"><Home size={17} /><span>{t('admin.nav.site')}</span></a>
            <a className="admin-nav-item" href="/rss.xml" target="_blank" rel="noreferrer"><FileDown size={17} /><span>{t('admin.nav.rss')}</span></a>
          </div>
        </nav>
        <div className="admin-side-foot">
          <div className="mini-user">
            <span>{(status?.email || '?').slice(0, 2).toUpperCase()}</span>
            <div>
              <strong>{status?.email || t('admin.guest')}</strong>
              <small>
                <ShieldCheck size={11} /> {t('admin.role')}
              </small>
            </div>
          </div>
          <button className="ghost-button" onClick={() => { closeOnNav(); window.dispatchEvent(new Event('open-auth')) }}>
            <LogOut size={14} /> {t('admin.account')}
          </button>
        </div>
      </aside>
      <main className="admin-main">
        <header className="admin-topbar">
          <button className="admin-menu-toggle" onClick={() => setSideOpen((v) => !v)} aria-label={t('admin.toggle.aria')} aria-expanded={sideOpen} title={t('admin.toggle.title')}>
            {sideOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
          <div className="crumbs"><span>~/admin</span><span>/</span><b>{currentCrumb}</b></div>
          <div className="admin-topbar-actions">
            <LangSwitch compact className="admin-icon-btn" />
            <ThemeToggle className="admin-icon-btn" />
            <a className="admin-icon-btn" href="/" target="_blank" rel="noreferrer" title={t('admin.nav.site')} aria-label={t('admin.nav.site')}>
              <ExternalLink size={15} />
            </a>
          </div>
        </header>
        <div className="admin-content">
          <Outlet />
        </div>
      </main>
    </div>
  )
}

// =================================================================
// 降级库状态条：Neon 额度耗尽时后台仍可读写，恢复后一键回灌
// =================================================================
function DegradedDbPanel({ onChanged }: { onChanged?: () => void }) {
  const t = useT()
  const [st, setSt] = React.useState<DegradedStatusView | null>(null)
  const [busy, setBusy] = React.useState('')
  const [msg, setMsg] = React.useState('')
  // 默认折叠：Neon 正常时只占一条状态栏，需要运维时再展开
  const [expanded, setExpanded] = React.useState(false)

  const refresh = React.useCallback(async () => {
    try {
      setSt(await degradedStatusFn())
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '读取降级库状态失败')
    }
  }, [])
  React.useEffect(() => { void refresh() }, [refresh])

  const setMode = async (mode: 'auto' | 'degraded' | 'neon') => {
    setBusy(`mode:${mode}`)
    setMsg('')
    try {
      setSt(await setDegradedModeFn({ data: { mode } }))
      setMsg(mode === 'degraded' ? '已强制切换到降级库' : mode === 'neon' ? '已强制使用 Neon' : '已恢复自动模式')
      onChanged?.()
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '切换失败')
    } finally {
      setBusy('')
    }
  }

  const run = async (kind: 'sync' | 'backfill', modules: Array<typeof degradedModules[number]>, label: string) => {
    setBusy(`${kind}:${label}`)
    setMsg('')
    try {
      const r = kind === 'sync'
        ? await snapshotDegradedFn({ data: { modules } })
        : await backfillDegradedFn({ data: { modules } })
      const detail = Object.entries(r).map(([k, v]) => `${k}=${v}`).join('，')
      setMsg(`${kind === 'sync' ? '已同步到降级库' : '已回灌到 Neon'}：${detail || '无数据'}`)
      await refresh()
      if (kind === 'backfill') onChanged?.()
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy('')
    }
  }

  const modules: Array<{ key: typeof degradedModules[number]; label: string }> = [
    { key: 'posts', label: '文章' },
    { key: 'categories', label: '分类' },
    { key: 'settings', label: '站点设置' },
    { key: 'comments', label: '评论（只读快照）' },
  ]

  return (
    <div className={`degraded-bar${expanded ? '' : ' collapsed'}`}>
      <div className="degraded-head">
        <div>
          <strong>数据库降级</strong>
          {expanded && <span className="degraded-sub">Neon 额度耗尽时，后台读写落到 VPS 降级库；恢复后手动回灌。</span>}
        </div>
        <div className="degraded-pills">
          <span className={`degraded-pill ${st?.neonOk ? 'ok' : 'bad'}`}>Neon {st?.neonOk ? '可用' : '不可用'}</span>
          <span className={`degraded-pill ${st?.degradedOk ? 'ok' : 'bad'}`}>降级库 {st?.configured ? (st.degradedOk ? '可用' : '不可达') : '未配置'}</span>
          <span className={`degraded-pill ${st?.active ? 'warn' : 'ok'}`}>当前 {st?.active ? '降级库' : 'Neon'}</span>
          <button
            type="button"
            className="ghost-button small degraded-toggle"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            title={t(expanded ? 'admin.degraded.collapse' : 'admin.degraded.expand')}
          >
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            {t(expanded ? 'admin.degraded.collapse' : 'admin.degraded.expand')}
          </button>
        </div>
      </div>

      {expanded && (<>
      <div className="degraded-modes">
        <button type="button" className={`ghost-button small${st?.forced === 'auto' ? ' active' : ''}`} disabled={!!busy} onClick={() => void setMode('auto')}>自动切换</button>
        <button type="button" className={`ghost-button small${st?.forced === 'degraded' ? ' active' : ''}`} disabled={!!busy || !st?.configured} onClick={() => void setMode('degraded')}>强制降级库</button>
        <button type="button" className={`ghost-button small${st?.forced === 'neon' ? ' active' : ''}`} disabled={!!busy} onClick={() => void setMode('neon')}>强制 Neon</button>
      </div>

      {!st?.configured && (
        <p className="degraded-hint">
          未配置降级库：请在 Cloudflare 设置 <code>DEGRADED_DB_URL</code>（如 <code>https://gw.loong.me.uk</code>）与 <code>DEGRADED_DB_SECRET</code>，网关侧同名变量填写同一个密钥。
        </p>
      )}

      {st?.configured && (
        <div className="degraded-rows">
          {modules.map((m) => (
            <div className="degraded-row" key={m.key}>
              <span className="degraded-module">{m.label}</span>
              <button type="button" className="ghost-button small" disabled={!!busy || !st.neonOk} onClick={() => void run('sync', [m.key], m.key)}>
                {busy === `sync:${m.key}` ? '同步中…' : '同步到降级库'}
              </button>
              {m.key === 'comments' ? (
                <span className="degraded-module" style={{ minWidth: 0, color: 'var(--muted)' }}>只读快照，无需回灌</span>
              ) : (
                <button type="button" className="ghost-button small" disabled={!!busy || !st.degradedOk} onClick={() => void run('backfill', [m.key], m.key)}>
                  {busy === `backfill:${m.key}` ? '回灌中…' : '回灌到 Neon'}
                </button>
              )}
            </div>
          ))}
          <div className="degraded-row degraded-row-all">
            <span className="degraded-module">全部</span>
            <button type="button" className="primary-button small" disabled={!!busy || !st.neonOk} onClick={() => void run('sync', [...degradedModules], 'all')}>
              {busy === 'sync:all' ? '同步中…' : '同步全部'}
            </button>
            <button type="button" className="primary-button small" disabled={!!busy || !st.degradedOk} onClick={() => void run('backfill', ['posts', 'categories', 'settings'], 'all')}>
              {busy === 'backfill:all' ? '回灌中…' : '回灌全部'}
            </button>
          </div>
        </div>
      )}

      <div className="degraded-foot">
        <span>上次同步：{st?.lastSyncedAt ? new Date(st.lastSyncedAt).toLocaleString() : '从未'}</span>
        {msg && <span className="degraded-msg">{msg}</span>}
        <button type="button" className="ghost-button small" disabled={!!busy} onClick={() => void refresh()}>刷新状态</button>
      </div>
      </>)}
    </div>
  )
}

// 仪表盘：文章列表 + 新建 + 状态/分类徽章 + 删除确认
// =================================================================
export function AdminDashboard() {
  const t = useT()
  const lang = useLang()
  const dateLocale = lang === 'zh' ? 'zh-CN' : lang === 'ru' ? 'ru-RU' : 'en-US'
  // 优先使用路由 loader 的 SSR 数据（loader 已在服务端调 dashboardFn，客户端 hydration 直接取，省去一次往返）
  const ssrData = useLoaderData({ strict: false }) as { posts: PostData[]; categories: CategoryInfo[]; attachments: AttachmentPublic[] } | null | undefined
  const [data, setData] = React.useState<{ posts: PostData[]; categories: CategoryInfo[]; attachments: AttachmentPublic[] } | null>(ssrData ?? null)
  const [loading, setLoading] = React.useState(!ssrData)
  const [error, setError] = React.useState('')
  const [deleting, setDeleting] = React.useState<number | null>(null)
  const [confirmDelete, setConfirmDelete] = React.useState<number | null>(null)
  const [query, setQuery] = React.useState('')
  const [statusFilter, setStatusFilter] = React.useState<'all' | 'draft' | 'published'>('all')
  const load = React.useCallback(async () => {
    setLoading(true); setError('')
    try { setData(await dashboardFn()) } catch (e) { setError(e instanceof Error ? e.message : t('admin.load.fail')) }
    finally { setLoading(false) }
  }, [t])
  // 仅在没有 SSR 数据时（客户端路由切换）才拉取；SSR 直达已有数据无需二次请求
  React.useEffect(() => { if (!ssrData) void load() }, [load, ssrData])
  const navigate = useNavigate()

  // 翻译组聚组：组键 = translationKey || slug（savePost 保存时会自动把锚点文章补进同一组）。
  // 组内按语言序（中文原文优先）排列：代表行在前，其余语言版本缩进跟随，同组版本相邻便于管理。
  const filteredPosts = React.useMemo(() => {
    if (!data) return []
    const q = query.trim().toLowerCase()
    return data.posts.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false
      if (!q) return true
      return p.title.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q)
    })
  }, [data, query, statusFilter])

  const groupedRows = React.useMemo(() => {
    if (!data) return []
    const groups = new Map<string, PostData[]>()
    for (const p of filteredPosts) {
      const key = p.translationKey || p.slug
      const arr = groups.get(key)
      if (arr) arr.push(p)
      else groups.set(key, [p])
    }
    const ordered: { post: PostData; depth: 0 | 1 }[] = []
    ;[...groups.values()]
      .map((members) => {
        members.sort((a, b) => POST_LANG_ORDER[a.language] - POST_LANG_ORDER[b.language] || b.date.localeCompare(a.date))
        return members
      })
      .sort((a, b) => b[0]!.date.localeCompare(a[0]!.date))
      .forEach((members) => members.forEach((post, i) => ordered.push({ post, depth: i === 0 ? 0 : 1 })))
    return ordered
  }, [data, filteredPosts])

  const remove = async (id: number) => {
    setDeleting(id)
    try {
      await deletePostFn({ data: { id } })
      setConfirmDelete(null)
      await load()
    } catch (e) { alert(e instanceof Error ? e.message : t('admin.delete.fail')) }
    finally { setDeleting(null) }
  }

  return (
    <div className="admin-dashboard">
      <div className="admin-header">
        <div>
          <h1>{t('admin.dash.title')}</h1>
          <p>{t('admin.dash.sub')}</p>
        </div>
        <Link to="/admin/posts/new" className="primary-button"><CirclePlus size={16} />{t('admin.new.post')}</Link>
      </div>
      <DegradedDbPanel onChanged={() => void load()} />
      <div className="stat-grid">
        <div className="stat-card tone-1"><span>{t('admin.dash.stat.draft')}</span><b>{data?.posts.filter((p) => p.status === 'draft').length ?? 0}</b></div>
        <div className="stat-card tone-2"><span>{t('admin.dash.stat.published')}</span><b>{data?.posts.filter((p) => p.status === 'published').length ?? 0}</b></div>
        <div className="stat-card tone-3"><span>{t('admin.dash.stat.cats')}</span><b>{data?.categories.length ?? 0}</b></div>
        <div className="stat-card tone-4"><span>{t('admin.dash.stat.atts')}</span><b>{data?.attachments.length ?? 0}</b></div>
      </div>
      {error && <div className="banner error">{error} <button onClick={() => void load()}>{t('admin.retry')}</button></div>}
      {loading && (
        <div className="panel skeleton-panel">
          <div className="skeleton-header" aria-busy="true">
            <Loader2 size={18} className="spin" />
            <span>{t('admin.busy.loading')}</span>
            <small>{t('admin.dash.loading.tip')}</small>
          </div>
          <div className="skeleton-table" />
        </div>
      )}
      {data && (
        <div className="panel">
          <div className="panel-head"><h3>{t('admin.dash.list.title')}</h3></div>
          <div className="admin-table-tools">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('admin.dash.filter.ph')}
              aria-label={t('admin.dash.filter.ph')}
            />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} aria-label={t('admin.dash.filter.all')}>
              <option value="all">{t('admin.dash.filter.all')}</option>
              <option value="draft">{t('admin.status.draft')}</option>
              <option value="published">{t('admin.status.published')}</option>
            </select>
            <span className="admin-table-count">{t('admin.dash.filter.count', { n: groupedRows.length, total: data.posts.length })}</span>
          </div>
          <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 48 }}>{t('admin.th.id')}</th>
                <th>{t('admin.th.title')}</th>
                <th style={{ width: 150 }}>{t('admin.th.slug')}</th>
                <th style={{ width: 104 }}>{t('admin.th.date')}</th>
                <th style={{ width: 104 }}>{t('admin.th.status')}</th>
                <th style={{ width: 160 }}>{t('admin.th.cats')}</th>
                <th style={{ width: 80 }}>{t('admin.th.read')}</th>
                <th style={{ width: 190 }}>{t('admin.th.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {groupedRows.length === 0 && (
                <tr><td colSpan={8} className="empty-row">{data.posts.length === 0 ? t('admin.dash.empty') : t('admin.dash.filter.empty')}</td></tr>
              )}
              {groupedRows.map(({ post, depth }) => (
                <tr key={post.id} className={depth ? 'trans-sub' : undefined}>
                  <td className="mono">{post.id}</td>
                  <td className="strong">
                    {depth === 1 && <span className="trans-sub-mark">└</span>}
                    <Link to="/admin/posts/$id" params={{ id: String(post.id) }} className="row-link">{post.title}</Link>
                    <span className={`badge ${post.language === 'zh' ? 'badge-yellow' : 'badge-blue'}`} style={{ marginLeft: 8 }}>{post.language.toUpperCase()}</span>
                    {post.translationKey && <span className="badge badge-blue" style={{ marginLeft: 6 }} title={t('admin.dash.trans.tip', { key: post.translationKey })}>↔ {t('admin.dash.trans.badge')}</span>}
                    <div className="row-sub">{t('admin.dash.updated')}{post.updatedAt ? new Date(post.updatedAt).toLocaleString(dateLocale) : '—'}</div>
                  </td>
                  <td className="mono small" title={`/${post.slug}`}>/{post.slug}</td>
                  <td className="mono small">{post.date}</td>
                  <td><span className={post.status === 'published' ? 'badge badge-green' : 'badge badge-yellow'}>
                    {post.status === 'published' ? t('admin.status.published') : t('admin.status.draft')}
                  </span></td>
                  <td>
                    <div className="chip-row">
                      {post.categories.length === 0 && <em className="muted">{t('admin.dash.uncategorized')}</em>}
                      {post.categories.slice(0, 3).map((c) => (<span className="chip" key={c}><Hash size={11} />{c}</span>))}
                      {post.categories.length > 3 && <span className="chip more">+{post.categories.length - 3}</span>}
                    </div>
                  </td>
                  <td className="small muted">{t('admin.dash.minutes', { n: estimateReadingTime(post.content) })}</td>
                  <td>
                    <div className="row-actions">
                      <Link to="/admin/posts/$id" params={{ id: String(post.id) }} className="row-action primary" title={t('admin.act.edit')} aria-label={t('admin.act.edit')}><Pencil size={13} />{t('admin.act.edit')}</Link>
                      {(() => {
                        // 组内语言不足三种时提供「译本」入口，缺哪些语言在编辑器里补齐
                        const key = post.translationKey || post.slug
                        const langs = new Set(data.posts.filter((q) => (q.translationKey || q.slug) === key).map((q) => q.language))
                        return langs.size < 3 ? (
                          <button
                            className="row-action icon"
                            title={t('admin.act.translate')}
                            aria-label={t('admin.act.translate')}
                            onClick={() => navigate({ to: '/admin/posts/new', search: { translate: String(post.id) } })}
                          ><Languages size={14} /></button>
                        ) : null
                      })()}
                      <a className="row-action icon" target="_blank" rel="noreferrer" title={t('admin.act.preview')} aria-label={t('admin.act.preview')} href={`/posts/${encodeURIComponent(post.slug)}?preview=1`}><Eye size={14} /></a>
                      {confirmDelete === post.id ? (
                        <>
                          <button className="row-action danger" disabled={deleting === post.id} onClick={() => void remove(post.id!)}>
                            {deleting === post.id ? t('admin.busy.deleting') : t('admin.act.confirm.delete')}
                          </button>
                          <button className="row-action" onClick={() => setConfirmDelete(null)}>{t('admin.act.cancel')}</button>
                        </>
                      ) : (
                        <button className="row-action icon danger" title={t('admin.act.delete')} aria-label={t('admin.act.delete')} onClick={() => setConfirmDelete(post.id!)}><Trash2 size={14} /></button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}
    </div>
  )
}

// =================================================================
// 分类管理
// =================================================================
export function CategoryManager() {
  const t = useT()
  const [list, setList] = React.useState<CategoryInfo[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  // id: null = 新建；id: 0 = 静态内置分类（按权威名 upsert 译名）；builtin = 权威名来自静态文件，锁定不可改
  const [form, setForm] = React.useState<{ id: number | null; name: string; nameEn: string; nameRu: string; builtin: boolean }>({
    id: null, name: '', nameEn: '', nameRu: '', builtin: false,
  })
  const formRef = React.useRef<HTMLDivElement>(null)
  const load = React.useCallback(async () => {
    setLoading(true)
    try { setList(await listCategoriesFn()) } catch (e) { setError(e instanceof Error ? e.message : t('admin.load.fail')) }
    finally { setLoading(false) }
  }, [t])
  React.useEffect(() => { void load() }, [load])

  // 内置判定随行数据走：静态分类补过译名（已登记行 id>0）后仍保持 builtin 锁定
  const editingBuiltin = form.builtin
  const isEditing = form.id !== null

  const resetForm = () => setForm({ id: null, name: '', nameEn: '', nameRu: '', builtin: false })

  const startEdit = (c: CategoryInfo) => {
    setError('')
    setForm({ id: c.id, name: c.name, nameEn: c.nameEn ?? '', nameRu: c.nameRu ?? '', builtin: c.builtin })
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  const submit = async () => {
    if (!form.name.trim()) return
    setBusy(true); setError('')
    try {
      // 内置分类没有行 id：按权威名 upsert（saveCategory 以 null id 处理）
      await saveCategoryFn({
        data: {
          id: form.id && form.id > 0 ? form.id : null,
          name: form.name,
          nameEn: form.nameEn.trim() || null,
          nameRu: form.nameRu.trim() || null,
        },
      })
      resetForm()
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : t('admin.create.fail')) }
    finally { setBusy(false) }
  }

  const remove = async (row: CategoryInfo) => {
    if (row.builtin) { alert(t('admin.cat.builtin.alert')); return }
    if (!confirm(t('admin.cat.confirm', { name: row.name }))) return
    try {
      await deleteCategoryFn({ data: { id: row.id } })
      if (form.id === row.id) resetForm()
      await load()
    } catch (e) { alert(e instanceof Error ? e.message : t('admin.delete.fail')) }
  }

  const langFields: Array<{ key: 'name' | 'nameEn' | 'nameRu'; label: string; placeholder: string; locked?: boolean }> = [
    { key: 'name', label: t('admin.cat.f.zh'), placeholder: t('admin.cat.ph.zh') },
    { key: 'nameEn', label: t('admin.cat.f.en'), placeholder: t('admin.cat.ph.en') },
    { key: 'nameRu', label: t('admin.cat.f.ru'), placeholder: t('admin.cat.ph.ru') },
  ]

  return (
    <div className="admin-dashboard">
      <div className="admin-header">
        <div><h1>{t('admin.cat.title')}</h1><p>{t('admin.cat.sub')}</p></div>
      </div>
      <div className="panel two-col">
        <div ref={formRef}>
          <h3 className="panel-title">{isEditing ? t('admin.cat.edit') : t('admin.cat.add')}</h3>
          <div className="cat-lang-form">
            {langFields.map((f) => (
              <label key={f.key} className="cat-lang-field">
                <span>{f.label}{f.key === 'name' && <em className="cat-required">*</em>}</span>
                <input
                  value={form[f.key]}
                  placeholder={f.placeholder}
                  maxLength={40}
                  readOnly={f.key === 'name' && editingBuiltin}
                  onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter' && f.key !== 'name') void submit() }}
                />
              </label>
            ))}
          </div>
          {editingBuiltin && <p className="muted small mt8">{t('admin.cat.builtin.rename')}</p>}
          {!isEditing && <p className="muted small mt8">{t('admin.cat.limit')}</p>}
          {error && <div className="banner error small">{error}</div>}
          <div className="cat-form-actions">
            <button className="primary-button" onClick={() => void submit()} disabled={busy || !form.name.trim()}>
              {busy ? t('admin.busy.saving') : isEditing ? t('admin.cat.save') : t('admin.cat.create')}
            </button>
            {isEditing && <button className="ghost-button" onClick={resetForm} disabled={busy}>{t('common.cancel')}</button>}
          </div>
        </div>
        <div>
          <h3 className="panel-title">{t('admin.cat.all')} {loading ? `（${t('admin.busy.loading')}）` : t('admin.cat.count', { n: list.length })}</h3>
          {loading ? <div className="skeleton-list" /> : (
            <ul className="category-list">
              {list.length === 0 && <li className="admin-empty">{t('admin.cat.empty')}</li>}
              {list.map((c) => (
                <li key={`${c.id}-${c.name}`}>
                  <div className="line-main cat-line">
                    <div className="cat-names">
                      <span className="chip"><Tags size={12} />{c.name}</span>
                      <span className={`cat-trans ${c.nameEn ? '' : 'missing'}`} lang="en" title={t('admin.cat.trans.hint')}>{c.nameEn || 'EN —'}</span>
                      <span className={`cat-trans ${c.nameRu ? '' : 'missing'}`} lang="ru" title={t('admin.cat.trans.hint')}>{c.nameRu || 'RU —'}</span>
                    </div>
                    {c.builtin && <span className="badge badge-gray">builtin</span>}
                    <div className="count-inline">
                      <span>{t('admin.cat.db')}<b>{c.dbCount}</b></span>
                      <span>{t('admin.cat.static')}<b>{c.staticCount}</b></span>
                    </div>
                  </div>
                  <div className="cat-row-actions">
                    <button className="row-action" title={t('admin.cat.edit.tip')} onClick={() => startEdit(c)}>
                      <Pencil size={14} /> {t('admin.cat.edit.btn')}
                    </button>
                    <button
                      className="row-action danger"
                      disabled={c.builtin}
                      title={c.builtin ? t('admin.cat.builtin.tip') : t('admin.cat.delete.tip')}
                      onClick={() => remove(c)}
                    >
                      <Trash2 size={14} /> {t('admin.cat.delete.btn')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

// =================================================================
// Markdown 编辑器工具栏
// =================================================================
type Surround = [string, string] | [string]
function applyWrap(textarea: HTMLTextAreaElement, s: Surround, placeholder = '') {
  const start = textarea.selectionStart, end = textarea.selectionEnd
  const before = textarea.value.slice(0, start)
  const selection = textarea.value.slice(start, end) || placeholder
  const after = textarea.value.slice(end)
  const head = s[0]!
  const tail = s[1] ?? ''
  const next = `${before}${head}${selection}${tail}${after}`
  const cursorPos = before.length + head.length + selection.length
  return { value: next, cursor: cursorPos }
}
function applyLinePrefix(textarea: HTMLTextAreaElement, prefix: string, placeholder = '') {
  const start = textarea.selectionStart, end = textarea.selectionEnd
  const before = textarea.value.slice(0, start)
  const selected = textarea.value.slice(start, end) || textarea.value.slice(before.lastIndexOf('\n') + 1, end + 1) || ''
  const after = textarea.value.slice(end)
  const lineStart = before.length - (before.length - before.lastIndexOf('\n') - 1)
  const head = textarea.value.slice(0, lineStart)
  const replaced = `${prefix}${selected || placeholder}`
  const next = `${head}${replaced}${after}`
  return { value: next, cursor: head.length + replaced.length }
}

function useMarkdownEditor(initial: string) {
  const ref = React.useRef<HTMLTextAreaElement>(null)
  const [value, setValue] = React.useState(initial)
  React.useEffect(() => { setValue(initial) }, [initial])
  const wrap = (s: Surround, ph?: string) => {
    const el = ref.current
    if (!el) return
    const { value: v, cursor } = applyWrap(el, s, ph)
    setValue(v)
    queueMicrotask(() => { el.focus(); el.setSelectionRange(cursor, cursor) })
  }
  const line = (prefix: string, ph?: string) => {
    const el = ref.current
    if (!el) return
    const { value: v, cursor } = applyLinePrefix(el, prefix, ph)
    setValue(v)
    queueMicrotask(() => { el.focus(); el.setSelectionRange(cursor, cursor) })
  }
  return { ref, value, setValue, wrap, line, insert: (text: string) => {
    const el = ref.current
    if (!el) { setValue((v) => v + text); return }
    const start = el.selectionStart
    const end = el.selectionEnd
    const v = el.value.slice(0, start) + text + el.value.slice(end)
    setValue(v)
    queueMicrotask(() => { el.focus(); el.setSelectionRange(start + text.length, start + text.length) })
  } }
}

// 编辑器本地草稿：只存表单字段与正文，每 20 秒写一次 localStorage。
// 与服务器保存无关；保存成功后立即删除，避免下次误提示「恢复草稿」。
type EditorDraftForm = {
  title: string
  slug: string
  summary: string
  categories: string[]
  status: PostStatus
  date: string
  language: PostLanguage
  translationKey: string | null
  downloadable: boolean
  author: string
  series: string
  seriesOrder: number
}

type EditorDraft = {
  savedAt: number
  form: EditorDraftForm
  content: string
}

const EDITOR_DRAFT_PREFIX = 'sg-editor-draft:v1'

function editorDraftKey(editId: number | null, translateFrom: number | null): string {
  if (editId && Number.isInteger(editId) && editId > 0) return `${EDITOR_DRAFT_PREFIX}:post-${editId}`
  if (translateFrom && Number.isInteger(translateFrom) && translateFrom > 0) return `${EDITOR_DRAFT_PREFIX}:translate-${translateFrom}`
  return `${EDITOR_DRAFT_PREFIX}:new`
}

function readEditorDraft(key: string): EditorDraft | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = JSON.parse(localStorage.getItem(key) || 'null') as Partial<EditorDraft> | null
    if (!raw || typeof raw.savedAt !== 'number' || !raw.form || typeof raw.content !== 'string') return null
    const form = raw.form as EditorDraftForm
    if (typeof form.title !== 'string' || typeof form.slug !== 'string') return null
    return {
      savedAt: raw.savedAt,
      content: raw.content,
      form: { ...form, categories: Array.isArray(form.categories) ? form.categories : [] },
    }
  } catch {
    return null
  }
}

// 翻译组代表排序：中文原文优先
const POST_LANG_ORDER: Record<PostLanguage, number> = { zh: 0, en: 1, ru: 2 }

// 新建译本时缺省目标语言顺序：英文 → 俄文（中文视为原文，最后兜底）
const TRANSLATE_TARGET_ORDER: PostLanguage[] = ['en', 'ru', 'zh']

// =================================================================
// 文章编辑器页面（新建 / 编辑）
// =================================================================
export function PostEditorPage() {
  const t = useT()
  const lang = useLang()
  const params = useParams({ strict: false }) as { id?: string }
  const search = useSearch({ strict: false }) as { translate?: string; lang?: string }
  const editId = params.id ? Number(params.id) : null
  // 新建译本入口：?translate=<源文章id>&lang=<目标语言>（仪表盘「译本」按钮 / 版本切换条跳入）
  const translateFrom = search.translate ? Number(search.translate) : null
  const navigate = useNavigate()
  const [saving, setSaving] = React.useState(false)
  const [msg, setMsg] = React.useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [translatingFrom, setTranslatingFrom] = React.useState<string | null>(null)
  const [bootstrap, setBootstrap] = React.useState<{
    id: number | null
    title: string
    slug: string
    summary: string
    content: string
    categories: string[]
    status: PostStatus
    date: string
    language: PostLanguage
    translationKey: string | null
    downloadable: boolean
    author: string
    series: string
    seriesOrder: number
    attachments: AttachmentPublic[]
    categoryOptions: CategoryInfo[]
    allPosts: PostData[]
  }>({
    id: null, title: '', slug: '', summary: '', content: '', categories: [], status: 'draft',
    date: new Date().toISOString().slice(0, 10), language: 'zh', translationKey: null,
    downloadable: false, author: '', series: '', seriesOrder: 0,
    attachments: [], categoryOptions: [], allPosts: [],
  })
  const [preview, setPreview] = React.useState(true)
  const editor = useMarkdownEditor('')
  const draftKey = editorDraftKey(editId, translateFrom)
  const [pendingDraft, setPendingDraft] = React.useState<EditorDraft | null>(null)
  const [draftChecked, setDraftChecked] = React.useState(false)
  // 最近一次写入的草稿签名：内容没变就不重复写 localStorage
  const lastDraftRef = React.useRef('')
  const draftSnapshotRef = React.useRef<{ form: EditorDraftForm; content: string } | null>(null)
  draftSnapshotRef.current = {
    form: {
      title: bootstrap.title,
      slug: bootstrap.slug,
      summary: bootstrap.summary,
      categories: bootstrap.categories,
      status: bootstrap.status,
      date: bootstrap.date,
      language: bootstrap.language,
      translationKey: bootstrap.translationKey,
      downloadable: bootstrap.downloadable,
      author: bootstrap.author,
      series: bootstrap.series,
      seriesOrder: bootstrap.seriesOrder,
    },
    content: editor.value,
  }
  // 彩蛋文章模式：开启后正文由整页内容接管，访客点击进入独立页面
  const [eggMode, setEggMode] = React.useState(false)
  const [eggHtml, setEggHtml] = React.useState('')
  // eggRenderMd=true 时彩蛋内容按 Markdown 渲染（含 KaTeX）；false=整页 HTML 原样输出
  const [eggRenderMd, setEggRenderMd] = React.useState(false)
  const [eggExisting, setEggExisting] = React.useState<PostEggPayload | null>(null)
  const eggFileRef = React.useRef<HTMLInputElement>(null)

  const flashErr = (e: unknown) => setMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.op.fail') })

  // 初始化：编辑模式加载文章详情；新建模式拉分类；带 translate 参数时按源文章预填译本
  React.useEffect(() => {
    let alive = true
    const key = editorDraftKey(editId, translateFrom)
    setPendingDraft(null)
    setDraftChecked(false)
    lastDraftRef.current = ''
    // 记录“刚加载完、与服务端一致”的签名：内容没改就不生成草稿
    const markClean = (form: EditorDraftForm, content: string) => {
      lastDraftRef.current = JSON.stringify({ form, content })
    }
    void (async () => {
      try {
        if (editId && Number.isInteger(editId) && editId > 0) {
          const { post, attachments, categories, posts } = await getPostForEditFn({ data: { id: editId } })
          if (!alive) return
          setBootstrap({
            id: post.id, title: post.title, slug: post.slug, summary: post.summary,
            content: post.content, categories: [...post.categories], status: post.status,
            date: post.date, language: post.language, translationKey: post.translationKey,
            downloadable: post.downloadable === true,
            author: post.author || '',
            series: post.series || '',
            seriesOrder: post.seriesOrder || 0,
            attachments, categoryOptions: categories, allPosts: posts,
          })
          editor.setValue(post.content)
          markClean({
            title: post.title, slug: post.slug, summary: post.summary,
            categories: [...post.categories], status: post.status, date: post.date,
            language: post.language, translationKey: post.translationKey,
            downloadable: post.downloadable === true, author: post.author || '',
            series: post.series || '', seriesOrder: post.seriesOrder || 0,
          }, post.content)
          // 已有彩蛋：自动切换到彩蛋编辑模式
          const egg = await getPostEggFn({ data: { slug: post.slug } }).catch(() => null)
          if (alive && egg) {
            setEggExisting(egg)
            setEggHtml(egg.html)
            setEggRenderMd(egg.renderMd === true)
            setEggMode(true)
          }
        } else if (translateFrom && Number.isInteger(translateFrom) && translateFrom > 0) {
          // 新建译本：分类/翻译键预填，语言缺省取组内缺失项，路径自动为「组键-语言」
          const { post, categories, posts } = await getPostForEditFn({ data: { id: translateFrom } })
          if (!alive) return
          const groupKey = post.translationKey || post.slug
          const groupLangs = new Set(
            posts.filter((p) => (p.translationKey || p.slug) === groupKey).map((p) => p.language),
          )
          const fallback = TRANSLATE_TARGET_ORDER.find((l) => !groupLangs.has(l)) ?? 'en'
          const nextLang = isPostLanguage(search.lang) && !groupLangs.has(search.lang) ? search.lang : fallback
          const nextSlug = slugify(`${groupKey}-${nextLang}`)
          const nextDate = new Date().toISOString().slice(0, 10)
          setBootstrap((b) => ({
            ...b,
            categoryOptions: categories,
            allPosts: posts,
            translationKey: groupKey,
            language: nextLang,
            slug: nextSlug,
            title: post.title,
            summary: '',
            content: '',
            categories: [...post.categories],
            status: 'draft',
            date: nextDate,
            author: post.author || '',
            series: post.series || '',
            seriesOrder: post.seriesOrder || 0,
            attachments: [],
          }))
          setTranslatingFrom(post.title)
          editor.setValue('')
          markClean({
            title: post.title, slug: nextSlug, summary: '',
            categories: [...post.categories], status: 'draft', date: nextDate,
            language: nextLang, translationKey: groupKey, downloadable: false,
            author: post.author || '', series: post.series || '',
            seriesOrder: post.seriesOrder || 0,
          }, '')
        } else {
          const { categories, posts } = await getEditorBootstrapFn()
          if (!alive) return
          setBootstrap((b) => ({ ...b, categoryOptions: categories, allPosts: posts }))
        }
        // 初始化完成后检查本地草稿；有就提示恢复，不直接覆盖服务端内容
        const draft = readEditorDraft(key)
        if (alive && draft) setPendingDraft(draft)
      } catch (e) {
        flashErr(e)
      } finally {
        if (alive) setDraftChecked(true)
      }
    })()
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId, translateFrom])

  // 每 20 秒把当前表单与正文写入本地草稿；恢复提示未处理前暂停，避免空表单覆盖草稿
  React.useEffect(() => {
    // 彩蛋文章正文在 eggHtml 里，草稿模型不覆盖它；跳过自动保存，避免恢复出半套内容
    if (!draftChecked || pendingDraft || eggMode) return
    const timer = window.setInterval(() => {
      const snapshot = draftSnapshotRef.current
      if (!snapshot) return
      const { form, content } = snapshot
      if (!form.title && !form.summary && !content) return
      const signature = JSON.stringify({ form, content })
      if (signature === lastDraftRef.current) return
      lastDraftRef.current = signature
      try {
        localStorage.setItem(draftKey, JSON.stringify({ savedAt: Date.now(), form, content }))
      } catch { /* 隐私模式/配额已满：放弃自动保存 */ }
    }, 20_000)
    return () => window.clearInterval(timer)
  }, [draftChecked, pendingDraft, draftKey, eggMode])

  // 可关联的翻译组：键 = 组内锚点 slug；同一组只展示一个代表（优先中文版）
  const translationGroups = React.useMemo(() => {
    const map = new Map<string, { key: string; title: string; language: PostLanguage; count: number }>()
    for (const p of bootstrap.allPosts) {
      if (p.id === bootstrap.id) continue
      const key = p.translationKey || p.slug
      const exist = map.get(key)
      if (!exist) {
        map.set(key, { key, title: p.title, language: p.language, count: 1 })
      } else {
        exist.count += 1
        // 组代表优先中文，其次当前语言序在前的
        if (p.language === 'zh' || POST_LANG_ORDER[p.language] < POST_LANG_ORDER[exist.language]) {
          exist.title = p.title
          exist.language = p.language
        }
      }
    }
    return [...map.values()].sort((a, b) => a.title.localeCompare(b.title))
  }, [bootstrap.allPosts, bootstrap.id, t])

  // 当前翻译组内的全部语言版本（含自身）；静态文章不在后台库列表，不参与组员计算
  const groupMembers = React.useMemo(
    () => (bootstrap.translationKey
      ? bootstrap.allPosts.filter((p) => (p.translationKey || p.slug) === bootstrap.translationKey)
      : []),
    [bootstrap.allPosts, bootstrap.translationKey],
  )

  const slugFromTitle = () => setBootstrap((b) => ({ ...b, slug: slugify(b.slug || b.title) }))
  const toggleCategory = (name: string) => setBootstrap((b) => ({
    ...b,
    categories: b.categories.includes(name) ? b.categories.filter((c) => c !== name) : [...b.categories, name],
  }))

  // 彩蛋 HTML 本地文件选择
  const pickEggFile = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => { setEggHtml(String(reader.result ?? '')); setMsg(null) }
    reader.onerror = () => setMsg({ kind: 'err', text: t('admin.egg.err') })
    reader.readAsText(file)
  }

  // 彩蛋自动审查：列出脚本/事件属性/iframe/外链域名/体积，供保存前人工核对
  const eggScan = React.useMemo(() => {
    const html = eggHtml
    const bytes = new TextEncoder().encode(html).length
    const scripts = (html.match(/<script[\s>]/gi) || []).length
    const handlers = (html.match(/\son[a-z][a-z0-9-]*\s*=/gi) || []).length
    const iframes = (html.match(/<iframe[\s>]/gi) || []).length
    const hostSet = new Set<string>()
    const re = /(?:src|href)\s*=\s*["']?\s*(?:https?:)?\/\/([a-z0-9][a-z0-9.-]*)/gi
    let m: RegExpExecArray | null
    while ((m = re.exec(html))) { if (m[1]) hostSet.add(m[1].toLowerCase()) }
    return { bytes, scripts, handlers, iframes, hosts: [...hostSet].sort(), oversize: bytes > EGG_MAX_BYTES }
  }, [eggHtml])
  const addNewCategory = () => {
    const name = window.prompt(t('admin.cat.prompt'), '')?.trim()
    if (!name) return
    void (async () => {
      try {
        await createCategoryFn({ data: { name, nameEn: null, nameRu: null } })
        setBootstrap((b) => ({
          ...b,
          categories: b.categories.includes(name) ? b.categories : [...b.categories, name],
          categoryOptions: [...b.categoryOptions].sort((a, z) => a.name.localeCompare(z.name)).some((c) => c.name === name)
            ? b.categoryOptions
            : [...b.categoryOptions, { id: 0, name, nameEn: null, nameRu: null, dbCount: 0, staticCount: 0, builtin: false }],
        }))
      } catch (e) { flashErr(e) }
    })()
  }

  const restoreDraft = () => {
    if (!pendingDraft) return
    setBootstrap((b) => ({ ...b, ...pendingDraft.form }))
    editor.setValue(pendingDraft.content)
    setPendingDraft(null)
    setMsg({ kind: 'ok', text: t('admin.editor.draft.restored') })
  }

  const discardDraft = () => {
    try { localStorage.removeItem(draftKey) } catch { /* ignore */ }
    // 记录当前页面内容：丢弃后 20 秒内不会立刻又生成一份同样的草稿
    const snapshot = draftSnapshotRef.current
    lastDraftRef.current = snapshot ? JSON.stringify(snapshot) : ''
    setPendingDraft(null)
  }

  const submit = async (nextStatus?: PostStatus) => {
    setSaving(true); setMsg(null)
    try {
      const result = await savePostFn({
        data: {
          id: bootstrap.id,
          slug: bootstrap.slug || slugify(bootstrap.title),
          title: bootstrap.title,
          summary: bootstrap.summary,
          content: eggMode ? (bootstrap.summary || bootstrap.title) : editor.value,
          categories: bootstrap.categories,
          status: nextStatus || bootstrap.status,
          date: bootstrap.date,
          language: bootstrap.language,
          translationKey: bootstrap.translationKey,
          downloadable: bootstrap.downloadable,
          author: bootstrap.author.trim(),
          series: bootstrap.series.trim() || null,
          seriesOrder: Math.max(0, Math.floor(Number(bootstrap.seriesOrder) || 0)),
        },
      })
      // 彩蛋文章：文章保存成功后，把内容（HTML 或 Markdown 源）作为彩蛋保存（直接启用）
      if (eggMode && eggHtml.trim()) {
        const savedEgg = await savePostEggFn({ data: { slug: result.slug, html: eggHtml, renderMd: eggRenderMd, enabled: true } })
        setEggExisting(savedEgg)
      } else if (!eggMode && eggExisting) {
        // 取消彩蛋模式后保存：移除已存彩蛋，文章恢复普通 Markdown 渲染
        await deletePostEggFn({ data: { slug: result.slug } })
        setEggExisting(null)
        setEggHtml('')
      }
      // 服务器已保存：本地草稿完成使命，立即清掉，避免下次误提示恢复
      try { localStorage.removeItem(draftKey) } catch { /* ignore */ }
      const savedSnapshot = draftSnapshotRef.current
      lastDraftRef.current = savedSnapshot
        ? JSON.stringify({
            form: { ...savedSnapshot.form, slug: result.slug, status: nextStatus || bootstrap.status },
            content: savedSnapshot.content,
          })
        : ''
      setPendingDraft(null)
      setMsg({ kind: 'ok', text: nextStatus === 'published' ? t('admin.editor.published') : t('admin.editor.draft.saved') })
      if (!bootstrap.id) navigate({ to: '/admin/posts/$id', params: { id: String(result.id) } })
      // 保存后仅拉取附件（原来调 getPostForEditFn 会多拉 post+categories+allPosts，浪费 4× 查询）
      const attachments = await publicServerFns.postAttachmentsFn({ data: { postSlug: result.slug } }).catch(() => [])
      setBootstrap((b) => ({ ...b, id: result.id, slug: result.slug, status: nextStatus || b.status, attachments }))
    } catch (e) { flashErr(e) }
    finally { setSaving(false) }
  }

  return (
    <div className="admin-dashboard editor-root">
      <div className="admin-header is-sticky">
        <div>
          <h1>{editId ? t('admin.editor.edit.title', { id: editId }) : t('admin.editor.new.title')}</h1>
          <p>{t('admin.editor.desc')}</p>
        </div>
        <div className="header-actions">
          <Link to="/admin/posts" className="ghost-button">{t('admin.editor.back')}</Link>
          <button className="ghost-button" onClick={() => void submit('draft')} disabled={saving}>
            <Save size={14} />{saving ? t('admin.busy.saving') : t('admin.editor.save.draft')}
          </button>
          <button className="primary-button" onClick={() => void submit('published')} disabled={saving}>
            <Save size={14} />{bootstrap.status === 'published' || !editId ? t('admin.editor.publish') : t('admin.editor.republish')}
          </button>
        </div>
      </div>
      {msg && <div className={`banner ${msg.kind === 'ok' ? 'ok' : 'error'}`}>{msg.text}</div>}
      {translatingFrom && <div className="banner">{t('admin.editor.translate.of', { title: translatingFrom })}</div>}
      {pendingDraft && (
        <div className="banner draft-restore">
          <span>
            {t('admin.editor.draft.found', {
              time: new Date(pendingDraft.savedAt).toLocaleString(lang === 'zh' ? 'zh-CN' : lang === 'ru' ? 'ru-RU' : 'en-US'),
            })}
          </span>
          <button type="button" className="ghost-button" onClick={restoreDraft}>{t('admin.editor.draft.restore')}</button>
          <button type="button" className="ghost-button" onClick={discardDraft}>{t('admin.editor.draft.discard')}</button>
        </div>
      )}

      <div className="panel editor-meta">
        <div className="meta-row">
          <label>
            <span className="field-label">{t('admin.f.title')}<span className="req">*</span></span>
            <input
              value={bootstrap.title}
              onChange={(e) => setBootstrap((b) => ({ ...b, title: e.target.value }))}
              placeholder={t('admin.f.title.ph')}
            />
          </label>
          <label className="meta-col-date">
            {t('admin.f.date')}
            <input
              type="date"
              value={bootstrap.date}
              onChange={(e) => setBootstrap((b) => ({ ...b, date: e.target.value }))}
            />
          </label>
          <label className="meta-col-status">
            {t('admin.f.status')}
            <select
              value={bootstrap.status}
              onChange={(e) => setBootstrap((b) => ({ ...b, status: e.target.value as PostStatus }))}
            >
              <option value="draft">{t('admin.status.draft.opt')}</option>
              <option value="published">{t('admin.status.pub.opt')}</option>
            </select>
          </label>
          <label className="meta-col-lang">
            {t('admin.f.language')}
            <select
              value={bootstrap.language}
              onChange={(e) => {
                const nextLang = e.target.value as PostLanguage
                setBootstrap((b) => {
                  // 新建关联译本时路径自动跟随「组键-语言」，保持同组版本路径相邻
                  const autoSlug = !b.id && b.translationKey && (!b.slug || b.slug === `${b.translationKey}-${b.language}`)
                  return { ...b, language: nextLang, slug: autoSlug ? slugify(`${b.translationKey}-${nextLang}`) : b.slug }
                })
              }}
            >
              <option value="zh">{t('lang.zh')}</option>
              <option value="en">{t('lang.en')}</option>
              <option value="ru">{t('lang.ru')}</option>
            </select>
          </label>
        </div>
        <div className="meta-row">
          <label>
            <span className="field-label">{t('admin.f.slug')}<span className="req">*</span></span>
            <div className="field-inline">
              <span className="prefix">/posts/</span>
              <input value={bootstrap.slug} onChange={(e) => setBootstrap((b) => ({ ...b, slug: slugify(e.target.value) }))} />
              <button type="button" className="ghost-button" onClick={slugFromTitle}>{t('admin.slug.gen')}</button>
            </div>
            <small className="muted">{t('admin.slug.hint')}</small>
          </label>
        </div>
        <div className="meta-row">
          <label style={{ flex: 1 }}>
            {t('admin.f.author')}
            <input
              value={bootstrap.author}
              maxLength={60}
              placeholder={t('admin.f.author.ph')}
              onChange={(e) => setBootstrap((b) => ({ ...b, author: e.target.value }))}
            />
            <small className="muted">{t('admin.f.author.hint')}</small>
          </label>
        </div>
        <div className="meta-row">
          <label style={{ flex: 1 }}>
            {t('admin.f.trans')}
            <select
              value={bootstrap.translationKey ?? ''}
              onChange={(e) => {
                const nextKey = e.target.value || null
                setBootstrap((b) => {
                  // 新建文章选定翻译组后，路径自动按「组键-语言」预填（已有路径不覆盖）
                  const autoSlug = !b.id && nextKey && !b.slug
                  return { ...b, translationKey: nextKey, slug: autoSlug ? slugify(`${nextKey}-${b.language}`) : b.slug }
                })
              }}
            >
              <option value="">{t('admin.trans.none')}</option>
              {translationGroups.map((g) => (
                <option key={g.key} value={g.key}>
                  《{g.title}》 · {g.language.toUpperCase()}{g.count > 1 ? t('admin.trans.versions', { n: g.count }) : ''}
                </option>
              ))}
              {bootstrap.translationKey && !translationGroups.some((g) => g.key === bootstrap.translationKey) && (
                <option value={bootstrap.translationKey}>{bootstrap.translationKey}</option>
              )}
            </select>
            <small className="muted">{t('admin.trans.hint')}</small>
          </label>
        </div>
        <div className="meta-row">
          <label className="egg-mode-toggle" style={{ flex: 1 }}>
            <input
              type="checkbox"
              checked={bootstrap.downloadable}
              onChange={(e) => setBootstrap((b) => ({ ...b, downloadable: e.target.checked }))}
            />
            <span className="egg-mode-label">
              <b>{t('admin.f.download')}</b>
              <small className="muted">{t('admin.f.download.hint')}</small>
            </span>
          </label>
        </div>
        {/* 语言版本切换条：同组版本互跳修改；缺失语言一键新建译本（需先保存拿到 id） */}
        {bootstrap.translationKey && (
          <div className="meta-row">
            <label style={{ flex: 1 }}>
              {t('admin.editor.trans.versions')}
              <div className="version-pills">
                {POST_LANGUAGES.map((l) => {
                  const member = groupMembers.find((m) => m.language === l)
                  if (member && member.id === bootstrap.id) {
                    return <span key={l} className="version-pill current">{t(`lang.${l}`)}</span>
                  }
                  if (member) {
                    return (
                      <Link key={l} to="/admin/posts/$id" params={{ id: String(member.id) }} className="version-pill">
                        {t(`lang.${l}`)}
                      </Link>
                    )
                  }
                  return (
                    <button
                      key={l}
                      type="button"
                      className="version-pill missing"
                      disabled={!bootstrap.id}
                      title={t('admin.editor.trans.none')}
                      onClick={() => navigate({ to: '/admin/posts/new', search: { translate: String(bootstrap.id), lang: l } })}
                    >
                      + {t(`lang.${l}`)}
                    </button>
                  )
                })}
              </div>
            </label>
          </div>
        )}
        <div className="meta-row">
          <label>
            {t('admin.f.summary')}
            <textarea
              rows={2}
              value={bootstrap.summary}
              onChange={(e) => setBootstrap((b) => ({ ...b, summary: e.target.value }))}
              placeholder={t('admin.f.summary.ph')}
            />
          </label>
        </div>
        <div className="meta-row">
          <div className="meta-field" style={{ flex: 1 }}>
            <div className="meta-label-row">
              <span className="field-label">{t('admin.f.cats')}</span>
              <button type="button" className="row-action" onClick={addNewCategory}>{t('admin.cat.new')}</button>
            </div>
            <div className="category-options">
              {bootstrap.categoryOptions.map((c) => {
                const localName = categoryNameFor(c.name, lang)
                return (
                  <label key={`${c.id}-${c.name}`} className={bootstrap.categories.includes(c.name) ? 'tag on' : 'tag'}>
                    <input
                      type="checkbox"
                      checked={bootstrap.categories.includes(c.name)}
                      onChange={() => toggleCategory(c.name)}
                    />
                    {c.builtin && <span className="chip-mini">s</span>}
                    {c.name}
                    {localName !== c.name && <span className="tag-trans" title={t('admin.cat.trans.hint')}>· {localName}</span>}
                  </label>
                )
              })}
              {bootstrap.categoryOptions.length === 0 && <em className="muted">{t('admin.editor.cat.empty')}</em>}
            </div>
          </div>
        </div>
        <div className="meta-row">
          <label style={{ flex: 1 }}>
            {t('admin.f.series')}
            <input
              value={bootstrap.series}
              maxLength={80}
              placeholder={t('admin.f.series.ph')}
              onChange={(e) => setBootstrap((b) => ({ ...b, series: e.target.value }))}
            />
            <small className="muted">{t('admin.f.series.hint')}</small>
          </label>
          <label style={{ width: 150 }}>
            {t('admin.f.seriesOrder')}
            <input
              type="number"
              min={0}
              max={9999}
              value={bootstrap.seriesOrder}
              onChange={(e) => setBootstrap((b) => ({ ...b, seriesOrder: Number(e.target.value) || 0 }))}
            />
            <small className="muted">{t('admin.f.seriesOrder.hint')}</small>
          </label>
        </div>
      </div>

      <div className="panel editor-body">
        <div className="editor-toolbar">
          <span className="toolbar-label">Markdown · LaTeX · GFM</span>
          <div className="toolbar-buttons">
            <button type="button" title={t('admin.tb.bold')} onClick={() => editor.wrap(['**', '**'], t('admin.tb.in.bold'))}><Bold size={15} /></button>
            <button type="button" title={t('admin.tb.italic')} onClick={() => editor.wrap(['*', '*'], t('admin.tb.in.italic'))}><Italic size={15} /></button>
            <button type="button" title={t('admin.tb.code')} onClick={() => editor.wrap(['`', '`'], t('admin.tb.in.code'))}><Code2 size={15} /></button>
            <button type="button" title={t('admin.tb.h2')} onClick={() => editor.line('## ')}><b>H2</b></button>
            <button type="button" title={t('admin.tb.h3')} onClick={() => editor.line('### ')}><b>H3</b></button>
            <button type="button" title={t('admin.tb.quote')} onClick={() => editor.line('> ')}><Quote size={15} /></button>
            <button type="button" title={t('admin.tb.ul')} onClick={() => editor.line('- ', t('admin.tb.in.item'))}><List size={15} /></button>
            <button type="button" title={t('admin.tb.ol')} onClick={() => editor.line('1. ', t('admin.tb.in.item'))}><ListOrdered size={15} /></button>
            <button type="button" title={t('admin.tb.link')} onClick={() => editor.wrap(['[', '](https://)'], t('admin.tb.in.link'))}><Link2 size={15} /></button>
            <button
              type="button"
              title={t('admin.tb.pickup')}
              onClick={() => {
                const input = window.prompt(t('admin.tb.pickup.prompt'))
                if (!input) return
                const code = pickupCodeFromInput(input)
                if (!code) { window.alert(t('admin.tb.pickup.bad')); return }
                editor.insert(pickupMarkdown(code) + '\n')
              }}
            ><Package size={15} /></button>
            <button type="button" title={t('admin.tb.image')} onClick={() => editor.wrap(['![', '](https://)'], t('admin.tb.in.img'))}><ImageIcon size={15} /></button>
            <button type="button" title={t('admin.tb.codeblock')} onClick={() => editor.wrap(['\n```ts\n', '\n```\n'], t('admin.tb.in.cb'))}>{'{ }'}</button>
            <StickerTrigger onInsert={(code) => editor.insert(code)} />
            <span className="toolbar-spacer" />
            <button type="button" className={`toolbar-toggle${preview ? ' active' : ''}`} onClick={() => setPreview(!preview)}>
              <Eye size={14} /> {preview ? t('admin.preview.off') : t('admin.preview.on')}
            </button>
          </div>
        </div>
        <div className="editor-split">
          <textarea
            ref={editor.ref}
            value={editor.value}
            onChange={(e) => editor.setValue(e.target.value)}
            placeholder={t('admin.editor.ph')}
            className="md-textarea"
            spellCheck={false}
          />
          {preview && (
            <div className="md-preview-pane">
              <div className="preview-head">{t('admin.preview.head', { n: estimateReadingTime(editor.value) })}</div>
              <div
                className="markdown-body"
                dangerouslySetInnerHTML={{ __html: renderMarkdown(editor.value || t('admin.preview.empty')) }}
              />
            </div>
          )}
        </div>
      </div>

      {/* 彩蛋文章模式：整页 HTML 接管正文，无站点 chrome */}
      <div className={`panel egg-editor${eggMode ? ' active' : ''}`}>
        <label className="egg-mode-toggle">
          <input
            type="checkbox"
            checked={eggMode}
            onChange={(e) => setEggMode(e.target.checked)}
          />
          <span className="egg-mode-label">
            <Egg size={15} />{t('admin.egg.mode.title')}
          </span>
          <span className="muted small">{t('admin.egg.mode.hint')}</span>
        </label>

        {eggMode && (
          <>
            {/* 内容模式：关 = 整页 HTML 原样输出；开 = Markdown 源自动渲染（含 KaTeX） */}
            <label className="egg-mode-toggle egg-render-toggle">
              <input
                type="checkbox"
                checked={eggRenderMd}
                onChange={(e) => setEggRenderMd(e.target.checked)}
              />
              <span className="egg-mode-label">{t('admin.egg.render.md')}</span>
              <span className="muted small">{t('admin.egg.render.md.hint')}</span>
            </label>

            <div className="egg-upload-row">
              <input
                ref={eggFileRef}
                type="file"
                accept={eggRenderMd ? '.md,.markdown,.txt,text/markdown,text/plain' : '.html,.htm,text/html'}
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) pickEggFile(f)
                  e.target.value = ''
                }}
              />
              <button type="button" className="ghost-button" onClick={() => eggFileRef.current?.click()}>
                <Upload size={14} />{eggRenderMd ? t('admin.egg.file.md') : t('admin.egg.file')}
              </button>
              <button
                type="button"
                className="ghost-button"
                disabled={!eggHtml.trim() || !bootstrap.slug}
                onClick={() => {
                  // 预览与主站当前字体/主题保持一致
                  const f = document.documentElement.getAttribute('data-font')
                  const theme = document.documentElement.getAttribute('data-theme')
                  const qs = [
                    'preview=1',
                    f ? `font=${encodeURIComponent(f)}` : '',
                    theme === 'light' || theme === 'dark' ? `theme=${encodeURIComponent(theme)}` : '',
                  ].filter(Boolean).join('&')
                  window.open(`/egg/${encodeURIComponent(bootstrap.slug)}?${qs}`, '_blank', 'noopener')
                }}
              >
                <Eye size={14} />{t('admin.egg.preview')}
              </button>
            </div>

            <textarea
              className="egg-textarea"
              value={eggHtml}
              onChange={(e) => setEggHtml(e.target.value)}
              placeholder={eggRenderMd ? t('admin.egg.ph.md') : t('admin.egg.ph')}
              spellCheck={false}
              rows={12}
            />

            {eggHtml.trim() && (
              eggRenderMd ? (
                // Markdown 模式：原始 HTML 会被渲染器转义，无脚本注入面，仅提示体积
                <div className="egg-scan">
                  <ul>
                    <li className={eggScan.oversize ? 'bad' : ''}>
                      {t('admin.egg.scan.bytes')}: {formatBytes(eggScan.bytes)}
                      {eggScan.oversize && <> — {t('admin.egg.scan.oversize')}</>}
                    </li>
                  </ul>
                </div>
              ) : (
                <div className="egg-scan">
                  <strong>{t('admin.egg.scan.title')}</strong>
                  <ul>
                    <li className={eggScan.oversize ? 'bad' : ''}>
                      {t('admin.egg.scan.bytes')}: {formatBytes(eggScan.bytes)}
                      {eggScan.oversize && <> — {t('admin.egg.scan.oversize')}</>}
                    </li>
                    <li className={eggScan.scripts > 0 ? 'warn' : ''}>{'<script>'}: {eggScan.scripts}</li>
                    <li className={eggScan.handlers > 0 ? 'warn' : ''}>{t('admin.egg.scan.handlers')}: {eggScan.handlers}</li>
                    <li className={eggScan.iframes > 0 ? 'warn' : ''}>{'<iframe>'}: {eggScan.iframes}</li>
                    <li className={eggScan.hosts.length > 0 ? 'warn' : ''}>
                      {t('admin.egg.scan.links')}: {eggScan.hosts.length ? eggScan.hosts.join(', ') : t('admin.egg.scan.links.none')}
                    </li>
                  </ul>
                </div>
              )
            )}

            {eggExisting && (
              <p className="muted small egg-meta">
                {t('admin.egg.meta', {
                  size: formatBytes(new TextEncoder().encode(eggExisting.html).length),
                  date: eggExisting.updatedAt ? new Date(eggExisting.updatedAt).toLocaleString(lang === 'zh' ? 'zh-CN' : lang === 'ru' ? 'ru-RU' : 'en-US') : '—',
                })}
                {eggExisting.renderMd && <> · {t('admin.egg.state.md')}</>}
                {' · '}{eggExisting.enabled ? t('admin.egg.state.on') : t('admin.egg.state.off')}
              </p>
            )}
          </>
        )}
      </div>

      {bootstrap.id ? (
        <AttachmentManager
          postSlug={bootstrap.slug}
          attachments={bootstrap.attachments}
          onChange={(next) => setBootstrap((b) => ({ ...b, attachments: next }))}
        />
      ) : (
        <div className="panel muted small muted-pad">
          <FileDown size={16} /> {t('admin.editor.attach.hint')}
        </div>
      )}
    </div>
  )
}

// =================================================================
// 后台：某文章附件管理（上传 + 改密 + 解锁 + 删除 + 下载次数）
// =================================================================
function AttachmentManager({
  postSlug,
  attachments: initial,
  onChange,
}: {
  postSlug: string
  attachments: AttachmentPublic[]
  onChange: (next: AttachmentPublic[]) => void
}) {
  const t = useT()
  const lang = useLang()
  const dateLocale = lang === 'zh' ? 'zh-CN' : lang === 'ru' ? 'ru-RU' : 'en-US'
  const fileRef = React.useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = React.useState(false)
  const [mpPct, setMpPct] = React.useState<number | null>(null)
  const [upError, setUpError] = React.useState('')
  const [upPassword, setUpPassword] = React.useState('')
  const [passwordEdits, setPasswordEdits] = React.useState<Record<number, string>>({})
  const [busyId, setBusyId] = React.useState<number | null>(null)
  const [dlPct, setDlPct] = React.useState<Record<number, number>>({})
  // MTProto 用户会话直传是否已配置（>47MiB 大文件走此通道，单文件可达 2GB）
  const [mtReady, setMtReady] = React.useState<boolean | null>(null)
  // 自建本地 Bot API 网关是否可用（大文件优先通道：90MiB/片浏览器直传，不经 Worker）
  const [gwReady, setGwReady] = React.useState<boolean | null>(null)

  React.useEffect(() => {
    let cancelled = false
    fetch('/api/comments?action=mt-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((s: { configured?: boolean; gateway?: boolean } | null) => {
        if (cancelled) return
        setMtReady(!!s?.configured)
        setGwReady(!!s?.gateway)
      })
      .catch(() => { if (!cancelled) { setMtReady(false); setGwReady(false) } })
    return () => { cancelled = true }
  }, [])

  const triggerPick = () => fileRef.current?.click()

  // 大文件（>47MiB，超过单请求上限）：浏览器分片，经 Worker 代理转发到
  // Telegram 云端存储（每片 47MiB，贴近 bot 上传 50MB 限流，1.2GB 仅 26 片；
  // 下载时由 MTProto 用户会话 256KiB 窗口回源）。并行 2 片 + 每片重试。
  const uploadLargeDirect = async (
    file: File,
    password: string,
    onPct: (pct: number) => void,
  ): Promise<AttachmentPublic> => {
    const postJson = (action: string, body: unknown) =>
      fetch(`/api/comments?action=${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }))

    const start = await postJson('mp-start', {
      postSlug, filename: file.name, size: file.size, contentType: file.type || 'application/octet-stream',
    })
    if (!start.ok) throw new Error(start.data.error || t('admin.upload.fail'))
    const { partSize, maxBytes } = start.data as { partSize: number; maxBytes: number }
    if (file.size > maxBytes) throw new Error(t('admin.upload.too.big'))

    const total = Math.ceil(file.size / partSize)
    const parts: Array<{ m: number; f: string; s: number } | null> = new Array(total).fill(null)
    let cursor = 0
    let done = 0
    const worker = async () => {
      for (;;) {
        const n = cursor++
        if (n >= total) return
        const from = n * partSize
        const to = Math.min(file.size, from + partSize)
        let lastErr: unknown = null
        // 分片上传韧性：按错误类别分别限额。
        // 503/502 多来自前置代理网关限速（窗口常 30~60s），短退避重试风暴只会加深
        // 限流——故 5xx 用长退避并给足 15 次；429 按服务端 retryAfterMs 等待，最多 10 次。
        let rateLimits = 0
        let serverErrs = 0
        for (let attempt = 0; attempt < 6 && lastErr === null; attempt++) {
          try {
            const form = new FormData()
            form.append('file', file.slice(from, to))
            form.append('filename', `${file.name}.part${n + 1}`)
            const pr = await fetch('/api/comments?action=mp-part', { method: 'POST', body: form })
            const pd = await pr.json().catch(() => ({})) as { part?: { m: number; f: string; s: number }; error?: string; retryAfterMs?: number }
            if (pr.status === 429) {
              if (++rateLimits > 10) throw new Error(pd.error || 'rate limited')
              attempt-- // 限流不占普通重试预算
              await new Promise((r) => setTimeout(r, (pd.retryAfterMs || 3000) + Math.random() * 500))
              continue
            }
            if (pr.status >= 500) {
              if (++serverErrs > 15) throw new Error(pd.error || `part HTTP ${pr.status}`)
              attempt-- // 5xx（多为代理网关限速）单独预算，长退避
              await new Promise((r) => setTimeout(r, Math.min(30000, 2000 * serverErrs) + Math.random() * 500))
              continue
            }
            if (!pr.ok || !pd.part) throw new Error(pd.error || `part HTTP ${pr.status}`)
            parts[n] = pd.part
            done += 1
            onPct(Math.round((done / total) * 96))
            lastErr = null
            break
          } catch (e) {
            lastErr = e
            await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
          }
        }
        if (lastErr) {
          // 放弃：删除已上传到 Telegram 云端的分片消息
          const uploaded = parts.filter(Boolean) as Array<{ m: number; f: string; s: number }>
          await postJson('mp-abort', { parts: uploaded.map((x) => ({ m: x.m })) }).catch(() => undefined)
          throw lastErr instanceof Error ? lastErr : new Error('part failed')
        }
      }
    }
    await Promise.all([worker(), worker()])

    onPct(98)
    const complete = await postJson('mp-complete', {
      postSlug, filename: file.name, size: file.size,
      contentType: file.type || 'application/octet-stream',
      password: password || undefined,
      parts: parts.filter(Boolean),
    })
    if (!complete.ok) throw new Error(complete.data.error || t('admin.upload.fail'))
    onPct(100)
    return complete.data.attachment as AttachmentPublic
  }

  // 大文件通道零（最优先）：自建本地 Telegram Bot API Server（--local）。
  // 单片 90MiB（本地服务端硬顶 2000MB），浏览器直连网关容器上传，字节完全
  // 不经过 Worker；4 路并发 + 429/5xx 退避。清单仍是 tg1:{c,p:[{m,f,s}]}，
  // 与旧通道完全兼容（删除/下载复用）。
  const uploadViaGateway = async (
    file: File,
    password: string,
    onPct: (pct: number) => void,
  ): Promise<AttachmentPublic> => {
    const postJson = (action: string, body: unknown) =>
      fetch(`/api/comments?action=${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }))

    const start = await postJson('mp-start', {
      postSlug, filename: file.name, size: file.size, contentType: file.type || 'application/octet-stream',
    })
    if (!start.ok) throw new Error(start.data.error || t('admin.upload.fail'))
    const s = start.data as {
      mode?: string
      partSize: number
      maxBytes: number
      chatId?: string
      uploadUrl?: string
      uploadToken?: string
    }
    if (s.mode !== 'gateway' || !s.chatId || !s.uploadUrl || !s.uploadToken) {
      throw new Error(t('attach.gw.unavailable'))
    }
    if (file.size > s.maxBytes) throw new Error(t('admin.upload.too.big'))

    const partSize = s.partSize
    const total = Math.ceil(file.size / partSize)
    const parts: Array<{ m: number; f: string; s: number } | null> = new Array(total).fill(null)
    let cursor = 0
    let done = 0
    const worker = async () => {
      for (;;) {
        const n = cursor++
        if (n >= total) return
        const from = n * partSize
        const to = Math.min(file.size, from + partSize)
        let lastErr: unknown = null
        let rateLimits = 0
        let serverErrs = 0
        for (let attempt = 0; attempt < 6 && lastErr === null; attempt++) {
          try {
            const form = new FormData()
            form.append('chat_id', s.chatId as string)
            form.append('document', file.slice(from, to), `${file.name}.part${n + 1}`)
            const pr = await fetch(s.uploadUrl as string, {
              method: 'POST',
              headers: { 'x-sg-token': s.uploadToken as string },
              body: form,
            })
            const pd = await pr.json().catch(() => ({})) as {
              ok?: boolean
              description?: string
              parameters?: { retry_after?: number }
              result?: { message_id: number; document: { file_id: string; file_size?: number } }
            }
            // 限流识别：标准 429；本地 botapi 也会以 400 + "retry after N" 文本返回限流
            const retryMatch = /retry after (\d+)/i.exec(pd.description || '')
            const retryAfterSec = pd.parameters?.retry_after ?? (retryMatch ? Number(retryMatch[1]) : NaN)
            if (pr.status === 429 || (pd.ok === false && Number.isFinite(retryAfterSec))) {
              if (++rateLimits > 30) throw new Error(pd.description || 'rate limited')
              attempt--
              await new Promise((r) => setTimeout(r, retryAfterSec * 1000 + 1000 + Math.random() * 500))
              continue
            }
            if (pr.status >= 500) {
              if (++serverErrs > 15) throw new Error(pd.description || `part HTTP ${pr.status}`)
              attempt-- // 容器冷启动/前置代理波动：长退避单独预算
              await new Promise((r) => setTimeout(r, Math.min(30000, 2000 * serverErrs) + Math.random() * 500))
              continue
            }
            if (!pr.ok || !pd.ok || !pd.result) throw new Error(pd.description || `part HTTP ${pr.status}`)
            parts[n] = {
              m: pd.result.message_id,
              f: pd.result.document.file_id,
              s: pd.result.document.file_size ?? (to - from),
            }
            done += 1
            onPct(Math.round((done / total) * 96))
            break
          } catch (e) {
            lastErr = e
            await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
          }
        }
        if (lastErr) {
          const uploaded = parts.filter(Boolean) as Array<{ m: number; f: string; s: number }>
          await postJson('mp-abort', { parts: uploaded.map((x) => ({ m: x.m })) }).catch(() => undefined)
          throw lastErr instanceof Error ? lastErr : new Error('part failed')
        }
      }
    }
    // 2 路并发：Telegram 对 bot 上传有全局限流，4 路容易触发 retry-after 风暴
    await Promise.all(Array.from({ length: 2 }, () => worker()))

    onPct(98)
    const complete = await postJson('mp-complete', {
      postSlug, filename: file.name, size: file.size,
      contentType: file.type || 'application/octet-stream',
      password: password || undefined,
      parts: parts.filter(Boolean),
    })
    if (!complete.ok) throw new Error(complete.data.error || t('admin.upload.fail'))
    onPct(100)
    return complete.data.attachment as AttachmentPublic
  }

  // 大文件通道二：浏览器经 MTProto 用户会话直传私有频道，单文件 2GB，
  // 不经过 Worker 请求体（绕开 100MB 限制与 503 网关）；Worker 只负责下载回源。
  const uploadViaMt = async (
    file: File,
    password: string,
    onPct: (pct: number) => void,
  ): Promise<AttachmentPublic> => {
    const postJson = (action: string, body: unknown) =>
      fetch(`/api/comments?action=${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) as { error?: string; attachment?: AttachmentPublic } }))

    const credsRes = await fetch('/api/comments?action=mt-creds')
    const credsData = await credsRes.json().catch(() => ({})) as {
      apiId?: number; apiHash?: string; session?: string
      chat?: { id: string; accessHash: string } | null
      error?: string
    }
    if (!credsRes.ok || !credsData.chat) throw new Error(credsData.error || t('attach.mt.fail'))

    onPct(1)
    const [{ Api }, { default: bigInt }, mtb] = await Promise.all([
      import('telegram'),
      import('big-integer'),
      import('@/lib/mtproto-browser'),
    ])
    const mc = await mtb.createMtBrowserClient(
      credsData.apiId as number,
      credsData.apiHash as string,
      credsData.session as string,
    )
    try {
      const rawId = String(credsData.chat.id).replace(/^-100/, '')
      const entity = new Api.InputChannel({
        channelId: bigInt(rawId),
        accessHash: bigInt(credsData.chat.accessHash || '0'),
      })
      const message = await mc.client.sendFile(entity, {
        file,
        forceDocument: true,
        workers: 2,
        progressCallback: (progress: number) => {
          if (progress > 0) onPct(Math.max(1, Math.min(98, Math.round(progress * 98))))
        },
      })
      const media = message.media
      if (!(media instanceof Api.MessageMediaDocument) || !(media.document instanceof Api.Document)) {
        throw new Error(t('attach.mt.fail'))
      }
      const doc = media.document
      onPct(99)
      const complete = await postJson('mt-complete', {
        postSlug,
        filename: file.name,
        size: file.size,
        contentType: file.type || 'application/octet-stream',
        password: password || undefined,
        chat: { id: credsData.chat.id, accessHash: credsData.chat.accessHash },
        part: {
          m: message.id,
          id: doc.id.toString(),
          a: doc.accessHash.toString(),
          d: doc.dcId,
          s: Number(doc.size.toString()),
        },
      })
      if (!complete.ok || !complete.data.attachment) throw new Error(complete.data.error || t('attach.mt.fail'))
      onPct(100)
      return complete.data.attachment
    } finally {
      await mc.destroy().catch(() => undefined)
    }
  }

  const doUpload = async () => {
    const file = fileRef.current?.files?.[0]
    if (!file) return
    setUploading(true); setUpError(''); setMpPct(null)
    try {
      let row: AttachmentPublic
      if (file.size > BOT_UPLOAD_CHUNK_BYTES && gwReady) {
        row = await uploadViaGateway(file, upPassword, setMpPct)
      } else if (file.size > BOT_UPLOAD_CHUNK_BYTES && mtReady) {
        row = await uploadViaMt(file, upPassword, setMpPct)
      } else if (file.size > BOT_UPLOAD_CHUNK_BYTES) {
        row = await uploadLargeDirect(file, upPassword, setMpPct)
      } else {
        const form = new FormData()
        form.append('file', file)
        form.append('postSlug', postSlug)
        if (upPassword) form.append('password', upPassword)
        const response = await fetch(attachmentUploadUrl(), { method: 'POST', body: form })
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || t('admin.upload.fail'))
        row = data.attachment as AttachmentPublic
      }
      onChange([...initial, row])
      if (fileRef.current) fileRef.current.value = ''
      setUpPassword('')
    } catch (e) { setUpError(e instanceof Error ? e.message : t('admin.upload.fail')) }
    finally { setUploading(false); setMpPct(null) }
  }
  const setPassword = async (att: AttachmentPublic) => {
    const pwd = passwordEdits[att.id] ?? ''
    setBusyId(att.id)
    try {
      await setAttachmentPasswordFn({ data: { id: att.id, password: pwd || null } })
      onChange(initial.map((a) => a.id === att.id ? { ...a, locked: !!pwd } : a))
      setPasswordEdits((m) => ({ ...m, [att.id]: '' }))
    } catch (e) { alert(e instanceof Error ? e.message : t('admin.modify.fail')) }
    finally { setBusyId(null) }
  }
  const toggleGuestVisible = async (att: AttachmentPublic) => {
    const next = !att.guestVisible
    setBusyId(att.id)
    try {
      await setAttachmentGuestVisibleFn({ data: { id: att.id, visible: next } })
      onChange(initial.map((a) => (a.id === att.id ? { ...a, guestVisible: next } : a)))
    } catch (e) { alert(e instanceof Error ? e.message : t('admin.modify.fail')) }
    finally { setBusyId(null) }
  }
  const remove = async (att: AttachmentPublic) => {
    if (!confirm(t('admin.am.delete.confirm', { name: att.filename }))) return
    setBusyId(att.id)
    try {
      await deleteAttachmentFn({ data: { id: att.id } })
      onChange(initial.filter((a) => a.id !== att.id))
    } catch (e) { alert(e instanceof Error ? e.message : t('admin.delete.fail')) }
    finally { setBusyId(null) }
  }

  return (
    <div className="panel attachments-panel">
      <div className="panel-head between">
        <h3>{t('admin.am.title')} <small>{t('admin.am.note')}</small></h3>
      </div>
      <div className="upload-row">
        <input ref={fileRef} type="file" onChange={() => void doUpload()} style={{ display: 'none' }} />
        <label className="pwd-label">
          {t('admin.am.pwd.label')}
          <input type="password" value={upPassword} onChange={(e) => setUpPassword(e.target.value)} placeholder={t('admin.am.pwd.ph')} />
        </label>
        <span className="spacer" />
        <button className="ghost-button" onClick={triggerPick} disabled={uploading}>
          <Upload size={15} /> {mpPct !== null
            ? t('admin.am.uploading.pct', { pct: mpPct })
            : uploading ? t('admin.busy.uploading') : t('admin.am.upload')}
        </button>
      </div>
      {mpPct !== null && (
        <div
          style={{
            height: 6, borderRadius: 3, background: 'var(--border, #88888844)',
            overflow: 'hidden', margin: '6px 0',
          }}
        >
          <div
            style={{
              width: `${mpPct}%`, height: '100%',
              background: 'var(--accent, #4a9eff)', transition: 'width .2s ease',
            }}
          />
        </div>
      )}
      {mtReady === false && gwReady === false && (
        <div className="banner small" style={{ margin: '4px 0' }}>
          <span dangerouslySetInnerHTML={{ __html: t('attach.mt.setup.hint') }} />
        </div>
      )}
      {upError && <div className="banner error small">{upError}</div>}
      <ul className="attach-list">
        {initial.length === 0 && <li className="empty-row small">{t('admin.am.empty')}</li>}
        {initial.map((att) => (
          <li key={att.id} className="attach-row">
            <div className="attach-main">
              <div className="attach-icon"><GripVertical size={18} /></div>
              <div className="attach-meta">
                <strong>{att.filename}</strong>
                <div className="attach-sub">
                  <span>{formatBytes(att.sizeBytes)}</span>
                  <span>· {att.mimeType || 'application/octet-stream'}</span>
                  <span>{t('admin.am.downloads', { n: att.downloads })}</span>
                  <span>{t('admin.am.uploaded', { date: new Date(att.createdAt).toLocaleDateString(dateLocale) })}</span>
                  <span className={att.locked ? 'chip lock' : 'chip unlock'}>
                    {att.locked ? <><Lock size={12} />{t('admin.am.locked')}</> : <><LockOpen size={12} />{t('admin.am.public')}</>}
                  </span>
                  <button
                    type="button"
                    className={`chip chip-guest-toggle${att.guestVisible ? ' unlock' : ' lock'}`}
                    disabled={busyId === att.id}
                    aria-pressed={att.guestVisible}
                    title={t('admin.am.guest.hint')}
                    onClick={() => void toggleGuestVisible(att)}
                  >
                    {att.guestVisible ? <><Eye size={12} />{t('admin.am.guest.on')}</> : <><EyeOff size={12} />{t('admin.am.guest.off')}</>}
                  </button>
                </div>
              </div>
            </div>
            <div className="attach-actions">
              <input
                type="password"
                placeholder={att.locked ? t('admin.am.ph.locked') : t('admin.am.ph.open')}
                value={passwordEdits[att.id] ?? ''}
                onChange={(e) => setPasswordEdits((m) => ({ ...m, [att.id]: e.target.value }))}
              />
              <button className="row-action primary" disabled={busyId === att.id} onClick={() => setPassword(att)}>
                {busyId === att.id ? t('admin.busy.processing') : att.locked ? t('admin.am.unlock') : t('admin.am.lock')}
              </button>
              <AttachmentPreviewButton att={att} className="row-action" />
              <AttachmentDownloadButton
                att={att}
                gateway={gwReady === true}
                className="row-action"
                label={t('admin.am.download')}
                pct={dlPct[att.id]}
                onPct={(id, p) => setDlPct((m) => { const n = { ...m }; if (p < 0) delete n[id]; else n[id] = p; return n })}
                onError={(msg) => setUpError(msg)}
              />
              <button className="row-action danger" disabled={busyId === att.id} onClick={() => remove(att)}>
                <Trash2 size={13} />{t('admin.act.delete')}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

// =================================================================
// 站点设置
// =================================================================
const BEATS_ENGINE_OPTIONS = [
  { id: 'google', label: 'Google' },
  { id: 'bing', label: 'Bing' },
  { id: 'brave', label: 'Brave' },
  { id: 'duckduckgo', label: 'DuckDuckGo' },
  { id: 'wikipedia', label: 'Wikipedia' },
  { id: 'startpage', label: 'Startpage' },
  { id: 'mojeek', label: 'Mojeek' },
] as const

export function SettingsPanel() {
  const t = useT()
  const [data, setData] = React.useState<AdminSettings>({
    siteTitle: DEFAULT_SITE_TITLE, siteDescription: DEFAULT_SITE_DESCRIPTION, customCss: '', adminEmails: '', bannedWords: '',
    beatsProvider: 'openai', beatsBaseUrl: '', beatsModel: '', beatsApiKey: '', beatsSearch: false, beatsSearchEngines: '',
  })
  const [saving, setSaving] = React.useState(false)
  const [loading, setLoading] = React.useState(true)
  const [msg, setMsg] = React.useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [beatsTest, setBeatsTest] = React.useState<{ kind: 'ok' | 'err' | 'busy'; text: string } | null>(null)
  const [beatsModels, setBeatsModels] = React.useState<string[]>([])
  const [beatsModelsMsg, setBeatsModelsMsg] = React.useState<{ kind: 'ok' | 'err' | 'busy'; text: string } | null>(null)
  React.useEffect(() => {
    void (async () => {
      try {
        const res = await settingsFn()
        if (res.isAdmin && res.admin) setData(res.admin)
        else setMsg({ kind: 'err', text: res.isAdmin ? t('admin.set.load.err') : t('admin.set.notadmin') })
      } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.load.fail') }) }
      finally { setLoading(false) }
    })()
  }, [t])
  const submit = async () => {
    setSaving(true); setMsg(null)
    try { const r = await saveSettingsFn({ data }); setData(r); setMsg({ kind: 'ok', text: t('admin.set.saved') }) }
    catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.set.save.fail') }) }
    finally { setSaving(false) }
  }
  // 自测读的是「已保存」的配置：改完字段要先点右上角保存再测
  const runBeatsTest = async () => {
    setBeatsTest({ kind: 'busy', text: t('admin.set.beats.testing') })
    try {
      const r = await beatsTestFn({ data: { lang: 'zh' } })
      if (r.ok) setBeatsTest({ kind: 'ok', text: `${t('admin.set.beats.ok')}${r.detail ? ' · ' + r.detail : ''}` })
      else setBeatsTest({ kind: 'err', text: r.message === 'no-key' ? t('admin.set.beats.nokey') : t('admin.set.beats.fail') })
    } catch (e) {
      setBeatsTest({ kind: 'err', text: e instanceof Error ? e.message : t('admin.set.beats.fail') })
    }
  }
  // 用表单当前填写的 provider/base/key 拉取模型；未填 key 时服务端回退已保存配置
  const fetchBeatsModels = async () => {
    setBeatsModelsMsg({ kind: 'busy', text: t('admin.set.beats.models.loading') })
    try {
      const r = await beatsModelsFn({
        data: {
          provider: data.beatsProvider,
          baseUrl: data.beatsBaseUrl,
          apiKey: data.beatsApiKey,
        },
      })
      if (r.ok && r.models) {
        setBeatsModels(r.models)
        const effective = (r.baseUrl || '').replace(/\/+$/, '')
        const entered = (data.beatsBaseUrl || '').trim().replace(/\/+$/, '')
        const suffix = effective && effective !== entered ? ` · ${effective}` : ''
        setBeatsModelsMsg({ kind: 'ok', text: t('admin.set.beats.models.ok', { n: r.models.length }) + suffix })
      } else {
        const text =
          r.message === 'no-key'
            ? t('admin.set.beats.models.nokey')
            : r.message === 'empty'
              ? t('admin.set.beats.models.empty')
              : t('admin.set.beats.models.fail')
        setBeatsModelsMsg({ kind: 'err', text })
      }
    } catch (e) {
      setBeatsModelsMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.set.beats.models.fail') })
    }
  }
  // 联网搜索的引擎多选：存逗号分隔，空串 = 用 SearXNG 默认引擎
  const selectedEngines = data.beatsSearchEngines.split(',').map((s) => s.trim()).filter(Boolean)
  const toggleEngine = (id: string) => {
    const next = new Set(selectedEngines)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setData({ ...data, beatsSearchEngines: [...next].join(',') })
  }
  return (
    <div className="admin-dashboard">
      <div className="admin-header is-sticky">
        <div><h1>{t('admin.set.title')}</h1><p>{t('admin.set.sub')}</p></div>
        <button className="primary-button" onClick={() => void submit()} disabled={saving}>
          <Save size={14} />{saving ? t('admin.busy.saving') : t('admin.set.save')}
        </button>
      </div>
      {msg && <div className={`banner ${msg.kind === 'ok' ? 'ok' : 'error'}`}>{msg.text}</div>}
      {loading ? <div className="skeleton-list" /> : (
        <>
          <section className="panel settings-section">
            <div className="panel-head"><h3>{t('admin.set.sec.site')}</h3><small>{t('admin.set.sec.site.hint')}</small></div>
            <div className="settings-grid">
              <label>
                {t('admin.set.f.title')}
                <input value={data.siteTitle} onChange={(e) => setData({ ...data, siteTitle: e.target.value })} />
              </label>
              <label>
                {t('admin.set.f.desc')}
                <textarea rows={2} value={data.siteDescription} onChange={(e) => setData({ ...data, siteDescription: e.target.value })} />
              </label>
              <label className="full">
                {t('admin.set.f.admins')}
                <textarea rows={2} value={data.adminEmails} onChange={(e) => setData({ ...data, adminEmails: e.target.value })}
                  placeholder="you@example.com, editor@example.com" />
              </label>
              <label className="full">
                {t('admin.set.f.banned')}
                <textarea rows={3} value={data.bannedWords} onChange={(e) => setData({ ...data, bannedWords: e.target.value })}
                  placeholder={t('admin.set.banned.ph')} />
              </label>
            </div>
          </section>

          <section className="panel settings-section">
            <div className="panel-head"><h3>{t('admin.set.sec.beats')}</h3><small>{t('admin.set.sec.beats.hint')}</small></div>
            <div className="settings-grid">
              <label>
                {t('admin.set.beats.provider')}
                <select value={data.beatsProvider} onChange={(e) => setData({ ...data, beatsProvider: e.target.value as AdminSettings['beatsProvider'] })}>
                  <option value="openai">OpenAI 兼容 API（Chat Completions）</option>
                  <option value="openai-completions">OpenAI Completions（旧版 /completions）</option>
                  <option value="openai-responses">OpenAI Responses（/responses 新版接口）</option>
                  <option value="openai-azure">Azure OpenAI（资源端点 + 部署名）</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="anthropic">Anthropic Claude</option>
                </select>
              </label>
              <label>
                {t('admin.set.beats.base')}
                <input value={data.beatsBaseUrl} onChange={(e) => setData({ ...data, beatsBaseUrl: e.target.value })}
                  placeholder={data.beatsProvider === 'openai-azure' ? 'https://你的资源.openai.azure.com' : t('admin.set.beats.base.ph')} spellCheck={false} />
              </label>
              <label>
                {t('admin.set.beats.model')}
                <input value={data.beatsModel} onChange={(e) => setData({ ...data, beatsModel: e.target.value })}
                  placeholder={data.beatsProvider === 'openai-azure' ? '部署名（deployment）' : t('admin.set.beats.model.ph')} spellCheck={false} />
                {data.beatsProvider === 'openai-azure' && (
                  <span className="settings-test-msg">Azure 请直接填部署名；模型列表需管理面密钥，这里不支持拉取。</span>
                )}
                {beatsModels.length > 0 && (
                  <select value="" onChange={(e) => { if (e.target.value) setData({ ...data, beatsModel: e.target.value }) }}>
                    <option value="">{t('admin.set.beats.models.pick', { n: beatsModels.length })}</option>
                    {beatsModels.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                )}
                <div className="settings-test-row">
                  <button type="button" className="ghost-button small" onClick={() => void fetchBeatsModels()}
                    disabled={beatsModelsMsg?.kind === 'busy' || data.beatsProvider === 'openai-azure'}>
                    {beatsModelsMsg?.kind === 'busy' ? t('admin.set.beats.models.loading') : t('admin.set.beats.models')}
                  </button>
                  {beatsModelsMsg && <span className={`settings-test-msg ${beatsModelsMsg.kind}`}>{beatsModelsMsg.text}</span>}
                </div>
              </label>
              <label>
                {t('admin.set.beats.key')}
                <input type="password" autoComplete="off" value={data.beatsApiKey}
                  onChange={(e) => setData({ ...data, beatsApiKey: e.target.value })}
                  placeholder={t('admin.set.beats.key.ph')} />
              </label>
              <div className="full">
                <span className="field-label">{t('admin.set.beats.search')}</span>
                <select value={data.beatsSearch ? '1' : '0'}
                  onChange={(e) => setData({ ...data, beatsSearch: e.target.value === '1' })}>
                  <option value="0">{t('admin.set.beats.search.off')}</option>
                  <option value="1">{t('admin.set.beats.search.on')}</option>
                </select>
                <span className="settings-test-msg">{t('admin.set.beats.search.desc')}</span>
                {data.beatsSearch && (
                  <>
                    <span className="settings-test-msg">{t('admin.set.beats.engines')}</span>
                    <div className="category-options">
                      {BEATS_ENGINE_OPTIONS.map((eng) => {
                        const on = selectedEngines.includes(eng.id)
                        return (
                          <label key={eng.id} className={`tag${on ? ' on' : ''}`}>
                            <input type="checkbox" checked={on} onChange={() => toggleEngine(eng.id)} />
                            {eng.label}
                          </label>
                        )
                      })}
                    </div>
                    <span className="settings-test-msg">{t('admin.set.beats.engines.desc')}</span>
                  </>
                )}
              </div>
              <div className="full">
                <span className="field-label">{t('admin.set.beats.desc')}</span>
                <div className="settings-test-row">
                  <button type="button" className="ghost-button small" onClick={() => void runBeatsTest()} disabled={beatsTest?.kind === 'busy'}>
                    {beatsTest?.kind === 'busy' ? t('admin.set.beats.testing') : t('admin.set.beats.test')}
                  </button>
                  <span className="settings-test-msg">{t('admin.set.beats.savedHint')}</span>
                  {beatsTest && <span className={`settings-test-msg ${beatsTest.kind}`}>{beatsTest.text}</span>}
                </div>
              </div>
            </div>
          </section>

          <section className="panel settings-section">
            <div className="panel-head"><h3>{t('admin.set.sec.css')}</h3><small>{t('admin.set.sec.css.hint')}</small></div>
            <label>
              {t('admin.set.f.css.a')}<code>{`<style>`}</code>{t('admin.set.f.css.b')}<code>{`<head>`}</code>{t('admin.set.f.css.c')}
              <textarea
                rows={16}
                spellCheck={false}
                className="mono-textarea"
                value={data.customCss}
                onChange={(e) => setData({ ...data, customCss: e.target.value })}
                placeholder={t('admin.set.css.ph')}
              />
              {data.customCss && (
                <details><summary>{t('admin.set.css.preview')}</summary>
                  <style>{data.customCss}</style>
                </details>
              )}
            </label>
          </section>
        </>
      )}
      <div className="settings-tools">
        <Link to="/mt-setup" className="settings-tool-link">
          <Send size={13} />
          <span>{t('mts.title')}</span>
        </Link>
      </div>
    </div>
  )
}

// =================================================================
// 站点内容：网站简介(about) + 友情链接(links)，三语 Markdown
// 编辑体验与文章编辑器一致（工具条 + 分屏预览）
// =================================================================
type SiteContentBlockKey = 'about' | 'links'
type SiteContentBlockLang = 'zh' | 'en' | 'ru'

export function SiteContentEditor() {
  const t = useT()
  const lang = useLang()
  const [blocks, setBlocks] = React.useState<Record<string, string>>({})
  const [key, setKey] = React.useState<SiteContentBlockKey>('about')
  const [blockLang, setBlockLang] = React.useState<SiteContentBlockLang>('zh')
  const [loading, setLoading] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  const [preview, setPreview] = React.useState(true)
  const [savedAt, setSavedAt] = React.useState<Record<string, string>>({})
  const [msg, setMsg] = React.useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const taRef = React.useRef<HTMLTextAreaElement>(null)

  React.useEffect(() => {
    let alive = true
    getSiteContentFn()
      .then((rows) => {
        if (!alive) return
        const next: Record<string, string> = {}
        for (const r of rows) next[`${r.key}_${r.lang}`] = r.body
        setBlocks(next)
      })
      .catch((e) => setMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.load.fail') }))
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [t])

  const id = `${key}_${blockLang}`
  const value = blocks[id] ?? ''
  const setValue = (v: string) => setBlocks((b) => ({ ...b, [id]: v }))

  const save = async () => {
    setSaving(true); setMsg(null)
    try {
      await saveSiteContentFn({ data: { key, lang: blockLang, body: value } })
      setSavedAt((m) => ({ ...m, [id]: new Date().toISOString() }))
      setMsg({ kind: 'ok', text: t('admin.content.saved') })
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.content.save.fail') })
    } finally { setSaving(false) }
  }

  // 工具条：选区包裹（加粗/斜体/代码/链接）与行首前缀（标题/引用/列表）
  const wrapSel = (pair: [string, string], ph: string) => {
    const ta = taRef.current
    if (!ta) return
    const start = ta.selectionStart
    const end = ta.selectionEnd
    const sel = value.slice(start, end) || ph
    setValue(value.slice(0, start) + pair[0] + sel + pair[1] + value.slice(end))
    requestAnimationFrame(() => {
      ta.focus()
      ta.setSelectionRange(start + pair[0].length, start + pair[0].length + sel.length)
    })
  }
  const linePrefix = (prefix: string, ph: string) => {
    const ta = taRef.current
    if (!ta) return
    const start = ta.selectionStart
    const lineStart = value.lastIndexOf('\n', start - 1) + 1
    const sel = value.slice(lineStart, ta.selectionEnd) || ph
    setValue(value.slice(0, lineStart) + prefix + value.slice(lineStart))
    requestAnimationFrame(() => {
      ta.focus()
      ta.setSelectionRange(lineStart + prefix.length, lineStart + prefix.length + sel.length)
    })
  }

  const blockKeys: SiteContentBlockKey[] = ['about', 'links']
  const blockLangs: SiteContentBlockLang[] = ['zh', 'en', 'ru']
  const dateLocale = lang === 'zh' ? 'zh-CN' : lang === 'ru' ? 'ru-RU' : 'en-US'

  return (
    <div className="admin-dashboard editor-root">
      <div className="admin-header is-sticky">
        <div>
          <h1>{t('admin.content.title')}</h1>
          <p>{t('admin.content.desc')}</p>
        </div>
        <div className="header-actions">
          <button className="primary-button" onClick={() => void save()} disabled={saving || loading}>
            <Save size={14} />{saving ? t('admin.busy.saving') : t('admin.content.save')}
          </button>
        </div>
      </div>
      {msg && <div className={`banner ${msg.kind === 'ok' ? 'ok' : 'error'}`}>{msg.text}</div>}

      <div className="panel content-switch">
        <div className="content-switch-row">
          <span className="toolbar-label">{t('admin.content.block')}</span>
          <div className="content-seg">
            {blockKeys.map((k) => (
              <button key={k} type="button" className={key === k ? 'on' : ''} onClick={() => setKey(k)}>
                {t(`admin.content.${k}`)}
              </button>
            ))}
          </div>
        </div>
        <div className="content-switch-row">
          <span className="toolbar-label">{t('admin.content.lang')}</span>
          <div className="content-seg">
            {blockLangs.map((l) => (
              <button key={l} type="button" className={blockLang === l ? 'on' : ''} onClick={() => setBlockLang(l)}>
                {t(`lang.${l}`)}
              </button>
            ))}
          </div>
          {savedAt[id] && <small className="muted content-saved-at">
            {t('admin.content.saved.at', { time: new Date(savedAt[id]).toLocaleString(dateLocale, { dateStyle: 'short', timeStyle: 'short' }) })}
          </small>}
        </div>
        <small className="muted">{t(`admin.content.${key}.hint`)}</small>
      </div>

      {loading ? <div className="skeleton-list" /> : (
        <div className="panel editor-body">
          <div className="editor-toolbar">
            <span className="toolbar-label">Markdown · GFM</span>
            <div className="toolbar-buttons">
              <button type="button" title={t('admin.tb.bold')} onClick={() => wrapSel(['**', '**'], t('admin.tb.in.bold'))}><Bold size={15} /></button>
              <button type="button" title={t('admin.tb.italic')} onClick={() => wrapSel(['*', '*'], t('admin.tb.in.italic'))}><Italic size={15} /></button>
              <button type="button" title={t('admin.tb.code')} onClick={() => wrapSel(['`', '`'], t('admin.tb.in.code'))}><Code2 size={15} /></button>
              <button type="button" title={t('admin.tb.h2')} onClick={() => linePrefix('## ', t('admin.tb.in.title'))}><b>H2</b></button>
              <button type="button" title={t('admin.tb.h3')} onClick={() => linePrefix('### ', t('admin.tb.in.title'))}><b>H3</b></button>
              <button type="button" title={t('admin.tb.quote')} onClick={() => linePrefix('> ', t('admin.tb.in.quote'))}><Quote size={15} /></button>
              <button type="button" title={t('admin.tb.ul')} onClick={() => linePrefix('- ', t('admin.tb.in.item'))}><List size={15} /></button>
              <button type="button" title={t('admin.tb.ol')} onClick={() => linePrefix('1. ', t('admin.tb.in.item'))}><ListOrdered size={15} /></button>
              <button type="button" title={t('admin.tb.link')} onClick={() => wrapSel(['[', '](https://)'], t('admin.tb.in.link'))}><Link2 size={15} /></button>
              <span className="toolbar-spacer" />
              <button type="button" className={`toolbar-toggle${preview ? ' active' : ''}`} onClick={() => setPreview(!preview)}>
                <Eye size={14} /> {preview ? t('admin.preview.off') : t('admin.preview.on')}
              </button>
            </div>
          </div>
          <div className="editor-split">
            <textarea
              ref={taRef}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={t(`admin.content.${key}.ph`)}
              className="md-textarea"
              spellCheck={false}
            />
            {preview && (
              <div className="md-preview-pane">
                <div className="preview-head">{t('admin.preview.head', { n: estimateReadingTime(value) })}</div>
                <div
                  className="markdown-body"
                  dangerouslySetInnerHTML={{ __html: renderMarkdown(value || t('admin.preview.empty')) }}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// =================================================================
// 用户管理：评论者列表 + 个签改/删 + 发警告
// =================================================================
type CommenterRow = Awaited<ReturnType<typeof listCommentersFn>>[number]

export function UserManager() {
  const t = useT()
  const lang = useLang()
  const dateLocale = lang === 'zh' ? 'zh-CN' : lang === 'ru' ? 'ru-RU' : 'en-US'
  const [rows, setRows] = React.useState<CommenterRow[] | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [query, setQuery] = React.useState('')
  // 正在操作的用户 userId → 草稿个签 / 警告内容
  const [sigDrafts, setSigDrafts] = React.useState<Record<string, string>>({})
  const [warnDrafts, setWarnDrafts] = React.useState<Record<string, string>>({})
  const [busyId, setBusyId] = React.useState<string | null>(null)
  const [msg, setMsg] = React.useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  // 身份标签
  const [tagDefs, setTagDefs] = React.useState<UserTag[]>([])
  const [tagFilter, setTagFilter] = React.useState<number | null>(null)
  const [statusFilter, setStatusFilter] = React.useState<'all' | 'unverified' | 'verified'>('all')
  const [tagMgrOpen, setTagMgrOpen] = React.useState(false)
  const [tagDrafts, setTagDrafts] = React.useState<Record<string, number[]>>({})
  const [view, setView] = React.useState<'users' | 'comments'>('users')
  // 同一时间只展开一个用户的个签 / 警告 / 标签面板
  const [openPanel, setOpenPanel] = React.useState<{ id: string; kind: 'sig' | 'warn' | 'tags' } | null>(null)

  const load = React.useCallback(async () => {
    setLoading(true); setError('')
    try {
      const [list, tags] = await Promise.all([listCommentersFn(), listUserTagsFn().catch(() => [] as UserTag[])])
      setRows(list)
      setTagDefs(tags)
      // 从评论区"管理用户"链接跳入时，聚焦目标用户
      const focus = new URLSearchParams(window.location.search).get('focus')
      if (focus) {
        document.getElementById(`commenter-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
    } catch (e) { setError(e instanceof Error ? e.message : t('admin.load.fail')) }
    finally { setLoading(false) }
  }, [t])
  React.useEffect(() => { void load() }, [load])

  const setSig = async (row: CommenterRow, clear = false) => {
    const sig = clear ? '' : (sigDrafts[row.userId] ?? row.signature)
    if (!clear && sig.trim().length < 1) { setMsg({ kind: 'err', text: t('admin.sig.empty.err') }); return }
    setBusyId(row.userId); setMsg(null)
    try {
      const r = await adminSetSignatureFn({ data: { userId: row.userId, signature: sig } })
      setRows((list) => list?.map((x) => x.userId === row.userId ? { ...x, signature: r.signature, signatureUpdatedBy: r.updatedBy } : x) ?? null)
      setMsg({ kind: 'ok', text: clear ? t('admin.sig.cleared') : t('admin.sig.updated') })
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.op.fail') }) }
    finally { setBusyId(null) }
  }

  const confirmUser = async (row: CommenterRow) => {
    if (!window.confirm(t('admin.users.confirm.ask', { name: row.displayName || row.email }))) return
    setBusyId(row.userId); setMsg(null)
    try {
      await adminConfirmUserFn({ data: { userId: row.userId } })
      setRows((list) => list?.map((x) => x.userId === row.userId ? { ...x, confirmed: true } : x) ?? null)
      setMsg({ kind: 'ok', text: t('admin.users.confirm.done') })
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.op.fail') }) }
    finally { setBusyId(null) }
  }

  const warn = async (row: CommenterRow) => {
    const message = (warnDrafts[row.userId] || '').trim()
    if (message.length < 2) { setMsg({ kind: 'err', text: t('admin.warn.need') }); return }
    setBusyId(row.userId); setMsg(null)
    try {
      await issueWarningFn({ data: { userId: row.userId, message } })
      setWarnDrafts((m) => ({ ...m, [row.userId]: '' }))
      setRows((list) => list?.map((x) => x.userId === row.userId ? { ...x, warningCount: x.warningCount + 1 } : x) ?? null)
      setMsg({ kind: 'ok', text: t('admin.warn.sent', { name: row.displayName || row.email }) })
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.op.fail') }) }
    finally { setBusyId(null) }
  }

  const applyTags = async (row: CommenterRow) => {
    const ids = Array.from(new Set(tagDrafts[row.userId] ?? row.tags))
    setBusyId(row.userId); setMsg(null)
    try {
      await setUserTagsFn({ data: { userId: row.userId, tagIds: ids } })
      setRows((list) => list?.map((x) => x.userId === row.userId ? { ...x, tags: ids } : x) ?? null)
      setTagDrafts((m) => { const n = { ...m }; delete n[row.userId]; return n })
      setMsg({ kind: 'ok', text: t('admin.tags.updated') })
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.op.fail') }) }
    finally { setBusyId(null) }
  }

  const filtered = React.useMemo(() => {
    if (!rows) return []
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (q && !r.email.toLowerCase().includes(q) && !r.displayName.toLowerCase().includes(q)) return false
      if (tagFilter != null && !r.tags.includes(tagFilter)) return false
      if (statusFilter === 'unverified' && r.confirmed) return false
      if (statusFilter === 'verified' && !r.confirmed) return false
      return true
    })
  }, [rows, query, tagFilter, statusFilter])

  return (
    <div className="admin-dashboard">
      <div className="admin-header">
        <div><h1>{t('admin.users.title')}</h1><p>{t('admin.users.sub')}</p></div>
        <button className="ghost-button" onClick={() => void load()} disabled={loading}>{loading ? t('admin.busy.loading') : t('admin.users.refresh')}</button>
      </div>
      {msg && <div className={`banner ${msg.kind === 'ok' ? 'ok' : 'error'}`}>{msg.text}</div>}
      {error && <div className="banner error">{error}</div>}
      <div className="admin-filter-tabs admin-view-tabs">
        <button className={view === 'users' ? 'on' : ''} onClick={() => setView('users')}>
          {t('admin.users.tab.users')}{rows && <em>{rows.length}</em>}
        </button>
        <button className={view === 'comments' ? 'on' : ''} onClick={() => setView('comments')}>
          {t('admin.users.tab.comments')}
        </button>
      </div>

      {view === 'users' ? (
        <div className="panel">
          <div className="admin-filter-row">
            <input placeholder={t('admin.users.filter.ph')} value={query} onChange={(e) => setQuery(e.target.value)} />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | 'unverified' | 'verified')}>
              <option value="all">{t('admin.users.status.all')}</option>
              <option value="unverified">{t('admin.users.status.unverified')}</option>
              <option value="verified">{t('admin.users.status.verified')}</option>
            </select>
            <select value={tagFilter ?? ''} onChange={(e) => setTagFilter(e.target.value ? Number(e.target.value) : null)}>
              <option value="">{t('admin.users.alltags')}</option>
              {tagDefs.map((tagDef) => <option key={tagDef.id} value={tagDef.id}>{tagDef.name}</option>)}
            </select>
            <button className="ghost-button" onClick={() => setTagMgrOpen((v) => !v)}>{tagMgrOpen ? t('admin.users.tagmgr.collapse') : t('admin.users.tagmgr')}</button>
          </div>
          {tagMgrOpen && (
            <TagManager tagDefs={tagDefs} setTagDefs={setTagDefs} onMsg={setMsg} setBusyId={setBusyId} />
          )}
          {loading ? <div className="skeleton-list" /> : filtered.length === 0 ? (
            <p className="admin-empty">{t('admin.users.empty')}</p>
          ) : (
            <ul className="commenter-list">
              {filtered.map((row) => {
                const panel = openPanel?.id === row.userId ? openPanel.kind : null
                return (
                  <li key={row.userId} id={`commenter-${row.userId}`} className={`commenter-card${panel ? ' expanded' : ''}`}>
                    <div className="commenter-head">
                      <div className="commenter-avatar">{(row.displayName || row.email || '?').slice(0, 2).toUpperCase()}</div>
                      <div className="commenter-meta">
                        <strong>
                          {row.displayName || t('admin.users.noname')}
                          {!row.confirmed && <span className="user-status-badge unverified">{t('admin.users.unverified')}</span>}
                        </strong>
                        <small>{row.email || t('admin.users.nomail')}</small>
                        <div className="commenter-stats">
                          <span>{t('admin.users.comments', { n: row.commentCount })}</span>
                          <span className={row.warningCount > 0 ? 'warn-count' : ''}>{t('admin.users.warnings', { n: row.warningCount })}</span>
                          {row.createdAt && <span>{t('admin.users.registered', { date: new Date(row.createdAt).toLocaleDateString(dateLocale) })}</span>}
                        </div>
                      </div>
                      <div className="commenter-toolbar">
                        {!row.confirmed && (
                          <button className="ghost-button small user-confirm-btn" disabled={busyId === row.userId} onClick={() => void confirmUser(row)}>
                            <BadgeCheck size={13} />{t('admin.users.confirm')}
                          </button>
                        )}
                        <button className={`row-action${panel === 'sig' ? ' primary' : ''}`} onClick={() => setOpenPanel(panel === 'sig' ? null : { id: row.userId, kind: 'sig' })}>
                          <Pencil size={13} />{t('admin.users.action.sig')}
                        </button>
                        <button className={`row-action${panel === 'warn' ? ' primary' : ''}`} onClick={() => setOpenPanel(panel === 'warn' ? null : { id: row.userId, kind: 'warn' })}>
                          <MessageSquareWarning size={13} />{t('admin.users.action.warn')}
                        </button>
                        {tagDefs.length > 0 && (
                          <button className={`row-action${panel === 'tags' ? ' primary' : ''}`} onClick={() => setOpenPanel(panel === 'tags' ? null : { id: row.userId, kind: 'tags' })}>
                            <Tags size={13} />{t('admin.users.action.tags')}
                          </button>
                        )}
                      </div>
                    </div>
                    {row.tags.length > 0 && (
                      <div className="commenter-tagline">
                        <span className="muted small">{t('admin.users.tags')}</span>
                        <UserTagList tagIds={row.tags} tags={tagDefs} />
                      </div>
                    )}
                    {panel === 'tags' && (
                      <div className="commenter-detail">
                        <div className="commenter-tag-picker">
                          {tagDefs.map((tagDef) => {
                            const sel = (tagDrafts[row.userId] ?? row.tags).includes(tagDef.id)
                            return (
                              <label key={tagDef.id} className={`tag-chip ${sel ? 'on' : ''}`} style={{ '--tag-color': tagDef.color } as React.CSSProperties}>
                                <input type="checkbox" checked={sel} onChange={() => {
                                  const cur = tagDrafts[row.userId] ?? row.tags
                                  setTagDrafts((m) => ({ ...m, [row.userId]: sel ? cur.filter((x) => x !== tagDef.id) : [...cur, tagDef.id] }))
                                }} />
                                {tagDef.name}
                              </label>
                            )
                          })}
                        </div>
                        <div className="commenter-actions">
                          <button className="ghost-button small" disabled={busyId === row.userId} onClick={() => void applyTags(row)}>
                            <Save size={13} />{t('admin.users.apply.tags')}
                          </button>
                        </div>
                      </div>
                    )}
                    {panel === 'sig' && (
                      <div className="commenter-detail">
                        <div className="commenter-sig">
                          <label>
                            {t('admin.users.sig.label', { mod: row.signatureUpdatedBy ? t('admin.users.sig.mod', { by: row.signatureUpdatedBy }) : '' })}
                            <textarea
                              rows={2}
                              value={sigDrafts[row.userId] ?? row.signature}
                              placeholder={t('admin.users.sig.ph')}
                              onChange={(e) => setSigDrafts((m) => ({ ...m, [row.userId]: e.target.value }))}
                            />
                          </label>
                          {((sigDrafts[row.userId] ?? row.signature) || '').trim() && (
                            <div className="commenter-sig-preview">
                              <span>{t('admin.users.preview')}</span>
                              <div className="comment-signature markdown-body compact"
                                dangerouslySetInnerHTML={{ __html: renderMarkdown(sigDrafts[row.userId] ?? row.signature, 2) }} />
                            </div>
                          )}
                          <div className="commenter-actions">
                            <button className="primary-button small" disabled={busyId === row.userId} onClick={() => void setSig(row)}>
                              <Save size={13} />{t('admin.users.sig.save')}
                            </button>
                            {(sigDrafts[row.userId] ?? row.signature) && (
                              <button className="ghost-button small" disabled={busyId === row.userId} onClick={() => { setSigDrafts((m) => ({ ...m, [row.userId]: '' })); void setSig(row, true) }}>
                                <Eraser size={13} />{t('admin.users.sig.clear')}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                    {panel === 'warn' && (
                      <div className="commenter-detail">
                        <div className="commenter-warn">
                          <label>
                            {t('admin.warn.label')}
                            <textarea
                              rows={2}
                              value={warnDrafts[row.userId] ?? ''}
                              placeholder={t('admin.warn.ph')}
                              onChange={(e) => setWarnDrafts((m) => ({ ...m, [row.userId]: e.target.value }))}
                            />
                          </label>
                          <button className="danger-button small" disabled={busyId === row.userId || (warnDrafts[row.userId] || '').trim().length < 2} onClick={() => void warn(row)}>
                            <MessageSquareWarning size={13} />{t('admin.warn.send')}
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      ) : (
        <div className="panel">
          <AdminCommentSearch rows={rows ?? []} embedded />
        </div>
      )}
    </div>
  )
}

// =================================================================
// 管理员评论搜索：范围（自己 / 所有人 / 指定人）+ 正文关键词
// =================================================================
function AdminCommentSearch({ rows, embedded = false }: { rows: CommenterRow[]; embedded?: boolean }) {
  const t = useT()
  const lang = useLang()
  const dateLocale = lang === 'zh' ? 'zh-CN' : lang === 'ru' ? 'ru-RU' : 'en-US'
  const [open, setOpen] = React.useState(embedded)
  const [scope, setScope] = React.useState<'mine' | 'all' | 'user'>('all')
  const [targetUserId, setTargetUserId] = React.useState('')
  const [keyword, setKeyword] = React.useState('')
  const [list, setList] = React.useState<Awaited<ReturnType<typeof adminCommentsFn>>>([])
  const [loading, setLoading] = React.useState(false)

  const run = React.useCallback(async () => {
    setLoading(true)
    try {
      const data = await adminCommentsFn({ data: { scope, userId: scope === 'user' ? targetUserId : undefined, keyword } })
      setList(data)
    } catch { setList([]) }
    finally { setLoading(false) }
  }, [scope, targetUserId, keyword])

  const body = (
    <div className="comment-search-body">
      <div className="admin-filter-row">
        <select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
          <option value="mine">{t('admin.cs.mine')}</option>
          <option value="all">{t('admin.cs.all')}</option>
          <option value="user">{t('admin.cs.user')}</option>
        </select>
        {scope === 'user' && (
          <select value={targetUserId} onChange={(e) => setTargetUserId(e.target.value)}>
            <option value="">{t('admin.cs.select')}</option>
            {rows.map((r) => <option key={r.userId} value={r.userId}>{t('admin.cs.user.opt', { name: r.displayName || r.email, n: r.commentCount })}</option>)}
          </select>
        )}
        <input placeholder={t('admin.cs.ph')} value={keyword} onChange={(e) => setKeyword(e.target.value)} />
        <button className="primary-button small" onClick={() => void run()}>{loading ? t('admin.busy.searching') : t('admin.cs.search')}</button>
      </div>
      {list.length === 0 ? (
        <p className="admin-empty">{loading ? t('admin.busy.loading') : t('admin.cs.empty')}</p>
      ) : (
        <ul className="admin-comments-list">
          {list.map((c) => (
            <li key={c.id} className="admin-comment-item">
              <Link to="/posts/$slug" params={{ slug: c.postSlug }} className="admin-comment-post">{c.postTitle}</Link>
              <span className="admin-comment-who">{c.userName}</span>
              <p className="admin-comment-body">{c.body}</p>
              <time>{new Date(c.createdAt).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short' })}</time>
            </li>
          ))}
        </ul>
      )}
    </div>
  )

  if (embedded) return body

  return (
    <div className="panel admin-comment-search">
      <button className="ghost-button" onClick={() => setOpen((v) => !v)}>{open ? t('admin.cs.collapse') : t('admin.cs.toggle')}</button>
      {open && body}
    </div>
  )
}
// =================================================================
// 身份标签定义管理：增 / 删 / 改（名称 / 颜色 / 特效）
// =================================================================
const TAG_EFFECTS: UserTag['effect'][] = ['solid', 'glow', 'gradient', 'outline']

function TagManager({ tagDefs, setTagDefs, onMsg, setBusyId }: {
  tagDefs: UserTag[]
  setTagDefs: React.Dispatch<React.SetStateAction<UserTag[]>>
  onMsg: (m: { kind: 'ok' | 'err'; text: string } | null) => void
  setBusyId: (id: string | null) => void
}) {
  const t = useT()
  const [name, setName] = React.useState('')
  const [color, setColor] = React.useState('#7c3aed')
  const [effect, setEffect] = React.useState<UserTag['effect']>('solid')

  const create = async () => {
    setBusyId('tag-new'); onMsg(null)
    try {
      const created = await createUserTagFn({ data: { name, color, effect } })
      setTagDefs((list) => [...list, created])
      setName('')
      onMsg({ kind: 'ok', text: t('admin.tag.created', { name: created.name }) })
    } catch (e) { onMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.create.fail') }) }
    finally { setBusyId(null) }
  }

  const update = async (id: number, patch: { name?: string; color?: string; effect?: UserTag['effect'] }) => {
    setBusyId(`tag-${id}`); onMsg(null)
    try {
      const updated = await updateUserTagFn({ data: { id, ...patch } })
      setTagDefs((list) => list.map((x) => x.id === id ? updated : x))
      onMsg({ kind: 'ok', text: t('admin.tag.updated') })
    } catch (e) { onMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.update.fail') }) }
    finally { setBusyId(null) }
  }

  const remove = async (tag: UserTag) => {
    if (!window.confirm(t('admin.tag.confirm', { name: tag.name }))) return
    setBusyId(`tag-${tag.id}`); onMsg(null)
    try {
      await deleteUserTagFn({ data: { id: tag.id } })
      setTagDefs((list) => list.filter((x) => x.id !== tag.id))
      onMsg({ kind: 'ok', text: t('admin.tag.deleted') })
    } catch (e) { onMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.delete.fail') }) }
    finally { setBusyId(null) }
  }

  return (
    <div className="tag-manager">
      <div className="tag-manager-create">
        <input placeholder={t('admin.tag.ph')} value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} title={t('admin.tag.color')} />
        <select value={effect} onChange={(e) => setEffect(e.target.value as UserTag['effect'])}>
          {TAG_EFFECTS.map((eff) => <option key={eff} value={eff}>{t(`admin.effect.${eff}`)}</option>)}
        </select>
        <span className="user-tag-list"><span className={`user-tag user-tag-${effect}`} style={{ '--tag-color': color } as React.CSSProperties}>{t('admin.tag.preview')}</span></span>
        <button className="primary-button small" disabled={!name.trim()} onClick={() => void create()}>{t('admin.cat.create')}</button>
      </div>
      <div className="tag-manager-list">
        {tagDefs.map((tag) => (
          <div key={tag.id} className="tag-manager-row">
            <UserTagList tagIds={[tag.id]} tags={tagDefs} />
            <input value={tag.name} maxLength={20} onChange={(e) => void update(tag.id, { name: e.target.value })} />
            <input type="color" value={tag.color} onChange={(e) => void update(tag.id, { color: e.target.value })} />
            <select value={tag.effect} onChange={(e) => void update(tag.id, { effect: e.target.value as UserTag['effect'] })}>
              {TAG_EFFECTS.map((eff) => <option key={eff} value={eff}>{t(`admin.effect.${eff}`)}</option>)}
            </select>
            <button className="ghost-button small danger" onClick={() => void remove(tag)}>{t('admin.act.delete')}</button>
          </div>
        ))}
        {tagDefs.length === 0 && <p className="admin-empty">{t('admin.tag.empty')}</p>}
      </div>
    </div>
  )
}

// =================================================================
// 反馈处理：列表 + 附件下载 + 状态流转
// =================================================================
type FeedbackRow = Awaited<ReturnType<typeof listFeedbackFn>>[number]

export function FeedbackManager() {
  const t = useT()
  const lang = useLang()
  const dateLocale = lang === 'zh' ? 'zh-CN' : lang === 'ru' ? 'ru-RU' : 'en-US'
  const statusLabel = (s: string) => t(`admin.fb.status.${s}`)
  const [rows, setRows] = React.useState<FeedbackRow[] | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [filter, setFilter] = React.useState<'all' | 'open' | 'resolved' | 'dismissed'>('open')
  const [busyId, setBusyId] = React.useState<number | null>(null)
  const [msg, setMsg] = React.useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const load = React.useCallback(async () => {
    setLoading(true); setError('')
    try { setRows(await listFeedbackFn()) }
    catch (e) { setError(e instanceof Error ? e.message : t('admin.load.fail')) }
    finally { setLoading(false) }
  }, [t])
  React.useEffect(() => { void load() }, [load])

  const setStatus = async (row: FeedbackRow, status: 'resolved' | 'dismissed' | 'open') => {
    setBusyId(row.id); setMsg(null)
    try {
      await feedbackStatusFn({ data: { id: row.id, status } })
      setRows((list) => list?.map((x) => x.id === row.id
        ? { ...x, status, resolvedAt: status === 'resolved' ? new Date().toISOString() : x.resolvedAt }
        : x) ?? null)
      setMsg({ kind: 'ok', text: t('admin.fb.marked', { id: row.id, status: statusLabel(status) }) })
    } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : t('admin.op.fail') }) }
    finally { setBusyId(null) }
  }

  const filtered = React.useMemo(() => {
    if (!rows) return []
    return filter === 'all' ? rows : rows.filter((r) => r.status === filter)
  }, [rows, filter])

  return (
    <div className="admin-dashboard">
      <div className="admin-header">
        <div><h1>{t('admin.fb.title')}</h1><p>{t('admin.fb.sub')}</p></div>
        <div className="admin-filter-tabs">
          {(['open', 'resolved', 'dismissed', 'all'] as const).map((s) => (
            <button key={s} className={filter === s ? 'on' : ''} onClick={() => setFilter(s)}>
              {s === 'all' ? t('admin.fb.all') : statusLabel(s)}
              {s !== 'all' && rows && <em>{rows.filter((r) => r.status === s).length}</em>}
            </button>
          ))}
        </div>
      </div>
      {msg && <div className={`banner ${msg.kind === 'ok' ? 'ok' : 'error'}`}>{msg.text}</div>}
      {error && <div className="banner error">{error}</div>}
      <div className="panel">
        {loading ? <div className="skeleton-list" /> : filtered.length === 0 ? (
          <p className="admin-empty">{filter === 'open' ? t('admin.fb.empty.open') : t('admin.fb.empty')}</p>
        ) : (
          <ul className="feedback-list">
            {filtered.map((row) => (
              <li key={row.id} className={`feedback-card status-${row.status}`}>
                <div className="feedback-head">
                  <strong>#{row.id} {row.subject}</strong>
                  <span className={`feedback-status ${row.status}`}>{statusLabel(row.status) || row.status}</span>
                  <time>{new Date(row.createdAt).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short' })}</time>
                </div>
                <div className="feedback-from">{t('admin.fb.from')}{row.email}</div>
                <div className="feedback-body markdown-body compact" dangerouslySetInnerHTML={{ __html: renderMarkdown(row.body, 2) }} />
                {row.attachments.length > 0 && (
                  <ul className="feedback-attachments">
                    {row.attachments.map((a) => (
                      <li key={a.id}>
                        <FileDown size={13} />
                        <a href={feedbackFileUrl(a.id)} target="_blank" rel="noreferrer">{a.filename}</a>
                        <em>{formatBytes(a.sizeBytes)}</em>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="feedback-actions">
                  {row.status !== 'resolved' && (
                    <button className="primary-button small" disabled={busyId === row.id} onClick={() => void setStatus(row, 'resolved')}>{t('admin.fb.resolve')}</button>
                  )}
                  {row.status !== 'dismissed' && (
                    <button className="ghost-button small" disabled={busyId === row.id} onClick={() => void setStatus(row, 'dismissed')}>{t('admin.fb.dismiss')}</button>
                  )}
                  {row.status !== 'open' && (
                    <button className="ghost-button small" disabled={busyId === row.id} onClick={() => void setStatus(row, 'open')}>{t('admin.fb.reopen')}</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

// =================================================================
// 兼容导出：原 shadcn Card* 组件（避免历史引用）
// =================================================================
function Card({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="card" className={cn('bg-panel border border-[color:var(--line)] rounded-xl p-6', className)} {...props} />
}
export { Card }
