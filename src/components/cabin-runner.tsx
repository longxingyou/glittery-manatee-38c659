import '@/lib/i18n-messages/domains/cabin'
import * as React from 'react'

import { useT } from '@/lib/i18n'

/**
 * 阅读小屋的 ASCII 小游戏：LOAF RUN。
 *
 * 这次按 Chromium 小恐龙（t-rex-runner）的设计规则重做：
 * - 「按时间推进」而不是按帧：120Hz 固定步长累计，60/120/144Hz 手感一致；
 * - 跳跃弧线必须稳定越过最高障碍（这里顶点 101 世界单位，最高障碍 58）；
 * - 开局留 2 秒空跑道（CLEAR_TIME），第一只障碍只出 404/TODO；
 * - 障碍间距按「时间」而不是固定像素：速度越快，实际间距越大；
 * - 同类障碍不连续出现三次，宽障碍在速度足够后才解锁；
 * - 判定盒贴合看到的字符块，而不是整块外框；
 * - 死亡后 450ms 内不响应空格重开，避免连按直接跳过结算。
 *
 * 场景坐标系固定为 1000 × 300 世界单位，渲染时换算成百分比，
 * 这样窗口/手机高度变化不会改变实际难度。每帧只写 DOM ref，
 * 障碍的增删才走 React state。
 */

type Status = 'ready' | 'running' | 'over'
type HazardKind = 'ground' | 'flyer'

type Hazard = {
  id: number
  x: number
  /** 离地高度（世界单位） */
  y: number
  w: number
  h: number
  label: string
  tone: string
  kind: HazardKind
  /** 飞行障碍相对地面的速度偏移 */
  speedFactor: number
}

type Token = { id: number; x: number; y: number; label: string; taken: boolean }
type Floater = { id: number; x: number; y: number; label: string }
type DailyRecord = { date: string; best: number; streak: number; last: string }

type HazardSpec = {
  label: string
  w: number
  h: number
  tone: string
  y?: number
  kind?: HazardKind
  minSpeed?: number
}

type Engine = {
  status: Status
  time: number
  dist: number
  score: number
  bonus: number
  speed: number
  speedScale: number
  y: number
  vy: number
  jumps: number
  ducking: boolean
  jumpBuffer: number
  hazards: Hazard[]
  tokens: Token[]
  tokensCollected: number
  undo: number
  combo: number
  comboTimer: number
  invuln: number
  milestone: number
  spawnTimer: number
  tokenTimer: number
  nextId: number
  history: string[]
  cause: string
}

const WORLD_W = 1000
const WORLD_H = 300
/** 地面线的离地高度（世界单位），与旧版 16%~20% 的视觉基线一致 */
const GROUND_Y = 60

const CAT_X = 108
/** 猫的字符画宽度（7 字符）用于换算视觉宽度；判定盒取其 80% 居中 */
const CAT_SPRITE_CHARS = 7
const CAT_H = 54
const CAT_DUCK_H = 30

const GRAVITY = 1900
const JUMP_V = 620
const DOUBLE_JUMP_V = 520
const FAST_FALL_V = -1150
const JUMP_BUFFER = 0.12

const START_SPEED = 380
const MAX_SPEED = 900
const ACCEL = 7
const CLEAR_TIME = 2.2
const RESTART_DELAY = 450
const COMBO_WINDOW = 2.4
const SHIELD_COST = 8
const STEP = 1 / 120

const BEST_KEY = 'sg:cabin-runner-best'
const DAILY_KEY = 'sg:cabin-runner-daily'
const MUTE_KEY = 'sg:cabin-runner-mute'

/** 地面障碍：高度都低于跳跃顶点 101，最高 58 仍有充足余量；标签控制在 8 字符内 */
const GROUND_HAZARDS: HazardSpec[] = [
  { label: '404', w: 30, h: 34, tone: 'red', minSpeed: 0 },
  { label: 'TODO', w: 40, h: 42, tone: 'yellow', minSpeed: 0 },
  { label: 'undef', w: 48, h: 38, tone: 'blue', minSpeed: 0 },
  { label: '<<<<', w: 46, h: 54, tone: 'purple', minSpeed: 0 },
  { label: 'NPM!', w: 38, h: 50, tone: 'red', minSpeed: 460 },
  { label: 'EADDR', w: 46, h: 58, tone: 'orange', minSpeed: 560 },
  { label: 'CONFLICT', w: 76, h: 46, tone: 'orange', minSpeed: 680 },
]

