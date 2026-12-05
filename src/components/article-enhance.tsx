import { Link } from '@tanstack/react-router'
import { ArrowLeft, ArrowRight, Bookmark, BookmarkCheck, History, Layers, Link2, Maximize2, Minimize2, Minus, PenLine, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useCatName, useT } from '@/lib/i18n'
import type { PostConnections, PostLinkRef, PostSeriesInfo } from '@/lib/post-links'

/** 文章顶部面包屑：首页 / 合集或主分类 / 当前文章 */
export function ArticleBreadcrumb({ category, series, title }: {
  category?: string
  series?: { name: string; slug: string }
  title: string
}) {
  const t = useT()
  const catName = useCatName()
  return (
    <nav className="article-breadcrumb" aria-label={t('post.breadcrumb.aria')}>
      <Link to="/">{t('post.breadcrumb.home')}</Link>
      <span aria-hidden>/</span>
      {series ? (
        <Link to="/series/$slug" params={{ slug: series.slug }}>{series.name}</Link>
      ) : category ? (
        <Link to="/category/$category" params={{ category }}>{catName(category)}</Link>
      ) : (
        <span>{t('post.breadcrumb.posts')}</span>
      )}
      <span aria-hidden>/</span>
      <span className="current" title={title} aria-current="page">{title}</span>
    </nav>
  )
}

/** 文章顶部的合集条：合集名 + 当前进度（第 X / N 篇）+ 可点击的分段进度条 */
export function ArticleSeriesBanner({
  series,
  parts,
  currentSlug,
}: {
  series: PostSeriesInfo | null
  parts?: PostLinkRef[]
  currentSlug?: string
}) {
  const t = useT()
  if (!series) return null
  return (
    <>
      <div className="post-series">
        <Layers size={14} />
        <Link to="/series/$slug" params={{ slug: series.slug }} className="post-series-name">{series.name}</Link>
        {series.total > 0 && series.position > 0 && (
          <span className="post-series-count">{t('series.position', { index: series.position, total: series.total })}</span>
        )}
      </div>
      {parts && parts.length > 1 && (
        <ol className="post-series-progress" aria-label={t('post.series.progress')}>
          {parts.map((part, index) => {
            const current = part.slug === currentSlug
            return (
              <li key={part.slug}>
                <Link
                  to="/posts/$slug"
                  params={{ slug: part.slug }}
                  className={current ? 'on' : undefined}
                  aria-current={current ? 'page' : undefined}
                  title={`${index + 1}. ${part.title}`}
                  aria-label={t('post.series.part', { index: index + 1, title: part.title })}
                >
                  <span />
                </Link>
              </li>
            )
          })}
        </ol>
      )}
    </>
  )
}

/**
 * 长期未更新提示：以「更新日期 / 发布日期中较晚者」计算，超过 365 天才显示。
 * suppressHydrationWarning：缓存页可能比客户端时钟旧一两天，避免水合报错。
 */
export function PostOutdatedNotice({ date, updatedAt }: { date: string; updatedAt: string | null }) {
  const t = useT()
  const last = updatedAt || date
  const timestamp = new Date(last).getTime()
  if (!Number.isFinite(timestamp)) return null
  const days = Math.floor((Date.now() - timestamp) / 86_400_000)
  if (days < 365) return null
  return (
    <aside className="post-outdated" role="note" suppressHydrationWarning>
      <History size={14} />
      <span>{t('post.outdated', { date: last.slice(0, 10), days })}</span>
    </aside>
  )
}

function ConnectionChips({ items }: { items: PostLinkRef[] }) {
  const visible = items.slice(0, 8)
  return (
    <div className="post-connection-chips">
      {visible.map((item) => (
        <Link
          key={item.slug}
          to="/posts/$slug"
          params={{ slug: item.slug }}
          title={item.summary || item.title}
        >
          {item.title}
        </Link>
      ))}
      {items.length > visible.length && (
        <span className="post-connection-more">+{items.length - visible.length}</span>
      )}
    </div>
  )
}

/**
 * 文章互链块：只展示“真的写了链接”的关系，不强制作者维护知识字段。
 * 日常/工具/测试文章没有互链时整块隐藏，不占版面。
 */
