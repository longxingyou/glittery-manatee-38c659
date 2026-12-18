/**
 * 《miso 的小屋》轻量日常与挂机层：纯状态机 + localStorage 持久化。
 *
 * 设计约束：
 * - 只增不减：缺席不掉好感、不生病；离线最多结算 8 小时；
 * - 同日事件与奖励使用本地日期确定性种子，刷新不重复刷资源；
 * - 升级只提供轻量收集目标与展示细节，不叠加数值倍率；
 * - 不依赖 React / DOM / 网络，所有状态可 JSON 序列化到 50 KB 内。
 */

export type CabinLifeUpgradeKey = 'windowsill' | 'shelf' | 'gramophone' | 'bed'
export type CabinLifeFortuneKind = 'fish' | 'tea' | 'paper' | 'loaf'

export const CABIN_LIFE_STORAGE_KEY = 'sg.cabin.life.v1'
export const CABIN_LIFE_VERSION = 1
export const CABIN_LIFE_MAX_OFFLINE_HOURS = 8
export const CABIN_LIFE_DIARY_LIMIT = 14
export const CABIN_LIFE_MAX_UPGRADE = 3

export const CABIN_LIFE_UPGRADE_KEYS: CabinLifeUpgradeKey[] = ['windowsill', 'shelf', 'gramophone', 'bed']
export const CABIN_LIFE_FORTUNE_KINDS: CabinLifeFortuneKind[] = ['fish', 'tea', 'paper', 'loaf']

export const CABIN_LIFE_EVENT_IDS = [
  'first',
  'sunbeam',
  'rainy-window',
  'snow-window',
  'night-patrol',
  'fish-stash',
  'shelf-tail',
  'tea-steam',
  'gramophone-dream',
  'bed-loaf',
  'loaf-stretch',
  'fortune-whisper',
  'note-stepped',
  'note-pinned',
  'loaf-run',
] as const

export type CabinLifeEventId = typeof CABIN_LIFE_EVENT_IDS[number]

export type CabinLifeCounters = {
  fish: number
  tea: number
  paper: number
  affection: number
}

export type CabinLifeDaily = {
  fedDay: string | null
  teaDay: string | null
  noteDay: string | null
  petDay: string | null
  petGain: number
  lastReturnEvent: string | null
  fortuneBuff: { kind: CabinLifeFortuneKind; day: string } | null
}

export type CabinLifeDiaryEntry = {
  day: string
  eventId: string
}

export type CabinLifeState = {
  version: 1
  lastSeenAt: number
  dayKey: string
  counters: CabinLifeCounters
  daily: CabinLifeDaily
  upgrades: Record<CabinLifeUpgradeKey, number>
  diary: CabinLifeDiaryEntry[]
  loafRun: { best: number; plays: number }
}

export type CabinLifeCost = Partial<Record<'fish' | 'tea' | 'paper', number>>

/** 每级升级只消耗少量鱼干/茶叶/纸页；不提供数值倍率。 */
export const CABIN_LIFE_UPGRADE_COSTS: Record<CabinLifeUpgradeKey, CabinLifeCost[]> = {
  windowsill: [{ paper: 2, fish: 1 }, { paper: 4, tea: 1 }, { paper: 6, tea: 2 }],
  shelf: [{ paper: 3 }, { paper: 5, fish: 1 }, { paper: 8, tea: 2 }],
  gramophone: [{ tea: 2 }, { tea: 3, paper: 2 }, { tea: 5, paper: 3 }],
  bed: [{ fish: 3 }, { fish: 5, paper: 2 }, { fish: 8, tea: 2 }],
}

export type CabinLifeSettlement = {
  state: CabinLifeState
  returnedEventId: CabinLifeEventId | null
  hoursAway: number
  gained: { fish: number; tea: number; paper: number }
  noteStepped: boolean
}

export type CabinLifeActionResult =
  | { ok: true; state: CabinLifeState; reason?: undefined }
  | { ok: false; state: CabinLifeState; reason: 'already' | 'no-fish' | 'no-tea' | 'no-paper' | 'empty-note' | 'max' | 'insufficient' }

export type CabinLifeLoafResult = {
  state: CabinLifeState
  gained: { fish: number; tea: number; paper: number }
  total: number
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback
  return Math.min(max, Math.max(min, n))
}

