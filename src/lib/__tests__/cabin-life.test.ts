import { describe, expect, it } from 'vitest'

import {
  CABIN_LIFE_DIARY_LIMIT,
  CABIN_LIFE_STORAGE_KEY,
  CABIN_LIFE_UPGRADE_COSTS,
  applyFortuneBuff,
  brewTea,
  createDefaultCabinLife,
  feedMiso,
  loadCabinLife,
  localLifeDayKey,
  normalizeCabinLife,
  patMiso,
  pinNote,
  recordLoafRun,
  saveCabinLife,
  settleCabinLife,
  upgradeCabinLife,
} from '../cabin-life'

const HOUR = 3600_000
const DAY = 86400_000

function fakeStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value) },
    dump: () => map,
  }
}

describe('cabin-life offline settlement', () => {
  it('welcomes first visit without granting offline resources', () => {
    const now = new Date(2026, 0, 10, 9, 0, 0).getTime()
    const result = settleCabinLife(createDefaultCabinLife(now), now, { weather: 'clear', phase: 'day' })
    expect(result.returnedEventId).toBe('first')
    expect(result.hoursAway).toBe(0)
    expect(result.gained).toEqual({ fish: 0, tea: 0, paper: 0 })
    expect(result.state.diary).toHaveLength(1)
    expect(result.state.lastSeenAt).toBe(now)
  })

  it('caps offline settlement at 8 hours and never decays resources or affection', () => {
    const start = new Date(2026, 0, 10, 8, 0, 0).getTime()
    const end = start + 48 * HOUR
    const state = settleCabinLife(createDefaultCabinLife(start), start).state
    const before = { ...state.counters }
    const result = settleCabinLife(state, end, { weather: 'rain', phase: 'night' })
    expect(result.hoursAway).toBe(8)
    expect(result.gained).toEqual({ fish: 2, tea: 1, paper: 3 })
    expect(result.state.counters.fish).toBeGreaterThanOrEqual(before.fish)
    expect(result.state.counters.affection).toBe(before.affection)
    expect(result.state.counters.paper).toBe(before.paper + 3)
    expect(result.returnedEventId).not.toBeNull()
    expect(result.state.diary.length).toBeLessThanOrEqual(CABIN_LIFE_DIARY_LIMIT)
  })

  it('does not repeat rewards or events on an immediate refresh', () => {
    const start = new Date(2026, 0, 10, 8, 0, 0).getTime()
    const first = settleCabinLife(createDefaultCabinLife(start), start).state
    const away = settleCabinLife(first, start + 4 * HOUR, { weather: 'clear', phase: 'day' })
    const refresh = settleCabinLife(away.state, start + 4 * HOUR + 5000, { weather: 'clear', phase: 'day' })
    expect(refresh.hoursAway).toBe(0)
    expect(refresh.returnedEventId).toBeNull()
    expect(refresh.gained).toEqual({ fish: 0, tea: 0, paper: 0 })
    expect(refresh.state.counters).toEqual(away.state.counters)
  })

  it('picks a deterministic event for the same day and context', () => {
    const start = new Date(2026, 0, 10, 8, 0, 0).getTime()
    const state = settleCabinLife(createDefaultCabinLife(start), start).state
    const a = settleCabinLife(state, start + 4 * HOUR, { weather: 'rain', phase: 'dusk' })
    const b = settleCabinLife(state, start + 4 * HOUR, { weather: 'rain', phase: 'dusk' })
    expect(a.returnedEventId).toBe(b.returnedEventId)
  })

  it('lets miso step on a pinned note the next day', () => {
    const day1 = new Date(2026, 0, 10, 10, 0, 0).getTime()
    let state = settleCabinLife(createDefaultCabinLife(day1), day1).state
    const pinned = pinNote(state, '记得喝水', day1)
    expect(pinned.ok).toBe(true)
    state = pinned.state
    expect(state.counters.paper).toBe(2)
    const day2 = day1 + DAY
    const next = settleCabinLife(state, day2, { weather: 'clear', phase: 'day' })
    expect(next.noteStepped).toBe(true)
    expect(next.returnedEventId).toBe('note-stepped')
    expect(next.state.daily.noteDay).toBeNull()
  })
})

