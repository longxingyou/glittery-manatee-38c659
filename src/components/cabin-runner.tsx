import '@/lib/i18n-messages/domains/cabin'
import * as React from 'react'

import {
  RUNNER_CONTRACT_BONUS,
  RUNNER_CONTRACT_IDS,
  RUNNER_FISH_ZOOMIES_SECONDS,
  checkRunnerContract,
  createRunnerContracts,
  createRunnerRng,
  nextRunnerFishDelay,
  pickRunnerGap,
  pickRunnerPattern,
  runnerContractsDone,
  runnerSeedForMode,
  type RunnerContracts,
  type RunnerMode,
  type RunnerPattern,
  type RunnerSpawnKind,
  type RunnerTokenPath,
} from '@/lib/cabin-runner-core'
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

type Token = { id: number; x: number; y: number; label: string; taken: boolean; fish?: boolean }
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
  mode: RunnerMode
  seed: number
  rng: () => number
  plan: RunnerPattern['steps']
  recentPatterns: string[]
  fishTimer: number
  fishCount: number
  zoomies: number
  contracts: RunnerContracts
  cueDuck: boolean
  cueHigh: boolean
  cueFish: boolean
}

const WORLD_W = 1000
const WORLD_H = 300
/** 地面线的离地高度（世界单位），与旧版 16%~20% 的视觉基线一致 */
const GROUND_Y = 60

const CAT_X = 108
/** 固定判定盒：不随屏幕宽高比变化，手机和电脑的碰撞时机一致 */
const CAT_BOX_X = CAT_X + 8
const CAT_BOX_W = 80
const CAT_H = 54
const CAT_DUCK_H = 30

const GRAVITY = 1900
const JUMP_V = 560
const DOUBLE_JUMP_V = 480
const FAST_FALL_V = -1150
const JUMP_BUFFER = 0.12

const START_SPEED = 420
const MAX_SPEED = 1000
const ACCEL = 9
const CLEAR_TIME = 2.2
const RESTART_DELAY = 450
const COMBO_WINDOW = 2.4
const SHIELD_COST = 12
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
const CAT_ZOOM = `(=≧ω≦=)3`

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