export function localLifeDayKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function lifeDayGap(from: string, to: string): number {
  const a = /^\d{4}-\d{2}-\d{2}$/.test(from) ? new Date(`${from}T00:00:00`).getTime() : NaN
  const b = /^\d{4}-\d{2}-\d{2}$/.test(to) ? new Date(`${to}T00:00:00`).getTime() : NaN
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.round((b - a) / 86400000)
}

export function lifeHash(value: string): number {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function cloneState(state: CabinLifeState): CabinLifeState {
  return {
    version: 1,
    lastSeenAt: state.lastSeenAt,
    dayKey: state.dayKey,
    counters: { ...state.counters },
    daily: {
      ...state.daily,
      fortuneBuff: state.daily.fortuneBuff ? { ...state.daily.fortuneBuff } : null,
    },
    upgrades: { ...state.upgrades },
    diary: state.diary.map((entry) => ({ ...entry })),
    loafRun: { ...state.loafRun },
  }
}

export function createDefaultCabinLife(now = Date.now()): CabinLifeState {
  return {
    version: 1,
    // 0 表示从未结算过：首次进入会得到一条欢迎事件，但不会发放离线资源。
    lastSeenAt: 0,
    dayKey: localLifeDayKey(new Date(now)),
    counters: { fish: 4, tea: 2, paper: 3, affection: 10 },
    daily: {
      fedDay: null,
      teaDay: null,
      noteDay: null,
      petDay: null,
      petGain: 0,
      lastReturnEvent: null,
      fortuneBuff: null,
    },
    upgrades: { windowsill: 0, shelf: 0, gramophone: 0, bed: 0 },
    diary: [],
    loafRun: { best: 0, plays: 0 },
  }
}

export function normalizeCabinLife(raw: unknown, now = Date.now()): CabinLifeState {
  const base = createDefaultCabinLife(now)
  if (!raw || typeof raw !== 'object') return base
  const source = raw as Partial<CabinLifeState> & {
    counters?: Partial<CabinLifeCounters>
    daily?: Partial<CabinLifeDaily>
    upgrades?: Partial<Record<CabinLifeUpgradeKey, number>>
    loafRun?: Partial<{ best: number; plays: number }>
  }
  const counters: Partial<CabinLifeCounters> = source.counters ?? {}
  const daily: Partial<CabinLifeDaily> = source.daily ?? {}
  const upgrades: Partial<Record<CabinLifeUpgradeKey, number>> = source.upgrades ?? {}
  const loaf: Partial<{ best: number; plays: number }> = source.loafRun ?? {}
  const buff = daily.fortuneBuff
  const fortuneBuff = buff && typeof buff.day === 'string' && CABIN_LIFE_FORTUNE_KINDS.includes(buff.kind as CabinLifeFortuneKind)
    ? { kind: buff.kind as CabinLifeFortuneKind, day: buff.day }
    : null
  const diary = Array.isArray(source.diary)
    ? source.diary
      .filter((entry): entry is CabinLifeDiaryEntry =>
        Boolean(entry && typeof entry === 'object'
          && typeof (entry as CabinLifeDiaryEntry).day === 'string'
          && typeof (entry as CabinLifeDiaryEntry).eventId === 'string'))
      .slice(-CABIN_LIFE_DIARY_LIMIT)
      .map((entry) => ({ day: entry.day, eventId: entry.eventId }))
    : []
  return {
    version: 1,
    lastSeenAt: typeof source.lastSeenAt === 'number' && Number.isFinite(source.lastSeenAt) && source.lastSeenAt >= 0
      ? Math.floor(source.lastSeenAt)
      : 0,
    dayKey: typeof source.dayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(source.dayKey)
      ? source.dayKey
      : base.dayKey,
    counters: {
      fish: clampInt(counters.fish, 0, 999, base.counters.fish),
      tea: clampInt(counters.tea, 0, 999, base.counters.tea),
      paper: clampInt(counters.paper, 0, 999, base.counters.paper),
      affection: clampInt(counters.affection, 0, 100, base.counters.affection),
    },
    daily: {
      fedDay: typeof daily.fedDay === 'string' ? daily.fedDay : null,
      teaDay: typeof daily.teaDay === 'string' ? daily.teaDay : null,
      noteDay: typeof daily.noteDay === 'string' ? daily.noteDay : null,
      petDay: typeof daily.petDay === 'string' ? daily.petDay : null,
      petGain: clampInt(daily.petGain, 0, 3, 0),
      lastReturnEvent: typeof daily.lastReturnEvent === 'string' ? daily.lastReturnEvent : null,
      fortuneBuff,
    },
    upgrades: {
      windowsill: clampInt(upgrades.windowsill, 0, CABIN_LIFE_MAX_UPGRADE, 0),
      shelf: clampInt(upgrades.shelf, 0, CABIN_LIFE_MAX_UPGRADE, 0),
      gramophone: clampInt(upgrades.gramophone, 0, CABIN_LIFE_MAX_UPGRADE, 0),
      bed: clampInt(upgrades.bed, 0, CABIN_LIFE_MAX_UPGRADE, 0),
    },
    diary,
    loafRun: {
      best: clampInt(loaf.best, 0, 999999, 0),
      plays: clampInt(loaf.plays, 0, 999999, 0),
    },
  }
}

type ReadableStorage = Pick<Storage, 'getItem'>

export function loadCabinLife(storage?: ReadableStorage | null, now = Date.now()): CabinLifeState {
  let store: ReadableStorage | null = storage ?? null
  if (!store && typeof window !== 'undefined') {
    try { store = window.localStorage } catch { store = null }
  }
  if (!store) return createDefaultCabinLife(now)
  try {
    const raw = store.getItem(CABIN_LIFE_STORAGE_KEY)
    if (!raw) return createDefaultCabinLife(now)
    return normalizeCabinLife(JSON.parse(raw), now)
  } catch {
    return createDefaultCabinLife(now)
  }
}

type WritableStorage = Pick<Storage, 'setItem'>

export function saveCabinLife(state: CabinLifeState, storage?: WritableStorage | null): void {
  let store: WritableStorage | null = storage ?? null
  if (!store && typeof window !== 'undefined') {
    try { store = window.localStorage } catch { store = null }
  }
  if (!store) return
  try {
    store.setItem(CABIN_LIFE_STORAGE_KEY, JSON.stringify(state))
  } catch { /* 隐私模式或配额不足时忽略 */ }
}

function pushDiary(state: CabinLifeState, day: string, eventId: string): void {
  const last = state.diary[state.diary.length - 1]
  if (last && last.day === day && last.eventId === eventId) return
  state.diary.push({ day, eventId })
  if (state.diary.length > CABIN_LIFE_DIARY_LIMIT) {
    state.diary.splice(0, state.diary.length - CABIN_LIFE_DIARY_LIMIT)
  }
}

function clampAffection(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)))
}

