/**
 * BeatsCacheDO —— 分片判定缓存（SQLite 版 Durable Object）。
 *
 * 作用：
 * - 跨用户复用 AI 判定（同一组词只花一次模型钱）；
 * - 记录「这个词被多少玩家用过」，给前端显示「全网第 N 人」；
 * - 为提示按钮提供「同一 prev 下被玩家验证过的赢法」。
 *
 * 分片策略：按 lang + 归一化后的 prev 哈希到 64 个实例。
 * 同一 prev 的缓存与提示都落在同一分片，查询不需要跨实例聚合。
 */

import { normalizeItem } from '../src/lib/beats-rules.js'
import type { DurableObjectState } from '../src/lib/server-env.js'

interface VerdictRow {
  key: string
  next: string
  verdict: string
  reason: string
  emoji: string
  spice: number
  hits: number
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })
}

function rowsOf(cursor: { toArray(): unknown[] }): VerdictRow[] {
  return cursor.toArray() as VerdictRow[]
}

export class BeatsCacheDO {
  private state: DurableObjectState

  constructor(state: DurableObjectState) {
    this.state = state
    const sql = state.storage.sql
    sql.exec(
      `CREATE TABLE IF NOT EXISTS verdicts (
        key TEXT PRIMARY KEY,
        lang TEXT NOT NULL,
        prev TEXT NOT NULL,
        next TEXT NOT NULL,
        verdict TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        emoji TEXT NOT NULL DEFAULT '',
        spice INTEGER NOT NULL DEFAULT 0,
        hits INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        last_at INTEGER NOT NULL
      )`,
    )
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_prev ON verdicts(lang, prev, verdict, hits DESC)`)
    // 提示缓存：同一目标词 + 语言 + 自定义标准只向模型要一次
    sql.exec(
      `CREATE TABLE IF NOT EXISTS hints (
        key TEXT PRIMARY KEY,
        lang TEXT NOT NULL,
        prev TEXT NOT NULL,
        criteria TEXT NOT NULL DEFAULT '',
        items TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_at INTEGER NOT NULL
      )`,
    )
    // 匿名聚合事件：按天 + 事件名计数，不存任何个人数据
    sql.exec(
      `CREATE TABLE IF NOT EXISTS events (
        day TEXT NOT NULL,
        name TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        ms_sum INTEGER NOT NULL DEFAULT 0,
        ms_max INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, name)
      )`,
    )
    // 举报：只记昵称与次数，供管理员复核；不关联账号/IP
    sql.exec(
      `CREATE TABLE IF NOT EXISTS reports (
        day TEXT NOT NULL,
        player TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, player)
      )`,
    )
    // 每天清理一次冷门判定与过期提示，避免 SQLite 无限增长
    void state.storage.setAlarm(Date.now() + 24 * 60 * 60 * 1000)
  }

  async alarm(): Promise<void> {
    const sql = this.state.storage.sql
    const now = Date.now()
    try {
      sql.exec('DELETE FROM verdicts WHERE last_at < ?', now - 90 * 24 * 60 * 60 * 1000)
      sql.exec('DELETE FROM hints WHERE last_at < ?', now - 30 * 24 * 60 * 60 * 1000)
      sql.exec('DELETE FROM events WHERE day < ?', new Date(now - 120 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10))
    } finally {
      void this.state.storage.setAlarm(now + 24 * 60 * 60 * 1000)
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const sql = this.state.storage.sql

    if (url.pathname === '/verdict' && request.method === 'GET') {
      const key = (url.searchParams.get('key') || '').slice(0, 300)
      if (!key) return json({ ok: false })
      const row = rowsOf(
        sql.exec('SELECT key, next, verdict, reason, emoji, spice, hits, last_at FROM verdicts WHERE key = ?', key),
      )[0] as (VerdictRow & { last_at?: number }) | undefined
      if (!row || (row.verdict !== 'win' && row.verdict !== 'lose')) return json({ ok: true, hit: null })
      // 写放大控制：同一 key 60 秒内只累加一次，展示值允许近似
      const now = Date.now()
      const write = !row.last_at || now - row.last_at > 60_000
      if (write) sql.exec('UPDATE verdicts SET hits = hits + 1, last_at = ? WHERE key = ?', now, key)
      const hits = row.hits + (write ? 1 : 0)
      return json({
        ok: true,
        hit: {
          verdict: row.verdict,
          reason: row.reason,
          emoji: row.emoji,
          spice: row.spice,
          hits,
          ordinal: hits,
        },
      })
    }

    if (url.pathname === '/verdict' && request.method === 'POST') {
      let body: {
        key?: unknown
        lang?: unknown
        prev?: unknown
        next?: unknown
        verdict?: unknown
        reason?: unknown
        emoji?: unknown
        spice?: unknown
      }
      try {
        body = (await request.json()) as typeof body
      } catch {
        return json({ ok: false }, 400)
      }
      const key = typeof body.key === 'string' ? body.key.slice(0, 300) : ''
      const lang = body.lang === 'zh' || body.lang === 'en' || body.lang === 'ru' ? body.lang : ''
      const prev = normalizeItem(typeof body.prev === 'string' ? body.prev : '').slice(0, 500)
      const next = (typeof body.next === 'string' ? body.next : '').slice(0, 500)
      const verdict = body.verdict === 'win' || body.verdict === 'lose' ? body.verdict : ''
      const reason = (typeof body.reason === 'string' ? body.reason : '').slice(0, 400)
      const emoji = (typeof body.emoji === 'string' ? body.emoji : '').slice(0, 24)
      const spice = typeof body.spice === 'number' && Number.isFinite(body.spice)
        ? Math.max(0, Math.min(100, Math.round(body.spice)))
        : 0
      if (!key || !lang || !prev || !next || !verdict) return json({ ok: false }, 400)

      const existing = rowsOf(
        sql.exec('SELECT key, next, verdict, reason, emoji, spice, hits FROM verdicts WHERE key = ?', key),
      )[0]
      if (existing) {
        sql.exec('UPDATE verdicts SET hits = hits + 1, last_at = ? WHERE key = ?', Date.now(), key)
        return json({
          ok: true,
          hit: {
            verdict: existing.verdict,
            reason: existing.reason,
            emoji: existing.emoji,
            spice: existing.spice,
            hits: existing.hits + 1,
            ordinal: existing.hits + 1,
          },
        })
      }

      const now = Date.now()
      // 先 upsert 再读回：并发/重复写入不会抛主键冲突
      sql.exec(
        `INSERT INTO verdicts (key, lang, prev, next, verdict, reason, emoji, spice, hits, created_at, last_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
         ON CONFLICT(key) DO UPDATE SET hits = hits + 1, last_at = excluded.last_at`,
        key,
        lang,
        prev,
        next,
        verdict,
        reason,
        emoji,
        spice,
        now,
        now,
      )
      const row = rowsOf(
        sql.exec('SELECT key, next, verdict, reason, emoji, spice, hits FROM verdicts WHERE key = ?', key),
      )[0]
      if (!row) return json({ ok: false }, 500)
      return json({
        ok: true,
        hit: {
          verdict: row.verdict,
          reason: row.reason,
          emoji: row.emoji,
          spice: row.spice,
          hits: row.hits,
          ordinal: row.hits,
        },
      })
    }

    if (url.pathname === '/hints' && request.method === 'GET') {
      const lang = url.searchParams.get('lang') || ''
      const prev = normalizeItem(url.searchParams.get('prev') || '').slice(0, 500)
      const limit = Math.max(1, Math.min(6, Number(url.searchParams.get('limit')) || 3))
      if (!lang || !prev) return json({ ok: true, rows: [] })
      const rows = rowsOf(
        sql.exec(
          'SELECT key, next, verdict, reason, emoji, spice, hits FROM verdicts WHERE lang = ? AND prev = ? AND verdict = ? ORDER BY hits DESC, last_at DESC LIMIT ?',
          lang,
          prev,
          'win',
          limit,
        ),
      )
      return json({ ok: true, rows: rows.map((r) => ({ word: r.next, count: r.hits })) })
    }

    if (url.pathname === '/hintcache' && request.method === 'GET') {
      const key = (url.searchParams.get('key') || '').slice(0, 300)
      if (!key) return json({ ok: true, items: [] })
      const row = rowsOf(sql.exec('SELECT items FROM hints WHERE key = ?', key))[0] as { items?: string } | undefined
      if (!row?.items) return json({ ok: true, items: [] })
      try {
        const items = JSON.parse(row.items) as unknown
        return json({ ok: true, items: Array.isArray(items) ? items.filter((v): v is string => typeof v === 'string').slice(0, 6) : [] })
      } catch {
        return json({ ok: true, items: [] })
      }
    }

    if (url.pathname === '/hintcache' && request.method === 'POST') {
      let body: { key?: unknown; lang?: unknown; prev?: unknown; criteria?: unknown; items?: unknown } = {}
      try {
        body = (await request.json()) as typeof body
      } catch {
        return json({ ok: false }, 400)
      }
      const key = typeof body.key === 'string' ? body.key.slice(0, 300) : ''
      const lang = typeof body.lang === 'string' ? body.lang.slice(0, 8) : ''
      const prev = normalizeItem(typeof body.prev === 'string' ? body.prev : '').slice(0, 500)
      const criteria = typeof body.criteria === 'string' ? body.criteria.slice(0, 200) : ''
      const items = Array.isArray(body.items)
        ? body.items.filter((v): v is string => typeof v === 'string').map((v) => v.slice(0, 48)).slice(0, 6)
        : []
      if (!key || !lang || !prev || !items.length) return json({ ok: false }, 400)
      const now = Date.now()
      sql.exec(
        `INSERT INTO hints (key, lang, prev, criteria, items, created_at, last_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET items = excluded.items, last_at = excluded.last_at`,
        key,
        lang,
        prev,
        criteria,
        JSON.stringify(items),
        now,
        now,
      )
      return json({ ok: true })
    }

    if (url.pathname === '/event' && request.method === 'POST') {
      let body: { day?: unknown; events?: unknown } = {}
      try {
        body = (await request.json()) as typeof body
      } catch {
        return json({ ok: false }, 400)
      }
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(body.day || '')) ? String(body.day) : ''
      const events = Array.isArray(body.events) ? body.events : []
      if (!day || !events.length) return json({ ok: false }, 400)
      for (const raw of events.slice(0, 30)) {
        const e = raw as { name?: unknown; count?: unknown; ms?: unknown }
        const name = typeof e.name === 'string' ? e.name.replace(/[^a-z_]/g, '').slice(0, 24) : ''
        if (!name) continue
        const count = Math.max(1, Math.min(100, Math.round(Number(e.count) || 1)))
        const ms = Math.max(0, Math.min(120_000, Math.round(Number(e.ms) || 0)))
        sql.exec(
          `INSERT INTO events (day, name, count, ms_sum, ms_max) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(day, name) DO UPDATE SET
             count = count + excluded.count,
             ms_sum = ms_sum + excluded.ms_sum,
             ms_max = MAX(ms_max, excluded.ms_max)`,
          day,
          name,
          count,
          ms,
          ms,
        )
      }
      return json({ ok: true })
    }

    if (url.pathname === '/report' && request.method === 'POST') {
      let body: { player?: unknown } = {}
      try {
        body = (await request.json()) as typeof body
      } catch {
        return json({ ok: false }, 400)
      }
      const player = typeof body.player === 'string' ? body.player.trim().slice(0, 24) : ''
      if (!player) return json({ ok: false }, 400)
      const day = new Date().toISOString().slice(0, 10)
      sql.exec(
        `INSERT INTO reports (day, player, count) VALUES (?, ?, 1)
         ON CONFLICT(day, player) DO UPDATE SET count = count + 1`,
        day,
        player,
      )
      return json({ ok: true })
    }

    // 管理员处理完举报后清除计数；只删指定日期/昵称
    if (url.pathname === '/report-clear' && request.method === 'POST') {
      let body: { day?: unknown; player?: unknown } = {}
      try {
        body = (await request.json()) as typeof body
      } catch {
        return json({ ok: false }, 400)
      }
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(body.day || ''))
        ? String(body.day)
        : new Date().toISOString().slice(0, 10)
      const player = typeof body.player === 'string' ? body.player.trim().slice(0, 24) : ''
      if (!player) return json({ ok: false }, 400)
      sql.exec('DELETE FROM reports WHERE day = ? AND player = ?', day, player)
      return json({ ok: true })
    }

    if (url.pathname === '/stats' && request.method === 'GET') {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(url.searchParams.get('day') || ''))
        ? String(url.searchParams.get('day'))
        : new Date().toISOString().slice(0, 10)
      const rows = sql.exec('SELECT name, count, ms_sum, ms_max FROM events WHERE day = ? ORDER BY count DESC', day).toArray()
      const reports = sql.exec('SELECT player, count FROM reports WHERE day = ? ORDER BY count DESC LIMIT 100', day).toArray()
      return json({ ok: true, day, rows, reports })
    }

    return json({ ok: false }, 404)
  }
}
