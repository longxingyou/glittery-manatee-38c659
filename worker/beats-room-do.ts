/**
 * BeatsRoomDO —— 「什么打败什么」多人房间（一个 4 位房间码一个实例）。
 *
 * 玩法（共用一套状态机，按 mode 切换规则）：
 * - duel       1v1 接力：轮流出招，谁答错谁出局
 * - elimination 3–8 人淘汰：轮流出招，答错淘汰，最后一人获胜
 * - team      2v2–4v4 团队接力：队内轮流，某队全灭即输
 * - buzzer    限时抢答：同一目标，最先答对者得分
 * - blind     盲投：所有人同时提交，全部到齐或倒计时结束一起揭晓
 * - audience  观众投票翻盘：每次判定后，其他玩家/观众可以投票推翻结果
 *
 * 通用开关：主题词包 theme、押注 wager、道具 items（跳过 / 双倍）。
 * 传输：WebSocket Hibernation API；状态持久化在 DO storage，休眠后可恢复。
 */

import { sanitizeNickname, sanitizeText } from '../src/lib/beats-rules.js'
import { configFromEnv, judgePair, verdictCacheKey, type JudgeConfig } from '../src/lib/beats-judge.js'
import { doHints, doLookupVerdict, doRecordVerdict } from '../src/lib/beats-do.js'
import { THEME_STARTS, THEME_IDS, type ThemeId } from '../src/lib/beats-game.js'
import type { DurableObjectState, ServerEnv } from '../src/lib/server-env.js'

type RoomMode = 'duel' | 'elimination' | 'team' | 'buzzer' | 'blind' | 'audience'
type Phase = 'lobby' | 'turn' | 'submit' | 'vote' | 'reveal' | 'finished'
type Lang = 'zh' | 'en' | 'ru'

interface RoomSettings {
  wager: boolean
  items: boolean
  audience: boolean
  /** 人不够时用明确标注的 AI 补位；断线也由 AI 接管一回合 */
  botFill: boolean
  timeoutSec: number
}

interface Player {
  id: string
  name: string
  score: number
  alive: boolean
  team: 'A' | 'B' | null
  ready: boolean
  connected: boolean
  spectator: boolean
  isHost: boolean
  /** 明确标注的 AI 玩家；不会伪装成人名 */
  bot?: boolean
  /** AI 选词人格：稳健 / 整活 / 冷门 */
  botStyle?: 'steady' | 'chaotic' | 'obscure'
  wager: number
  double: boolean
  items: { skip: number; double: number }
  submittedAt: number
  answer: string
  eliminatedRound: number
}

interface RoundResult {
  playerId: string
  word: string
  verdict: 'win' | 'lose' | 'unknown'
  reason: string
  emoji: string
  spice: number
  at: number
}

interface PendingVote {
  playerId: string
  word: string
  verdict: 'win' | 'lose'
  reason: string
  emoji: string
  spice: number
  wager: number
  double: boolean
}

interface RoomState {
  v: 1
  code: string
  mode: RoomMode
  lang: Lang
  theme: ThemeId
  settings: RoomSettings
  /** 创建房间时从主站解析出的裁判配置（含 key，只存在 DO 内部） */
  judge: JudgeConfig | null
  phase: Phase
  round: number
  chain: string[]
  notes: Record<string, { reason: string; emoji: string; spice: number }>
  players: Player[]
  turnId: string | null
  deadline: number
  lastResult: RoundResult | null
  roundResults: RoundResult[]
  votes: { overturn: number; uphold: number; voters: string[]; pending: PendingVote | null }
  winner: string | null
  hostId: string
  log: Array<{ at: number; kind: string; text: string }>
  /** 下一次 AI/托管出招的时间点（0 = 无） */
  botAt?: number
  createdAt: number
  updatedAt: number
}

const MODE_CFG: Record<RoomMode, { min: number; max: number; turn: boolean; teams: boolean; audience: boolean; timeout: number }> = {
  duel: { min: 2, max: 2, turn: true, teams: false, audience: false, timeout: 60 },
  elimination: { min: 3, max: 8, turn: true, teams: false, audience: false, timeout: 45 },
  team: { min: 4, max: 8, turn: true, teams: true, audience: false, timeout: 45 },
  buzzer: { min: 2, max: 8, turn: false, teams: false, audience: false, timeout: 20 },
  blind: { min: 2, max: 8, turn: false, teams: false, audience: false, timeout: 45 },
  audience: { min: 3, max: 8, turn: true, teams: false, audience: true, timeout: 45 },
}

const RACE_TARGET = 7
const MAX_ROUNDS = 12
const VOTE_MS = 15_000
const BOT_MS = 1_700

const BOT_NAMES: Record<Lang, string[]> = {
  zh: ['AI · 稳健', 'AI · 整活', 'AI · 冷门', 'AI · 杠精', 'AI · 慢热', 'AI · 暴走', 'AI · 学术'],
  en: ['AI · Steady', 'AI · Chaotic', 'AI · Obscure', 'AI · Nitpick', 'AI · Warmup', 'AI · Wild', 'AI · Academic'],
  ru: ['AI · Ровный', 'AI · Дерзкий', 'AI · Редкий', 'AI · Зануда', 'AI · Разогрев', 'AI · Дикий', 'AI · Учёный'],
}