function addResources(state: CabinLifeState, gain: { fish?: number; tea?: number; paper?: number }): { fish: number; tea: number; paper: number } {
  const fish = Math.max(0, gain.fish ?? 0)
  const tea = Math.max(0, gain.tea ?? 0)
  const paper = Math.max(0, gain.paper ?? 0)
  state.counters.fish = clampInt(state.counters.fish + fish, 0, 999, state.counters.fish)
  state.counters.tea = clampInt(state.counters.tea + tea, 0, 999, state.counters.tea)
  state.counters.paper = clampInt(state.counters.paper + paper, 0, 999, state.counters.paper)
  return { fish, tea, paper }
}

function pickEvent(
  state: CabinLifeState,
  day: string,
  hours: number,
  weather: string,
  phase: string,
  noteStepped: boolean,
): CabinLifeEventId {
  if (noteStepped) return 'note-stepped'
  const pool: CabinLifeEventId[] = []
  if (weather === 'rain') pool.push('rainy-window', 'tea-steam', 'fish-stash')
  else if (weather === 'snow') pool.push('snow-window', 'bed-loaf', 'shelf-tail')
  else if (phase === 'night' || phase === 'dusk') pool.push('night-patrol', 'fortune-whisper', 'bed-loaf')
  else pool.push('sunbeam', 'loaf-stretch', 'shelf-tail')
  if (state.upgrades.windowsill > 0) pool.push('sunbeam')
  if (state.upgrades.gramophone > 0) pool.push('gramophone-dream')
  if (state.upgrades.bed > 0) pool.push('bed-loaf')
  if (state.counters.affection >= 60) pool.push('fortune-whisper')
  pool.push('fish-stash')
  const seed = `${day}|${hours}|${weather}|${phase}|${state.upgrades.windowsill}|${state.upgrades.shelf}|${state.upgrades.gramophone}|${state.upgrades.bed}`
  return pool[lifeHash(seed) % pool.length] ?? 'sunbeam'
}

