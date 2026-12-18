import { createFileRoute, Link, notFound } from '@tanstack/react-router'
import { CalendarDays, Check, Clock3, Download, Globe, Hash, History, ListTodo, Printer, Share2, UserRound } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArticleBreadcrumb, ArticleConnections, ArticleSeriesBanner, InternalLinkPreview, PostOutdatedNotice, PostPager, ReaderTools } from '@/components/article-enhance'
import { ArticleImageLightbox, useArticleImageLightbox } from '@/components/article-lightbox'
import { ArticleOutline } from '@/components/article-outline'
import { useCodeBlockTools } from '@/components/code-block-tools'
import { useTableTools } from '@/components/table-tools'
import { CommentSection } from '@/components/comment-section'
import { ScrollOrb } from '@/components/scroll-orb'
import { AttachmentPanel, publicServerFns } from '@/components/public-fns'
import { getPostSiblings, seriesSlug, DEFAULT_SITE_TITLE, DEFAULT_POST_AUTHOR, type PostData } from '@/lib/utils'
import { renderMarkdown } from '@/lib/markdown'
import { ensureMathForSource } from '@/lib/markdown-math'
import { isBookmarked, recordRead, subscribeLocalReading, toggleBookmark } from '@/lib/local-reading'
import { useMermaidLazy } from '@/lib/use-mermaid'
import { canonicalFor, langFor } from '@/lib/seo'
import { saveBlob } from '@/lib/export-doc'
import { tFor, useT, useCatName } from '@/lib/i18n'

export const Route = createFileRoute('/posts/$slug')({
  // ?preview=1：管理员后台"预览"入口。绕开发布缓存直接读 DB 最新保存版本
  // （草稿与已发布文章的改稿都即时可见）；非管理员/未保存的 slug 仍 404。
  validateSearch: (search: Record<string, unknown>) => ({
    preview: search.preview === '1' || search.preview === true ? true : undefined,
  }),
  loader: async ({ params, location }) => {
    const slug = params.slug
    const isPreview = (location.search as { preview?: boolean }).preview === true
    // 文章列表与下面的 DB 读取并行（siblings 依赖列表，先把 Promise 挂出去）
    const listPromise = publicServerFns.publishedPostsFn().catch(() => null)
    // 彩蛋开关并行拉取（失败默认关闭，不阻断正文加载）
    const eggPromise = publicServerFns.postEggMetaFn({ data: { slug } }).catch(() => ({ enabled: false }))
    // 互链关系只读搜索索引（KV/静态），不额外查 Neon；失败时整块隐藏。
    // 预览态不展示（草稿尚未进入已发布索引，避免给出过期关系）。
    const connectionsPromise = isPreview
      ? Promise.resolve(null)
      : publicServerFns.postConnectionsFn({ data: { slug } }).catch(() => null)

    // 预览模式：管理员实时版本优先（内部 requireAdmin，非管理员返回 null）
    let post = null as Awaited<ReturnType<typeof publicServerFns.getPublishedPostFn>>
    if (isPreview) {
      post = await publicServerFns.adminPostPreviewFn({ data: { slug } }).catch(() => null)
    }
    // 普通访问（或预览兜底失败）：已发布缓存版本
    if (!post) {
      post = await publicServerFns.getPublishedPostFn({ data: { slug } })
    }
    const all = await listPromise
    const egg = await eggPromise
    const connections = await connectionsPromise

    if (post) {
      // 客户端软导航（非首屏）时先按需加载 KaTeX，避免正文以 TeX 占位符形式先出现。
      // 服务端执行时该函数直接返回，不影响 SSR。
      await ensureMathForSource(post.content || '')
      // 无翻译组的文章 siblings 就是自身；有翻译组且列表可用时才算同组兄弟
      const siblings = post.translationKey && all
        ? getPostSiblings(all, post.slug)
        : [post]
      return { post, siblings, egg, connections }
    }
    // 非预览模式下 published 查不到时，再给草稿兜底（兼容历史无参预览链接）；
    // adminPostPreviewFn 内部 requireAdmin，非管理员/无效 slug 仍 404
    if (!isPreview) {
      const draft = await publicServerFns.adminPostPreviewFn({ data: { slug } }).catch(() => null)
      if (draft) return { post: draft, siblings: [], egg, connections: null }
    }
    throw notFound()
  },
  component: RouteComponent,
  head: ({ loaderData, matches }) => {
    if (!loaderData) return {}
    const { post } = loaderData
    const lang = langFor(matches)
    // 规范 URL：跨账号代理下不能取 request.url（workers.dev 不可达）
    const canonical = canonicalFor(matches, `/posts/${post.slug}`)
    const published = /^\d{4}-\d{2}-\d{2}$/.test(post.date) ? `${post.date}T00:00:00Z` : undefined
    // 结构化数据：BlogPosting（作者/发布方用站点品牌 handle，真实标识不虚构）
    const brand = DEFAULT_SITE_TITLE.split(' · ')[0] || DEFAULT_SITE_TITLE
    const articleLd = {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: post.title,
      description: post.summary,
      ...(published
        ? {
            datePublished: published,
            dateModified: post.updatedAt || published,
          }
        : {}),
      ...(post.categories.length ? { keywords: post.categories.join(', ') } : {}),
      ...(canonical
        ? { url: canonical, mainEntityOfPage: canonical }
        : {}),
      author: { '@type': 'Person', name: brand },
      publisher: { '@type': 'Organization', name: brand },
    }
    return {
      meta: [
        { title: tFor(lang, 'meta.post.title', { title: post.title }) },
        { name: 'description', content: post.summary },
        { property: 'og:type', content: 'article' },
        { property: 'og:title', content: post.title },
        { property: 'og:description', content: post.summary },
        { property: 'og:url', content: canonical },
        { name: 'twitter:title', content: post.title },
        { name: 'twitter:description', content: post.summary },
        ...(published
          ? [
              { property: 'article:published_time', content: published },
            ]
          : []),
      ],
      links: canonical ? [{ rel: 'canonical', href: canonical }] : [],
      scripts: [{ type: 'application/ld+json', children: JSON.stringify(articleLd) }],
    }
  },
})