/** 没有玩家提示时的通用兜底词：不保证赢，但保证 AI 能出招 */
const BOT_FALLBACK: Record<Lang, string[]> = {
  zh: ['时间', '重力', '黑洞', '洪水', '推土机', '冬天', '噪音'],
  en: ['time', 'gravity', 'a black hole', 'a flood', 'a bulldozer', 'winter', 'noise'],
  ru: ['время', 'гравитация', 'чёрная дыра', 'наводнение', 'бульдозер', 'зима', 'шум'],
}

const PROTOCOLS: Array<JudgeConfig['provider']> = [
  'openai',
  'openai-completions',
  'openai-responses',
  'openai-azure',
  'gemini',
  'anthropic',
]

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })
}

function cleanName(raw: string): string {
  return sanitizeNickname(raw, 'Player', 16)
}

function validId(raw: string): string | null {
  return /^[A-Za-z0-9_-]{6,40}$/.test(raw) ? raw : null
}

function aliveOf(state: RoomState): Player[] {
  return state.players.filter((p) => !p.spectator && p.alive)
}

function playerOf(state: RoomState, id: string | null): Player | undefined {
  return id ? state.players.find((p) => p.id === id) : undefined
}

function norm(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase()
}

/** 当前玩家的下一个出招者（跳过已淘汰 / 断线玩家） */
function nextTurn(state: RoomState, afterId: string | null): string | null {
  const alive = aliveOf(state)
  if (!alive.length) return null
  const after = playerOf(state, afterId)
  if (state.mode === 'team' && after?.team) {
    const mates = alive.filter((p) => p.team === after.team)
    if (mates.length) {
      const idx = mates.findIndex((p) => p.id === after.id)
      return (idx >= 0 ? mates[(idx + 1) % mates.length]! : mates[0]!).id
    }
  }
  const idx = alive.findIndex((p) => p.id === afterId)
  return alive[(idx + 1) % alive.length]!.id
}

function teamAlive(state: RoomState, team: 'A' | 'B'): number {
  return state.players.filter((p) => p.team === team && !p.spectator && p.alive).length
}

export class BeatsRoomDO {
  private state: DurableObjectState
  private env: Partial<ServerEnv>
  private room: RoomState | null = null

  constructor(state: DurableObjectState, env: Partial<ServerEnv>) {
    this.state = state
    this.env = env
    // 休眠恢复时从 storage 读回房间状态
    state.blockConcurrencyWhile(async () => {
      const saved = await state.storage.get<RoomState>('room')
      if (saved && saved.v === 1) this.room = saved
    })
  }

  private get cfg(): JudgeConfig {
    return this.room?.judge ?? configFromEnv(this.env)
  }

  private async persist(state: RoomState): Promise<void> {
    state.updatedAt = Date.now()
    this.room = state
    await this.state.storage.put('room', state)
  }

  private schedule(state: RoomState, at: number): void {
    state.deadline = at
    const botAt = state.botAt && state.botAt > Date.now() ? state.botAt : 0
    void this.state.storage.setAlarm(Math.min(at, botAt || at) + 150)
  }

  // ── WebSocket 广播 ──────────────────────────────────────

  private sockets(): Array<{ send(data: string): void; deserializeAttachment?(): unknown }> {
    return this.state.getWebSockets() as Array<{ send(data: string): void; deserializeAttachment?(): unknown }>
  }

  private sendTo(ws: { send(data: string): void }, payload: unknown): void {
    try {
      ws.send(JSON.stringify(payload))
    } catch {
      // 连接已断
    }
  }

  private publicState(state: RoomState, youId: string | null) {
    return {
      code: state.code,
      mode: state.mode,
      lang: state.lang,
      theme: state.theme,
      settings: state.settings,
      phase: state.phase,
      round: state.round,
      chain: state.chain,
      notes: state.notes,
      turnId: state.turnId,
      deadline: state.deadline,
      lastResult: state.lastResult,
      roundResults: state.phase === 'reveal' || state.phase === 'finished' ? state.roundResults : [],
      votes: state.votes,
      winner: state.winner,
      hostId: state.hostId,
      players: state.players.map((p) => ({
        id: p.id,
        name: p.name,
        score: p.score,
        alive: p.alive,
        team: p.team,
        ready: p.ready,
        connected: p.connected,
        isHost: p.id === state.hostId,
        spectator: p.spectator,
        bot: Boolean(p.bot),
        botStyle: p.botStyle,
        // 盲投/抢答阶段不泄露别人提交的词，只给“已提交”标记
        answered: p.submittedAt > 0,
        answer: state.phase === 'reveal' || state.phase === 'finished' ? p.answer : '',
        wager: p.wager,
        double: p.double,
        items: p.items,
      })),
      youId,
      log: state.log.slice(-8),
      cfg: MODE_CFG[state.mode],
      raceTarget: RACE_TARGET,
      maxRounds: MAX_ROUNDS,
    }
  }

  private broadcast(state: RoomState): void {
    for (const ws of this.sockets()) {
      const att = (ws.deserializeAttachment?.() || null) as { id?: string } | null
      const id = att?.id ?? null
      this.sendTo(ws, { type: 'state', state: this.publicState(state, id) })
    }
  }

