import * as React from 'react'

import { useT } from '@/lib/i18n'

/**
 * 阅读小屋的 ASCII 小游戏：LOAF RUN。
 *
 * 设计参考了终端里常见的 ASCII 小游戏做法（flappy-bird-tui 之类的 TUI 游戏）：
 * 固定逻辑坐标、AABB 碰撞、渐进速度、最高分持久化，以及只用字符画精灵。
 * 主角不是站立的猫，而是 miso 的“猫 loaf”：整只猫趴成一块，靠弹跳越过
 * 404 / TODO / 合并冲突，顺便收集 `{ }`。
 *
 * 渲染策略：障碍与金币的「增删」走 React state（每秒一两次），每帧位移、
 * 分数与速度直接写 DOM ref，避免 60fps 重渲染整棵组件树。
 */

type Obstacle = { id: number; x: number; w: number; h: number; label: string; tone: string }
type Token = { id: number; x: number; y: number; label: string; taken: boolean }
type Status = 'ready' | 'running' | 'over'
type Floater = { id: number; x: number; y: number; label: string }
type DailyRecord = { date: string; best: number; streak: number; last: string }

const BEST_KEY = 'sg:cabin-runner-best'
const DAILY_KEY = 'sg:cabin-runner-daily'
const TOKEN_POINTS = 10
const OBSTACLES = [
  { label: '404', tone: 'red' },
  { label: 'TODO', tone: 'yellow' },
  { label: 'npm ERR!', tone: 'red' },
  { label: '<<<<<<<', tone: 'purple' },
  { label: 'undefined', tone: 'blue' },
  { label: 'CONFLICT', tone: 'orange' },
  { label: 'EADDRINUSE', tone: 'red' },
] as const
const TOKENS = ['{ }', '=>', '//', '( )']

const LOAF = '(=^･ω･^=)'
const LOAF_AIR = '(=^oωo^=)'

const CODE_LINES = [
  'const garden = await grow({ soil, light })',
  'if (bug) { commit("fix: keep running") }',
  'while (curious) { read(); write(); repeat() }',
  'type Cat = { loaf: true; whiskers: "=" }',
].join('\n')

/** 本地日历日（YYYY-MM-DD），与访客时区一致。 */
function localDay(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function shiftDay(day: string, delta: number): string {
  const [year, month, date] = day.split('-').map(Number)
  const shifted = new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1)
  shifted.setDate(shifted.getDate() + delta)
  return localDay(shifted)
}

function readDaily(): DailyRecord {
  const empty: DailyRecord = { date: '', best: 0, streak: 0, last: '' }
  try {
    const parsed = JSON.parse(window.localStorage.getItem(DAILY_KEY) || 'null') as Partial<DailyRecord> | null
    if (!parsed || typeof parsed !== 'object') return empty
    return {
      date: typeof parsed.date === 'string' ? parsed.date : '',
      best: Number.isFinite(parsed.best) ? Math.max(0, Number(parsed.best)) : 0,
      streak: Number.isFinite(parsed.streak) ? Math.max(0, Number(parsed.streak)) : 0,
      last: typeof parsed.last === 'string' ? parsed.last : '',
    }
  } catch {
    return empty
  }
}

function writeDaily(record: DailyRecord): void {
  try {
    window.localStorage.setItem(DAILY_KEY, JSON.stringify(record))
  } catch {
    /* 隐私模式忽略 */
  }
}

function padScore(value: number): string {
  return String(value).padStart(4, '0')
}

