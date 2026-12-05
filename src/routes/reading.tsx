import { createFileRoute, Link } from '@tanstack/react-router'
import { Bookmark, Clock3, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useCatName, useLang, useT } from '@/lib/i18n'
import { pageHead } from '@/lib/seo'
import { ToolLinks } from '@/components/tool-links'
import {
  clearHistory,
  listBookmarks,
  listHistory,
  listReadingProgress,
  removeBookmark,
  setReadingProgress,
  subscribeLocalReading,
  type LocalReadingEntry,
} from '@/lib/local-reading'

export const Route = createFileRoute('/reading')({
  component: RouteComponent,
  head: ({ matches }) => pageHead(matches, '/reading', 'meta.reading.title', 'meta.reading.desc'),
})

function RouteComponent() {
  const t = useT()
  const lang = useLang()
  const catName = useCatName()
  const dateLocale = lang === 'zh' ? 'zh-CN' : lang === 'ru' ? 'ru-RU' : 'en-US'
  const [bookmarks, setBookmarks] = useState<LocalReadingEntry[]>([])
  const [history, setHistory] = useState<LocalReadingEntry[]>([])
  const [progress, setProgress] = useState<Record<string, number>>({})
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const sync = () => {
      setBookmarks(listBookmarks())
      setHistory(listHistory())
      setProgress(listReadingProgress())
      setReady(true)
    }
    sync()
    return subscribeLocalReading(sync)
  }, [])

  const stamp = (value?: number) => (value
    ? new Date(value).toLocaleDateString(dateLocale, { month: 'short', day: 'numeric' })
    : '')

  return (
    <>
      <div className="page-view">
      <div className="tabs-row">
        <div className="editor-tab active"><span className="md-icon">M↓</span>reading.md<span className="tab-dot" /></div>
      </div>
      <div className="article-scroll">
        <article className="article-page">
          <header className="article-header">
            <h1>{t('reading.title')}</h1>
            <p className="article-meta"><Clock3 size={14} />{t('reading.local.hint')}</p>
          </header>

          {!ready ? null : (
            <>
              <section className="reading-section" aria-labelledby="reading-bookmarks">
                <div className="reading-section-head">
                  <h2 id="reading-bookmarks"><Bookmark size={16} />{t('reading.bookmarks')}</h2>
                  <span className="count-badge">{bookmarks.length}</span>
                </div>
                {bookmarks.length === 0 ? (
                  <p className="reading-empty">{t('reading.empty.bookmarks')}</p>
                ) : (
                  <ul className="reading-list">
                    {bookmarks.map((entry) => (
                      <ReadingRow
                        key={entry.slug}
                        entry={entry}
                        meta={`${entry.date}${entry.categories.length ? ` · ${entry.categories.map(catName).join(' · ')}` : ''}`}
                        stamp={entry.savedAt ? `${t('reading.savedAt')} ${stamp(entry.savedAt)}` : ''}
                        removeLabel={t('reading.remove')}
                        onRemove={() => removeBookmark(entry.slug)}
                        progress={progress[entry.slug] ?? 0}
                        onProgress={(value) => setReadingProgress(entry.slug, value)}
                      />
                    ))}
                  </ul>
                )}
              </section>

              <section className="reading-section" aria-labelledby="reading-history">
                <div className="reading-section-head">
                  <h2 id="reading-history"><Clock3 size={16} />{t('reading.history')}</h2>
                  <span className="count-badge">{history.length}</span>
                  {history.length > 0 && (
                    <button type="button" className="reading-clear" onClick={clearHistory}>
                      <Trash2 size={12} />{t('reading.clear')}
                    </button>
                  )}
                </div>
                {history.length === 0 ? (
                  <p className="reading-empty">{t('reading.empty.history')}</p>
                ) : (
                  <ul className="reading-list">
                    {history.map((entry) => (
                      <ReadingRow
                        key={entry.slug}
                        entry={entry}
                        meta={`${entry.date}${entry.categories.length ? ` · ${entry.categories.map(catName).join(' · ')}` : ''}`}
                        stamp={entry.readAt ? `${t('reading.readAt')} ${stamp(entry.readAt)}` : ''}
                        progress={progress[entry.slug] ?? 0}
                        onProgress={(value) => setReadingProgress(entry.slug, value)}
                      />
                    ))}
                  </ul>
                )}
              </section>

              <p className="reading-back">
                <Link to="/">{t('reading.back')}</Link>
              </p>
            </>
          )}
        </article>
      </div>
      </div>
      <ToolLinks current="reading" />
    </>
  )
}

function ReadingRow({
  entry,
  meta,
  stamp,
  removeLabel,
  onRemove,
  progress,
  onProgress,
}: {
  entry: LocalReadingEntry
  meta: string
  stamp: string
  removeLabel?: string
  onRemove?: () => void
  progress: number
  onProgress: (value: number) => void
}) {
  const t = useT()
  return (
    <li className="reading-item">
      <div className="reading-entry">
        <Link to="/posts/$slug" params={{ slug: entry.slug }} className="reading-link">
          <span className="reading-title">{entry.title}</span>
          <span className="reading-meta">{meta}{stamp ? ` · ${stamp}` : ''}</span>
        </Link>
        <label className="reading-progress">
          <span className="reading-progress-label">{t('reading.progress')}</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={progress}
            onChange={(event) => onProgress(Number(event.target.value))}
            aria-label={t('reading.progress.aria', { title: entry.title })}
          />
          <b>{progress}%</b>
        </label>
      </div>
      {onRemove && (
        <button type="button" className="reading-remove" onClick={onRemove} title={removeLabel} aria-label={removeLabel}>
          <Trash2 size={13} />
        </button>
      )}
    </li>
  )
}