export function ArticleConnections({ connections }: { connections: PostConnections | null }) {
  const t = useT()
  if (!connections) return null
  const { outgoing, backlinks, related } = connections
  if (!outgoing.length && !backlinks.length && !related.length) return null
  return (
    <section className="post-connections" aria-label={t('post.connections.title')}>
      <div className="post-connections-head">
        <Link2 size={13} />
        <span>{t('post.connections.title')}</span>
      </div>
      {outgoing.length > 0 && (
        <div className="post-connection-row">
          <span className="post-connection-label">{t('post.connections.outgoing')}</span>
          <ConnectionChips items={outgoing} />
        </div>
      )}
      {backlinks.length > 0 && (
        <div className="post-connection-row">
          <span className="post-connection-label">{t('post.connections.backlinks')}</span>
          <ConnectionChips items={backlinks} />
        </div>
      )}
      {related.length > 0 && (
        <div className="post-connection-row">
          <span className="post-connection-label">{t('post.connections.related')}</span>
          <ConnectionChips items={related} />
        </div>
      )}
    </section>
  )
}

/** 同主分类内按日期排序的上一篇 / 下一篇 */
export function PostPager({ prev, next }: { prev: PostLinkRef | null; next: PostLinkRef | null }) {
  const t = useT()
  if (!prev && !next) return null
  return (
    <nav className="post-pager" aria-label={t('post.pager.aria')}>
      {prev ? (
        <Link className="post-pager-item prev" to="/posts/$slug" params={{ slug: prev.slug }}>
          <span><ArrowLeft size={13} />{t('post.pager.prev')}</span>
          <strong title={prev.title}>{prev.title}</strong>
        </Link>
      ) : <span className="post-pager-item empty" aria-hidden />}
      {next ? (
        <Link className="post-pager-item next" to="/posts/$slug" params={{ slug: next.slug }}>
          <span>{t('post.pager.next')}<ArrowRight size={13} /></span>
          <strong title={next.title}>{next.title}</strong>
        </Link>
      ) : <span className="post-pager-item empty" aria-hidden />}
    </nav>
  )
}

type ReaderToolsProps = {
  fontSize: number
  onFontSize: (delta: number) => void
  focus: boolean
  onToggleFocus: () => void
  onCorrect: () => void
  bookmarked: boolean
  onToggleBookmark: () => void
}

