import { useEffect, useMemo, useRef, useState } from 'react'
import { Bot, Check, Copy, Crown, Eye, LogOut, Play, Radio, Send, UserPlus, Users } from 'lucide-react'
import { useT, type Lang } from '@/lib/i18n'
import {
  THEME_IDS,
  markAchievement,
  readPlayerName,
  roomSpectateUrl,
  weeklyThemeId,
  writePlayerName,
  type ThemeId,
} from '@/lib/beats-game'
import { trackBeat } from '@/lib/beats-analytics'

/**
 * 多人房间 UI：创建/加入 + 房间内实时对战。
 * 所有规则由 BeatsRoomDO 裁决，这里只渲染公开状态并发送动作。
 */

type RoomMode = 'duel' | 'elimination' | 'team' | 'buzzer' | 'blind' | 'audience'
type Phase = 'lobby' | 'turn' | 'submit' | 'vote' | 'reveal' | 'finished'

interface RoomPlayer {
  id: string
  name: string
  score: number
  alive: boolean
  team: 'A' | 'B' | null
  ready: boolean
  connected: boolean
  isHost: boolean
  spectator: boolean
  /** 明确标注的 AI 补位玩家 */
  bot?: boolean
  botStyle?: 'steady' | 'chaotic' | 'obscure'
  answered: boolean
  answer: string
  wager: number
  double: boolean
  items: { skip: number; double: number }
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

interface RoomData {
  code: string
  mode: RoomMode
  lang: Lang
  theme: ThemeId
  settings: { wager: boolean; items: boolean; audience: boolean; botFill: boolean; timeoutSec: number }
  phase: Phase
  round: number
  chain: string[]
  notes: Record<string, { reason: string; emoji: string; spice: number }>
  turnId: string | null
  deadline: number
  lastResult: RoundResult | null
  roundResults: RoundResult[]
  votes: { overturn: number; uphold: number; voters: string[]; pending: { playerId: string; word: string; verdict: 'win' | 'lose' } | null }
  winner: string | null
  hostId: string
  players: RoomPlayer[]
  youId: string | null
  log: Array<{ at: number; kind: string; text: string }>
  cfg: { min: number; max: number; turn: boolean; teams: boolean; audience: boolean; timeout: number }
  raceTarget: number
  maxRounds: number
}

const MODES: RoomMode[] = ['elimination', 'duel', 'team', 'buzzer', 'blind', 'audience']

const PLAYER_ID_KEY = 'sg-beats-player-id'

function playerId(): string {
  try {
    const cur = localStorage.getItem(PLAYER_ID_KEY)
    if (cur && /^[A-Za-z0-9_-]{6,40}$/.test(cur)) return cur
    const next = (crypto.randomUUID?.() || `p-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)
    localStorage.setItem(PLAYER_ID_KEY, next)
    return next
  } catch {
    return `p-${Date.now()}`
  }
}

function cn(...v: Array<string | false | null | undefined>): string {
  return v.filter(Boolean).join(' ')
}

export function BeatsRoom({
  lang,
  code,
  onCodeChange,
  onExit,
}: {
  lang: Lang
  code: string | null
  onCodeChange: (code: string | null) => void
  onExit: () => void
}) {
  const t = useT()
  const [name, setName] = useState(() => readPlayerName())
  const [mode, setMode] = useState<RoomMode>('elimination')
  const [theme, setTheme] = useState<ThemeId>(() => weeklyThemeId())
  const [wager, setWager] = useState(false)
  const [items, setItems] = useState(false)
  const [audience, setAudience] = useState(false)
  const [botFill, setBotFill] = useState(true)
  const [joinCode, setJoinCode] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [spectateCopied, setSpectateCopied] = useState(false)
  const [wantSpectate, setWantSpectate] = useState(() => {
    if (typeof location === 'undefined') return false
    return new URLSearchParams(location.search).get('spectate') === '1'
  })
  const composingRef = useRef(false)
  const weekly = weeklyThemeId()

  const [room, setRoom] = useState<RoomData | null>(null)
  const [connected, setConnected] = useState(false)
  const [input, setInput] = useState('')
  const [now, setNow] = useState(Date.now())
  const [toast, setToast] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const wsRef = useRef<WebSocket | null>(null)
  const [myId] = useState(() => playerId())

  const me = room?.players.find((p) => p.id === myId) || null
  const isHost = Boolean(room && room.hostId === myId)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 2600)
    return () => window.clearTimeout(timer)
  }, [toast])

  // WebSocket 连接（房间码变化时重建）
  useEffect(() => {
    if (!code) return
    let closed = false
    let retry: number | null = null

    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws'
      const qs = new URLSearchParams({ code, id: myId, name: name || 'Player' })
      if (wantSpectate) qs.set('spectate', '1')
      const ws = new WebSocket(`${proto}://${location.host}/api/beats/room?${qs.toString()}`)
      wsRef.current = ws
      ws.onopen = () => setConnected(true)
      ws.onclose = () => {
        setConnected(false)
        if (!closed) retry = window.setTimeout(connect, 2000)
      }
      ws.onerror = () => setConnected(false)
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(String(ev.data)) as { type?: string; state?: RoomData; code?: string }
          if (data.type === 'state' && data.state) setRoom(data.state)
          else if (data.type === 'toast' && data.code) setToast(t(`beats.room.toast.${data.code}`))
        } catch {
          // ignore
        }
      }
    }
    connect()
    const ping = window.setInterval(() => {
      try {
        wsRef.current?.send(JSON.stringify({ type: 'ping' }))
      } catch {
        // ignore
      }
    }, 25_000)
    return () => {
      closed = true
      window.clearInterval(ping)
      if (retry) window.clearTimeout(retry)
      try {
        wsRef.current?.close()
      } catch {
        // ignore
      }
      wsRef.current = null
      setConnected(false)
      setRoom(null)
    }
    // name 变化不重建连接（服务端只用于首连昵称）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, wantSpectate])