/**
 * 回来时结算离线：最多累计 8 小时，只给少量纸页/鱼干/茶叶；不扣任何资源。
 * 首次进入只给欢迎事件，不发放离线资源。
 */
export function settleCabinLife(
  input: CabinLifeState,
  now = Date.now(),
  context: { weather?: string; phase?: string } = {},
): CabinLifeSettlement {
  const state = cloneState(input)
  const today = localLifeDayKey(new Date(now))
  if (!state.lastSeenAt) {
    state.lastSeenAt = now
    state.dayKey = today
    const eventId: CabinLifeEventId = 'first'
    state.daily.lastReturnEvent = eventId
    pushDiary(state, today, eventId)
    return { state, returnedEventId: eventId, hoursAway: 0, gained: { fish: 0, tea: 0, paper: 0 }, noteStepped: false }
  }

  const rawHours = Math.max(0, Math.floor((now - state.lastSeenAt) / 3600000))
  const hoursAway = Math.min(CABIN_LIFE_MAX_OFFLINE_HOURS, rawHours)
  const gained = {
    fish: hoursAway >= 3 ? Math.min(2, Math.floor(hoursAway / 3)) : 0,
    tea: hoursAway >= 6 ? 1 : 0,
    paper: hoursAway >= 2 ? Math.min(3, Math.floor(hoursAway / 2)) : 0,
  }
  if (hoursAway > 0) addResources(state, gained)

  const dayChanged = state.dayKey !== today
  const shouldEvent = hoursAway >= 1 || dayChanged
  let returnedEventId: CabinLifeEventId | null = null
  let noteStepped = false
  if (shouldEvent) {
    if (state.daily.noteDay && lifeDayGap(state.daily.noteDay, today) >= 1) {
      noteStepped = true
      state.daily.noteDay = null
    }
    returnedEventId = pickEvent(state, today, hoursAway, context.weather ?? 'clear', context.phase ?? 'day', noteStepped)
    state.daily.lastReturnEvent = returnedEventId
    pushDiary(state, today, returnedEventId)
  }

  state.lastSeenAt = now
  state.dayKey = today
  return { state, returnedEventId, hoursAway, gained, noteStepped }
}

function freshDaily(state: CabinLifeState, today: string): void {
  if (state.daily.petDay !== today) {
    state.daily.petDay = today
    state.daily.petGain = 0
  }
}

export function feedMiso(input: CabinLifeState, now = Date.now()): CabinLifeActionResult {
  const today = localLifeDayKey(new Date(now))
  if (input.daily.fedDay === today) return { ok: false, state: input, reason: 'already' }
  if (input.counters.fish <= 0) return { ok: false, state: input, reason: 'no-fish' }
  const state = cloneState(input)
  state.counters.fish -= 1
  state.daily.fedDay = today
  const buffed = state.daily.fortuneBuff?.day === today && state.daily.fortuneBuff.kind === 'fish'
  state.counters.affection = clampAffection(state.counters.affection + (buffed ? 7 : 5))
  return { ok: true, state }
}

export function brewTea(input: CabinLifeState, now = Date.now()): CabinLifeActionResult {
  const today = localLifeDayKey(new Date(now))
  if (input.daily.teaDay === today) return { ok: false, state: input, reason: 'already' }
  if (input.counters.tea <= 0) return { ok: false, state: input, reason: 'no-tea' }
  const state = cloneState(input)
  state.counters.tea -= 1
  state.daily.teaDay = today
  state.counters.affection = clampAffection(state.counters.affection + 2)
  return { ok: true, state }
}

export function pinNote(input: CabinLifeState, noteText: string, now = Date.now()): CabinLifeActionResult {
  const today = localLifeDayKey(new Date(now))
  if (input.daily.noteDay === today) return { ok: false, state: input, reason: 'already' }
  if (!noteText.trim()) return { ok: false, state: input, reason: 'empty-note' }
  if (input.counters.paper <= 0) return { ok: false, state: input, reason: 'no-paper' }
  const state = cloneState(input)
  state.counters.paper -= 1
  state.daily.noteDay = today
  state.counters.affection = clampAffection(state.counters.affection + 2)
  pushDiary(state, today, 'note-pinned')
  return { ok: true, state }
}