  private note(state: RoomState, text: string, kind = 'info'): void {
    state.log.push({ at: Date.now(), kind, text: text.slice(0, 120) })
    if (state.log.length > 40) state.log = state.log.slice(-40)
  }

  // ── HTTP 入口 ──────────────────────────────────────────

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname === '/create') return this.handleCreate(request)
    if (url.pathname === '/info') {
      return json({
        ok: true,
        exists: Boolean(this.room),
        mode: this.room?.mode ?? null,
        phase: this.room?.phase ?? null,
        players: this.room ? this.room.players.filter((p) => !p.spectator).length : 0,
      })
    }
    if ((url.pathname === '/ws' || url.pathname === '/api/beats/room') && request.headers.get('upgrade') === 'websocket') {
      return this.handleWs(request, url)
    }

    return json({ ok: false }, 404)
  }

  private async handleCreate(request: Request): Promise<Response> {
    let body: Record<string, unknown> = {}
    try {
      body = (await request.json()) as Record<string, unknown>
    } catch {
      return json({ ok: false }, 400)
    }
    // 已经有人的房间不允许被 create 覆盖（客户端换一个码重试）
    if (this.room && this.room.players.length > 0) return json({ ok: false, reason: 'exists' }, 409)

    const mode = (['duel', 'elimination', 'team', 'buzzer', 'blind', 'audience'] as const)
      .includes(body.mode as RoomMode) ? (body.mode as RoomMode) : 'elimination'
    const lang: Lang = body.lang === 'en' || body.lang === 'ru' ? body.lang : 'zh'
    const theme: ThemeId = THEME_IDS.includes(body.theme as ThemeId) ? (body.theme as ThemeId) : 'general'
    const rawSettings = (body.settings || {}) as Partial<RoomSettings>
    const settings: RoomSettings = {
      wager: Boolean(rawSettings.wager),
      items: Boolean(rawSettings.items),
      audience: Boolean(rawSettings.audience) || mode === 'audience',
      botFill: Boolean(rawSettings.botFill),
      timeoutSec: Math.max(15, Math.min(90, Number(rawSettings.timeoutSec) || MODE_CFG[mode].timeout)),
    }
    const code = typeof body.code === 'string' ? body.code.toUpperCase().slice(0, 4) : ''
    if (!/^[A-Z0-9]{4}$/.test(code)) return json({ ok: false }, 400)

    const rawJudge = (body.judge || null) as Partial<JudgeConfig> | null
    const judge: JudgeConfig | null = rawJudge && typeof rawJudge.apiKey === 'string' && rawJudge.apiKey.trim()
      ? {
          provider: PROTOCOLS.includes(rawJudge.provider as JudgeConfig['provider'])
            ? (rawJudge.provider as JudgeConfig['provider'])
            : 'openai',
          baseUrl: String(rawJudge.baseUrl || '').slice(0, 300),
          model: String(rawJudge.model || '').slice(0, 120),
          apiKey: rawJudge.apiKey.trim().slice(0, 500),
          search: Boolean(rawJudge.search),
          searchEngines: String(rawJudge.searchEngines || '').slice(0, 300),
        }
      : null

    const now = Date.now()
    const state: RoomState = {
      v: 1,
      code,
      mode,
      lang,
      theme,
      settings,
      judge,
      phase: 'lobby',
      round: 0,
      chain: [THEME_STARTS[theme][lang]],
      notes: {},
      players: [],
      turnId: null,
      deadline: 0,
      botAt: 0,
      lastResult: null,
      roundResults: [],
      votes: { overturn: 0, uphold: 0, voters: [], pending: null },
      winner: null,
      hostId: '',
      log: [],
      createdAt: now,
      updatedAt: now,
    }
    await this.persist(state)
    // 大厅 2 小时无人时由 alarm 清理
    void this.state.storage.setAlarm(now + 2 * 60 * 60 * 1000)
    return json({ ok: true, code })
  }

  private async handleWs(request: Request, url: URL): Promise<Response> {
    if (request.headers.get('upgrade') !== 'websocket') return json({ ok: false, reason: 'upgrade' }, 426)
    const state = this.room
    if (!state) return json({ ok: false, reason: 'no-room' }, 404)

    const id = validId(url.searchParams.get('id') || '')
    if (!id) return json({ ok: false, reason: 'bad-id' }, 400)
    const name = cleanName(url.searchParams.get('name') || '')
    const spectate = url.searchParams.get('spectate') === '1'
    const cfg = MODE_CFG[state.mode]

    // 关掉同一玩家的旧连接，实现重连替换
    for (const ws of this.sockets()) {
      const att = (ws.deserializeAttachment?.() || null) as { id?: string } | null
      if (att?.id === id && (ws as unknown as { close?: (c?: number, r?: string) => void }).close) {
        try {
          ;(ws as unknown as { close: (c?: number, r?: string) => void }).close(4000, 'replaced')
        } catch {
          // ignore
        }
      }
    }

    let player = playerOf(state, id)
    if (player) {
      player.connected = true
      player.name = name || player.name
    } else {
      // 大厅里真人加入时，让一个 AI 离开，把座位还给人类
      if (!spectate && state.phase === 'lobby' && state.settings.botFill) {
        const bot = state.players.find((p) => p.bot)
        if (bot) {
          state.players = state.players.filter((p) => p !== bot)
          this.note(state, 'AI left for a human', 'system')
        }
      }
      const active = state.players.filter((p) => !p.spectator)
      // 开局后新加入的玩家只能是观众，避免中途插队改变比分
      const isSpectator = spectate || state.phase !== 'lobby' || active.length >= cfg.max
      const team: 'A' | 'B' | null = cfg.teams
        ? (state.players.filter((p) => p.team === 'A').length <= state.players.filter((p) => p.team === 'B').length ? 'A' : 'B')
        : null
      player = {
        id,
        name,
        score: 0,
        alive: !isSpectator,
        team,
        ready: false,
        connected: true,
        spectator: isSpectator,
        isHost: false,
        wager: 1,
        double: false,
        items: { skip: state.settings.items ? 1 : 0, double: state.settings.items ? 1 : 0 },
        submittedAt: 0,
        answer: '',
        eliminatedRound: 0,
      }
      state.players.push(player)
      this.note(state, `${name} joined`, 'join')
    }
    if (!state.hostId || !playerOf(state, state.hostId)?.connected) {
      const host =
        state.players.find((p) => p.connected && !p.spectator && !p.bot) ||
        state.players.find((p) => p.connected && !p.bot)
      state.hostId = host?.id ?? ''
    }
    for (const p of state.players) p.isHost = p.id === state.hostId

    const WSPair = (globalThis as unknown as { WebSocketPair: new () => Record<string, unknown> }).WebSocketPair
    const pair = new WSPair()
    const client = pair[0] as unknown as WebSocket
    const server = pair[1] as unknown as WebSocket

    ;(this.state as unknown as { acceptWebSocket: (ws: unknown) => void }).acceptWebSocket(server)
    try {
      ;(server as unknown as { serializeAttachment: (v: unknown) => void }).serializeAttachment({ id })
    } catch {
      // 某些运行时在 accept 前不能写 attachment；忽略即可
    }

    await this.persist(state)
    this.broadcast(state)
    return new Response(null, { status: 101, webSocket: client } as unknown as ResponseInit)
  }

  // ── WebSocket 事件 ─────────────────────────────────────

  async webSocketMessage(ws: unknown, message: unknown): Promise<void> {
    const state = this.room
    if (!state) return
    const att = ((ws as { deserializeAttachment?: () => unknown }).deserializeAttachment?.() || null) as { id?: string } | null
    const player = playerOf(state, att?.id ?? null)
    if (!player) return
    player.connected = true

    const text = typeof message === 'string' ? message : new TextDecoder().decode(message as ArrayBuffer)
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(text) as Record<string, unknown>
    } catch {
      return
    }
    const type = typeof msg.type === 'string' ? msg.type : ''

    switch (type) {
      case 'ping':
        this.sendTo(ws as { send(data: string): void }, { type: 'pong' })
        return
      case 'ready':
        player.ready = Boolean(msg.ready)
        break
      case 'start':
        if (player.id === state.hostId) this.start(state)
        break
      case 'again':
        if (player.id === state.hostId) this.resetToLobby(state)
        break
      case 'wager':
        if (
          state.settings.wager &&
          ((state.phase === 'turn' && state.turnId === player.id) ||
            (state.phase === 'submit' && player.submittedAt === 0))
        ) {
          player.wager = Math.max(1, Math.min(3, Number(msg.amount) || 1))
        }
        break
      case 'item':
        this.useItem(state, player, msg.item)
        break
      case 'skip':
        this.skipTurn(state, player)
        break
      case 'submit':
        await this.handleSubmit(state, player, typeof msg.word === 'string' ? msg.word : '')
        break
      case 'vote':
        this.handleVote(state, player, Boolean(msg.overturn))
        break
      case 'leave':
        player.connected = false
        this.armDisconnected(state, player)
        break
      default:
        break
    }

    await this.persist(state)
    this.broadcast(state)
  }

  async webSocketClose(ws: unknown): Promise<void> {
    const state = this.room
    if (!state) return
    const att = ((ws as { deserializeAttachment?: () => unknown }).deserializeAttachment?.() || null) as { id?: string } | null
    const player = playerOf(state, att?.id ?? null)
    if (player) {
      // 同一玩家可能已经用新连接重连：还有别的 socket 就保持在线
      const stillOnline = this.sockets().some((s) => {
        if (s === (ws as unknown)) return false
        const a = (s.deserializeAttachment?.() || null) as { id?: string } | null
        return a?.id === player.id
      })
      if (!stillOnline) player.connected = false
    }
    if (player && player.id === state.hostId && !player.connected) {
      const nextHost =
        state.players.find((p) => p.connected && !p.spectator && !p.bot) ||
        state.players.find((p) => p.connected && !p.bot)
      state.hostId = nextHost?.id ?? ''
      for (const p of state.players) p.isHost = p.id === state.hostId
    }
    if (player) this.armDisconnected(state, player)
    await this.persist(state)
    this.broadcast(state)
  }

  async webSocketError(ws: unknown): Promise<void> {
    await this.webSocketClose(ws)
  }

  // ── 游戏状态机 ─────────────────────────────────────────

  private resetPlayers(state: RoomState): void {
    for (const p of state.players) {
      p.score = 0
      p.alive = !p.spectator
      p.ready = Boolean(p.bot)
      p.wager = 1
      p.double = false
      p.submittedAt = 0
      p.answer = ''
      p.eliminatedRound = 0
      p.items = { skip: state.settings.items ? 1 : 0, double: state.settings.items ? 1 : 0 }
    }
    state.botAt = 0
  }

  private resetToLobby(state: RoomState): void {
    state.phase = 'lobby'
    state.round = 0
    state.chain = [THEME_STARTS[state.theme][state.lang]]
    state.notes = {}
    state.turnId = null
    state.deadline = 0
    state.botAt = 0
    state.lastResult = null
    state.roundResults = []
    state.votes = { overturn: 0, uphold: 0, voters: [], pending: null }
    state.winner = null
    // 回到大厅时移除 AI，下一局按人数重新补位
    state.players = state.players.filter((p) => !p.bot)
    this.resetPlayers(state)
    this.note(state, 'back to lobby', 'system')
  }

  /** 用明确标注的 AI 补足最低人数 */
  private fillBots(state: RoomState, count: number): void {
    const cfg = MODE_CFG[state.mode]
    const names = BOT_NAMES[state.lang]
    const styles: Array<NonNullable<Player['botStyle']>> = ['steady', 'chaotic', 'obscure']
    for (let i = 0; i < count; i++) {
      const idx = state.players.filter((p) => p.bot).length
      const team: 'A' | 'B' | null = cfg.teams
        ? (state.players.filter((p) => p.team === 'A').length <= state.players.filter((p) => p.team === 'B').length ? 'A' : 'B')
        : null
      state.players.push({
        id: `bot_${Date.now().toString(36)}_${i}`,
        name: names[idx % names.length]!,
        score: 0,
        alive: true,
        team,
        ready: true,
        connected: true,
        spectator: false,
        isHost: false,
        bot: true,
        botStyle: styles[idx % styles.length],
        wager: 1,
        double: false,
        items: { skip: state.settings.items ? 1 : 0, double: state.settings.items ? 1 : 0 },
        submittedAt: 0,
        answer: '',
        eliminatedRound: 0,
      })
    }
  }

  /** 标记下一次 AI/托管出招的时间；没有需要托管的玩家则清零 */
  private armBot(state: RoomState): void {
    state.botAt = 0
    if (!state.settings.botFill) return
    if (state.phase === 'turn') {
      const p = playerOf(state, state.turnId)
      if (p && (p.bot || !p.connected)) state.botAt = Date.now() + BOT_MS
      return
    }
    if (state.phase === 'submit') {
      const need = state.players.some(
        (p) => !p.spectator && p.alive && p.submittedAt === 0 && (p.bot || !p.connected),
      )
      if (need) state.botAt = Date.now() + BOT_MS
    }
  }

  /** 玩家中途断线/离开：如果正轮到他，安排 AI 接管一次 */
  private armDisconnected(state: RoomState, player: Player): void {
    if (!state.settings.botFill || player.spectator || !player.alive || player.connected) return
    const needsTurn = state.phase === 'turn' && state.turnId === player.id
    const needsSubmit = state.phase === 'submit' && player.submittedAt === 0
    if (!needsTurn && !needsSubmit) return
    state.botAt = Date.now() + BOT_MS
    this.schedule(state, state.deadline || Date.now() + state.settings.timeoutSec * 1000)
  }

  private start(state: RoomState): void {
    if (state.phase !== 'lobby') return
    const cfg = MODE_CFG[state.mode]
    let active = state.players.filter((p) => !p.spectator && p.connected)
    if (active.length < cfg.min) {
      if (!state.settings.botFill) return
      this.fillBots(state, cfg.min - active.length)
      active = state.players.filter((p) => !p.spectator && p.connected)
    }
    this.resetPlayers(state)
    state.phase = cfg.turn ? 'turn' : 'submit'
    state.round = 1
    state.chain = [THEME_STARTS[state.theme][state.lang]]
    state.notes = {}
    state.winner = null
    state.lastResult = null
    state.roundResults = []
    state.votes = { overturn: 0, uphold: 0, voters: [], pending: null }
    state.turnId = cfg.turn ? active[0]!.id : null
    this.armBot(state)
    this.schedule(state, Date.now() + state.settings.timeoutSec * 1000)
    this.note(state, 'game started', 'start')
  }

  private async handleSubmit(state: RoomState, player: Player, rawWord: string): Promise<void> {
    if (player.spectator || !player.alive) return
    const word = sanitizeText(rawWord, 48)
    if (!word) return
    if (state.chain.some((w) => norm(w) === norm(word))) {
      this.sendTo(this.socketOf(player.id) ?? { send: () => undefined }, { type: 'toast', code: 'duplicate' })
      return
    }

    if (state.phase === 'turn') {
      if (state.turnId !== player.id) return
      await this.judgeTurn(state, player, word)
      return
    }
    if (state.phase === 'submit') {
      if (player.submittedAt > 0) return
      await this.judgeRace(state, player, word)
    }
  }

  private socketOf(id: string): { send(data: string): void } | null {
    for (const ws of this.sockets()) {
      const att = (ws.deserializeAttachment?.() || null) as { id?: string } | null
      if (att?.id === id) return ws as { send(data: string): void }
    }
    return null
  }

  private async judgeCached(
    state: RoomState,
    prev: string,
    next: string,
  ): Promise<{ verdict: 'win' | 'lose' | 'unknown' | 'duplicate'; reason: string; emoji?: string; spice?: number }> {
    const key = verdictCacheKey(state.lang, prev, next, this.cfg.search, this.cfg.searchEngines, '')
    const hit = await doLookupVerdict(this.env, state.lang, prev, key)
    if (hit) {
      return { verdict: hit.verdict, reason: hit.reason, emoji: hit.emoji, spice: hit.spice }
    }
    const result = await judgePair({
      config: this.cfg,
      env: this.env,
      lang: state.lang,
      prev,
      next,
      used: state.chain,
    })
    if (result.verdict === 'win' || result.verdict === 'lose') {
      void doRecordVerdict(this.env, state.lang, prev, {
        key,
        next,
        verdict: result.verdict,
        reason: result.reason,
        emoji: result.emoji,
        spice: result.spice,
      })
    }
    return result
  }

  /** 单人判定：把结果落成回合 / 淘汰 */
  private async judgeTurn(state: RoomState, player: Player, word: string): Promise<void> {
    const prev = state.chain[state.chain.length - 1]!
    const roundAt = state.round
    const result = await this.judgeCached(state, prev, word)
    // 裁定期间可能已超时/换人：过期的结果直接丢弃，避免污染当前回合
    if (state.phase !== 'turn' || state.turnId !== player.id || state.round !== roundAt || !player.alive) return
    if (result.verdict === 'unknown') {
      const ws = this.socketOf(player.id)
      if (ws) this.sendTo(ws, { type: 'toast', code: 'unknown' })
      return
    }
    const verdict: 'win' | 'lose' = result.verdict === 'win' ? 'win' : 'lose'
    const rr: RoundResult = {
      playerId: player.id,
      word,
      verdict,
      reason: result.reason || '',
      emoji: result.emoji || '',
      spice: result.spice ?? 0,
      at: Date.now(),
    }
    player.submittedAt = Date.now()
    player.answer = word

    const hasVoters = state.settings.audience && this.votersOf(state, player.id).length > 0
    if (hasVoters) {
      state.votes = {
        overturn: 0,
        uphold: 0,
        voters: [],
        pending: {
          playerId: player.id,
          word,
          verdict,
          reason: rr.reason,
          emoji: rr.emoji,
          spice: rr.spice,
          wager: player.wager,
          double: player.double,
        },
      }
      state.roundResults = [rr]
      state.phase = 'vote'
      this.schedule(state, Date.now() + VOTE_MS)
      return
    }

    this.applyRoundResult(state, player, rr)
    this.afterRound(state)
  }

  private applyRoundResult(state: RoomState, player: Player, rr: RoundResult): void {
    state.roundResults = [rr]
    state.lastResult = rr
    if (rr.verdict === 'win') {
      const mult = (state.settings.wager ? player.wager : 1) * (state.settings.items && player.double ? 2 : 1)
      player.score += 1 * mult
      state.chain.push(rr.word)
      state.notes[norm(rr.word)] = { reason: rr.reason, emoji: rr.emoji, spice: rr.spice }
    } else {
      if (MODE_CFG[state.mode].turn) {
        player.alive = false
        player.eliminatedRound = state.round
      }
    }
    player.wager = 1
    player.double = false
  }

  private afterRound(state: RoomState): void {
    state.phase = 'reveal'
    this.schedule(state, Date.now() + 2_200)
    this.checkFinish(state)
  }

  private checkFinish(state: RoomState): void {
    if (state.phase === 'finished') return
    if (state.mode === 'duel') {
      const alive = aliveOf(state)
      if (alive.length <= 1) this.finish(state, alive[0]?.id ?? null)
      return
    }
    if (state.mode === 'elimination' || state.mode === 'audience') {
      const alive = aliveOf(state)
      if (alive.length <= 1) this.finish(state, alive[0]?.id ?? null)
      return
    }
    if (state.mode === 'team') {
      const a = teamAlive(state, 'A')
      const b = teamAlive(state, 'B')
      if (a === 0 || b === 0) this.finish(state, a > 0 ? 'team:A' : b > 0 ? 'team:B' : null)
      return
    }
    // buzzer / blind：先到 RACE_TARGET 或超轮次
    const top = [...state.players].filter((p) => !p.spectator).sort((x, y) => y.score - x.score)[0]
    if (top && top.score >= RACE_TARGET) this.finish(state, top.id)
    else if (state.round >= MAX_ROUNDS) this.finish(state, top?.id ?? null)
  }

  private finish(state: RoomState, winner: string | null): void {
    state.phase = 'finished'
    state.winner = winner
    state.deadline = 0
    state.botAt = 0
    this.note(state, 'game over', 'finish')
    // 30 分钟后清理空房间
    void this.state.storage.setAlarm(Date.now() + 30 * 60 * 1000)
  }

  private advance(state: RoomState): void {
    if (state.phase === 'finished') return
    state.round += 1
    state.roundResults = []
    state.votes = { overturn: 0, uphold: 0, voters: [], pending: null }
    const cfg = MODE_CFG[state.mode]
    for (const p of state.players) {
      p.submittedAt = 0
      p.answer = ''
      p.wager = 1
      p.double = false
    }
    if (cfg.turn) {
      state.phase = 'turn'
      state.turnId = nextTurn(state, state.turnId)
      if (!state.turnId) {
        this.finish(state, null)
        return
      }
    } else {
      state.phase = 'submit'
      // 抢答/盲投：沿用当前目标（chain 末尾）
    }
    this.armBot(state)
    this.schedule(state, Date.now() + state.settings.timeoutSec * 1000)
    this.checkFinish(state)
  }

  // ── 抢答 / 盲投 ─────────────────────────────────────────

  private async judgeRace(state: RoomState, player: Player, word: string): Promise<void> {
    const prev = state.chain[state.chain.length - 1]!
    const roundAt = state.round
    player.submittedAt = Date.now()
    player.answer = word
    const result = await this.judgeCached(state, prev, word)
    if (state.phase !== 'submit' || state.round !== roundAt) return
    if (result.verdict === 'unknown') {
      player.submittedAt = 0
      player.answer = ''
      const ws = this.socketOf(player.id)
      if (ws) this.sendTo(ws, { type: 'toast', code: 'unknown' })
      return
    }
    const rr: RoundResult = {
      playerId: player.id,
      word,
      verdict: result.verdict === 'win' ? 'win' : 'lose',
      reason: result.reason || '',
      emoji: result.emoji || '',
      spice: result.spice ?? 0,
      at: Date.now(),
    }

    if (state.mode === 'buzzer') {
      state.roundResults.push(rr)
      if (rr.verdict === 'win') {
        const mult = (state.settings.wager ? player.wager : 1) * (state.settings.items && player.double ? 2 : 1)
        player.score += mult
        state.chain.push(word)
        state.notes[norm(word)] = { reason: rr.reason, emoji: rr.emoji, spice: rr.spice }
        state.lastResult = rr
        state.phase = 'reveal'
        player.wager = 1
        player.double = false
        this.schedule(state, Date.now() + 2_200)
        this.checkFinish(state)
      }
      return
    }

    // blind：先收集，最后一起揭晓
    state.roundResults.push(rr)
    const active = state.players.filter((p) => !p.spectator && p.alive)
    if (active.every((p) => p.submittedAt > 0)) this.resolveBlind(state)
  }

  /** AI 选词：优先用玩家验证过的赢法，按人格决定稳健/整活/冷门 */
  private async pickBotWord(state: RoomState, player?: Player): Promise<string> {
    const prev = state.chain[state.chain.length - 1]!
    const used = new Set(state.chain.map((w) => norm(w)))
    const style = player?.botStyle ?? 'chaotic'
    const choose = (pool: string[]): string => {
      if (!pool.length) return ''
      if (style === 'steady') return pool[0]!
      if (style === 'obscure') return pool[pool.length - 1]!
      return pool[Math.floor(Math.random() * pool.length)]!
    }
    try {
      const rows = await doHints(this.env, state.lang, prev, state.chain, 8)
      const pool = rows.map((r) => r.word).filter((w) => w && !used.has(norm(w)))
      if (pool.length) return choose(pool)
    } catch {
      // DO 不可用时用兜底词
    }
    return choose(BOT_FALLBACK[state.lang].filter((w) => !used.has(norm(w))))
  }

  private async botTurn(state: RoomState, player: Player): Promise<void> {
    const word = await this.pickBotWord(state, player)
    if (!word) {
      const rr: RoundResult = {
        playerId: player.id,
        word: '',
        verdict: 'lose',
        reason: 'timeout',
        emoji: '',
        spice: 0,
        at: Date.now(),
      }
      this.applyRoundResult(state, player, rr)
      this.afterRound(state)
      return
    }
    this.note(state, `${player.name}: ${word}`, 'bot')
    await this.judgeTurn(state, player, word)
  }

  private async botSubmit(state: RoomState): Promise<void> {
    const candidates = state.players.filter(
      (p) => !p.spectator && p.alive && p.submittedAt === 0 && (p.bot || !p.connected),
    )
    for (const p of candidates) {
      if (state.phase !== 'submit') break
      const word = await this.pickBotWord(state, p)
      if (!word) continue
      await this.judgeRace(state, p, word)
    }
  }

  private resolveBlind(state: RoomState): void {
    const winners = state.roundResults
      .filter((r) => r.verdict === 'win')
      .sort((a, b) => a.at - b.at)
    if (winners.length) {
      const first = winners[0]!
      state.chain.push(first.word)
      state.notes[norm(first.word)] = { reason: first.reason, emoji: first.emoji, spice: first.spice }
      state.lastResult = first
      for (const w of winners) {
        const p = playerOf(state, w.playerId)
        if (p) {
          const mult = (state.settings.wager ? p.wager : 1) * (state.settings.items && p.double ? 2 : 1)
          p.score += mult
        }
      }
    } else {
      state.lastResult = null
    }
    for (const p of state.players) {
      p.wager = 1
      p.double = false
    }
    state.phase = 'reveal'
    this.schedule(state, Date.now() + 2_600)
    this.checkFinish(state)
  }

  // ── 观众投票 ───────────────────────────────────────────

  private votersOf(state: RoomState, excludeId: string): Player[] {
    return state.players.filter((p) => p.id !== excludeId && p.connected && !p.bot)
  }

  private handleVote(state: RoomState, player: Player, overturn: boolean): void {
    if (state.phase !== 'vote' || !state.votes.pending) return
    if (state.votes.pending.playerId === player.id) return
    if (state.votes.voters.includes(player.id)) return
    // 观众也可以投票；被淘汰的玩家也可以
    state.votes.voters.push(player.id)
    if (overturn) state.votes.overturn += 1
    else state.votes.uphold += 1

    const eligible = this.votersOf(state, state.votes.pending.playerId)
    if (state.votes.voters.length >= eligible.length) this.resolveVote(state, null)
  }

  private resolveVote(state: RoomState, forced: boolean | null): void {
    const pending = state.votes.pending
    if (!pending) return
    const overturn = forced === null ? state.votes.overturn > state.votes.uphold : forced
    const actor = playerOf(state, pending.playerId)
    state.votes.pending = null
    if (!actor) {
      this.advance(state)
      return
    }
    const rr: RoundResult = {
      playerId: actor.id,
      word: pending.word,
      verdict: pending.verdict,
      reason: pending.reason,
      emoji: pending.emoji,
      spice: pending.spice,
      at: Date.now(),
    }
    actor.wager = pending.wager
    actor.double = pending.double
    if (overturn) {
      rr.verdict = pending.verdict === 'win' ? 'lose' : 'win'
      this.note(state, `vote overturned: ${pending.word}`, 'vote')
    } else {
      this.note(state, `vote upheld: ${pending.word}`, 'vote')
    }
    this.applyRoundResult(state, actor, rr)
    this.afterRound(state)
  }

  // ── 道具 / 跳过 ────────────────────────────────────────

  private useItem(state: RoomState, player: Player, item: unknown): void {
    if (!state.settings.items) return
    const canAct =
      (state.phase === 'turn' && state.turnId === player.id) ||
      (state.phase === 'submit' && player.submittedAt === 0)
    if (!canAct) return
    if (item === 'double' && player.items.double > 0) {
      player.items.double -= 1
      player.double = true
    }
  }

  private skipTurn(state: RoomState, player: Player): void {
    if (!state.settings.items) return
    if (state.phase !== 'turn' || state.turnId !== player.id) return
    if (player.items.skip <= 0) return
    player.items.skip -= 1
    state.turnId = nextTurn(state, player.id)
    this.schedule(state, Date.now() + state.settings.timeoutSec * 1000)
    this.note(state, `${player.name} skipped`, 'item')
  }

  // ── 定时器 ─────────────────────────────────────────────

  async alarm(): Promise<void> {
    const state = this.room
    if (!state) {
      // 没有房间数据：什么都不做（实例会被自动回收）
      return
    }
    const now = Date.now()

    if (state.phase === 'finished') {
      const anyConnected = state.players.some((p) => p.connected)
      if (!anyConnected || now - state.updatedAt > 30 * 60 * 1000) {
        this.room = null
        await this.state.storage.deleteAll?.()
      }
      return
    }

    if (state.phase === 'lobby') {
      const anyConnected = state.players.some((p) => p.connected)
      if (!anyConnected && now - state.updatedAt > 2 * 60 * 60 * 1000) {
        this.room = null
        await this.state.storage.deleteAll?.()
      }
      return
    }

    if (now < state.deadline && state.botAt && now >= state.botAt) {
      state.botAt = 0
      let acted = false
      if (state.phase === 'turn') {
        const p = playerOf(state, state.turnId)
        if (p && (p.bot || (!p.connected && state.settings.botFill))) {
          await this.botTurn(state, p)
          acted = true
        }
      } else if (state.phase === 'submit') {
        await this.botSubmit(state)
        acted = true
      }
      if (acted) {
        await this.persist(state)
        this.broadcast(state)
        return
      }
    }

    if (now < state.deadline) {
      void this.state.storage.setAlarm(state.deadline + 150)
      return
    }

    if (state.phase === 'vote') {
      this.resolveVote(state, null)
    } else if (state.phase === 'reveal') {
      this.advance(state)
    } else if (state.phase === 'turn') {
      const p = playerOf(state, state.turnId)
      if (p) {
        const rr: RoundResult = {
          playerId: p.id,
          word: '',
          verdict: 'lose',
          reason: 'timeout',
          emoji: '',
          spice: 0,
          at: now,
        }
        this.applyRoundResult(state, p, rr)
      }
      this.afterRound(state)
    } else if (state.phase === 'submit') {
      if (state.mode === 'blind') this.resolveBlind(state)
      else this.advance(state)
    }

    await this.persist(state)
    this.broadcast(state)
  }
}
