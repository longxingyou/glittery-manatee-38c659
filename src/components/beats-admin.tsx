import '@/lib/i18n-messages/domains/admin'
import * as React from 'react'
import { Ban, Flag, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'

import { useT } from '@/lib/i18n'

interface BoardEntry {
  rank: number
  player: string
  score: number
  updatedAt: number
}

interface Board {
  week: string
  entries: BoardEntry[]
}

interface StatsData {
  ok: boolean
  day: string
  rows: Array<{ name: string; count: number; ms_sum: number; ms_max: number }>
  reports: Array<{ player: string; count: number }>
  board: Board | null
  blocked: string[]
}

type Action = 'remove' | 'block' | 'unblock' | 'clear'

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * /admin/beats —— 小游戏「什么打败什么」的举报与周榜处理。
 *
 * 举报按 UTC 日期聚合（只存昵称与次数）；周榜按周聚合（只存昵称与有效分）。
 * 这里可以移除本周成绩、封禁/解封昵称，以及清除某天的举报计数。
 */
export function BeatsAdmin() {
  const t = useT()
  const [day, setDay] = React.useState(todayUtc)
  const [data, setData] = React.useState<StatsData | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [notice, setNotice] = React.useState('')
  const [busy, setBusy] = React.useState('')

  const load = React.useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`/api/beats/stats?day=${encodeURIComponent(day)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      })
      const body = (await res.json()) as StatsData & { error?: string }
      if (res.status === 403) throw new Error(t('admin.beats.auth'))
      if (!res.ok || !body.ok) throw new Error(body.error || t('admin.beats.fail'))
      setData(body)
    } catch (e) {
      setError(e instanceof Error ? e.message : t('admin.beats.fail'))
    } finally {
      setLoading(false)
    }
  }, [day, t])

  React.useEffect(() => {
    void load()
  }, [load])

  const act = async (action: Action, player: string) => {
    if (action === 'remove' && !window.confirm(t('admin.beats.confirm.remove', { player }))) return
    if (action === 'block' && !window.confirm(t('admin.beats.confirm.block', { player }))) return
    if (action === 'clear' && !window.confirm(t('admin.beats.confirm.clear', { player }))) return
    setBusy(`${action}:${player}`)
    setError('')
    setNotice('')
    try {
      const res = await fetch('/api/beats/stats', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, player, day, week: data?.board?.week }),
      })
      const body = (await res.json()) as { ok?: boolean; error?: string }
      if (res.status === 403) throw new Error(t('admin.beats.auth'))
      if (!res.ok || !body.ok) throw new Error(body.error || t('admin.beats.fail'))
      await load()
      setNotice(t(`admin.beats.done.${action}`))
    } catch (e) {
      setError(e instanceof Error ? e.message : t('admin.beats.fail'))
    } finally {
      setBusy('')
    }
  }

  const blocked = new Set(data?.blocked ?? [])
  const isBusy = (action: Action, player: string) => busy === `${action}:${player}`
  const board = data?.board
  const reportTotal = data?.reports.reduce((n, r) => n + r.count, 0) ?? 0
  const eventTotal = data?.rows.reduce((n, r) => n + r.count, 0) ?? 0

  return (
    <div className="admin-dashboard">
      <div className="admin-header">
        <div>
          <h1>{t('admin.beats.title')}</h1>
          <p>{t('admin.beats.sub')}</p>
        </div>
        <div className="header-actions">
          <label className="beats-admin-day">
            {t('admin.beats.day')}
            <input type="date" value={day} max={todayUtc()} onChange={(e) => setDay(e.target.value || todayUtc())} />
          </label>
          <button className="ghost-button" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} /> {t('admin.beats.refresh')}
          </button>
        </div>
      </div>

      {error ? <div className="banner error">{error}</div> : null}
      {notice ? <div className="banner">{notice}</div> : null}

      {loading && !data ? (
        <div className="skeleton-list" />
      ) : data ? (
        <>
          <div className="stat-grid">
            <div className="stat-card tone-1">
              <span>{t('admin.beats.stat.reports')}</span>
              <b>{reportTotal}</b>
            </div>
            <div className="stat-card tone-2">
              <span>{t('admin.beats.stat.players')}</span>
              <b>{data.reports.length}</b>
            </div>
            <div className="stat-card tone-3">
              <span>{t('admin.beats.stat.board')}</span>
              <b>{board?.entries.length ?? 0}</b>
            </div>
            <div className="stat-card tone-4">
              <span>{t('admin.beats.stat.events')}</span>
              <b>{eventTotal}</b>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head between">
              <h3>
                <Flag size={15} /> {t('admin.beats.reports')}
              </h3>
              <small>{day}</small>
            </div>
            {data.reports.length ? (
              <div className="table-scroll"><table className="data-table">
                <thead>
                  <tr>
                    <th>{t('admin.beats.player')}</th>
                    <th>{t('admin.beats.count')}</th>
                    <th>{t('admin.beats.status')}</th>
                    <th>{t('admin.beats.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.reports.map((r) => (
                    <tr key={r.player}>
                      <td className="strong">{r.player}</td>
                      <td className="mono">{r.count}</td>
                      <td className="small muted">
                        {blocked.has(r.player) ? t('admin.beats.banned') : t('admin.beats.pending')}
                      </td>
                      <td>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="row-action danger"
                            disabled={isBusy('remove', r.player)}
                            onClick={() => void act('remove', r.player)}
                          >
                            <Trash2 size={12} /> {t('admin.beats.action.remove')}
                          </button>
                          {blocked.has(r.player) ? (
                            <button
                              type="button"
                              className="row-action primary"
                              disabled={isBusy('unblock', r.player)}
                              onClick={() => void act('unblock', r.player)}
                            >
                              <ShieldCheck size={12} /> {t('admin.beats.action.unblock')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="row-action danger"
                              disabled={isBusy('block', r.player)}
                              onClick={() => void act('block', r.player)}
                            >
                              <Ban size={12} /> {t('admin.beats.action.block')}
                            </button>
                          )}
                          <button
                            type="button"
                            className="row-action"
                            disabled={isBusy('clear', r.player)}
                            onClick={() => void act('clear', r.player)}
                          >
                            {t('admin.beats.action.clear')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            ) : (
              <p className="beats-admin-note">{t('admin.beats.emptyReports')}</p>
            )}
          </div>

          <div className="panel">
            <div className="panel-head between">
              <h3>{t('admin.beats.board')}</h3>
              <small>{board ? t('admin.beats.week', { week: board.week }) : t('admin.beats.boardUnavailable')}</small>
            </div>
            {board?.entries.length ? (
              <div className="table-scroll"><table className="data-table">
                <thead>
                  <tr>
                    <th>{t('admin.beats.rank')}</th>
                    <th>{t('admin.beats.player')}</th>
                    <th>{t('admin.beats.score')}</th>
                    <th>{t('admin.beats.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {board.entries.map((e) => (
                    <tr key={`${e.rank}-${e.player}`}>
                      <td className="mono">{e.rank}</td>
                      <td className="strong">
                        {e.player}
                        {blocked.has(e.player) ? <span className="beats-admin-tag">{t('admin.beats.banned')}</span> : null}
                      </td>
                      <td className="mono">{e.score}</td>
                      <td>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="row-action danger"
                            disabled={isBusy('remove', e.player)}
                            onClick={() => void act('remove', e.player)}
                          >
                            <Trash2 size={12} /> {t('admin.beats.action.remove')}
                          </button>
                          {blocked.has(e.player) ? (
                            <button
                              type="button"
                              className="row-action primary"
                              disabled={isBusy('unblock', e.player)}
                              onClick={() => void act('unblock', e.player)}
                            >
                              <ShieldCheck size={12} /> {t('admin.beats.action.unblock')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="row-action danger"
                              disabled={isBusy('block', e.player)}
                              onClick={() => void act('block', e.player)}
                            >
                              <Ban size={12} /> {t('admin.beats.action.block')}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            ) : (
              <p className="beats-admin-note">{t('admin.beats.emptyBoard')}</p>
            )}
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>
                <Ban size={15} /> {t('admin.beats.blocked')}
              </h3>
            </div>
            {data.blocked.length ? (
              <div className="row-actions">
                {data.blocked.map((player) => (
                  <button
                    key={player}
                    type="button"
                    className="row-action primary"
                    disabled={isBusy('unblock', player)}
                    onClick={() => void act('unblock', player)}
                  >
                    <ShieldCheck size={12} /> {player} · {t('admin.beats.action.unblock')}
                  </button>
                ))}
              </div>
            ) : (
              <p className="beats-admin-note">{t('admin.beats.emptyBlocked')}</p>
            )}
          </div>

          <div className="panel">
            <div className="panel-head between">
              <h3>{t('admin.beats.events')}</h3>
              <small>{day}</small>
            </div>
            {data.rows.length ? (
              <div className="table-scroll"><table className="data-table">
                <thead>
                  <tr>
                    <th>{t('admin.beats.event')}</th>
                    <th>{t('admin.beats.count')}</th>
                    <th>{t('admin.beats.avg')}</th>
                    <th>{t('admin.beats.max')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.name}>
                      <td className="strong mono small">{r.name}</td>
                      <td className="mono">{r.count}</td>
                      <td className="mono">{r.count ? Math.round(r.ms_sum / r.count) : 0}</td>
                      <td className="mono">{r.ms_max}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            ) : (
              <p className="beats-admin-note">{t('admin.beats.emptyEvents')}</p>
            )}
          </div>

          <p className="beats-admin-note">{t('admin.beats.note')}</p>
        </>
      ) : null}
    </div>
  )
}