  const send = (payload: Record<string, unknown>) => {
    try {
      wsRef.current?.send(JSON.stringify(payload))
    } catch {
      setToast(t('beats.room.toast.offline'))
    }
  }

  const saveName = (v: string) => {
    setName(v)
    writePlayerName(v)
  }

  const create = async () => {
    if (creating) return
    setCreating(true)
    setError(null)
    try {
      const res = await fetch('/api/beats/room', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          lang,
          theme,
          settings: { wager, items, audience: audience || mode === 'audience', botFill, timeoutSec: undefined },
        }),
      })
      const data = (await res.json()) as { ok?: boolean; code?: string; error?: string }
      if (!data.ok || !data.code) {
        setError(t('beats.room.unavailable'))
        return
      }
      trackBeat('room_create', { mode })
      setWantSpectate(false)
      onCodeChange(data.code)
    } catch {
      setError(t('beats.room.unavailable'))
    } finally {
      setCreating(false)
    }
  }

  const join = () => {
    const c = joinCode.trim().toUpperCase()
    if (!/^[A-Z0-9]{4}$/.test(c)) {
      setError(t('beats.room.badCode'))
      return
    }
    setError(null)
    trackBeat('room_join', { code: c })
    setWantSpectate(false)
    onCodeChange(c)
  }

  const copyLink = async () => {
    const url = `${location.origin}/play/beats?room=${code}`
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setToast(t('beats.room.copyFail'))
    }
  }

  const copySpectate = async () => {
    if (!code) return
    try {
      await navigator.clipboard.writeText(roomSpectateUrl(code))
      setSpectateCopied(true)
      window.setTimeout(() => setSpectateCopied(false), 1800)
    } catch {
      setToast(t('beats.room.copyFail'))
    }
  }

  const secsLeft = room && room.deadline > 0 ? Math.max(0, Math.ceil((room.deadline - now) / 1000)) : 0

  const submit = () => {
    const word = input.trim()
    if (!word) return
    send({ type: 'submit', word })
    setInput('')
  }

  const myTurn = Boolean(room && room.phase === 'turn' && room.turnId === myId)
  const canSubmit = Boolean(room && (myTurn || (room.phase === 'submit' && me && !me.answered && !me.spectator)))
  const voterEligible = Boolean(
    room && room.phase === 'vote' && room.votes.pending && room.votes.pending.playerId !== myId && !room.votes.voters.includes(myId),
  )

  const winnerText = useMemo(() => {
    if (!room?.winner) return ''
    if (room.winner.startsWith('team:')) {
      return room.winner === 'team:A' ? t('beats.room.teamA') : t('beats.room.teamB')
    }
    return room.players.find((p) => p.id === room.winner)?.name || ''
  }, [room, t])

  const highlights = useMemo(() => {
    if (!room) return []
    return [...room.roundResults]
      .filter((r) => r.verdict === 'win')
      .sort((a, b) => (b.spice ?? 0) - (a.spice ?? 0))
      .slice(0, 3)
  }, [room])

  // ── 创建 / 加入面板 ─────────────────────────────────────
  if (!code) {
    return (
      <div className="beats-room">
        <div className="beats-room-head">
          <h2><Users size={18} /> {t('beats.room.title')}</h2>
          <button type="button" className="ghost-button" onClick={onExit}>{t('beats.tabs.solo')}</button>
        </div>

        <div className="beats-room-form">
          <label>{t('beats.room.name')}</label>
          <input value={name} onChange={(e) => saveName(e.target.value)} maxLength={16} placeholder={t('beats.room.name.ph')} />

          <label>{t('beats.room.mode')}</label>
          <div className="beats-mode-grid">
            {MODES.map((m) => (
              <button
                key={m}
                type="button"
                className={cn('beats-mode', mode === m && 'cur')}
                onClick={() => setMode(m)}
              >
                <strong>{t(`beats.room.mode.${m}`)}</strong>
                <span>{t(`beats.room.mode.${m}.desc`)}</span>
              </button>
            ))}
          </div>

          <label>
            {t('beats.room.theme')}
            <em className="beats-weekly-badge">{t('beats.room.theme.weekly', { theme: t(`beats.room.theme.${weekly}`) })}</em>
          </label>
          <div className="beats-chip-row">
            <button
              type="button"
              className={cn('beats-chip-btn', theme === weekly && 'cur weekly')}
              onClick={() => setTheme(weekly)}
            >
              ★ {t('beats.room.theme.weekly.short')}
            </button>
            {THEME_IDS.map((th) => (
              <button key={th} type="button" className={cn('beats-chip-btn', theme === th && 'cur')} onClick={() => setTheme(th)}>
                {t(`beats.room.theme.${th}`)}
              </button>
            ))}
          </div>

          <div className="beats-toggles">
            <label className="beats-toggle">
              <input type="checkbox" checked={wager} onChange={(e) => setWager(e.target.checked)} />
              <span>{t('beats.room.settings.wager')}</span>
            </label>
            <label className="beats-toggle">
              <input type="checkbox" checked={items} onChange={(e) => setItems(e.target.checked)} />
              <span>{t('beats.room.settings.items')}</span>
            </label>
            <label className="beats-toggle">
              <input type="checkbox" checked={audience || mode === 'audience'} disabled={mode === 'audience'} onChange={(e) => setAudience(e.target.checked)} />
              <span>{t('beats.room.settings.audience')}</span>
            </label>
            <label className="beats-toggle">
              <input type="checkbox" checked={botFill} onChange={(e) => setBotFill(e.target.checked)} />
              <span>{t('beats.room.settings.botFill')}</span>
            </label>
          </div>

          <button type="button" className="primary-button" onClick={() => void create()} disabled={creating || !name.trim()}>
            <Play size={15} /> {creating ? t('beats.room.creating') : t('beats.room.create')}
          </button>

          <div className="beats-room-divider">{t('beats.room.or')}</div>

          <div className="beats-join-row">
            <input
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase().slice(0, 4))}
              placeholder={t('beats.room.code.ph')}
              maxLength={4}
              className="beats-code-input"
            />
            <button type="button" className="ghost-button" onClick={join} disabled={joinCode.length !== 4}>
              <UserPlus size={15} /> {t('beats.room.join')}
            </button>
          </div>
          {error ? <p className="beats-error">{error}</p> : null}
        </div>
      </div>
    )
  }

  // ── 房间内 ─────────────────────────────────────────────
  return (
    <div className="beats-room">
      <div className="beats-room-head">
        <h2>
          <Radio size={16} className={connected ? 'beats-live' : ''} />
          {t('beats.room.code')} <code>{code}</code>
        </h2>
        <div className="beats-room-head-actions">
          <button type="button" className="ghost-button" onClick={() => void copyLink()}>
            {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? t('beats.room.copied') : t('beats.room.copy')}
          </button>
          <button type="button" className="ghost-button" onClick={() => void copySpectate()}>
            {spectateCopied ? <Check size={14} /> : <Eye size={14} />} {spectateCopied ? t('beats.room.spectate.copied') : t('beats.room.spectate')}
          </button>
          <button type="button" className="ghost-button" onClick={() => onCodeChange(null)}>
            <LogOut size={14} /> {t('beats.room.leave')}
          </button>
        </div>
      </div>

      {!connected ? <p className="beats-error">{t('beats.room.reconnecting')}</p> : null}
      {toast ? <p className="beats-toast" role="status" aria-live="polite">{toast}</p> : null}

      {room ? (
        <>
          <div className="beats-room-meta">
            <span>{t(`beats.room.mode.${room.mode}`)}</span>
            <span>{t(`beats.room.theme.${room.theme}`)}</span>
            <span>{t('beats.room.round', { n: room.round })}</span>
            <span>{t('beats.room.timeout', { n: room.settings.timeoutSec })}</span>
            {room.players.some((p) => p.spectator) ? (
              <span>{t('beats.room.spectators', { n: room.players.filter((p) => p.spectator).length })}</span>
            ) : null}
            {room.phase !== 'lobby' && room.phase !== 'finished' ? (
              <strong className={cn('beats-clock', secsLeft <= 5 && 'urgent')}>{secsLeft}s</strong>
            ) : null}
          </div>

          {me?.spectator ? <p className="beats-banner">{t('beats.room.spectating')}</p> : null}

          <div className="beats-room-players">
            {room.players.map((p) => (
              <div
                key={p.id}
                className={cn(
                  'beats-player',
                  !p.alive && 'dead',
                  p.id === room.turnId && room.phase === 'turn' && 'turn',
                  p.id === myId && 'you',
                  p.spectator && 'spectator',
                )}
              >
                <span className="beats-player-name">
                  {p.isHost ? <Crown size={12} /> : null}
                  {p.name}
                  {p.id === myId ? ` · ${t('beats.room.you')}` : ''}
                </span>
                <span className="beats-player-score">{p.score}</span>
                <span className="beats-player-tags">
                  {p.bot ? <em className="bot"><Bot size={10} /> AI</em> : null}
                  {p.team ? <em>{p.team}</em> : null}
                  {!p.alive ? <em className="out">{t('beats.room.out')}</em> : null}
                  {p.spectator ? <em>{t('beats.room.spectator')}</em> : null}
                  {!p.connected ? <em className="out">off</em> : null}
                  {p.answered && room.phase === 'submit' ? <em className="ok">✓</em> : null}
                </span>
              </div>
            ))}
          </div>

          <div className="beats-chain" aria-live="polite">
            {room.chain.map((item, i) => (
              <span key={`${item}-${i}`} className={cn('beats-chip', i === room.chain.length - 1 && 'cur')}>
                {item}
              </span>
            ))}
          </div>

          {room.phase !== 'lobby' && room.phase !== 'finished' ? (
            <div className="beats-room-target">
              <span>{t('beats.current')}</span>
              <strong>{room.chain[room.chain.length - 1]}</strong>
            </div>
          ) : null}

          {room.phase === 'lobby' ? (
            <div className="beats-room-panel">
              <p>{t('beats.room.lobby.desc', { n: room.cfg.min })}</p>
              <div className="beats-actions">
                <button type="button" className="ghost-button" onClick={() => send({ type: 'ready', ready: !me?.ready })}>
                  {me?.ready ? t('beats.room.unready') : t('beats.room.ready')}
                </button>
                {isHost ? (
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => {
                      const active = room.players.filter((p) => !p.spectator && p.connected).length
                      if (active < room.cfg.min) {
                        setToast(t('beats.room.needMore', { n: room.cfg.min }))
                        return
                      }
                      send({ type: 'start' })
                      markAchievement('mmo-host')
                    }}
                  >
                    <Play size={15} /> {t('beats.room.start')}
                  </button>
                ) : (
                  <p className="beats-tip">{t('beats.room.waitingHost')}</p>
                )}
              </div>
            </div>
          ) : null}

          {room.phase === 'vote' && room.votes.pending ? (
            <div className="beats-room-panel vote">
              <h3>{t('beats.room.vote.title', { word: room.votes.pending.word })}</h3>
              <p className="beats-tip">
                {room.votes.pending.verdict === 'win' ? t('beats.room.vote.win') : t('beats.room.vote.lose')}
              </p>
              <div className="beats-vote-count">
                <span>🔄 {room.votes.overturn}</span>
                <span>✅ {room.votes.uphold}</span>
              </div>
              {voterEligible ? (
                <div className="beats-actions">
                  <button type="button" className="ghost-button" onClick={() => send({ type: 'vote', overturn: true })}>
                    {t('beats.room.vote.overturn')}
                  </button>
                  <button type="button" className="primary-button" onClick={() => send({ type: 'vote', overturn: false })}>
                    {t('beats.room.vote.uphold')}
                  </button>
                </div>
              ) : (
                <p className="beats-tip">{t('beats.room.vote.waiting')}</p>
              )}
            </div>
          ) : null}

          {room.phase === 'reveal' && room.lastResult ? (
            <p className={cn('beats-reason', room.lastResult.verdict === 'win' ? 'win' : 'lose')} role="status" aria-live="polite">
              {room.lastResult.word ? `${room.lastResult.word} · ` : ''}
              {room.lastResult.reason || (room.lastResult.verdict === 'win' ? t('beats.win.default') : t('beats.lose.default'))}
            </p>
          ) : null}

          {room.phase === 'finished' ? (
            <div className="beats-over">
              <h2>{t('beats.room.winner')}：{winnerText || '—'}</h2>
              <p className="beats-over-desc">{t('beats.room.final', { n: room.round })}</p>
              {highlights.length ? (
                <div className="beats-highlights">
                  <h3>{t('beats.room.highlights')}</h3>
                  <p className="beats-tip">{t('beats.room.autopsy', { word: highlights[0]!.word, n: highlights[0]!.spice ?? 0 })}</p>
                  <ol>
                    {highlights.map((r, i) => (
                      <li key={`${r.at}-${r.playerId}-${r.word}`}>
                        <span>{i + 1}</span>
                        <strong>{r.word}</strong>
                        <em>{t('beats.room.spice', { n: r.spice ?? 0 })}</em>
                        <small>{room.players.find((p) => p.id === r.playerId)?.name || '—'}</small>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}
              <div className="beats-actions">
                {isHost ? (
                  <button type="button" className="primary-button" onClick={() => send({ type: 'again' })}>
                    {t('beats.room.again')}
                  </button>
                ) : null}
                <button type="button" className="ghost-button" onClick={() => void copyLink()}>
                  <Copy size={14} /> {t('beats.room.copy')}
                </button>
              </div>
            </div>
          ) : null}

          {(room.phase === 'turn' || room.phase === 'submit') ? (
            <form
              className="beats-form"
              aria-busy={!connected}
              onSubmit={(e) => {
                e.preventDefault()
                if (composingRef.current) return
                submit()
              }}
            >
              {room.phase === 'turn' && !myTurn ? (
                <p className="beats-tip">
                  {t('beats.room.waitingFor', { name: room.players.find((p) => p.id === room.turnId)?.name || '…' })}
                </p>
              ) : null}
              {room.phase === 'submit' ? (
                <p className="beats-tip">
                  {t('beats.room.submitted', {
                    n: room.players.filter((p) => !p.spectator && p.answered).length,
                    m: room.players.filter((p) => !p.spectator && p.alive).length,
                  })}
                </p>
              ) : null}
              {canSubmit ? (
                <>
                  <div className="beats-input-row">
                    <input
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onCompositionStart={() => { composingRef.current = true }}
                      onCompositionEnd={() => { composingRef.current = false }}
                      maxLength={48}
                      placeholder={t('beats.placeholder')}
                      autoComplete="off"
                      spellCheck={false}
                      enterKeyHint="send"
                    />
                    <button type="submit" className="primary-button" disabled={!input.trim()}>
                      <Send size={15} /> {t('beats.submit')}
                    </button>
                  </div>
                  {room.settings.wager && canSubmit ? (
                    <div className="beats-chip-row">
                      <span className="beats-tip">{t('beats.room.wager')}</span>
                      {[1, 2, 3].map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={cn('beats-chip-btn', me?.wager === n && 'cur')}
                          onClick={() => send({ type: 'wager', amount: n })}
                        >
                          ×{n}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {room.settings.items && canSubmit ? (
                    <div className="beats-actions">
                      {myTurn ? (
                        <button
                          type="button"
                          className="ghost-button"
                          disabled={(me?.items.skip ?? 0) <= 0}
                          onClick={() => send({ type: 'skip' })}
                        >
                          {t('beats.room.item.skip')} ({me?.items.skip ?? 0})
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="ghost-button"
                        disabled={(me?.items.double ?? 0) <= 0 || Boolean(me?.double)}
                        onClick={() => send({ type: 'item', item: 'double' })}
                      >
                        {t('beats.room.item.double')} ({me?.items.double ?? 0})
                      </button>
                    </div>
                  ) : null}
                </>
              ) : null}
            </form>
          ) : null}

          <details className="beats-room-log">
            <summary>{t('beats.room.log')}</summary>
            <ul>
              {room.log.map((l, i) => (
                <li key={`${l.at}-${i}`}>{l.text}</li>
              ))}
            </ul>
          </details>
        </>
      ) : (
        <p className="beats-tip">{t('beats.room.connecting')}</p>
      )}
    </div>
  )
}
