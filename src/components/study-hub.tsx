import * as React from 'react'
import {
  BookOpen,
  Calculator,
  Download,
  ExternalLink,
  FileText,
  Layers,
  NotebookPen,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react'

import { pullAndMergeUserState } from '@/lib/user-state-client'

type DocMeta = { slug: string; order: number; title: string; group: string }
type Tab = 'docs' | 'anki' | 'cet' | 'downloads'

type Deck = {
  id: string
  name: string
  count: number
  type: 'vocab' | 'term' | 'cet'
  apkg: string
  tsv: string
  tone: string
}

type Card = { front: string; back: string }

/** 学习资料统一走鉴权 API（ASSETS 里的文件不直接公开） */
const studyFile = (path: string, download = false) =>
  `/api/study?file=${encodeURIComponent(path.replace(/^\/+/, ''))}${download ? '&download=1' : ''}`

const DECKS: Deck[] = [
  { id: 'cet4', name: '四级词汇', count: 4544, type: 'vocab', apkg: '/study/anki/四级词汇.apkg', tsv: '/study/anki/四级_Anki导入.tsv', tone: 'tone-1' },
  { id: 'cet6', name: '六级词汇', count: 3991, type: 'vocab', apkg: '/study/anki/六级词汇.apkg', tsv: '/study/anki/六级_Anki导入.tsv', tone: 'tone-2' },
  { id: 'ru-chem', name: '俄语化学术语', count: 64, type: 'term', apkg: '/study/anki/化学术语.apkg', tsv: '/study/anki/化学俄语术语_Anki导入.tsv', tone: 'tone-3' },
  { id: 'cet4-read', name: '四级阅读示例', count: 30, type: 'cet', apkg: '/study/anki/四级阅读示例.apkg', tsv: '/study/downloads/导出/卡片_cet4_reading1.tsv', tone: 'tone-4' },
  { id: 'cet6-long', name: '六级长难句', count: 20, type: 'cet', apkg: '/study/anki/六级长难句.apkg', tsv: '/study/downloads/导出/长难句_cet6.tsv', tone: 'tone-5' },
]

function shuffle<T>(items: T[]): T[] {
  const copy = items.slice()
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j]!, copy[i]!]
  }
  return copy
}

function parseTsv(text: string, deck: Deck): Card[] {
  const rows = text
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.startsWith('#'))
    .map((line) => line.split('\t'))
  return rows
    .filter((row) => row[0]?.trim())
    .map((row) => {
      if (deck.type === 'vocab') {
        return {
          front: `<div class="study-word">${row[0]}</div><div class="study-phon">${row[1] || ''}</div>`,
          back: row[2] || '',
        }
      }
      if (deck.type === 'term') {
        return {
          front: `<div class="study-word">${row[0]}</div>`,
          back: `<div class="study-def">${row[1] || ''}</div><div class="study-def">${row[2] || ''}</div><div class="study-note">${row[3] || ''}</div>`,
        }
      }
      return { front: row[0] || '', back: row[1] || '' }
    })
}