/** 飞行障碍：低空必须趴下（或跳过去），高空禁止在这里跳 */
const FLYERS: HazardSpec[] = [
  { label: 'WARN', w: 44, h: 28, tone: 'yellow', y: 34, kind: 'flyer' },
  { label: 'BUG', w: 34, h: 24, tone: 'purple', y: 108, kind: 'flyer' },
]

const TOKEN_LABELS = ['{ }', '=>', '//', '( )']

const CAT_RUN = `  /\\_/\\
 (=･ω･=)
  > ^ <`
const CAT_AIR = `  /\\_/\\
 (=oωo=)
  /   \\`
const CAT_DUCK = `(=－ω－=)`
const CAT_CRY = `(=；ω；=)`

const CODE_LINES = [
  'const garden = await grow({ soil, light })',
  'if (bug) { commit("fix: keep running") }',
  'while (curious) { read(); write(); repeat() }',
  'type Cat = { loaf: true; whiskers: "=" }',
].join('\n')

const COMMIT_HASHES = ['9f2c1a7', '3b8d0e1', '42a0c0d', '7c1a9e2', 'e5f6a7b']

function padScore(value: number): string {
  return String(value).padStart(4, '0')
}

function pctX(value: number): string {
  return `${(value / WORLD_W) * 100}%`
}

function pctBottom(value: number): string {
  return `${(value / WORLD_H) * 100}%`
}

function pctSize(value: number, total: number): string {
  return `${(value / total) * 100}%`
}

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

function overlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

