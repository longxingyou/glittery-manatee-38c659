import * as React from 'react'

import { useT } from '@/lib/i18n'

/**
 * 阅读小屋的 ASCII 小游戏：LOAF RUN。
 *
 * 设计参考了终端里常见的 ASCII 小游戏做法（flappy-bird-tui 之类的 TUI 游戏）：
 * 固定逻辑坐标、AABB 碰撞、渐进速度、最高分持久化，以及只用字符画精灵。
 * 主角不是站立的猫，而是 miso 的“猫 loaf”：整只猫趴成一块，靠弹跳越过
 * 404 / TODO / 合并冲突，顺便收集 `{ }`。
 */

type Obstacle = { id: number; x: number; w: number; h: number; label: string; tone: string }
type Token = { id: number; x: number; y: number; label: string; taken: boolean }
type Status = 'ready' | 'running' | 'over'

const BEST_KEY = 'sg:cabin-runner-best'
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

export function CabinRunner({ onClose }: { onClose: () => void }) {
  const t = useT()
  const [status, setStatus] = React.useState<Status>('ready')
  const [score, setScore] = React.useState(0)
  const [best, setBest] = React.useState(0)
  const [ducking, setDucking] = React.useState(false)
  const [scene, setScene] = React.useState<{ y: number; obstacles: Obstacle[]; tokens: Token[]; speed: number }>({
    y: 0,
    obstacles: [],
    tokens: [],
    speed: 1,
  })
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

  React.useEffect(() => {
    const saved = Number(window.localStorage.getItem(BEST_KEY) || '0')
    if (Number.isFinite(saved)) setBest(saved)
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
    setStatus('running')
    setDucking(false)
    setScore(0)
    setScene({ y: 0, obstacles: [], tokens: [], speed: 1 })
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
      setBest((current) => {
        const next = Math.max(current, s.score)
        window.localStorage.setItem(BEST_KEY, String(next))
        return next
      })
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
        }

        const px = 34 * s.speed * dt
        for (const obstacle of s.obstacles) obstacle.x -= px
        for (const token of s.tokens) token.x -= px
        s.obstacles = s.obstacles.filter((obstacle) => obstacle.x + obstacle.w > -6)
        s.tokens = s.tokens.filter((token) => token.x > -6)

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
        for (const obstacle of s.obstacles) {
          if (obstacle.x < 21 && obstacle.x + obstacle.w > 12 && s.y < obstacle.h) {
            finish()
            break
          }
        }

        for (const token of s.tokens) {
          if (!token.taken && token.x > 11 && token.x < 22 && token.y > s.y && token.y < s.y + runnerHeight + 4) {
            token.taken = true
            s.bonus += 10
          }
        }

        s.score = Math.floor(s.dist) + s.bonus
        setScore(s.score)
        setScene({
          y: s.y,
          obstacles: s.obstacles.map((obstacle) => ({ ...obstacle })),
          tokens: s.tokens.map((token) => ({ ...token })),
          speed: s.speed,
        })
      }
      raf = window.requestAnimationFrame(tick)
    }

    raf = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(raf)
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
          <span>SCORE <b>{String(score).padStart(4, '0')}</b></span>
          <span>BEST <b>{String(best).padStart(4, '0')}</b></span>
          <span>SPEED <b>{scene.speed.toFixed(2)}x</b></span>
          <span className="cabin-runner-hud-hint">{t('cabin.game.hint')}</span>
        </div>

        <div
          className="cabin-runner-stage"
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
                className="cabin-runner-token"
                style={{ left: `${token.x}%`, bottom: `calc(16% + ${token.y * 2.2}px)` }}
                aria-hidden="true"
              >
                {token.label}
              </span>
            )
          ))}

          <span
            className="cabin-runner-shadow"
            style={{ opacity: Math.max(0.12, 1 - scene.y / 22), transform: `translateX(-50%) scale(${Math.max(0.55, 1 - scene.y / 34)})` }}
            aria-hidden="true"
          />
          {status !== 'ready' && (
            <pre
              className={`cabin-runner-cat${status === 'running' ? ' is-running' : ''}${ducking ? ' is-ducking' : ''}`}
              style={{ bottom: `calc(16% + ${scene.y * 2.2}px)` }}
              aria-hidden="true"
            >
              {scene.y > 1 ? LOAF_AIR : LOAF}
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
              <span>score {String(score).padStart(4, '0')} · best {String(best).padStart(4, '0')}</span>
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