function AnkiDeck({ deck }: { deck: Deck }) {
  const [cards, setCards] = React.useState<Card[] | null>(null)
  const [index, setIndex] = React.useState(0)
  const [revealed, setRevealed] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState('')

  const load = React.useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch(studyFile(deck.tsv), { credentials: 'same-origin', signal: AbortSignal.timeout(20_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const text = await res.text()
      const all = parseTsv(text, deck)
      setCards(shuffle(all).slice(0, 20))
      setIndex(0)
      setRevealed(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : '牌组加载失败')
    } finally {
      setLoading(false)
    }
  }, [deck])

  React.useEffect(() => {
    setCards(null)
    setError('')
  }, [deck.id])

  const current = cards?.[index]

  return (
    <div className="study-deck-panel">
      <div className="study-deck-head">
        <div>
          <strong>{deck.name}</strong>
          <span className="study-muted">共 {deck.count} 张 · 每组随机 20 张</span>
        </div>
        <div className="study-deck-actions">
          <a className="primary-button small" href={studyFile(deck.apkg, true)}><Download size={14} />导入 Anki</a>
          <a className="ghost-button small" href={studyFile(deck.tsv, true)}><FileText size={14} />TSV</a>
        </div>
      </div>

      {!cards && (
        <div className="study-review-empty">
          {error ? <p className="banner error">{error}</p> : <p>点“开始复习”，从当前牌组随机抽 20 张。</p>}
          <button type="button" className="primary-button" disabled={loading} onClick={() => void load()}>
            {loading ? '加载中…' : '开始复习'}
          </button>
        </div>
      )}

      {current && (
        <div className="study-review">
          <div className="study-review-bar">
            <span>{index + 1} / {cards?.length ?? 20}</span>
            <div className="study-review-progress"><i style={{ width: `${((index + (revealed ? 1 : 0)) / (cards?.length ?? 1)) * 100}%` }} /></div>
            <button type="button" className="ghost-button small" onClick={() => void load()}><RefreshCw size={14} />换一组</button>
          </div>
          <div className="study-card" onClick={() => setRevealed(true)}>
            <div className="study-card-front" dangerouslySetInnerHTML={{ __html: current.front }} />
            {revealed ? (
              <>
                <hr />
                <div className="study-card-back" dangerouslySetInnerHTML={{ __html: current.back }} />
              </>
            ) : (
              <button type="button" className="ghost-button small study-flip">显示答案</button>
            )}
          </div>
          <div className="study-review-actions">
            <button
              type="button"
              className="primary-button"
              onClick={() => {
                if (!revealed) { setRevealed(true); return }
                if (index + 1 >= (cards?.length ?? 0)) { void load(); return }
                setIndex(index + 1)
                setRevealed(false)
              }}
            >
              {!revealed ? '显示答案' : index + 1 >= (cards?.length ?? 0) ? '再来一组' : '下一张'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function StudyHub() {
  const [tab, setTab] = React.useState<Tab>('docs')
  const [docs, setDocs] = React.useState<DocMeta[]>([])
  const [docSlug, setDocSlug] = React.useState('')
  const [docHtml, setDocHtml] = React.useState('')
  const [docTitle, setDocTitle] = React.useState('')
  const [docLoading, setDocLoading] = React.useState(false)
  const [docError, setDocError] = React.useState('')
  const [filter, setFilter] = React.useState('')
  const [deckId, setDeckId] = React.useState(DECKS[0]!.id)
  const [tool, setTool] = React.useState<'score' | 'errors'>('score')
  const [toolReload, setToolReload] = React.useState(0)
  const [syncState, setSyncState] = React.useState<'idle' | 'syncing' | 'done' | 'offline'>('idle')

  // CET 错题本与父页面同源，共用 localStorage。进入工具前先按账号合并：
  // 服务端较新 → 覆盖本地并重挂 iframe；本地较新 → 直接推上去。
  React.useEffect(() => {
    if (tab !== 'cet' || tool !== 'errors') return
    let alive = true
    setSyncState('syncing')
    void pullAndMergeUserState(['mistakes.v1']).then((res) => {
      if (!alive) return
      setSyncState(res.ok ? 'done' : 'offline')
      if (res.applied.includes('mistakes.v1')) setToolReload((n) => n + 1)
    })
    return () => { alive = false }
  }, [tab, tool])

  React.useEffect(() => {
    let alive = true
    fetch('/api/study?list=1', { credentials: 'same-origin' })
      .then((r) => r.json())
      .then((data: { ok?: boolean; docs?: DocMeta[] }) => {
        if (!alive) return
        if (Array.isArray(data.docs)) {
          setDocs(data.docs)
          if (data.docs[0]) void openDoc(data.docs[0].slug)
        }
      })
      .catch(() => setDocError('文档目录加载失败'))
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const openDoc = React.useCallback(async (slug: string) => {
    setDocSlug(slug)
    setDocLoading(true)
    setDocError('')
    try {
      const res = await fetch(`/api/study?slug=${encodeURIComponent(slug)}`, { credentials: 'same-origin' })
      const data = (await res.json()) as { ok?: boolean; html?: string; title?: string; error?: string }
      if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`)
      setDocHtml(data.html || '')
      setDocTitle(data.title || slug)
    } catch (e) {
      setDocError(e instanceof Error ? e.message : '文档加载失败')
      setDocHtml('')
    } finally {
      setDocLoading(false)
    }
  }, [])

  const grouped = React.useMemo(() => {
    const q = filter.trim().toLowerCase()
    const out = new Map<string, DocMeta[]>()
    for (const doc of docs) {
      if (q && !`${doc.title} ${doc.group}`.toLowerCase().includes(q)) continue
      const list = out.get(doc.group)
      if (list) list.push(doc)
      else out.set(doc.group, [doc])
    }
    return [...out.entries()]
  }, [docs, filter])

  const deck = DECKS.find((d) => d.id === deckId) ?? DECKS[0]!

  return (
    <div className="study-hub">
      <div className="admin-header">
        <div>
          <h1><BookOpen size={20} /> 学习中心</h1>
          <p>四六级 / 俄语 / 化学 · РХТУ 资料库，含 Anki 牌组与 CET 工具。</p>
        </div>
        <a className="ghost-button small" href={studyFile('study/anki/学习牌组_全部.apkg', true)}>
          <Download size={14} />导入全部 Anki 牌组
        </a>
      </div>

      <div className="study-tabs">
        <button type="button" className={tab === 'docs' ? 'active' : ''} onClick={() => setTab('docs')}><FileText size={15} />文档</button>
        <button type="button" className={tab === 'anki' ? 'active' : ''} onClick={() => setTab('anki')}><Layers size={15} />Anki</button>
        <button type="button" className={tab === 'cet' ? 'active' : ''} onClick={() => setTab('cet')}><Calculator size={15} />CET 工具</button>
        <button type="button" className={tab === 'downloads' ? 'active' : ''} onClick={() => setTab('downloads')}><Download size={15} />下载</button>
      </div>

      {tab === 'docs' && (
        <div className="study-layout">
          <aside className="study-sidebar panel">
            <label className="study-search">
              <Search size={14} />
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="搜索标题 / 分组…" />
            </label>
            <div className="study-doc-list">
              {grouped.map(([group, list]) => (
                <div key={group} className="study-doc-group">
                  <div className="study-group-label">{group}</div>
                  {list.map((doc) => (
                    <button
                      key={doc.slug}
                      type="button"
                      className={`study-doc-item${doc.slug === docSlug ? ' active' : ''}`}
                      onClick={() => void openDoc(doc.slug)}
                    >
                      <span className="study-doc-order">{String(doc.order).padStart(2, '0')}</span>
                      <span>{doc.title}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </aside>

          <section className="study-doc panel">
            {docLoading && <div className="study-doc-loading">加载中…</div>}
            {docError && <div className="banner error">{docError}</div>}
            {!docLoading && !docError && (
              <>
                <div className="study-doc-head">
                  <h2>{docTitle}</h2>
                  {docSlug && (
                    <a className="ghost-button small" href={`/api/study?slug=${encodeURIComponent(docSlug)}&raw=1`} download>
                      <Download size={14} />Markdown
                    </a>
                  )}
                </div>
                <div className="markdown-body study-doc-body" dangerouslySetInnerHTML={{ __html: docHtml }} />
              </>
            )}
          </section>
        </div>
      )}

      {tab === 'anki' && (
        <div className="study-anki">
          <div className="study-deck-grid">
            {DECKS.map((d) => (
              <button
                key={d.id}
                type="button"
                className={`study-deck-card ${d.tone}${d.id === deckId ? ' active' : ''}`}
                onClick={() => setDeckId(d.id)}
              >
                <span>{d.name}</span>
                <b>{d.count}</b>
                <i>张卡片</i>
              </button>
            ))}
          </div>
          <div className="panel study-deck-panel-wrap">
            <AnkiDeck key={deck.id} deck={deck} />
          </div>
          <div className="panel study-note-panel">
            <strong>第一次用 Anki？</strong>
            <ol>
              <li>点上面的“导入全部 Anki 牌组”（或双击 <code>学习牌组_全部.apkg</code>）。</li>
              <li>Anki 会一次导入 5 个牌组：四级、六级、俄语化学术语、四级阅读示例、六级长难句。</li>
              <li>建议每天新卡 ≤ 30；先坚持 12 周，再调参数。</li>
            </ol>
          </div>
        </div>
      )}

      {tab === 'cet' && (
        <div className="study-cet">
          <div className="study-cet-tabs">
            <button type="button" className={tool === 'score' ? 'active' : ''} onClick={() => setTool('score')}><Calculator size={15} />计分器</button>
            <button type="button" className={tool === 'errors' ? 'active' : ''} onClick={() => setTool('errors')}><NotebookPen size={15} />错题本</button>
            <a className="ghost-button small" href={studyFile(tool === 'score' ? 'study/tools/cet-score.html' : 'study/tools/error-notebook.html')} target="_blank" rel="noreferrer">
              <ExternalLink size={14} />新窗口打开
            </a>
          </div>
          <div className="panel study-iframe-wrap">
            <iframe
              key={`${tool}-${toolReload}`}
              title={tool === 'score' ? 'CET 计分器' : '错题本'}
              src={studyFile(tool === 'score' ? 'study/tools/cet-score.html' : 'study/tools/error-notebook.html')}
              sandbox="allow-scripts allow-same-origin allow-forms"
            />
          </div>
          <p className="study-muted">
            {tool === 'errors'
              ? `错题本数据本地优先，并已按账号自动同步到其他设备。${syncState === 'syncing' ? ' 正在同步…' : syncState === 'offline' ? ' 当前离线，联网后会自动补同步。' : ''}`
              : '计分器不保存数据，刷新即重置。'}
          </p>
        </div>
      )}

      {tab === 'downloads' && (
        <div className="study-downloads panel">
          <h2><Download size={18} /> 资源下载</h2>
          <div className="study-download-grid">
            <a href={studyFile('study/anki/学习牌组_全部.apkg', true)}><Layers size={16} /><span>全部 Anki 牌组（.apkg）</span><i>3.9 MB</i></a>
            <a href={studyFile('study/anki/四级词汇.apkg', true)}><Layers size={16} /><span>四级词汇牌组</span><i>2.0 MB</i></a>
            <a href={studyFile('study/anki/六级词汇.apkg', true)}><Layers size={16} /><span>六级词汇牌组</span><i>1.8 MB</i></a>
            <a href={studyFile('study/anki/化学术语.apkg', true)}><Layers size={16} /><span>俄语化学术语牌组</span><i>64 张</i></a>
            <a href={studyFile('study/downloads/订阅源.opml', true)}><FileText size={16} /><span>RSS 订阅源（OPML）</span><i>19 个源</i></a>
            <a href={studyFile('study/downloads/导出/真题清单.csv', true)}><FileText size={16} /><span>CET 真题清单</span><i>168 套</i></a>
            <a href={studyFile('study/downloads/导出/错题本导入.json', true)}><FileText size={16} /><span>错题本导入数据</span><i>JSON</i></a>
            <a href={studyFile('study/tools/cet_export.py', true)}><FileText size={16} /><span>CET 导出脚本</span><i>Python</i></a>
          </div>
          <p className="study-muted"><Sparkles size={13} /> 所有资料仅管理员可见；Anki/TSV 文件可直接下载到本地。</p>
        </div>
      )}
    </div>
  )
}
