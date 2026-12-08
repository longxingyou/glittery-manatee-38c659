/**
 * BeatsBoardDO —— 每周排行榜 + 每日挑战聚合（单实例 SQLite DO）。
 *
 * 周榜只存「周键 + 昵称 + 最高有效分」，按周一 UTC 换周；旧周数据只保留最近 8 周。
 * 完整性：开局签发一次性 runId，提交时校验服务端计时与合理性边界，避免直接 POST 刷分。
 * 排名用有效分（提示/反悔/重试按比例打折），保证零道具的硬核玩家占优。
 * 每日挑战只存「天 + 语言 + 完成数/全对数/胜场/回合」聚合，不存个人数据。
 * 不写 D1/Neon：排行榜与每日统计属于游戏流量，单独用 DO 隔离额度。
 */

import { isClientId, sanitizeNickname } from '../src/lib/beats-rules.js'
import { utcWeekKey } from '../src/lib/beats-daily.js'
import {
  MAX_SCORE,
  RUN_TTL_MS,
  clampScore,
  isPlausibleScore,
} from '../src/lib/beats-score.js'
import { gradeRun } from '../src/lib/beats-grade.js'
import type { DurableObjectState } from '../src/lib/server-env.js'

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })
}

/** 周一（UTC）作为周键，例如 2026-12-07；与每日挑战共用同一实现 */
export const weekKey = utcWeekKey

function validClient(raw: unknown): string | null {
  return isClientId(raw) ? raw : null
}

/** 辅助次数清洗：与客户端/分享评价保持同一 0–99 边界 */
function assistCount(raw: unknown): number {
  const n = Math.floor(Number(raw) || 0)
  return Math.max(0, Math.min(99, n))
}

interface ScoreRow {
  player: string
  score: number
  updated_at: number
}

export class BeatsBoardDO {
  private state: DurableObjectState

  constructor(state: DurableObjectState) {
    this.state = state
    const sql = state.storage.sql
    sql.exec(
      `CREATE TABLE IF NOT EXISTS scores (
        week TEXT NOT NULL,
        player TEXT NOT NULL,
        score INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (week, player)
      )`,
    )
    sql.exec('CREATE INDEX IF NOT EXISTS idx_week_score ON scores(week, score DESC, updated_at ASC)')
    sql.exec(
      `CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        client TEXT NOT NULL,
        started_at INTEGER NOT NULL
      )`,
    )
    sql.exec('CREATE INDEX IF NOT EXISTS idx_runs_started ON runs(started_at)')
    sql.exec(
      `CREATE TABLE IF NOT EXISTS blocked (
        player TEXT PRIMARY KEY,
        at INTEGER NOT NULL
      )`,
    )
    sql.exec(
      `CREATE TABLE IF NOT EXISTS daily (
        day TEXT NOT NULL,
        lang TEXT NOT NULL,
        runs INTEGER NOT NULL DEFAULT 0,
        perfect INTEGER NOT NULL DEFAULT 0,
        wins INTEGER NOT NULL DEFAULT 0,
        rounds INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, lang)
      )`,
    )
  }

  private board(week: string, limit: number) {
    const cursor = this.state.storage.sql.exec(
      'SELECT player, score, updated_at FROM scores WHERE week = ? ORDER BY score DESC, updated_at ASC LIMIT ?',
      week,
      limit,
    )
    const rows = cursor.toArray() as ScoreRow[]
    return {
      week,
      entries: rows.map((r, i) => ({ rank: i + 1, player: r.player, score: r.score, updatedAt: r.updated_at })),
    }
  }

