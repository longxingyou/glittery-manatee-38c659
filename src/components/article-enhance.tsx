import { Link } from '@tanstack/react-router'
import { ArrowLeft, ArrowRight, Bookmark, BookmarkCheck, Layers, Link2, Maximize2, Minimize2, Minus, PenLine, Plus } from 'lucide-react'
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

/** 文章顶部的合集条：合集名 + 当前进度（第 X / N 篇） */
export function ArticleSeriesBanner({ series }: { series: PostSeriesInfo | null }) {
  const t = useT()
  if (!series) return null
  return (
    <div className="post-series">
      <Layers size={14} />
      <Link to="/series/$slug" params={{ slug: series.slug }} className="post-series-name">{series.name}</Link>
      {series.total > 0 && series.position > 0 && (
        <span className="post-series-count">{t('series.position', { index: series.position, total: series.total })}</span>
      )}
    </div>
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