export function CabinRunner({ onClose }: { onClose: () => void }) {
  const t = useT()
  const [status, setStatus] = React.useState<Status>('ready')
  const [score, setScore] = React.useState(0)
  const [best, setBest] = React.useState(0)
  const [daily, setDaily] = React.useState({ best: 0, streak: 0 })
  const [ducking, setDucking] = React.useState(false)
  const [scene, setScene] = React.useState<{ obstacles: Obstacle[]; tokens: Token[] }>({ obstacles: [], tokens: [] })
  const [floaters, setFloaters] = React.useState<Floater[]>([])
  const [hit, setHit] = React.useState(false)

  const stateRef = React.useRef({
    status: 'ready' as Status,
    y: 0,
    vy: 0,
    jumps: 0,
    ducking: false,
    time: 0,
    dist: 0,
    bonus: 0,
    score: 0,
    speed: 1,
    spawnIn: 0.9,
    tokenIn: 1.6,
    nextId: 1,
    obstacles: [] as Obstacle[],
    tokens: [] as Token[],
  })

  const dailyRef = React.useRef<DailyRecord>({ date: '', best: 0, streak: 0, last: '' })
  const scoreRef = React.useRef<HTMLElement | null>(null)
  const speedRef = React.useRef<HTMLElement | null>(null)
  const catRef = React.useRef<HTMLPreElement | null>(null)
  const shadowRef = React.useRef<HTMLSpanElement | null>(null)
  const obstacleEls = React.useRef(new Map<number, HTMLSpanElement>())
  const tokenEls = React.useRef(new Map<number, HTMLSpanElement>())
  const floaterSeq = React.useRef(0)
  const hitTimer = React.useRef(0)

  React.useEffect(() => {
    const saved = Number(window.localStorage.getItem(BEST_KEY) || '0')
    if (Number.isFinite(saved)) setBest(saved)
    const record = readDaily()
    dailyRef.current = record
    const today = localDay()
    setDaily({
      best: record.date === today ? record.best : 0,
      streak: record.last === today || record.last === shiftDay(today, -1) ? record.streak : 0,
    })
  }, [])

  const start = React.useCallback(() => {
    const s = stateRef.current
    s.status = 'running'
    s.y = 0
    s.vy = 0
    s.jumps = 0
    s.ducking = false
    s.time = 0
    s.dist = 0
    s.bonus = 0
    s.score = 0
    s.speed = 1
    s.spawnIn = 0.9
    s.tokenIn = 1.6
    s.obstacles = []
    s.tokens = []
    obstacleEls.current.clear()
    tokenEls.current.clear()
    setStatus('running')
    setDucking(false)
    setScore(0)
    setScene({ obstacles: [], tokens: [] })
    setFloaters([])
    setHit(false)
    if (hitTimer.current) window.clearTimeout(hitTimer.current)
  }, [])

  const jump = React.useCallback(() => {
    const s = stateRef.current
    if (s.status === 'ready') {
      start()
      s.vy = 58
      s.y = 0.1
      s.jumps = 1
      return
    }
    if (s.status !== 'running') return
    if (s.jumps >= 2) return
    s.vy = s.jumps === 0 ? 58 : 52
    s.y = Math.max(s.y, 0.1)
    s.jumps += 1
  }, [start])

  const setDuck = React.useCallback((value: boolean) => {
    stateRef.current.ducking = value
    setDucking(value)
  }, [])

  React.useEffect(() => {
    let raf = 0
    let last = performance.now()

    const finish = () => {
      const s = stateRef.current
      s.status = 'over'
      setStatus('over')
      setScore(s.score)
      setHit(true)
      try { navigator.vibrate?.([12, 30, 12]) } catch { /* 设备不支持震动 */ }
      if (hitTimer.current) window.clearTimeout(hitTimer.current)
      hitTimer.current = window.setTimeout(() => setHit(false), 320)
      setBest((current) => {
        const next = Math.max(current, s.score)
        try { window.localStorage.setItem(BEST_KEY, String(next)) } catch { /* 隐私模式忽略 */ }
        return next
      })

      const today = localDay()
      const record = dailyRef.current
      const nextBest = Math.max(record.date === today ? record.best : 0, s.score)
      const nextStreak = record.last === today
        ? record.streak
        : record.last === shiftDay(today, -1)
          ? record.streak + 1
          : 1
      const nextRecord: DailyRecord = { date: today, best: nextBest, streak: nextStreak, last: today }
      dailyRef.current = nextRecord
      writeDaily(nextRecord)
      setDaily({ best: nextBest, streak: nextStreak })
    }

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const s = stateRef.current
      if (s.status === 'running') {
        s.time += dt
        s.speed = 1 + Math.min(1.7, s.time * 0.028)
        s.dist += 34 * s.speed * dt
        s.spawnIn -= dt
        s.tokenIn -= dt

        let listChanged = false

        if (s.spawnIn <= 0) {
          const spec = OBSTACLES[Math.floor(Math.random() * OBSTACLES.length)] ?? OBSTACLES[0]
          s.obstacles.push({
            id: s.nextId++,
            x: 104,
            w: 6 + Math.random() * 4,
            h: 7 + Math.random() * 6,
            label: spec.label,
            tone: spec.tone,
          })
          s.spawnIn = Math.max(0.62, 1.18 - s.time * 0.006) + Math.random() * 0.45
          listChanged = true
        }

        if (s.tokenIn <= 0) {
          s.tokens.push({
            id: s.nextId++,
            x: 104,
            y: 26 + Math.random() * 34,
            label: TOKENS[Math.floor(Math.random() * TOKENS.length)] ?? '{ }',
            taken: false,
          })
          s.tokenIn = 2.1 + Math.random() * 1.9
          listChanged = true
        }

        const px = 34 * s.speed * dt
        for (const obstacle of s.obstacles) obstacle.x -= px
        for (const token of s.tokens) token.x -= px
        const obstaclesBefore = s.obstacles.length
        const tokensBefore = s.tokens.length
        s.obstacles = s.obstacles.filter((obstacle) => obstacle.x + obstacle.w > -6)
        s.tokens = s.tokens.filter((token) => token.x > -6)
        if (s.obstacles.length !== obstaclesBefore || s.tokens.length !== tokensBefore) listChanged = true

        if (s.y > 0 || s.vy > 0) {
          s.vy -= 150 * dt
          s.y += s.vy * dt
          if (s.y <= 0) {
            s.y = 0
            s.vy = 0
            s.jumps = 0
          }
        }

        const runnerHeight = s.ducking ? 7 : 13
        for (const token of s.tokens) {
          if (!token.taken && token.x > 11 && token.x < 22 && token.y > s.y && token.y < s.y + runnerHeight + 4) {
            token.taken = true
            s.bonus += TOKEN_POINTS
            listChanged = true
            try { navigator.vibrate?.(6) } catch { /* 设备不支持震动 */ }
            const floater: Floater = {
              id: ++floaterSeq.current,
              x: token.x,
              y: token.y,
              label: `+${TOKEN_POINTS}`,
            }
            setFloaters((current) => [...current.slice(-3), floater])
            window.setTimeout(() => {
              setFloaters((current) => current.filter((item) => item.id !== floater.id))
            }, 820)
          }
        }

        let crashed = false
        for (const obstacle of s.obstacles) {
          if (obstacle.x < 21 && obstacle.x + obstacle.w > 12 && s.y < obstacle.h) {
            crashed = true
            break
          }
        }

        s.score = Math.floor(s.dist) + s.bonus

        if (crashed) {
          finish()
        } else {
          if (listChanged) {
            setScene({
              obstacles: s.obstacles.map((obstacle) => ({ ...obstacle })),
              tokens: s.tokens.map((token) => ({ ...token })),
            })
          }

          for (const obstacle of s.obstacles) {
            const el = obstacleEls.current.get(obstacle.id)
            if (el) el.style.left = `${obstacle.x}%`
          }
          for (const token of s.tokens) {
            const el = tokenEls.current.get(token.id)
            if (el) el.style.left = `${token.x}%`
          }

          const cat = catRef.current
          if (cat) {
            cat.style.bottom = `calc(16% + ${s.y * 2.2}px)`
            // 每帧写入：React 因趴下/状态变化重渲染时会把文本重置，必须重新校正。
            cat.textContent = s.y > 1 ? LOAF_AIR : LOAF
          }
          const shadow = shadowRef.current
          if (shadow) {
            shadow.style.opacity = String(Math.max(0.12, 1 - s.y / 22))
            shadow.style.transform = `translateX(-50%) scale(${Math.max(0.55, 1 - s.y / 34)})`
          }
          if (scoreRef.current) scoreRef.current.textContent = padScore(s.score)
          if (speedRef.current) speedRef.current.textContent = `${s.speed.toFixed(2)}x`
        }
      }
      raf = window.requestAnimationFrame(tick)
    }

    raf = window.requestAnimationFrame(tick)
    return () => {
      window.cancelAnimationFrame(raf)
      if (hitTimer.current) window.clearTimeout(hitTimer.current)
    }
  }, [])

  React.useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (['Space', 'ArrowUp', 'KeyW'].includes(event.code)) {
        event.preventDefault()
        jump()
        return
      }
      if (['ArrowDown', 'KeyS'].includes(event.code)) {
        event.preventDefault()
        setDuck(true)
        return
      }
      if (event.code === 'KeyR') {
        event.preventDefault()
        start()
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    const up = (event: KeyboardEvent) => {
      if (['ArrowDown', 'KeyS'].includes(event.code)) setDuck(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [jump, setDuck, start, onClose])

  return (
    <div className="cabin-runner-backdrop" onClick={onClose} role="presentation">
      <div
        className="cabin-runner"
        role="dialog"
        aria-modal="true"
        aria-label={t('cabin.game.title')}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="cabin-runner-head">
          <span>miso@loaf-run: ~/cabin/game</span>
          <button type="button" onClick={onClose} aria-label={t('cabin.game.close')}>×</button>
        </div>

        <div className="cabin-runner-hud">
          <span>SCORE <b ref={scoreRef}>{padScore(score)}</b></span>
          <span>BEST <b>{padScore(best)}</b></span>
          <span>TODAY <b>{padScore(daily.best)}</b></span>
          <span>SPEED <b ref={speedRef}>1.00x</b></span>
          <span className="cabin-runner-hud-hint">{t('cabin.game.hint')}</span>
        </div>

        <div
          className={`cabin-runner-stage${hit ? ' is-hit' : ''}`}
          onPointerDown={(event) => {
            if ((event.target as HTMLElement).closest('button')) return
            jump()
          }}
        >
          <pre className="cabin-runner-code" aria-hidden="true">{CODE_LINES}</pre>
          <div className="cabin-runner-ground" aria-hidden="true" />

          {scene.obstacles.map((obstacle) => (
            <span
              key={obstacle.id}
              ref={(el) => {
                if (el) obstacleEls.current.set(obstacle.id, el)
                else obstacleEls.current.delete(obstacle.id)
              }}
              className={`cabin-runner-obstacle is-${obstacle.tone}`}
              style={{ left: `${obstacle.x}%`, width: `${obstacle.w}%`, height: `${obstacle.h * 3}px` }}
              aria-hidden="true"
            >
              <span>{obstacle.label}</span>
            </span>
          ))}

          {scene.tokens.map((token) => (
            !token.taken && (
              <span
                key={token.id}
                ref={(el) => {
                  if (el) tokenEls.current.set(token.id, el)
                  else tokenEls.current.delete(token.id)
                }}
                className="cabin-runner-token"
                style={{ left: `${token.x}%`, bottom: `calc(16% + ${token.y * 2.2}px)` }}
                aria-hidden="true"
              >
                {token.label}
              </span>
            )
          ))}

          {floaters.map((floater) => (
            <span
              key={floater.id}
              className="cabin-runner-plus"
              style={{ left: `${floater.x}%`, bottom: `calc(16% + ${floater.y * 2.2}px)` }}
              aria-hidden="true"
            >
              {floater.label}
            </span>
          ))}

          <span
            ref={shadowRef}
            className="cabin-runner-shadow"
            aria-hidden="true"
          />
          {status !== 'ready' && (
            <pre
              ref={catRef}
              className={`cabin-runner-cat${status === 'running' ? ' is-running' : ''}${ducking ? ' is-ducking' : ''}`}
              aria-hidden="true"
            >
              {LOAF}
            </pre>
          )}

          {status === 'ready' && (
            <div className="cabin-runner-overlay">
              <pre className="cabin-runner-logo" aria-hidden="true">{LOAF}</pre>
              <strong>{t('cabin.game.title')}</strong>
              <span>{t('cabin.game.subtitle')}</span>
              <button type="button" className="cabin-runner-btn" onClick={start}>&gt; {t('cabin.game.start')}</button>
            </div>
          )}

          {status === 'over' && (
            <div className="cabin-runner-overlay is-over">
              <strong>{t('cabin.game.over')}</strong>
              <span>score {padScore(score)} · best {padScore(best)}</span>
              <span>today {padScore(daily.best)} · streak {daily.streak}d</span>
              <span className="cabin-runner-log">fatal: a wild bug blocked the commit.</span>
              <button type="button" className="cabin-runner-btn" onClick={start}>&gt; {t('cabin.game.restart')}</button>
            </div>
          )}
        </div>

        <div className="cabin-runner-controls">
          <button type="button" className="cabin-runner-btn" onPointerDown={(event) => { event.preventDefault(); jump() }}>
            ↑ {t('cabin.game.jump')}
          </button>
          <button
            type="button"
            className="cabin-runner-btn"
            onPointerDown={(event) => { event.preventDefault(); setDuck(true) }}
            onPointerUp={() => setDuck(false)}
            onPointerLeave={() => setDuck(false)}
          >
            ↓ {t('cabin.game.duck')}
          </button>
          <span>{t('cabin.game.controls')}</span>
        </div>
      </div>
    </div>
  )
}