  private blockedList(): string[] {
    const rows = this.state.storage.sql.exec('SELECT player FROM blocked ORDER BY at DESC LIMIT 100').toArray() as Array<{
      player: string
    }>
    return rows.map((r) => r.player)
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const sql = this.state.storage.sql

    if (url.pathname === '/top' && request.method === 'GET') {
      const rawWeek = url.searchParams.get('week') || ''
      const week = /^\d{4}-\d{2}-\d{2}$/.test(rawWeek) ? rawWeek : weekKey()
      const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit')) || 20))
      return json({ ok: true, board: this.board(week, limit) })
    }

    // 管理员处理举报：移除本周成绩 / 封禁昵称 / 解封
    if (url.pathname === '/moderate') {
      if (request.method === 'GET') {
        const week = weekKey()
        return json({ ok: true, week, board: this.board(week, 20), blocked: this.blockedList() })
      }
      if (request.method === 'POST') {
        let body: { action?: unknown; player?: unknown; week?: unknown } = {}
        try {
          body = (await request.json()) as typeof body
        } catch {
          return json({ ok: false }, 400)
        }
        const action = body.action
        const player = sanitizeNickname(typeof body.player === 'string' ? body.player : '', '', 24)
        if (!player || (action !== 'remove' && action !== 'block' && action !== 'unblock')) {
          return json({ ok: false }, 400)
        }
        const rawWeek = typeof body.week === 'string' ? body.week : ''
        const week = /^\d{4}-\d{2}-\d{2}$/.test(rawWeek) ? rawWeek : weekKey()
        if (action === 'remove') {
          sql.exec('DELETE FROM scores WHERE week = ? AND player = ?', week, player)
        } else if (action === 'block') {
          sql.exec(
            'INSERT INTO blocked (player, at) VALUES (?, ?) ON CONFLICT(player) DO UPDATE SET at = excluded.at',
            player,
            Date.now(),
          )
          sql.exec('DELETE FROM scores WHERE player = ?', player)
        } else {
          sql.exec('DELETE FROM blocked WHERE player = ?', player)
        }
        return json({ ok: true, week, board: this.board(week, 20), blocked: this.blockedList() })
      }
    }

    // 开局签发一次性 runId（服务端计时从此刻开始）
    if (url.pathname === '/start' && request.method === 'POST') {
      let body: { clientId?: unknown } = {}
      try {
        body = (await request.json()) as typeof body
      } catch {
        return json({ ok: false }, 400)
      }
      const client = validClient(body.clientId)
      if (!client) return json({ ok: false }, 400)
      const now = Date.now()
      sql.exec('DELETE FROM runs WHERE started_at < ?', now - RUN_TTL_MS)
      const runId = crypto.randomUUID()
      sql.exec('INSERT INTO runs (id, client, started_at) VALUES (?, ?, ?)', runId, client, now)
      return json({ ok: true, runId, startedAt: now, maxScore: MAX_SCORE })
    }

    if (url.pathname === '/submit' && request.method === 'POST') {
      let body: {
        player?: unknown
        score?: unknown
        assists?: unknown
        week?: unknown
        runId?: unknown
        clientId?: unknown
      }
      try {
        body = (await request.json()) as typeof body
      } catch {
        return json({ ok: false }, 400)
      }
      const client = validClient(body.clientId)
      const runId = typeof body.runId === 'string' ? body.runId.slice(0, 80) : ''
      if (!client || !runId) return json({ ok: false, error: 'run-required' }, 400)
      const player = sanitizeNickname(typeof body.player === 'string' ? body.player : '', 'Anonymous', 24)
      const score = clampScore(body.score)
      if (score < 0) return json({ ok: false }, 400)
      const blocked = sql.exec('SELECT 1 FROM blocked WHERE player = ?', player).toArray().length > 0
      if (blocked) return json({ ok: false, error: 'blocked' }, 422)

      // 一次性消费 runId；同时拿到服务端开始时间
      const run = sql
        .exec('DELETE FROM runs WHERE id = ? AND client = ? RETURNING started_at', runId, client)
        .toArray()[0] as { started_at: number } | undefined
      if (!run) return json({ ok: false, error: 'bad-run' }, 409)
      const now = Date.now()
      const elapsed = now - run.started_at
      if (elapsed > RUN_TTL_MS) return json({ ok: false, error: 'expired' }, 422)
      // 合理性仍按原始连击校验（有效分只会更低）
      if (!isPlausibleScore(score, elapsed)) return json({ ok: false, error: 'implausible' }, 422)

      const rawWeek = typeof body.week === 'string' ? body.week : ''
      const week = /^\d{4}-\d{2}-\d{2}$/.test(rawWeek) ? rawWeek : weekKey()

      const assistsRaw = (body.assists && typeof body.assists === 'object' ? body.assists : {}) as Record<string, unknown>
      const effectiveScore = gradeRun(score, {
        hints: assistCount(assistsRaw.hints),
        undos: assistCount(assistsRaw.undos),
        retries: assistCount(assistsRaw.retries),
      }).effectiveScore

      // 只有刷新个人最好成绩才写；重复提交更低分不产生写入
      const existing = sql.exec('SELECT score FROM scores WHERE week = ? AND player = ?', week, player).toArray()[0] as
        | { score: number }
        | undefined
      if (existing && effectiveScore <= existing.score) {
        return json({ ok: true, board: this.board(week, 20), skipped: true })
      }

      sql.exec(
        `INSERT INTO scores (week, player, score, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(week, player) DO UPDATE SET
           score = CASE WHEN excluded.score > scores.score THEN excluded.score ELSE scores.score END,
           updated_at = CASE WHEN excluded.score > scores.score THEN excluded.updated_at ELSE scores.updated_at END`,
        week,
        player,
        effectiveScore,
        now,
      )
      // 清理 8 周前的数据，避免表无限增长
      const cutoff = new Date(`${week}T00:00:00Z`)
      cutoff.setUTCDate(cutoff.getUTCDate() - 56)
      sql.exec('DELETE FROM scores WHERE week < ?', cutoff.toISOString().slice(0, 10))
      return json({ ok: true, board: this.board(week, 20) })
    }

    // 每日挑战完成聚合：一天一语言一行，一次完成一条写入
    if (url.pathname === '/daily' && request.method === 'POST') {
      let body: { day?: unknown; lang?: unknown; win?: unknown; perfect?: unknown; rounds?: unknown } = {}
      try {
        body = (await request.json()) as typeof body
      } catch {
        return json({ ok: false }, 400)
      }
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(body.day || '')) ? String(body.day) : ''
      const lang = body.lang === 'zh' || body.lang === 'en' || body.lang === 'ru' ? body.lang : ''
      if (!day || !lang) return json({ ok: false }, 400)
      const win = Math.max(0, Math.min(5, Math.round(Number(body.win) || 0)))
      const perfect = body.perfect ? 1 : 0
      const rounds = Math.max(0, Math.min(5, Math.round(Number(body.rounds) || 0)))
      sql.exec(
        `INSERT INTO daily (day, lang, runs, perfect, wins, rounds) VALUES (?, ?, 1, ?, ?, ?)
         ON CONFLICT(day, lang) DO UPDATE SET
           runs = runs + 1,
           perfect = perfect + excluded.perfect,
           wins = wins + excluded.wins,
           rounds = rounds + excluded.rounds`,
        day,
        lang,
        perfect,
        win,
        rounds,
      )
      const row = sql.exec('SELECT runs, perfect, wins, rounds FROM daily WHERE day = ? AND lang = ?', day, lang).toArray()[0]
      return json({ ok: true, stats: row ?? null })
    }

    if (url.pathname === '/daily' && request.method === 'GET') {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(url.searchParams.get('day') || ''))
        ? String(url.searchParams.get('day'))
        : new Date().toISOString().slice(0, 10)
      const lang = url.searchParams.get('lang') === 'en' || url.searchParams.get('lang') === 'ru'
        ? url.searchParams.get('lang')
        : 'zh'
      const row = sql.exec('SELECT runs, perfect, wins, rounds FROM daily WHERE day = ? AND lang = ?', day, lang).toArray()[0]
      return json({ ok: true, day, lang, stats: row ?? null })
    }

    return json({ ok: false }, 404)
  }
}