/** 摸猫每天最多增加 3 点亲密度，沿用现有摸猫反馈，不额外打断交互。 */
export function patMiso(input: CabinLifeState, now = Date.now()): CabinLifeState {
  const today = localLifeDayKey(new Date(now))
  const state = cloneState(input)
  freshDaily(state, today)
  if ((state.daily.petGain ?? 0) >= 3) return state
  state.daily.petGain = (state.daily.petGain ?? 0) + 1
  state.counters.affection = clampAffection(state.counters.affection + 1)
  return state
}

/** 占卜首次为当天抽一个资源方向小加成；同一天再抽不改变结果。 */
export function applyFortuneBuff(input: CabinLifeState, seed: string, now = Date.now()): CabinLifeState {
  const today = localLifeDayKey(new Date(now))
  if (input.daily.fortuneBuff?.day === today) return input
  const state = cloneState(input)
  const kind = CABIN_LIFE_FORTUNE_KINDS[lifeHash(`${today}|${seed}`) % CABIN_LIFE_FORTUNE_KINDS.length] ?? 'fish'
  state.daily.fortuneBuff = { kind, day: today }
  return state
}

/** LOAF RUN 结算：1–3 个基础资源，当天占卜方向最多再加 1 个；不把游戏变成刷资源机器。 */
export function recordLoafRun(
  input: CabinLifeState,
  score: number,
  now = Date.now(),
  fishCaught = 0,
): CabinLifeLoafResult {
  const today = localLifeDayKey(new Date(now))
  const state = cloneState(input)
  const safeScore = clampInt(score, 0, 999999, 0)
  const safeFish = clampInt(fishCaught, 0, 99, 0)
  state.loafRun.plays += 1
  state.loafRun.best = Math.max(state.loafRun.best, safeScore)
  const gain = { fish: 0, tea: 0, paper: 0 }
  if (safeScore > 0) {
    let total = 0
    if (safeScore >= 600) { gain.fish += 2; total += 2 }
    else { gain.fish += 1; total += 1 }
    if (safeScore >= 200) { gain.paper += 1; total += 1 }
    const buff = state.daily.fortuneBuff?.day === today ? state.daily.fortuneBuff.kind : null
    if (buff && total < 3) {
      if (buff === 'tea') gain.tea += 1
      else if (buff === 'paper') gain.paper += 1
      else gain.fish += 1
      total += 1
    }
    // 在 LOAF RUN 里抓到鱼，额外多带回一份鱼干资源（每局最多 +1，仍受 3 份上限约束）。
    if (safeFish > 0 && total < 3) {
      gain.fish += 1
      total += 1
    }
    addResources(state, gain)
    pushDiary(state, today, 'loaf-run')
  }
  const total = gain.fish + gain.tea + gain.paper
  return { state, gained: gain, total }
}

export function upgradeCabinLife(input: CabinLifeState, key: CabinLifeUpgradeKey, _now = Date.now()): CabinLifeActionResult {
  const level = input.upgrades[key] ?? 0
  if (level >= CABIN_LIFE_MAX_UPGRADE) return { ok: false, state: input, reason: 'max' }
  const cost = CABIN_LIFE_UPGRADE_COSTS[key][level]
  if (!cost) return { ok: false, state: input, reason: 'max' }
  if ((cost.fish ?? 0) > input.counters.fish
    || (cost.tea ?? 0) > input.counters.tea
    || (cost.paper ?? 0) > input.counters.paper) {
    return { ok: false, state: input, reason: 'insufficient' }
  }
  const state = cloneState(input)
  state.counters.fish -= cost.fish ?? 0
  state.counters.tea -= cost.tea ?? 0
  state.counters.paper -= cost.paper ?? 0
  state.upgrades[key] = level + 1
  state.counters.affection = clampAffection(state.counters.affection + 1)
  return { ok: true, state }
}

export function cabinLifeAffectionLevel(affection: number): number {
  return Math.max(1, Math.min(5, 1 + Math.floor(affection / 20)))
}

export function cabinLifeUpgradeSummary(upgrades: Record<CabinLifeUpgradeKey, number>): number {
  return CABIN_LIFE_UPGRADE_KEYS.reduce((sum, key) => sum + (upgrades[key] ?? 0), 0)
}
