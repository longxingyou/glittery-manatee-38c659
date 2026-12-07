/**
 * 小游戏匿名埋点（不采集词内容、不采集账号）。
 *
 * 设计：
 * - 只在浏览器生成/读取一个匿名 clientId；
 * - 事件先入队，批量 POST 到 /api/beats/event，页面隐藏时用 keepalive 补发；
 * - 任何失败静默丢弃，绝不影响游戏。
 */

export type BeatEventName =
  | 'session_start'
  | 'round'
  | 'run_end'
  | 'hint'
  | 'share'
  | 'room_create'
  | 'room_join'
  | 'judge_error'
  | 'board_submit'
  | 'daily_finish'

type EventProps = Record<string, string | number | boolean | undefined>

const CLIENT_KEY = 'sg-beats-client-id'
const FLUSH_MS = 8000
const MAX_BATCH = 20

let queue: Array<{ name: BeatEventName; props: EventProps }> = []
let timer: number | null = null
let listenersBound = false

function randomId(): string {
  try {
    if (crypto.randomUUID) return crypto.randomUUID().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)
  } catch {
    // ignore
  }
  return `c-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function beatClientId(): string {
  if (typeof window === 'undefined') return ''
  try {
    const cur = localStorage.getItem(CLIENT_KEY)
    if (cur && /^[A-Za-z0-9_-]{6,40}$/.test(cur)) return cur
    const next = randomId()
    localStorage.setItem(CLIENT_KEY, next)
    return next
  } catch {
    return ''
  }
}

function send(events: Array<{ name: BeatEventName; props: EventProps }>, keepalive = false): void {
  if (typeof window === 'undefined' || !events.length) return
  const body = JSON.stringify({ clientId: beatClientId(), events })
  try {
    void fetch('/api/beats/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive,
    }).catch(() => undefined)
  } catch {
    // ignore
  }
}

export function flushBeatEvents(keepalive = false): void {
  if (!queue.length) return
  const batch = queue.splice(0, MAX_BATCH)
  send(batch, keepalive)
  if (queue.length) scheduleFlush()
}

function scheduleFlush(): void {
  if (typeof window === 'undefined' || timer !== null) return
  timer = window.setTimeout(() => {
    timer = null
    flushBeatEvents()
  }, FLUSH_MS)
}

function bindListeners(): void {
  if (listenersBound || typeof document === 'undefined') return
  listenersBound = true
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushBeatEvents(true)
  })
  window.addEventListener('pagehide', () => flushBeatEvents(true))
}

/** 记录一个匿名事件；props 只允许标量，禁止传词内容 */
export function trackBeat(name: BeatEventName, props: EventProps = {}): void {
  if (typeof window === 'undefined') return
  bindListeners()
  const clean: EventProps = {}
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === 'string') clean[k] = v.slice(0, 40)
    else if (typeof v === 'number' && Number.isFinite(v)) clean[k] = Math.round(v)
    else if (typeof v === 'boolean') clean[k] = v
  }
  queue.push({ name, props: clean })
  if (queue.length >= MAX_BATCH) flushBeatEvents()
  else scheduleFlush()
}
