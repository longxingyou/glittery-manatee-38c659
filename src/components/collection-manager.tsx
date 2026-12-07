import '@/lib/i18n-messages/domains/admin'
import { ArrowDown, ArrowUp, GripVertical, Layers, Plus, Save, Search, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  adminCollectionsFn,
  deleteCollectionFn,
  saveCollectionFn,
  setCollectionPostsFn,
} from '@/components/public-fns'
import { useT } from '@/lib/i18n'

type CollectionPostRef = {
  slug: string
  title: string
  summary: string
  categories: string[]
  date: string
  status: 'draft' | 'published'
  source: 'db' | 'static'
}

type CollectionRow = {
  id: number
  slug: string
  name: string
  description: string | null
  postSlugs: string[]
  posts: CollectionPostRef[]
}

/**
 * 后台合集管理：创建/改名/删除合集，拖拽或上下移动成员，整表保存顺序。
 * 成员只存 post_slug，所以静态文章也能直接加入，不用改 frontmatter 或重新部署。
 */
export function CollectionManager() {
  const t = useT()
  const [collections, setCollections] = useState<CollectionRow[]>([])
  const [allPosts, setAllPosts] = useState<CollectionPostRef[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({ name: '', description: '' })
  const [members, setMembers] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const dragIndex = useRef<number | null>(null)

  const load = useCallback(async (selectId?: number | null) => {
    setLoading(true)
    try {
      const data = await adminCollectionsFn()
      setCollections(data.collections)
      setAllPosts(data.posts)
      const nextId = selectId === undefined
        ? (data.collections.some((item) => item.id === selectedId) ? selectedId : data.collections[0]?.id ?? null)
        : selectId
      if (nextId !== null) {
        const item = data.collections.find((entry) => entry.id === nextId)
        if (item) {
          setSelectedId(item.id)
          setCreating(false)
          setMembers(item.postSlugs)
          setForm({ name: item.name, description: item.description || '' })
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t('admin.load.fail'))
    } finally {
      setLoading(false)
    }
    // selectedId 只用于保留当前选择，不作为重载触发条件
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t])

  useEffect(() => { void load() }, [load])

  const bySlug = useMemo(() => new Map(allPosts.map((post) => [post.slug, post])), [allPosts])
  const selected = collections.find((item) => item.id === selectedId) || null

  const available = useMemo(() => {
    const term = query.trim().toLowerCase()
    const inMembers = new Set(members)
    return allPosts
      .filter((post) => !inMembers.has(post.slug))
      .filter((post) => {
        if (!term) return true
        return post.title.toLowerCase().includes(term)
          || post.slug.toLowerCase().includes(term)
          || post.categories.some((category) => category.toLowerCase().includes(term))
      })
      .slice(0, 12)
  }, [allPosts, members, query])

  const select = (item: CollectionRow) => {
    setError('')
    setNotice('')
    setCreating(false)
    setSelectedId(item.id)
    setMembers(item.postSlugs)
    setForm({ name: item.name, description: item.description || '' })
    setQuery('')
  }

  const startCreate = () => {
    setError('')
    setNotice('')
    setCreating(true)
    setSelectedId(null)
    setForm({ name: '', description: '' })
    setMembers([])
    setQuery('')
  }

  const saveMeta = async () => {
    if (!form.name.trim()) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const saved = await saveCollectionFn({
        data: {
          id: creating ? null : selectedId,
          name: form.name.trim(),
          description: form.description.trim() || null,
        },
      })
      if (creating && members.length > 0) {
        await setCollectionPostsFn({ data: { id: saved.id, slugs: members } })
      }
      setNotice(t('admin.col.saved'))
      await load(saved.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : t('admin.save.fail'))
    } finally {
      setBusy(false)
    }
  }

  const saveMembers = async () => {
    if (!selectedId) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await setCollectionPostsFn({ data: { id: selectedId, slugs: members } })
      setNotice(t('admin.col.saved'))
      await load(selectedId)
    } catch (e) {
      setError(e instanceof Error ? e.message : t('admin.save.fail'))
    } finally {
      setBusy(false)
    }
  }

  const removeCollection = async () => {
    if (!selected) return
    if (!confirm(t('admin.col.delete.confirm', { name: selected.name }))) return
    setBusy(true)
    try {
      await deleteCollectionFn({ data: { id: selected.id } })
      setSelectedId(null)
      await load(null)
    } catch (e) {
      alert(e instanceof Error ? e.message : t('admin.delete.fail'))
    } finally {
      setBusy(false)
    }
  }

  const addMember = (slug: string) => {
    setMembers((list) => (list.includes(slug) ? list : [...list, slug]))
    setNotice('')
  }

  const removeMember = (slug: string) => {
    setMembers((list) => list.filter((item) => item !== slug))
    setNotice('')
  }

  const moveMember = (index: number, delta: number) => {
    setMembers((list) => {
      const target = index + delta
      if (target < 0 || target >= list.length) return list
      const next = [...list]
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item)
      return next
    })
    setNotice('')
  }

  const dropAt = (target: number) => {
    const from = dragIndex.current
    dragIndex.current = null
    if (from === null || from === target) return
    setMembers((list) => {
      const next = [...list]
      const [item] = next.splice(from, 1)
      next.splice(target, 0, item)
      return next
    })
    setNotice('')
  }

  const canEdit = creating || !!selected

  return (
    <div className="admin-dashboard">
      <div className="admin-header">
        <div>
          <h1>{t('admin.col.title')}</h1>
          <p>{t('admin.col.sub')}</p>
        </div>
        <button className="primary-button" onClick={startCreate}>
          <Plus size={14} />{t('admin.col.new')}
        </button>
      </div>

      <div className="collection-layout">
        <aside className="panel collection-list-panel">
          <h3 className="panel-title">{t('admin.col.all', { n: collections.length })}</h3>
          {loading ? <div className="skeleton-list" /> : collections.length === 0 ? (
            <p className="muted small">{t('admin.col.empty')}</p>
          ) : (
            <ul className="collection-list">
              {collections.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`collection-list-item${item.id === selectedId ? ' selected' : ''}`}
                    onClick={() => select(item)}
                  >
                    <Layers size={14} />
                    <span>{item.name}</span>
                    <b>{item.posts.length}</b>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section className="panel collection-editor">
          {!canEdit ? (
            <p className="muted">{t('admin.col.select')}</p>
          ) : (
            <>
              <div className="collection-meta-form">
                <label>
                  {t('admin.col.name')}
                  <input
                    value={form.name}
                    maxLength={80}
                    placeholder={t('admin.col.name.ph')}
                    onChange={(e) => setForm((value) => ({ ...value, name: e.target.value }))}
                  />
                </label>
                <label>
                  {t('admin.col.desc')}
                  <textarea
                    value={form.description}
                    maxLength={600}
                    rows={2}
                    placeholder={t('admin.col.desc.ph')}
                    onChange={(e) => setForm((value) => ({ ...value, description: e.target.value }))}
                  />
                </label>
                <div className="collection-meta-actions">
                  <button className="primary-button" onClick={() => void saveMeta()} disabled={busy || !form.name.trim()}>
                    <Save size={14} />{busy ? t('admin.busy.saving') : creating ? t('admin.col.create') : t('admin.col.save')}
                  </button>
                  {selected && (
                    <button className="ghost-button danger" onClick={() => void removeCollection()} disabled={busy}>
                      <Trash2 size={14} />{t('admin.col.delete')}
                    </button>
                  )}
                  {selected && <code className="collection-slug">/series/{selected.slug}</code>}
                </div>
              </div>

              {error && <div className="banner error small">{error}</div>}
              {notice && <div className="banner success small">{notice}</div>}

              <div className="collection-members-head">
                <h3 className="panel-title">{t('admin.col.members', { n: members.length })}</h3>
                <button className="primary-button small" onClick={() => void saveMembers()} disabled={busy || !selectedId}>
                  {t('admin.col.save.order')}
                </button>
              </div>
              <p className="muted small">{t('admin.col.members.hint')}</p>

              {members.length === 0 ? (
                <p className="muted small">{t('admin.col.no.members')}</p>
              ) : (
                <ol className="collection-members">
                  {members.map((slug, index) => {
                    const post = bySlug.get(slug)
                    return (
                      <li
                        key={slug}
                        className="collection-member"
                        draggable
                        onDragStart={() => { dragIndex.current = index }}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => dropAt(index)}
                      >
                        <GripVertical size={14} className="collection-grip" />
                        <span className="collection-index">{String(index + 1).padStart(2, '0')}</span>
                        <span className="collection-member-main">
                          <strong>{post?.title || slug}</strong>
                          <small>
                            {post ? `${post.date}${post.categories.length ? ` · ${post.categories.join(' · ')}` : ''}` : t('admin.col.unknown')}
                            {post?.status === 'draft' && <em className="badge badge-gray">{t('admin.col.status.draft')}</em>}
                            {post?.source === 'static' && <em className="badge badge-gray">static</em>}
                          </small>
                        </span>
                        <span className="collection-member-actions">
                          <button type="button" title={t('admin.col.move.up')} onClick={() => moveMember(index, -1)} disabled={index === 0}><ArrowUp size={13} /></button>
                          <button type="button" title={t('admin.col.move.down')} onClick={() => moveMember(index, 1)} disabled={index === members.length - 1}><ArrowDown size={13} /></button>
                          <button type="button" title={t('admin.col.remove')} onClick={() => removeMember(slug)}><Trash2 size={13} /></button>
                        </span>
                      </li>
                    )
                  })}
                </ol>
              )}

              <div className="collection-add">
                <h3 className="panel-title">{t('admin.col.add')}</h3>
                <label className="collection-search">
                  <Search size={14} />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('admin.col.add.ph')} />
                </label>
                {available.length === 0 ? (
                  <p className="muted small">{t('admin.col.no.match')}</p>
                ) : (
                  <ul className="collection-available">
                    {available.map((post) => (
                      <li key={post.slug}>
                        <button type="button" onClick={() => addMember(post.slug)}>
                          <Plus size={12} />
                          <span>{post.title}</span>
                          <small>{post.date}</small>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  )
}