describe('cabin-life daily actions and resources', () => {
  const morning = new Date(2026, 0, 10, 9, 0, 0).getTime()

  it('limits feed / tea / note actions once per local day', () => {
    const base = settleCabinLife(createDefaultCabinLife(morning), morning).state

    const fed = feedMiso(base, morning)
    expect(fed.ok).toBe(true)
    expect(fed.state.counters.fish).toBe(base.counters.fish - 1)
    expect(fed.state.counters.affection).toBe(base.counters.affection + 5)
    const fedAgain = feedMiso(fed.state, morning + 1000)
    expect(fedAgain.ok).toBe(false)
    expect(fedAgain.reason).toBe('already')
    expect(feedMiso(fed.state, morning + DAY).ok).toBe(true)

    const tea = brewTea(base, morning)
    expect(tea.ok).toBe(true)
    expect(tea.state.daily.teaDay).toBe(localLifeDayKey(new Date(morning)))
    expect(brewTea(tea.state, morning + 1000).reason).toBe('already')

    const pinned = pinNote(base, 'hello', morning)
    expect(pinned.ok).toBe(true)
    expect(pinNote(pinned.state, 'again', morning + 1000).reason).toBe('already')
    expect(pinNote(base, '   ', morning).reason).toBe('empty-note')
  })

  it('reports missing resources without modifying state', () => {
    const base = settleCabinLife(createDefaultCabinLife(morning), morning).state
    const broke = { ...base, counters: { ...base.counters, fish: 0, tea: 0, paper: 0 } }
    expect(feedMiso(broke, morning).reason).toBe('no-fish')
    expect(brewTea(broke, morning).reason).toBe('no-tea')
    expect(pinNote(broke, 'hi', morning).reason).toBe('no-paper')
    expect(feedMiso(broke, morning).state).toBe(broke)
  })

  it('caps petting affection gain at 3 per day', () => {
    const base = settleCabinLife(createDefaultCabinLife(morning), morning).state
    let state = base
    for (let i = 0; i < 5; i++) state = patMiso(state, morning)
    expect(state.counters.affection).toBe(base.counters.affection + 3)
    expect(state.daily.petGain).toBe(3)
  })

  it('applies a single deterministic fortune buff per day and boosts feeding', () => {
    const base = settleCabinLife(createDefaultCabinLife(morning), morning).state
    const first = applyFortuneBuff(base, 'post-slug', morning)
    expect(first.daily.fortuneBuff?.day).toBe(localLifeDayKey(new Date(morning)))
    const again = applyFortuneBuff(first, 'another-post', morning)
    expect(again.daily.fortuneBuff).toEqual(first.daily.fortuneBuff)

    const buffedFish = { ...first, daily: { ...first.daily, fortuneBuff: { kind: 'fish' as const, day: localLifeDayKey(new Date(morning)) } } }
    const fed = feedMiso(buffedFish, morning)
    expect(fed.ok).toBe(true)
    expect(fed.state.counters.affection).toBe(buffedFish.counters.affection + 7)
  })

  it('rewards LOAF RUN with 1-3 resources and records best/plays', () => {
    const base = settleCabinLife(createDefaultCabinLife(morning), morning).state
    const none = recordLoafRun(base, 0, morning)
    expect(none.total).toBe(0)
    expect(none.state.loafRun.plays).toBe(1)

    const low = recordLoafRun(base, 120, morning)
    expect(low.total).toBe(1)
    expect(low.gained.fish).toBe(1)
    expect(low.state.loafRun.best).toBe(120)

    const high = recordLoafRun(base, 700, morning)
    expect(high.total).toBe(3)
    expect(high.gained).toEqual({ fish: 2, tea: 0, paper: 1 })
    expect(high.state.loafRun.best).toBe(700)
    expect(high.state.loafRun.plays).toBe(1)

    const fishy = recordLoafRun(base, 120, morning, 2)
    expect(fishy.total).toBe(2)
    expect(fishy.gained.fish).toBe(2)
    const capped = recordLoafRun(base, 700, morning, 3)
    expect(capped.total).toBe(3)
  })

  it('upgrades four cabin fixtures up to level 3 and enforces costs', () => {
    const base = settleCabinLife(createDefaultCabinLife(morning), morning).state
    const rich = {
      ...base,
      counters: { fish: 99, tea: 99, paper: 99, affection: 10 },
    }
    let state = rich
    for (let level = 0; level < 3; level++) {
      const res = upgradeCabinLife(state, 'windowsill', morning)
      expect(res.ok).toBe(true)
      state = res.state
    }
    expect(state.upgrades.windowsill).toBe(3)
    const maxed = upgradeCabinLife(state, 'windowsill', morning)
    expect(maxed.ok).toBe(false)
    expect(maxed.reason).toBe('max')

    const poor = { ...base, counters: { ...base.counters, paper: 0 } }
    const denied = upgradeCabinLife(poor, 'shelf', morning)
    expect(denied.ok).toBe(false)
    expect(denied.reason).toBe('insufficient')
    expect(CABIN_LIFE_UPGRADE_COSTS.bed).toHaveLength(3)
  })
})

describe('cabin-life persistence and normalization', () => {
  it('round-trips state and recovers from corrupt stored data', () => {
    const storage = fakeStorage()
    const now = new Date(2026, 0, 10, 9, 0, 0).getTime()
    const state = settleCabinLife(createDefaultCabinLife(now), now).state
    saveCabinLife({ ...state, counters: { ...state.counters, fish: 13 } }, storage)
    expect(JSON.parse(storage.getItem(CABIN_LIFE_STORAGE_KEY) ?? '{}').counters.fish).toBe(13)
    expect(loadCabinLife(storage, now).counters.fish).toBe(13)

    storage.setItem(CABIN_LIFE_STORAGE_KEY, '{not json')
    const fallback = loadCabinLife(storage, now)
    expect(fallback.version).toBe(1)
    expect(fallback.counters.fish).toBe(4)

    const normalized = normalizeCabinLife({
      counters: { fish: -5, tea: 99999, paper: 'x', affection: 120 },
      upgrades: { windowsill: 9, shelf: -2 },
      diary: Array.from({ length: 20 }, (_, i) => ({ day: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`, eventId: `e${i}` })),
    }, now)
    expect(normalized.counters.fish).toBe(0)
    expect(normalized.counters.tea).toBe(999)
    expect(normalized.counters.paper).toBe(3)
    expect(normalized.counters.affection).toBe(100)
    expect(normalized.upgrades.windowsill).toBe(3)
    expect(normalized.upgrades.shelf).toBe(0)
    expect(normalized.diary).toHaveLength(CABIN_LIFE_DIARY_LIMIT)
    expect(normalized.diary.at(-1)?.eventId).toBe('e19')
  })

  it('keeps serialized state small (under 50 KB)', () => {
    const storage = fakeStorage()
    const now = new Date(2026, 0, 10, 9, 0, 0).getTime()
    const state = settleCabinLife(createDefaultCabinLife(now), now, { weather: 'snow', phase: 'night' }).state
    saveCabinLife(state, storage)
    expect((storage.getItem(CABIN_LIFE_STORAGE_KEY) ?? '').length).toBeLessThan(50 * 1024)
  })
})