export function CabinRunner({ onClose }: { onClose: () => void }) {
  const t = useT()
  const [status, setStatus] = React.useState<Status>('ready')
  const [paused, setPaused] = React.useState(false)
  const [score, setScore] = React.useState(0)
  const [best, setBest] = React.useState(0)
  const [daily, setDaily] = React.useState({ best: 0, streak: 0 })
  const [ducking, setDucking] = React.useState(false)
  const [undo, setUndo] = React.useState(0)
  const [tokenProgress, setTokenProgress] = React.useState(0)
  const [combo, setCombo] = React.useState(0)
  const [cause, setCause] = React.useState('')
  const [muted, setMuted] = React.useState(() => {
    if (typeof window === 'undefined') return false
    try { return window.localStorage.getItem(MUTE_KEY) === '1' } catch { return false }
  })
  const [scene, setScene] = React.useState<{ hazards: Hazard[]; tokens: Token[] }>({ hazards: [], tokens: [] })
  const [floaters, setFloaters] = React.useState<Floater[]>([])
  const [toast, setToast] = React.useState('')
  const [hit, setHit] = React.useState(false)

  const stateRef = React.useRef<Engine>({
    status: 'ready',
    time: 0,
    dist: 0,
    score: 0,
    bonus: 0,
    speed: START_SPEED,
    speedScale: typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches ? 0.9 : 1,
    y: 0,
    vy: 0,
    jumps: 0,
    ducking: false,
    jumpBuffer: 0,
    hazards: [],
    tokens: [],
    tokensCollected: 0,
    undo: 0,
    combo: 0,
    comboTimer: 0,
    invuln: 0,
    milestone: 0,
    spawnTimer: CLEAR_TIME,
    tokenTimer: 4.5,
    nextId: 1,
    history: [],
    cause: '',
  })

  const dailyRef = React.useRef<DailyRecord>({ date: '', best: 0, streak: 0, last: '' })
  const pausedRef = React.useRef(false)
  const mutedRef = React.useRef(muted)
  const deadAtRef = React.useRef(0)
  const catRef = React.useRef<HTMLPreElement | null>(null)
  const stageRef = React.useRef<HTMLDivElement | null>(null)
  const shadowRef = React.useRef<HTMLSpanElement | null>(null)
  /** 判定盒随舞台宽高比换算，确保和字符画视觉宽度一致 */
  const catBoxRef = React.useRef({ x: CAT_X + 8, w: 72 })
  const scoreRef = React.useRef<HTMLElement | null>(null)
  const speedRef = React.useRef<HTMLElement | null>(null)
  const hazardEls = React.useRef(new Map<number, HTMLSpanElement>())
  const tokenEls = React.useRef(new Map<number, HTMLSpanElement>())
  const poseRef = React.useRef('')
  const floaterSeq = React.useRef(0)
  const toastTimer = React.useRef(0)
  const hitTimer = React.useRef(0)
  const audioRef = React.useRef<AudioContext | null>(null)
  const comboRef = React.useRef(0)
  const undoRef = React.useRef(0)
  const tokenProgressRef = React.useRef(0)

  pausedRef.current = paused
  mutedRef.current = muted

  React.useEffect(() => {
    try { window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0') } catch { /* 隐私模式忽略 */ }
  }, [muted])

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

  // 舞台宽高比变化时重算猫的判定宽度：字体按高度缩放，而世界横坐标按宽度换算，
  // 手机窄屏上猫会显得更「宽」，判定盒必须跟着走，否则会出现看得见却撞不到的情况。
  React.useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const measure = () => {
      const height = el.clientHeight || 300
      const width = el.clientWidth || 820
      const fontSize = Math.min(20, Math.max(10, height * 0.056))
      const spritePx = fontSize * 0.6 * CAT_SPRITE_CHARS
      const spriteWorld = (spritePx / width) * WORLD_W
      catBoxRef.current = { x: CAT_X + spriteWorld * 0.1, w: spriteWorld * 0.8 }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // ── 合成音效：只在用户手势后创建 AudioContext，音量压得很低 ──
  const tone = React.useCallback((
    freq: number,
    duration: number,
    type: OscillatorType,
    gain: number,
    slideTo?: number,
  ) => {
    if (mutedRef.current) return
    try {
      let ctx = audioRef.current
      if (!ctx) {
        const Ctor = window.AudioContext
        if (!Ctor) return
        ctx = new Ctor()
        audioRef.current = ctx
      }
      if (ctx.state === 'suspended') void ctx.resume()
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const amp = ctx.createGain()
      osc.type = type
      osc.frequency.setValueAtTime(freq, now)
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration)
      amp.gain.setValueAtTime(0.0001, now)
      amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), now + 0.01)
      amp.gain.exponentialRampToValueAtTime(0.0001, now + duration)
      osc.connect(amp)
      amp.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + duration + 0.02)
      osc.onended = () => { osc.disconnect(); amp.disconnect() }
    } catch {
      /* 音频不可用时静默 */
    }
  }, [])

  const playJump = React.useCallback((double: boolean) => {
    tone(double ? 620 : 520, 0.09, 'square', 0.035, double ? 840 : 700)
  }, [tone])
  const playToken = React.useCallback(() => tone(880, 0.08, 'sine', 0.04, 1180), [tone])
  const playUndo = React.useCallback(() => tone(520, 0.18, 'triangle', 0.04, 990), [tone])
  const playHit = React.useCallback(() => tone(190, 0.32, 'sawtooth', 0.05, 65), [tone])
  const playStart = React.useCallback(() => tone(320, 0.12, 'triangle', 0.035, 520), [tone])
  const playMilestone = React.useCallback(() => tone(1040, 0.07, 'sine', 0.03, 1320), [tone])

  const flashToast = React.useCallback((text: string) => {
    setToast(text)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 950)
  }, [])

  const pushFloater = React.useCallback((x: number, y: number, label: string) => {
    const floater = { id: ++floaterSeq.current, x, y, label }
    setFloaters((current) => [...current.slice(-3), floater])
    window.setTimeout(() => {
      setFloaters((current) => current.filter((item) => item.id !== floater.id))
    }, 820)
  }, [])

  const doJump = React.useCallback((engine: Engine, double: boolean) => {
    engine.vy = double ? DOUBLE_JUMP_V : JUMP_V
    engine.jumps = double ? 2 : 1
    engine.y = Math.max(engine.y, 0.1)
    engine.ducking = false
    setDucking(false)
    playJump(double)
  }, [playJump])

  const startRun = React.useCallback(() => {
    const s = stateRef.current
    s.status = 'running'
    s.time = 0
    s.dist = 0
    s.score = 0
    s.bonus = 0
    s.speed = START_SPEED
    s.y = 0
    s.vy = 0
    s.jumps = 0
    s.ducking = false
    s.jumpBuffer = 0
    s.hazards = []
    s.tokens = []
    s.tokensCollected = 0
    s.undo = 0
    s.combo = 0
    s.comboTimer = 0
    s.invuln = 0
    s.milestone = 0
    s.spawnTimer = CLEAR_TIME
    s.tokenTimer = 4.5
    s.nextId = 1
    s.history = []
    s.cause = ''
    hazardEls.current.clear()
    tokenEls.current.clear()
    poseRef.current = ''
    deadAtRef.current = 0
    comboRef.current = 0
    undoRef.current = 0
    tokenProgressRef.current = 0
    setStatus('running')
    setPaused(false)
    setScore(0)
    setDucking(false)
    setUndo(0)
    setTokenProgress(0)
    setCombo(0)
    setCause('')
    setScene({ hazards: [], tokens: [] })
    setFloaters([])
    setHit(false)
    setToast('')
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    playStart()
  }, [playStart])

  const jumpPressed = React.useCallback(() => {
    const s = stateRef.current
    if (s.status === 'ready') {
      startRun()
      doJump(s, false)
      return
    }
    if (s.status === 'over') {
      if (performance.now() - deadAtRef.current > RESTART_DELAY) startRun()
      return
    }
    if (pausedRef.current) {
      setPaused(false)
      return
    }
    if (s.y <= 0.01) {
      doJump(s, false)
      return
    }
    if (s.jumps < 2) {
      doJump(s, true)
      return
    }
    s.jumpBuffer = JUMP_BUFFER
  }, [doJump, startRun])

  const duckPressed = React.useCallback(() => {
    const s = stateRef.current
    if (pausedRef.current) {
      setPaused(false)
      return
    }
    if (s.status !== 'running') return
    s.ducking = true
    setDucking(true)
    if (s.y > 0) s.vy = Math.min(s.vy, -FAST_FALL_V)
  }, [])

  const duckReleased = React.useCallback(() => {
    const s = stateRef.current
    s.ducking = false
    setDucking(false)
  }, [])

  const togglePause = React.useCallback(() => {
    if (stateRef.current.status !== 'running') return
    setPaused((value) => !value)
  }, [])

  // 后台标签页自动暂停：回来时先停在暂停面板，避免一回来就撞障碍。
  React.useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && stateRef.current.status === 'running') setPaused(true)
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  // ── 游戏主循环：固定步长 + 独立渲染 ──
  React.useEffect(() => {
    let raf = 0
    let last = performance.now()
    let acc = 0
    let sceneDirty = false

    const finish = () => {
      const s = stateRef.current
      s.status = 'over'
      setStatus('over')
      setScore(s.score)
      setCause(s.cause)
      deadAtRef.current = performance.now()
      setHit(true)
      if (hitTimer.current) window.clearTimeout(hitTimer.current)
      hitTimer.current = window.setTimeout(() => setHit(false), 320)
      playHit()
      try { navigator.vibrate?.([12, 30, 12]) } catch { /* 设备不支持震动 */ }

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

    const pickGround = (s: Engine): HazardSpec => {
      const early = s.time < 7
      const pool = GROUND_HAZARDS.filter((spec) =>
        (spec.minSpeed ?? 0) <= s.speed && (!early || spec.label === '404' || spec.label === 'TODO'))
      const start = Math.floor(Math.random() * Math.max(1, pool.length))
      for (let index = 0; index < pool.length; index += 1) {
        const spec = pool[(start + index) % pool.length]
        if (!spec) continue
        const recent = s.history.slice(-2)
        if (recent.length === 2 && recent.every((label) => label === spec.label)) continue
        s.history.push(spec.label)
        if (s.history.length > 6) s.history.shift()
        return spec
      }
      const fallback = pool[0] ?? GROUND_HAZARDS[0]!
      s.history.push(fallback.label)
      if (s.history.length > 6) s.history.shift()
      return fallback
    }

    const spawnHazard = (s: Engine) => {
      const flyerAllowed = s.time > 12 && s.speed > 600
      let spec: HazardSpec
      if (flyerAllowed && Math.random() < 0.22) {
        spec = FLYERS[Math.random() < 0.65 ? 0 : 1] ?? FLYERS[0]!
      } else {
        spec = pickGround(s)
      }
      const hazard: Hazard = {
        id: s.nextId++,
        x: WORLD_W + 40,
        y: spec.y ?? 0,
        w: spec.w,
        h: spec.h,
        label: spec.label,
        tone: spec.tone,
        kind: spec.kind ?? 'ground',
        speedFactor: spec.kind === 'flyer' ? 0.88 + Math.random() * 0.24 : 1,
      }
      s.hazards.push(hazard)
      sceneDirty = true

      // 地面障碍上方挂一条「跳跃弧线」金币：两侧低、中间高，正好落在猫的跳跃轨迹上。
      if (hazard.kind === 'ground' && Math.random() < 0.6) {
        const center = hazard.x + hazard.w / 2
        // 弧线压得比之前更平：普通按键也能一次吃满三枚。
        const arc: Array<[number, number]> = [[-34, 76], [0, 92], [34, 76]]
        for (const [dx, dy] of arc) {
          s.tokens.push({
            id: s.nextId++,
            x: center + dx,
            y: dy,
            label: TOKEN_LABELS[Math.floor(Math.random() * TOKEN_LABELS.length)] ?? '{ }',
            taken: false,
          })
        }
        sceneDirty = true
      }

      // 间距按时间计算：速度越快，实际留出的距离越大，难度只来自速度本身。
      // 后期也保留约 0.3s 的落地反应时间，避免「刚落地下一只就到了」。
      const progress = Math.min(1, Math.max(0, (s.speed - START_SPEED) / (MAX_SPEED - START_SPEED)))
      s.spawnTimer = 1.05 - progress * 0.12 + Math.random() * 0.45 + (hazard.kind === 'flyer' ? 0.18 : 0)
    }

    const spawnGroundToken = (s: Engine) => {
      if (s.hazards.some((hazard) => hazard.x > WORLD_W - 150)) {
        s.tokenTimer = 0.6
        return
      }
      s.tokens.push({
        id: s.nextId++,
        x: WORLD_W + 50,
        y: 12,
        label: TOKEN_LABELS[Math.floor(Math.random() * TOKEN_LABELS.length)] ?? '{ }',
        taken: false,
      })
      s.tokenTimer = 6 + Math.random() * 4
      sceneDirty = true
    }

    const step = (dt: number) => {
      const s = stateRef.current
      s.time += dt
      s.speed = Math.min(MAX_SPEED, START_SPEED + s.time * ACCEL) * s.speedScale
      s.dist += s.speed * dt

      if (s.invuln > 0) s.invuln = Math.max(0, s.invuln - dt)
      if (s.jumpBuffer > 0) s.jumpBuffer = Math.max(0, s.jumpBuffer - dt)

      if (s.comboTimer > 0) {
        s.comboTimer -= dt
        if (s.comboTimer <= 0 && s.combo > 0) {
          s.combo = 0
          if (comboRef.current !== 0) { comboRef.current = 0; setCombo(0) }
        }
      }

      s.spawnTimer -= dt
      if (s.spawnTimer <= 0) spawnHazard(s)

      s.tokenTimer -= dt
      if (s.tokenTimer <= 0) spawnGroundToken(s)

      for (const hazard of s.hazards) hazard.x -= s.speed * hazard.speedFactor * dt
      for (const token of s.tokens) token.x -= s.speed * dt

      const countBefore = s.hazards.length + s.tokens.length
      s.hazards = s.hazards.filter((hazard) => hazard.x + hazard.w > -60)
      s.tokens = s.tokens.filter((token) => token.x > -60 && !token.taken)
      if (s.hazards.length + s.tokens.length !== countBefore) sceneDirty = true

      if (s.y > 0 || s.vy !== 0) {
        s.vy -= GRAVITY * dt
        s.y += s.vy * dt
        if (s.y <= 0) {
          s.y = 0
          s.vy = 0
          s.jumps = 0
          if (s.jumpBuffer > 0) {
            s.jumpBuffer = 0
            doJump(s, false)
          }
        }
      }

      const catBox = {
        x: catBoxRef.current.x,
        y: s.y,
        w: catBoxRef.current.w,
        h: s.ducking ? CAT_DUCK_H : CAT_H,
      }

      if (s.invuln <= 0) {
        for (const hazard of s.hazards) {
          const hitBox = {
            x: hazard.x + 6,
            y: hazard.y,
            w: hazard.w - 12,
            h: hazard.h,
          }
          if (!overlap(catBox, hitBox)) continue
          if (s.undo > 0) {
            s.undo -= 1
            s.invuln = 1
            s.combo = 0
            s.comboTimer = 0
            hazard.x = -hazard.w - 100
            sceneDirty = true
            if (undoRef.current !== s.undo) { undoRef.current = s.undo; setUndo(s.undo) }
            if (comboRef.current !== 0) { comboRef.current = 0; setCombo(0) }
            flashToast('git revert --no-edit')
            playUndo()
            try { navigator.vibrate?.(18) } catch { /* 设备不支持震动 */ }
          } else {
            s.cause = hazard.label
            finish()
            sceneDirty = true
            return
          }
          break
        }
      }

      for (const token of s.tokens) {
        if (token.taken) continue
        if (!overlap(catBox, { x: token.x - 17, y: token.y - 7, w: 34, h: 28 })) continue
        token.taken = true
        s.tokensCollected += 1
        if (tokenProgressRef.current !== s.tokensCollected) {
          tokenProgressRef.current = s.tokensCollected
          setTokenProgress(s.tokensCollected)
        }
        s.combo += 1
        s.comboTimer = COMBO_WINDOW
        const gain = 10 * Math.min(s.combo, 5)
        s.bonus += gain
        if (comboRef.current !== s.combo) { comboRef.current = s.combo; setCombo(s.combo) }
        pushFloater(token.x, token.y, `+${gain}`)
        playToken()
        sceneDirty = true

        if (s.tokensCollected >= SHIELD_COST) {
          s.tokensCollected -= SHIELD_COST
          if (s.undo < 2) {
            s.undo += 1
            if (undoRef.current !== s.undo) { undoRef.current = s.undo; setUndo(s.undo) }
            flashToast('git revert ready')
          } else {
            s.bonus += 50
            flashToast('undo full · +50')
          }
          if (tokenProgressRef.current !== s.tokensCollected) {
            tokenProgressRef.current = s.tokensCollected
            setTokenProgress(s.tokensCollected)
          }
        }
      }

      s.score = Math.floor(s.dist / 40) + s.bonus
      const nextMilestone = Math.floor(s.score / 100)
      if (nextMilestone > s.milestone) {
        s.milestone = nextMilestone
        flashToast(`checkpoint ${nextMilestone * 100}`)
        playMilestone()
      }
    }

    const renderFrame = () => {
      const s = stateRef.current
      const cat = catRef.current
      if (cat) {
        cat.style.bottom = pctBottom(GROUND_Y + s.y)
        const pose = s.status === 'over'
          ? CAT_CRY
          : s.ducking
            ? CAT_DUCK
            : s.y > 1
              ? CAT_AIR
              : CAT_RUN
        if (poseRef.current !== pose) {
          poseRef.current = pose
          cat.textContent = pose
        }
      }

      const shadow = shadowRef.current
      if (shadow) {
        const lift = Math.min(1, s.y / 110)
        shadow.style.opacity = String(Math.max(0.12, 0.55 * (1 - lift * 0.75)))
        shadow.style.transform = `translateX(-50%) scaleX(${Math.max(0.5, 1 - lift * 0.45)})`
      }

      for (const hazard of s.hazards) {
        const el = hazardEls.current.get(hazard.id)
        if (el) el.style.left = pctX(hazard.x)
      }
      for (const token of s.tokens) {
        const el = tokenEls.current.get(token.id)
        if (el) el.style.left = pctX(token.x)
      }

      if (scoreRef.current) scoreRef.current.textContent = padScore(s.score)
      if (speedRef.current) speedRef.current.textContent = `${(s.speed / START_SPEED).toFixed(2)}x`
    }

    const flushScene = () => {
      const s = stateRef.current
      setScene({
        hazards: s.hazards.map((hazard) => ({ ...hazard })),
        tokens: s.tokens.filter((token) => !token.taken).map((token) => ({ ...token })),
      })
    }

    const tick = (now: number) => {
      const raw = Math.min(0.1, (now - last) / 1000)
      last = now
      const s = stateRef.current

      if (s.status === 'running' && !pausedRef.current) {
        acc += raw
        let steps = 0
        while (acc >= STEP && steps < 8) {
          step(STEP)
          acc -= STEP
          steps += 1
          if (stateRef.current.status !== 'running') break
        }
        if (sceneDirty) {
          flushScene()
          sceneDirty = false
        }
      } else {
        acc = 0
      }

      renderFrame()
      raf = window.requestAnimationFrame(tick)
    }

    raf = window.requestAnimationFrame(tick)
    return () => {
      window.cancelAnimationFrame(raf)
      if (hitTimer.current) window.clearTimeout(hitTimer.current)
      if (toastTimer.current) window.clearTimeout(toastTimer.current)
      const ctx = audioRef.current
      audioRef.current = null
      if (ctx) void ctx.close().catch(() => { /* 已关闭 */ })
    }
  }, [doJump, flashToast, playHit, playMilestone, playToken, playUndo, pushFloater])

  // ── 键盘 ──
  React.useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.repeat) return
      if (['Space', 'ArrowUp', 'KeyW'].includes(event.code)) {
        event.preventDefault()
        event.stopPropagation()
        jumpPressed()
        return
      }
      if (['ArrowDown', 'KeyS'].includes(event.code)) {
        event.preventDefault()
        event.stopPropagation()
        duckPressed()
        return
      }
      if (event.code === 'KeyR') {
        event.preventDefault()
        event.stopPropagation()
        startRun()
        return
      }
      if (event.code === 'KeyP') {
        event.preventDefault()
        event.stopPropagation()
        togglePause()
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }
    const up = (event: KeyboardEvent) => {
      if (['ArrowDown', 'KeyS'].includes(event.code)) duckReleased()
    }
    // 捕获阶段拦截：游戏打开时不再触发小屋的 Alt+数字 / Ctrl+K 等快捷键。
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
    }
  }, [duckPressed, duckReleased, jumpPressed, onClose, startRun, togglePause])

  const resume = () => setPaused(false)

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
          <span className="cabin-runner-head-actions">
            <button
              type="button"
              className="cabin-runner-sfx"
              onClick={() => setMuted((value) => !value)}
              aria-pressed={!muted}
              title={t('cabin.game.sfx')}
            >
              {muted ? 'SFX OFF' : 'SFX ON'}
            </button>
            <button type="button" onClick={onClose} aria-label={t('cabin.game.close')}>×</button>
          </span>
        </div>

        <div className="cabin-runner-hud">
          <span>SCORE <b ref={scoreRef}>{padScore(score)}</b></span>
          <span>BEST <b>{padScore(best)}</b></span>
          <span>TODAY <b>{padScore(daily.best)}</b></span>
          <span>SPEED <b ref={speedRef}>1.00x</b></span>
          <span className={undo > 0 ? 'is-undo' : ''}>UNDO <b>{undo > 0 ? '●'.repeat(undo) : '·'}</b></span>
          <span className="is-shield">SHIELD <b>{tokenProgress}/{SHIELD_COST}</b></span>
          {combo > 1 && <span className="is-combo">COMBO <b>×{combo}</b></span>}
          <span className="cabin-runner-hud-hint">{t('cabin.game.hint')}</span>
        </div>

        <div
          ref={stageRef}
          className={`cabin-runner-stage${hit ? ' is-hit' : ''}`}
          onPointerDown={(event) => {
            if ((event.target as HTMLElement).closest('button')) return
            jumpPressed()
          }}
        >
          <pre className="cabin-runner-code" aria-hidden="true">{CODE_LINES}</pre>
          <div className="cabin-runner-hashes" aria-hidden="true">
            {COMMIT_HASHES.map((hash, index) => (
              <span key={hash} style={{ left: `${12 + index * 19}%`, animationDelay: `${index * 2.4}s` }}>
                {hash}
              </span>
            ))}
          </div>
          <div className="cabin-runner-ground" aria-hidden="true" />

          {scene.hazards.map((hazard) => (
            <span
              key={hazard.id}
              ref={(el) => {
                if (el) {
                  hazardEls.current.set(hazard.id, el)
                  const live = stateRef.current.hazards.find((item) => item.id === hazard.id)
                  if (live) el.style.left = pctX(live.x)
                } else {
                  hazardEls.current.delete(hazard.id)
                }
              }}
              className={`cabin-runner-obstacle is-${hazard.tone}${hazard.kind === 'flyer' ? ' is-flyer' : ''}`}
              style={{
                width: pctSize(hazard.w, WORLD_W),
                height: pctSize(hazard.h, WORLD_H),
                bottom: pctBottom(GROUND_Y + hazard.y),
              }}
              aria-hidden="true"
            >
              <span>{hazard.label}</span>
            </span>
          ))}

          {scene.tokens.map((token) => (
            !token.taken && (
              <span
                key={token.id}
                ref={(el) => {
                  if (el) {
                    tokenEls.current.set(token.id, el)
                    const live = stateRef.current.tokens.find((item) => item.id === token.id)
                    if (live) el.style.left = pctX(live.x)
                  } else {
                    tokenEls.current.delete(token.id)
                  }
                }}
                className="cabin-runner-token"
                style={{ bottom: pctBottom(GROUND_Y + token.y) }}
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
              style={{ left: pctX(floater.x), bottom: pctBottom(GROUND_Y + floater.y) }}
              aria-hidden="true"
            >
              {floater.label}
            </span>
          ))}

          <span ref={shadowRef} className="cabin-runner-shadow" aria-hidden="true" />
          {status !== 'ready' && (
            <pre
              ref={catRef}
              className={`cabin-runner-cat${status === 'running' && !ducking ? ' is-running' : ''}${ducking ? ' is-ducking' : ''}`}
              aria-hidden="true"
            >
              {CAT_RUN}
            </pre>
          )}

          {toast && <span className="cabin-runner-toast" aria-live="polite">{toast}</span>}

          {status === 'ready' && (
            <div className="cabin-runner-overlay">
              <pre className="cabin-runner-logo" aria-hidden="true">{CAT_RUN}</pre>
              <strong>{t('cabin.game.title')}</strong>
              <span>{t('cabin.game.subtitle')}</span>
              <span className="cabin-runner-tip">{t('cabin.game.tip.jump')}</span>
              <span className="cabin-runner-tip">{t('cabin.game.tip.undo')}</span>
              <button type="button" className="cabin-runner-btn" onClick={startRun}>&gt; {t('cabin.game.start')}</button>
            </div>
          )}

          {status === 'running' && paused && (
            <div className="cabin-runner-overlay is-paused">
              <strong>{t('cabin.game.paused')}</strong>
              <span>{t('cabin.game.tip.jump')}</span>
              <button type="button" className="cabin-runner-btn" onClick={resume}>&gt; {t('cabin.game.resume')}</button>
            </div>
          )}

          {status === 'over' && (
            <div className="cabin-runner-overlay is-over">
              <strong>{t('cabin.game.over')}</strong>
              <span>score {padScore(score)} · best {padScore(best)}</span>
              <span>today {padScore(daily.best)} · streak {daily.streak}d</span>
              <span className="cabin-runner-log">fatal: {cause || 'a wild bug'} blocked the commit.</span>
              <button type="button" className="cabin-runner-btn" onClick={startRun}>&gt; {t('cabin.game.restart')}</button>
            </div>
          )}
        </div>

        <div className="cabin-runner-controls">
          <button
            type="button"
            className="cabin-runner-btn"
            onPointerDown={(event) => { event.preventDefault(); jumpPressed() }}
          >
            ↑ {t('cabin.game.jump')}
          </button>
          <button
            type="button"
            className="cabin-runner-btn"
            onPointerDown={(event) => { event.preventDefault(); duckPressed() }}
            onPointerUp={duckReleased}
            onPointerLeave={duckReleased}
          >
            ↓ {t('cabin.game.duck')}
          </button>
          <button
            type="button"
            className="cabin-runner-btn"
            onClick={togglePause}
            aria-label={paused ? t('cabin.game.resume') : 'pause'}
          >
            {paused ? '▶' : 'Ⅱ'}
          </button>
          <span>{t('cabin.game.controls')}</span>
        </div>
      </div>
    </div>
  )
}