export function CabinRunner({
  onClose,
  onFinish,
  teaBuff = false,
}: {
  onClose: () => void
  onFinish?: (score: number, fish: number) => void
  teaBuff?: boolean
}) {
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
  const [runMode, setRunMode] = React.useState<RunnerMode>('free')
  const [fishCount, setFishCount] = React.useState(0)
  const [contractsDone, setContractsDone] = React.useState(0)
  const [zoomiesOn, setZoomiesOn] = React.useState(false)
  const [isNewBest, setIsNewBest] = React.useState(false)
  const [breakdown, setBreakdown] = React.useState({ distance: 0, bonus: 0, fish: 0, contracts: 0 })

  const stateRef = React.useRef<Engine>({
    status: 'ready',
    time: 0,
    dist: 0,
    score: 0,
    bonus: 0,
    speed: START_SPEED,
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
    tokenTimer: 8,
    nextId: 1,
    history: [],
    cause: '',
    mode: 'free',
    seed: 1,
    rng: createRunnerRng(1),
    plan: [],
    recentPatterns: [],
    fishTimer: 7.2,
    fishCount: 0,
    zoomies: 0,
    contracts: createRunnerContracts(),
    cueDuck: false,
    cueHigh: false,
    cueFish: false,
  })

  const dailyRef = React.useRef<DailyRecord>({ date: '', best: 0, streak: 0, last: '' })
  const pausedRef = React.useRef(false)
  const mutedRef = React.useRef(muted)
  const deadAtRef = React.useRef(0)
  const catRef = React.useRef<HTMLPreElement | null>(null)
  const shadowRef = React.useRef<HTMLSpanElement | null>(null)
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
  const zoomiesRef = React.useRef<HTMLElement | null>(null)
  const bestRef = React.useRef(0)
  const modeRef = React.useRef<RunnerMode>('free')
  const tRef = React.useRef(t)
  const onFinishRef = React.useRef(onFinish)
  const teaBuffRef = React.useRef(teaBuff)

  pausedRef.current = paused
  mutedRef.current = muted
  modeRef.current = runMode
  tRef.current = t
  onFinishRef.current = onFinish
  teaBuffRef.current = teaBuff

  React.useEffect(() => {
    try { window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0') } catch { /* 隐私模式忽略 */ }
  }, [muted])

  React.useEffect(() => {
    const saved = Number(window.localStorage.getItem(BEST_KEY) || '0')
    if (Number.isFinite(saved)) {
      bestRef.current = saved
      setBest(saved)
    }
    const record = readDaily()
    dailyRef.current = record
    const today = localDay()
    setDaily({
      best: record.date === today ? record.best : 0,
      streak: record.last === today || record.last === shiftDay(today, -1) ? record.streak : 0,
    })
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
  const playFish = React.useCallback(() => tone(980, 0.12, 'sine', 0.045, 1480), [tone])
  const playZoomies = React.useCallback(() => tone(660, 0.24, 'square', 0.025, 1320), [tone])

  const flashToast = React.useCallback((text: string) => {
    setToast(text)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 1250)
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

  const startRun = React.useCallback((mode: RunnerMode = 'free') => {
    const s = stateRef.current
    const seed = runnerSeedForMode(mode, localDay())
    s.mode = mode
    s.seed = seed
    s.rng = createRunnerRng(seed)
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
    s.undo = teaBuffRef.current ? 1 : 0
    s.combo = 0
    s.comboTimer = 0
    s.invuln = 0
    s.milestone = 0
    s.spawnTimer = CLEAR_TIME
    s.tokenTimer = 8
    s.nextId = 1
    s.history = []
    s.cause = ''
    s.plan = []
    s.recentPatterns = []
    s.fishTimer = 7.2 + s.rng() * 1.2
    s.fishCount = 0
    s.zoomies = 0
    s.contracts = createRunnerContracts()
    s.cueDuck = false
    s.cueHigh = false
    s.cueFish = false
    modeRef.current = mode
    hazardEls.current.clear()
    tokenEls.current.clear()
    poseRef.current = ''
    deadAtRef.current = 0
    comboRef.current = 0
    undoRef.current = teaBuffRef.current ? 1 : 0
    tokenProgressRef.current = 0
    setStatus('running')
    setPaused(false)
    setScore(0)
    setDucking(false)
    setUndo(teaBuffRef.current ? 1 : 0)
    setTokenProgress(0)
    setCombo(0)
    setCause('')
    setScene({ hazards: [], tokens: [] })
    setFloaters([])
    setHit(false)
    setToast('')
    setRunMode(mode)
    setFishCount(0)
    setContractsDone(0)
    setZoomiesOn(false)
    setIsNewBest(false)
    setBreakdown({ distance: 0, bonus: 0, fish: 0, contracts: 0 })
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    playStart()
  }, [playStart])

  const jumpPressed = React.useCallback(() => {
    const s = stateRef.current
    if (s.status === 'ready') {
      startRun(modeRef.current)
      doJump(s, false)
      return
    }
    if (s.status === 'over') {
      if (performance.now() - deadAtRef.current > RESTART_DELAY) startRun(modeRef.current)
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

  // 后台标签页或焦点离开时自动暂停：回来时先停在暂停面板，避免一回来就撞障碍。
  React.useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && stateRef.current.status === 'running') setPaused(true)
    }
    const onWindowBlur = () => {
      if (stateRef.current.status === 'running') setPaused(true)
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('blur', onWindowBlur)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', onWindowBlur)
    }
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
      setBreakdown({
        distance: Math.max(0, s.score - s.bonus),
        bonus: s.bonus,
        fish: s.fishCount,
        contracts: runnerContractsDone(s.contracts),
      })
      onFinishRef.current?.(s.score, s.fishCount)
      deadAtRef.current = performance.now()
      setHit(true)
      if (hitTimer.current) window.clearTimeout(hitTimer.current)
      hitTimer.current = window.setTimeout(() => setHit(false), 320)
      playHit()
      try { navigator.vibrate?.([12, 30, 12]) } catch { /* 设备不支持震动 */ }

      if (s.score > bestRef.current) {
        bestRef.current = s.score
        setIsNewBest(true)
        try { window.localStorage.setItem(BEST_KEY, String(s.score)) } catch { /* 隐私模式忽略 */ }
      } else {
        setIsNewBest(false)
      }
      setBest(bestRef.current)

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

    const progressOf = (s: Engine) =>
      Math.min(1, Math.max(0, (s.speed - START_SPEED) / (MAX_SPEED - START_SPEED)))

    const nextTokenLabel = (s: Engine) =>
      TOKEN_LABELS[Math.floor(s.rng() * TOKEN_LABELS.length)] ?? '{ }'

    const pickGround = (s: Engine): HazardSpec => {
      const early = s.time < 7
      const pool = GROUND_HAZARDS.filter((spec) =>
        (spec.minSpeed ?? 0) <= s.speed && (!early || spec.label === '404' || spec.label === 'TODO'))
      const start = Math.floor(s.rng() * Math.max(1, pool.length))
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

    const spawnTokenPath = (s: Engine, hazard: Hazard, path: RunnerTokenPath, kind: RunnerSpawnKind) => {
      if (path === 'none') return
      const center = hazard.x + hazard.w / 2
      const points: Array<[number, number]> = path === 'arc'
        ? [[-34, 70], [0, 104], [34, 70]]
        : [[-30, 10], [0, 10], [30, 10]]
      // 地面障碍只会配高弧线；低/高飞行障碍配贴地线，分别奖励跳跃与趴下/不跳。
      if (path === 'line' && kind === 'ground') return
      for (const [dx, dy] of points) {
        s.tokens.push({
          id: s.nextId++,
          x: center + dx,
          y: dy,
          label: nextTokenLabel(s),
          taken: false,
        })
      }
      sceneDirty = true
    }

    const spawnPatternStep = (s: Engine, step: RunnerPattern['steps'][number]) => {
      let spec: HazardSpec
      if (step.kind === 'ground') spec = pickGround(s)
      else if (step.kind === 'low') spec = FLYERS[0]!
      else spec = FLYERS[1]!
      const hazard: Hazard = {
        id: s.nextId++,
        x: WORLD_W + 40,
        y: spec.y ?? 0,
        w: spec.w,
        h: spec.h,
        label: spec.label,
        tone: spec.tone,
        kind: spec.kind ?? 'ground',
        speedFactor: 1,
      }
      s.hazards.push(hazard)
      // 首次出现的机制给一条短提示，之后再遇到就只靠节奏型本身。
      if (step.kind === 'low' && !s.cueDuck) {
        s.cueDuck = true
        flashToast(tRef.current('cabin.game.cue.duck'))
      } else if (step.kind === 'high' && !s.cueHigh) {
        s.cueHigh = true
        flashToast(tRef.current('cabin.game.cue.high'))
      }
      if (step.tokens && step.tokens !== 'none') spawnTokenPath(s, hazard, step.tokens, step.kind)
      sceneDirty = true
    }

    const scheduleNextPattern = (s: Engine) => {
      const pattern = pickRunnerPattern(s.time, progressOf(s), s.recentPatterns, s.rng)
      s.plan = pattern.steps.map((step) => ({ ...step }))
      s.recentPatterns = [...s.recentPatterns.slice(-1), pattern.id]
    }

    const spawnFish = (s: Engine) => {
      // 鱼放在高处：单段跳摸不到，需要二段跳；附近有障碍时先让路。
      if (s.hazards.some((hazard) => hazard.x > WORLD_W - 380)
        || s.tokens.some((token) => token.fish && token.x > WORLD_W - 240)) {
        s.fishTimer = 0.55
        return
      }
      s.tokens.push({
        id: s.nextId++,
        x: WORLD_W + 80,
        y: 150,
        label: '><>',
        taken: false,
        fish: true,
      })
      if (!s.cueFish) {
        s.cueFish = true
        flashToast(tRef.current('cabin.game.cue.fish'))
      }
      s.fishTimer = nextRunnerFishDelay(progressOf(s), s.rng)
      sceneDirty = true
    }

    const spawnGroundToken = (s: Engine) => {
      // 附近既有障碍又有金币时直接让路，避免金币扎堆。
      if (s.hazards.some((hazard) => hazard.x > WORLD_W - 150)
        || s.tokens.some((token) => token.x > WORLD_W - 170)) {
        s.tokenTimer = 0.8
        return
      }
      s.tokens.push({
        id: s.nextId++,
        x: WORLD_W + 50,
        y: 12,
        label: nextTokenLabel(s),
        taken: false,
      })
      s.tokenTimer = 12 + s.rng() * 6
      sceneDirty = true
    }

    const step = (dt: number) => {
      const s = stateRef.current
      s.time += dt
      s.speed = Math.min(MAX_SPEED, START_SPEED + s.time * ACCEL)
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
      if (s.spawnTimer <= 0) {
        if (s.plan.length === 0) scheduleNextPattern(s)
        const nextStep = s.plan.shift()
        if (nextStep) {
          spawnPatternStep(s, nextStep)
          const pending = s.plan[0]
          s.spawnTimer = pending ? pending.delay : pickRunnerGap(progressOf(s), s.rng)
        } else {
          s.spawnTimer = 0.5
        }
      }

      s.fishTimer -= dt
      if (s.fishTimer <= 0) spawnFish(s)

      s.tokenTimer -= dt
      if (s.tokenTimer <= 0) spawnGroundToken(s)

      if (s.zoomies > 0) {
        s.zoomies = Math.max(0, s.zoomies - dt)
        if (s.zoomies === 0) setZoomiesOn(false)
      }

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
        x: CAT_BOX_X,
        y: s.y,
        w: CAT_BOX_W,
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
          if (s.zoomies > 0) {
            const scratchX = hazard.x
            hazard.x = -hazard.w - 100
            s.bonus += 30
            pushFloater(scratchX, hazard.y + hazard.h / 2 + 30, '+30')
            flashToast(tRef.current('cabin.game.toast.scratch'))
            sceneDirty = true
            continue
          }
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
        if (token.fish) {
          token.taken = true
          s.fishCount += 1
          s.bonus += 80
          s.zoomies = RUNNER_FISH_ZOOMIES_SECONDS
          setFishCount(s.fishCount)
          setZoomiesOn(true)
          pushFloater(token.x, token.y, '+80 fish')
          playFish()
          playZoomies()
          flashToast(tRef.current('cabin.game.toast.zoomies'))
          sceneDirty = true
          continue
        }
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
      const contractId = checkRunnerContract(s.contracts, { score: s.score, fish: s.fishCount, time: s.time })
      if (contractId) {
        s.contracts[contractId] = true
        s.bonus += RUNNER_CONTRACT_BONUS
        s.score += RUNNER_CONTRACT_BONUS
        setContractsDone(runnerContractsDone(s.contracts))
        pushFloater(CAT_BOX_X + 40, s.y + 90, `+${RUNNER_CONTRACT_BONUS}`)
        flashToast(tRef.current('cabin.game.toast.contract', {
          name: tRef.current(`cabin.game.contract.${contractId}`),
        }))
        playMilestone()
      }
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
            : s.zoomies > 0
              ? CAT_ZOOM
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
      if (zoomiesRef.current) zoomiesRef.current.textContent = `${s.zoomies.toFixed(1)}s`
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
  }, [doJump, flashToast, playFish, playHit, playMilestone, playToken, playUndo, playZoomies, pushFloater])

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
        startRun(modeRef.current)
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
          <span className={runMode === 'daily' ? 'is-daily' : ''}>MODE <b>{runMode === 'daily' ? `DAILY ${localDay().slice(5)}` : 'FREE'}</b></span>
          <span>SPEED <b ref={speedRef}>1.00x</b></span>
          <span className={undo > 0 ? 'is-undo' : ''}>UNDO <b>{undo > 0 ? '●'.repeat(undo) : '·'}</b></span>
          <span className="is-shield">SHIELD <b>{tokenProgress}/{SHIELD_COST}</b></span>
          <span className={fishCount > 0 ? 'is-fish' : ''}>FISH <b>{fishCount}</b></span>
          <span className={contractsDone > 0 ? 'is-contract' : ''}>CONTRACT <b>{contractsDone}/3</b></span>
          {zoomiesOn && <span className="is-zoomies">ZOOMIES <b ref={zoomiesRef}>{RUNNER_FISH_ZOOMIES_SECONDS.toFixed(1)}s</b></span>}
          {combo > 1 && <span className="is-combo">COMBO <b>×{combo}</b></span>}
          <span className="cabin-runner-hud-hint">{t('cabin.game.hint')}</span>
        </div>

        <div
          className={`cabin-runner-stage${hit ? ' is-hit' : ''}${zoomiesOn ? ' is-zoomies' : ''}`}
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
                className={`cabin-runner-token${token.fish ? ' is-fish' : ''}`}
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
              className={`cabin-runner-cat${status === 'running' && !ducking ? ' is-running' : ''}${ducking ? ' is-ducking' : ''}${zoomiesOn ? ' is-zoomies' : ''}`}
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
              <div className="cabin-runner-contracts" aria-label={t('cabin.game.contracts')}>
                {RUNNER_CONTRACT_IDS.map((id) => (
                  <span key={id}>□ {t(`cabin.game.contract.${id}`)}</span>
                ))}
              </div>
              <span className="cabin-runner-tip">{t('cabin.game.tip.jump')}</span>
              <span className="cabin-runner-tip">{t('cabin.game.tip.undo')}</span>
              {teaBuff && <span className="cabin-runner-tip">{t('cabin.game.tip.tea')}</span>}
              <div className="cabin-runner-start-row">
                <button type="button" className="cabin-runner-btn" onClick={() => startRun('free')}>&gt; {t('cabin.game.start')}</button>
                <button type="button" className="cabin-runner-btn is-secondary" onClick={() => startRun('daily')}>
                  {t('cabin.game.daily.start', { day: localDay().slice(5) })}
                </button>
              </div>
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
              <span>
                score {padScore(score)} · best {padScore(best)}
                {isNewBest && <em className="cabin-runner-newbest"> {t('cabin.game.newbest')}</em>}
              </span>
              <span>
                today {padScore(daily.best)} · streak {daily.streak}d · {runMode === 'daily' ? t('cabin.game.mode.daily') : t('cabin.game.mode.free')}
              </span>
              <span className="cabin-runner-breakdown">
                {t('cabin.game.breakdown', {
                  distance: breakdown.distance,
                  bonus: breakdown.bonus,
                  fish: breakdown.fish,
                  contracts: breakdown.contracts,
                })}
              </span>
              <span className="cabin-runner-log">fatal: {cause || 'a wild bug'} blocked the commit.</span>
              <span className="cabin-runner-reflect">{t('cabin.game.reflect')}</span>
              <div className="cabin-runner-start-row">
                <button type="button" className="cabin-runner-btn" onClick={() => startRun(modeRef.current)}>
                  &gt; {t('cabin.game.restart')}
                </button>
                <button
                  type="button"
                  className="cabin-runner-btn is-secondary"
                  onClick={() => startRun(runMode === 'daily' ? 'free' : 'daily')}
                >
                  {runMode === 'daily' ? t('cabin.game.try.free') : t('cabin.game.daily.start', { day: localDay().slice(5) })}
                </button>
              </div>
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