/** 复制文本：优先 Clipboard API（需安全上下文），降级到 execCommand */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* 剪贴板权限被拒或 webview 不支持，走兜底 */
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

function RouteComponent() {
  const t = useT()
  const catName = useCatName()
  const { post, siblings, egg, connections } = Route.useLoaderData()
  const [copied, setCopied] = useState(false)
  const [fontSize, setFontSize] = useState(16)
  const [focus, setFocus] = useState(false)
  const [prefsReady, setPrefsReady] = useState(false)
  const [bookmarked, setBookmarked] = useState(false)
  const articleRef = useRef<HTMLDivElement>(null)
  // 彩蛋下载菜单（hooks 必须置顶，不能放在条件分支内）
  const eggFrameRef = useRef<HTMLIFrameElement>(null)
  const [eggMenuOpen, setEggMenuOpen] = useState(false)
  // 正文 HTML（客户端渲染，见下方 useEffect）。声明提前，以便作为 deps
  // 传给 useMermaidLazy：正文延迟渲染后需重扫 mermaid 节点，否则图表不渲染。
  const [articleHtml, setArticleHtml] = useState('')
  useMermaidLazy(articleRef, [articleHtml])
  useCodeBlockTools(articleRef, post.slug)
  useTableTools(articleRef, post.slug)
  const lightbox = useArticleImageLightbox(articleRef)
  // 正文改为客户端渲染：免费层 Worker 单请求 CPU 仅 10ms，而 renderMarkdown
  // 整篇正文（含 KaTeX）动辄 100–250ms，放在 SSR 里会触发 1102 超限并被杀，
  // 且缓存永远建不起来（首次渲染即超时）。SSR 只输出外壳（CPU <5ms），
  // 正文在水合后渲染；大纲不再服务端预提取，改由 ArticleOutline 的
  // MutationObserver 在正文挂载后自愈提取。
  useEffect(() => {
    let cancelled = false
    void (async () => {
      // 有公式时先等 KaTeX chunk 加载完再渲染，否则公式会停在 .katex-pending
      // 占位（该占位无自动替换机制）；无公式时 ensureMathForSource 立即返回。
      await ensureMathForSource(post.content)
      if (cancelled) return
      setArticleHtml(renderMarkdown(post.content, 0, { codeTools: true }))
    })()
    return () => { cancelled = true }
  }, [post.content])
  // 待办数量：Obsidian callout `> [!todo]` 与常见 `TODO:` 行都算，只作提示不阻断阅读
  const postSeries = useMemo(() => {
    const slug = seriesSlug(post.series)
    if (!slug || !post.series) return null
    return {
      name: post.series,
      slug,
      position: connections?.series?.position ?? 0,
      total: connections?.series?.total ?? 0,
    }
  }, [post.series, connections])

  const todoCount = useMemo(() => {
    const callouts = (post.content.match(/>\s*\[!todo\][+-]?/gi) || []).length
    const lines = (post.content.match(/^\s*(?:[-*]\s*)?TODO[:：]/gim) || []).length
    return callouts + lines
  }, [post.content])

  // 阅读偏好：首次挂载后读取 localStorage，避免 SSR/水合首帧不一致；
  // prefsReady 之前不写回，否则默认值会覆盖用户已保存的字号。
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem('sg-prose-size'))
      if (Number.isFinite(saved) && saved >= 14 && saved <= 22) setFontSize(saved)
      setFocus(localStorage.getItem('sg-focus-mode') === '1')
    } catch { /* 隐私模式/禁用存储：保持默认 */ }
    setPrefsReady(true)
  }, [])

  useEffect(() => {
    if (!prefsReady) return
    document.documentElement.style.setProperty('--prose-size', `${fontSize}px`)
    try { localStorage.setItem('sg-prose-size', String(fontSize)) } catch { /* ignore */ }
  }, [fontSize, prefsReady])

  useEffect(() => {
    if (!prefsReady) return
    if (focus) document.documentElement.dataset.focus = 'on'
    else delete document.documentElement.dataset.focus
    try { localStorage.setItem('sg-focus-mode', focus ? '1' : '0') } catch { /* ignore */ }
  }, [focus, prefsReady])

  // 离开文章页时移除专注模式，避免污染首页/后台
  useEffect(() => () => { delete document.documentElement.dataset.focus }, [])

  // 本地阅读书架：进入文章记一条历史；收藏状态跟随同标签页/跨标签页变更
  useEffect(() => {
    const entry = { slug: post.slug, title: post.title, summary: post.summary, categories: post.categories, date: post.date }
    // 预览草稿不进“最近阅读”，避免管理员书架被未发布稿占满
    if (post.status === 'published') recordRead(entry)
    setBookmarked(isBookmarked(post.slug))
    return subscribeLocalReading(() => setBookmarked(isBookmarked(post.slug)))
  }, [post.slug, post.title, post.summary, post.categories, post.date, post.status])

  const changeFontSize = (delta: number) => {
    setFontSize((value) => Math.min(22, Math.max(14, value + delta)))
  }

  const handleCorrect = () => {
    window.dispatchEvent(new CustomEvent('sg-comment-prefill', {
      detail: t('post.correct.prefill', { title: post.title }),
    }))
  }

  const handleBookmark = () => {
    const next = toggleBookmark({
      slug: post.slug,
      title: post.title,
      summary: post.summary,
      categories: post.categories,
      date: post.date,
    })
    setBookmarked(next)
  }

  // 彩蛋文章：整页接管，隐藏站点默认 chrome（侧边栏/目录/返回等）
  const isEggTakeover = egg.enabled
  useEffect(() => {
    if (!isEggTakeover) return
    document.body.classList.add('egg-takeover')
    return () => document.body.classList.remove('egg-takeover')
  }, [isEggTakeover])

  // 读取主站当前字体/主题偏好并随 iframe 传入；监听变化（用户可在彩蛋接管
  // 状态下打开用户面板切换字体、或用顶部按钮切主题，iframe 即时重载）。
  // undefined = 尚未在客户端完成读取（SSR 安全），此时先不渲染 iframe，
  // 避免先无参加载一次、水合后再带参重载。主题仅 Markdown 模式彩蛋消费。
  const [eggPrefs, setEggPrefs] = useState<{ font: string | null; theme: string | null } | undefined>(undefined)
  useEffect(() => {
    const read = () => ({
      font: document.documentElement.getAttribute('data-font'),
      theme: document.documentElement.getAttribute('data-theme'),
    })
    setEggPrefs(read())
    const mo = new MutationObserver(() => setEggPrefs(read()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-font', 'data-theme'] })
    return () => mo.disconnect()
  }, [])

  // 彩蛋接管时预热 Markdown 模式所需的两份指纹 CSS：/egg/:slug 的 iframe 随即
  // 以 <link> 加载相同 URL（/assets/ 一年 immutable 缓存，直接命中）。
  // 动态 import 同时把这两个资产保留在客户端构建图中——仅服务端 ?url 引用时
  // Vite 只发布到 dist/server/assets，公开 /assets/ 会 404。
  useEffect(() => {
    if (!isEggTakeover) return
    void Promise.all([
      import('../styles.css?url'),
      import('katex/dist/katex.min.css?url'),
    ]).catch(() => undefined)
  }, [isEggTakeover])

  // 分享：优先系统分享面板（iOS Safari / Android Chrome）；
  // 微信/QQ 等内置浏览器不支持 navigator.share 时降级为复制链接，
  // 避免 `navigator.share?.()` 在不支持的环境下静默无响应。
  const handleShare = async () => {
    const url = location.href
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: post.title, url })
        return
      } catch (e) {
        // 用户取消分享（AbortError）属正常操作，不提示也不降级
        if (e instanceof DOMException && e.name === 'AbortError') return
      }
    }
    const ok = await copyText(url)
    if (ok) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } else {
      // 极端兜底：弹窗让用户手动复制
      window.prompt(t('post.share.prompt'), url)
    }
  }

  if (isEggTakeover) {
    // 字体/主题偏好未读取完成（SSR/首帧）时先占位，读完再一次性加载带参彩蛋
    const eggSrc = eggPrefs === undefined
      ? null
      : (() => {
          const params = new URLSearchParams()
          if (eggPrefs.font) params.set('font', eggPrefs.font)
          if (eggPrefs.theme === 'light' || eggPrefs.theme === 'dark') params.set('theme', eggPrefs.theme)
          const qs = params.toString()
          return `/egg/${encodeURIComponent(post.slug)}${qs ? `?${qs}` : ''}`
        })()
    const handleEggPrint = () => {
      // sandbox 阻止 iframe 内脚本调用 print，改在新窗口打开后由用户手动打印。
      // 把当前字体/主题带过去：打印窗口的起始配色与用户此刻所见一致（窗口内还可在浅色/深色间切换）
      const params = new URLSearchParams()
      const curTheme = eggPrefs?.theme
      if (eggPrefs?.font) params.set('font', eggPrefs.font)
      if (curTheme === 'light' || curTheme === 'dark') params.set('theme', curTheme)
      const qs = params.toString()
      const win = window.open(`/egg/${encodeURIComponent(post.slug)}${qs ? `?${qs}` : ''}`, '_blank')
      if (win) {
        win.addEventListener('load', () => {
          setTimeout(() => win.print(), 100)
        })
      }
    }
    const handleEggHtml = async () => {
      try {
        const res = await fetch(`/egg/${encodeURIComponent(post.slug)}`)
        if (!res.ok) return
        const blob = await res.blob()
        saveBlob(blob, `${post.slug}.html`)
      } catch (e) {
        console.error('egg download failed', e)
      }
    }
    return (
      <div className="egg-post-view">
        {eggSrc && (
          <iframe
            ref={eggFrameRef}
            className="egg-post-frame"
            src={eggSrc}
            title={post.title}
            sandbox="allow-scripts allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads"
          />
        )}
        <button
          type="button"
          className="egg-download-fab no-print"
          title={t('post.download.title')}
          onClick={() => setEggMenuOpen(v => !v)}
        >
          <Download size={17} />
        </button>
        {eggMenuOpen && (
          <div className="egg-download-menu no-print">
            <button type="button" onClick={handleEggPrint}><Printer size={14} />{t('egg.dl.pdf')}</button>
            <button type="button" onClick={handleEggHtml}><Globe size={14} />{t('egg.dl.html')}</button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="page-view">
      <div className="tabs-row"><div className="editor-tab active"><span className="md-icon">M↓</span>{post.slug}.md<span className="tab-dot" /></div></div>
      <div className="article-scroll">
        <div className="article-shell">
          <article className="article-page">
          <ArticleBreadcrumb
            category={post.categories[0]}
            series={postSeries ? { name: postSeries.name, slug: postSeries.slug } : undefined}
            title={post.title}
          />
          <ArticleSeriesBanner
            series={postSeries}
            parts={connections?.seriesParts}
            currentSlug={post.slug}
          />
          <header className="article-header">
            <div className="article-kicker">// FIELD_NOTE_{post.date.replaceAll('-', '')}</div>
            <h1>{post.title}</h1>
            <p>{post.summary}</p>
            <div className="article-meta">
              <span title={t('post.meta.author')}><UserRound size={14} />{post.author || DEFAULT_POST_AUTHOR}</span>
              <span title={t('post.meta.date')}><CalendarDays size={14} />{post.date}</span>
              <span title={t('post.meta.reading')}><Clock3 size={14} />{t('post.reading', { n: post.readingTime })}</span>
              <span title={t('post.meta.categories')}><Hash size={14} />{post.categories.map((c: string) => catName(c)).join(' · ')}</span>
              {post.updatedAt && (
                <span title={t('post.meta.updated')}>
                  <History size={14} />{t('post.meta.updated')} {post.updatedAt.slice(0, 10)}
                </span>
              )}
              {todoCount > 0 && (
                <span className="post-todo-meta" title={t('post.todo.hint')}>
                  <ListTodo size={14} />{t('post.todo', { n: todoCount })}
                </span>
              )}
              {post.downloadable && (
                <Link to="/export/$slug" params={{ slug: post.slug }} className="post-download-btn" title={t('post.download.title')}>
                  <Download size={14} />{t('post.download')}
                </Link>
              )}
              <button onClick={() => void handleShare()} className={copied ? 'share-copied' : ''} title={t('post.share.title')}>
                {copied ? <><Check size={14} />{t('post.share.copied')}</> : <><Share2 size={14} />{t('post.share')}</>}
              </button>
            </div>
            <ReaderTools
              fontSize={fontSize}
              onFontSize={changeFontSize}
              focus={focus}
              onToggleFocus={() => setFocus((value) => !value)}
              onCorrect={handleCorrect}
              bookmarked={bookmarked}
              onToggleBookmark={handleBookmark}
            />
            {siblings.length > 1 && (
              <div className="post-lang-bar">
                <span className="post-lang-label">{t('post.lang')}</span>
                <div className="post-lang-seg">
                  {siblings.map((s: PostData) => s.slug === post.slug
                    ? <span key={s.slug} className="post-lang-btn on" aria-current="true">{t(`lang.${s.language}`)}</span>
                    : <Link key={s.slug} className="post-lang-btn" to="/posts/$slug" params={{ slug: s.slug }}>{t(`lang.${s.language}`)}</Link>)}
                </div>
              </div>
            )}
          </header>
          <PostOutdatedNotice date={post.date} updatedAt={post.updatedAt} />
          <div className="article-rule" />
          <ArticleConnections connections={connections} />
          <div
            ref={articleRef}
            className="markdown-body post-body"
            dangerouslySetInnerHTML={{ __html: articleHtml }}
          />
          <InternalLinkPreview containerRef={articleRef} links={connections?.outgoing ?? null} />
          <PostPager prev={connections?.prev ?? null} next={connections?.next ?? null} />
          <AttachmentPanel postSlug={post.slug} />
          <CommentSection postSlug={post.slug} />
          </article>
          <ArticleOutline containerRef={articleRef} docId={post.slug} initialHeadings={[]} />
          <ScrollOrb targetRef={articleRef} />
          <ArticleImageLightbox image={lightbox.image} onClose={lightbox.close} />
        </div>
      </div>
    </div>
  )
}