/** 阅读工具条：收藏、字号、专注模式、纠错入口（不影响正文排版语言） */
export function ReaderTools({ fontSize, onFontSize, focus, onToggleFocus, onCorrect, bookmarked, onToggleBookmark }: ReaderToolsProps) {
  const t = useT()
  return (
    <div className="article-tools">
      <span className="article-tools-label">{t('post.tools.reading')}</span>
      <button
        type="button"
        aria-pressed={bookmarked}
        onClick={onToggleBookmark}
        title={bookmarked ? t('post.tools.bookmarked') : t('post.tools.bookmark.hint')}
      >
        {bookmarked ? <BookmarkCheck size={12} /> : <Bookmark size={12} />}
        {bookmarked ? t('post.tools.bookmarked') : t('post.tools.bookmark')}
      </button>
      <div className="article-tool-group" role="group" aria-label={t('post.tools.font')}>
        <button type="button" onClick={() => onFontSize(-1)} disabled={fontSize <= 14} title={t('post.tools.fontDown')} aria-label={t('post.tools.fontDown')}>
          <Minus size={12} />
        </button>
        <b aria-live="polite">{fontSize}</b>
        <button type="button" onClick={() => onFontSize(1)} disabled={fontSize >= 22} title={t('post.tools.fontUp')} aria-label={t('post.tools.fontUp')}>
          <Plus size={12} />
        </button>
      </div>
      <button type="button" aria-pressed={focus} onClick={onToggleFocus} title={focus ? t('post.tools.focus.exit') : t('post.tools.focus')}>
        {focus ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
        {focus ? t('post.tools.focus.exit') : t('post.tools.focus')}
      </button>
      <button type="button" onClick={onCorrect} title={t('post.tools.correct.hint')}>
        <PenLine size={12} />{t('post.tools.correct')}
      </button>
    </div>
  )
}

type LinkPreviewState = {
  link: PostLinkRef
  context: string
  rect: { left: number; top: number; bottom: number }
}

/**
 * 正文内链悬停预览：鼠标悬停 / 键盘聚焦 `/posts/...` 链接时，
 * 在链接旁浮出一张小卡片，显示标题、摘要、日期分类，以及该链接所在句子的上下文。
 * 只在已加载互链数据（当前语言）内生效，数据缺失时静默跳过。
 */
export function InternalLinkPreview({
  containerRef,
  links,
}: {
  containerRef: { current: HTMLElement | null }
  links: PostLinkRef[] | null
}) {
  const t = useT()
  const catName = useCatName()
  const [preview, setPreview] = useState<LinkPreviewState | null>(null)

  useEffect(() => {
    const root = containerRef.current
    if (!root || !links || links.length === 0) return
    const bySlug = new Map(links.map((link) => [link.slug, link]))
    let current: HTMLAnchorElement | null = null

    const anchorFrom = (target: EventTarget | null): HTMLAnchorElement | null => {
      if (!(target instanceof Element)) return null
      const anchor = target.closest('a[href*="/posts/"]')
      return anchor instanceof HTMLAnchorElement && root.contains(anchor) ? anchor : null
    }

    const showFor = (anchor: HTMLAnchorElement) => {
      let path = ''
      try { path = new URL(anchor.href, window.location.origin).pathname } catch { return }
      const match = path.match(/^\/posts\/([^/?#]+)/)
      if (!match?.[1]) return
      let slug = match[1]
      try { slug = decodeURIComponent(slug) } catch { /* 保留原样 */ }
      const link = bySlug.get(slug)
      if (!link) return
      const context = (anchor.closest('p, li, blockquote, td')?.textContent || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 180)
      const rect = anchor.getBoundingClientRect()
      current = anchor
      setPreview({ link, context, rect: { left: rect.left, top: rect.top, bottom: rect.bottom } })
    }

    const hide = () => { current = null; setPreview(null) }

    const onOver = (event: MouseEvent) => {
      const anchor = anchorFrom(event.target)
      if (anchor) showFor(anchor)
    }
    const onOut = (event: MouseEvent) => {
      if (current && event.relatedTarget instanceof Node && current.contains(event.relatedTarget)) return
      if (current) hide()
    }
    const onFocusIn = (event: FocusEvent) => {
      const anchor = anchorFrom(event.target)
      if (anchor) showFor(anchor)
    }

    root.addEventListener('mouseover', onOver)
    root.addEventListener('mouseout', onOut)
    root.addEventListener('focusin', onFocusIn)
    root.addEventListener('focusout', hide)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      root.removeEventListener('mouseover', onOver)
      root.removeEventListener('mouseout', onOut)
      root.removeEventListener('focusin', onFocusIn)
      root.removeEventListener('focusout', hide)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [containerRef, links])

  if (!preview) return null
  const width = Math.min(340, window.innerWidth - 24)
  const left = Math.max(12, Math.min(preview.rect.left, window.innerWidth - width - 12))
  const below = preview.rect.bottom + 10
  const placeAbove = below + 180 > window.innerHeight
  const style = placeAbove
    ? { left, width, bottom: window.innerHeight - preview.rect.top + 10 }
    : { left, width, top: below }

  return createPortal(
    <div className="link-preview" role="tooltip" style={style}>
      <div className="link-preview-title">{preview.link.title}</div>
      {preview.link.summary ? <p className="link-preview-summary">{preview.link.summary}</p> : null}
      <div className="link-preview-meta">
        <span>{preview.link.date}</span>
        {preview.link.categories.length > 0 && (
          <span>{preview.link.categories.map(catName).join(' · ')}</span>
        )}
      </div>
      {preview.context && preview.context.length > preview.link.title.length + 8 && (
        <div className="link-preview-context">
          <span>{t('post.preview.context')}</span>
          {preview.context}
        </div>
      )}
    </div>,
    document.body,
  )
}
