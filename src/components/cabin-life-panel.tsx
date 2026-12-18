import {
  CABIN_LIFE_DIARY_LIMIT,
  CABIN_LIFE_MAX_UPGRADE,
  CABIN_LIFE_UPGRADE_COSTS,
  CABIN_LIFE_UPGRADE_KEYS,
  cabinLifeAffectionLevel,
  type CabinLifeEventId,
  type CabinLifeState,
  type CabinLifeUpgradeKey,
} from '@/lib/cabin-life'
import { useT } from '@/lib/i18n'

type Props = {
  state: CabinLifeState
  today: string
  lastEventId: string | null
  notice: string
  noteText: string
  onFeed: () => void
  onTea: () => void
  onPinNote: () => void
  onPet: () => void
  onUpgrade: (key: CabinLifeUpgradeKey) => void
  onOpenNote: () => void
}

const RESOURCE_KEYS = ['fish', 'tea', 'paper'] as const

/**
 * 《miso 的小屋》轻量日常面板：资源、每日小动作、升级与最近日记。
 * 纯展示组件，所有状态变更都由阅读小屋调用纯函数后传入。
 */
export function CabinLifePanel({
  state,
  today,
  lastEventId,
  notice,
  noteText,
  onFeed,
  onTea,
  onPinNote,
  onPet,
  onUpgrade,
  onOpenNote,
}: Props) {
  const t = useT()
  const fedToday = state.daily.fedDay === today
  const teaToday = state.daily.teaDay === today
  const noteToday = state.daily.noteDay === today
  const petLeft = Math.max(0, 3 - (state.daily.petDay === today ? state.daily.petGain : 0))
  const buffToday = state.daily.fortuneBuff?.day === today ? state.daily.fortuneBuff.kind : null
  const latestDiary = state.diary[state.diary.length - 1] ?? null
  const eventId = lastEventId ?? latestDiary?.eventId ?? null
  const affectionLevel = cabinLifeAffectionLevel(state.counters.affection)
  const noteReady = noteText.trim().length > 0

  const costLabel = (key: CabinLifeUpgradeKey) => {
    const level = state.upgrades[key] ?? 0
    if (level >= CABIN_LIFE_MAX_UPGRADE) return t('cabin.life.maxed')
    const cost = CABIN_LIFE_UPGRADE_COSTS[key][level]
    if (!cost) return t('cabin.life.maxed')
    return RESOURCE_KEYS
      .filter((res) => (cost[res] ?? 0) > 0)
      .map((res) => `${cost[res]} ${t(`cabin.life.res.${res}`)}`)
      .join(' · ')
  }

  const canAfford = (key: CabinLifeUpgradeKey) => {
    const level = state.upgrades[key] ?? 0
    const cost = CABIN_LIFE_UPGRADE_COSTS[key][level]
    if (!cost) return false
    return (cost.fish ?? 0) <= state.counters.fish
      && (cost.tea ?? 0) <= state.counters.tea
      && (cost.paper ?? 0) <= state.counters.paper
  }

  return (
    <div className="cabin-term-pane cabin-life-pane">
      <div className="cabin-pane-head">
        <span className="cabin-pane-path">~/cabin/miso-life</span>
        <span className="cabin-pane-meta">
          {t('cabin.life.bond', { level: affectionLevel, value: state.counters.affection })}
        </span>
      </div>

      <div className="cabin-life-scroll">
        <div className="cabin-life-hero">
          <div className="cabin-life-copy">
            <p className="cabin-life-kicker">{t('cabin.life.kicker')}</p>
            <p className="cabin-life-event" aria-live="polite">
              {eventId ? t(`cabin.life.event.${eventId as CabinLifeEventId}`, { n: state.counters.affection }) : t('cabin.life.event.idle')}
            </p>
            {notice && <p className="cabin-life-notice" role="status">{notice}</p>}
          </div>
          <div className="cabin-life-room" aria-label={t('cabin.life.room')}>
            {CABIN_LIFE_UPGRADE_KEYS.map((key) => {
              const level = state.upgrades[key] ?? 0
              return (
                <div key={key} className={`cabin-life-station is-${key} lv-${level}`} title={t(`cabin.life.upgrade.${key}`)}>
                  <span className="cabin-life-station-name">{t(`cabin.life.upgrade.${key}`)}</span>
                  <span className="cabin-life-station-pips" aria-hidden="true">
                    {Array.from({ length: CABIN_LIFE_MAX_UPGRADE }, (_, index) => (
                      <i key={index} className={index < level ? 'on' : ''} />
                    ))}
                  </span>
                </div>
              )
            })}
          </div>
        </div>

        <div className="cabin-life-resources" aria-label={t('cabin.life.resources')}>
          {RESOURCE_KEYS.map((key) => (
            <div key={key} className={`cabin-life-res is-${key}`}>
              <span>{t(`cabin.life.res.${key}`)}</span>
              <b>{state.counters[key]}</b>
            </div>
          ))}
          <div className="cabin-life-affection">
            <span>{t('cabin.life.res.affection')}</span>
            <span className="cabin-life-meter" aria-hidden="true">
              <i style={{ width: `${state.counters.affection}%` }} />
            </span>
            <b>{state.counters.affection}%</b>
          </div>
        </div>

        <div className="cabin-life-section">
          <div className="cabin-life-section-head">
            <h3>{t('cabin.life.daily.title')}</h3>
            <span>{t('cabin.life.daily.hint')}</span>
          </div>
          <div className="cabin-life-actions">
            <button
              type="button"
              className={`cabin-life-action${fedToday ? ' is-done' : ''}`}
              disabled={fedToday || state.counters.fish <= 0}
              onClick={onFeed}
            >
              <span className="cabin-life-action-title">
                {fedToday ? t('cabin.life.feed.done') : t('cabin.life.feed.btn')}
              </span>
              <span className="cabin-life-action-sub">
                {fedToday ? t('cabin.life.tomorrow') : t('cabin.life.feed.sub', { n: 1 })}
              </span>
            </button>
            <button
              type="button"
              className={`cabin-life-action${teaToday ? ' is-done' : ''}`}
              disabled={teaToday || state.counters.tea <= 0}
              onClick={onTea}
            >
              <span className="cabin-life-action-title">
                {teaToday ? t('cabin.life.tea.done') : t('cabin.life.tea.btn')}
              </span>
              <span className="cabin-life-action-sub">
                {teaToday ? t('cabin.life.tea.buff') : t('cabin.life.tea.sub', { n: 1 })}
              </span>
            </button>
            <button
              type="button"
              className={`cabin-life-action${noteToday ? ' is-done' : ''}`}
              disabled={noteToday || state.counters.paper <= 0 || !noteReady}
              onClick={onPinNote}
            >
              <span className="cabin-life-action-title">
                {noteToday ? t('cabin.life.note.done') : t('cabin.life.note.btn')}
              </span>
              <span className="cabin-life-action-sub">
                {noteToday
                  ? t('cabin.life.tomorrow')
                  : !noteReady
                    ? t('cabin.life.note.empty')
                    : t('cabin.life.note.sub', { n: 1 })}
              </span>
            </button>
            <button type="button" className="cabin-life-action" onClick={onPet}>
              <span className="cabin-life-action-title">{t('cabin.life.pet.btn')}</span>
              <span className="cabin-life-action-sub">{t('cabin.life.pet.sub', { n: petLeft })}</span>
            </button>
          </div>
          {!noteReady && !noteToday && (
            <button type="button" className="cabin-life-link" onClick={onOpenNote}>
              {t('cabin.life.note.open')}
            </button>
          )}
          {(buffToday || teaToday) && (
            <div className="cabin-life-buffs">
              {buffToday && <span className="cabin-life-buff">{t(`cabin.life.buff.${buffToday}`)}</span>}
              {teaToday && <span className="cabin-life-buff">{t('cabin.life.tea.buff')}</span>}
            </div>
          )}
        </div>

        <div className="cabin-life-section">
          <div className="cabin-life-section-head">
            <h3>{t('cabin.life.upgrades.title')}</h3>
            <span>{t('cabin.life.upgrades.hint')}</span>
          </div>
          <div className="cabin-life-upgrades">
            {CABIN_LIFE_UPGRADE_KEYS.map((key) => {
              const level = state.upgrades[key] ?? 0
              const maxed = level >= CABIN_LIFE_MAX_UPGRADE
              return (
                <div key={key} className={`cabin-life-upgrade lv-${level}`}>
                  <div className="cabin-life-upgrade-head">
                    <span className="cabin-life-upgrade-name">{t(`cabin.life.upgrade.${key}`)}</span>
                    <span className="cabin-life-upgrade-level">Lv.{level}/{CABIN_LIFE_MAX_UPGRADE}</span>
                  </div>
                  <p className="cabin-life-upgrade-desc">{t(`cabin.life.upgrade.${key}.desc`)}</p>
                  <div className="cabin-life-upgrade-foot">
                    <span className="cabin-life-cost">{costLabel(key)}</span>
                    <button
                      type="button"
                      className="cabin-life-btn"
                      disabled={maxed || !canAfford(key)}
                      onClick={() => onUpgrade(key)}
                    >
                      {maxed ? t('cabin.life.maxed') : t('cabin.life.upgrade.btn')}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          <p className="cabin-life-loaf">{t('cabin.life.loaf', { best: state.loafRun.best, plays: state.loafRun.plays })}</p>
        </div>

        <div className="cabin-life-section">
          <div className="cabin-life-section-head">
            <h3>{t('cabin.life.diary.title')}</h3>
            <span>{t('cabin.life.diary.hint', { n: CABIN_LIFE_DIARY_LIMIT })}</span>
          </div>
          {state.diary.length === 0 ? (
            <p className="cabin-life-diary-empty">{t('cabin.life.diary.empty')}</p>
          ) : (
            <ul className="cabin-life-diary">
              {[...state.diary].reverse().map((entry, index) => (
                <li key={`${entry.day}-${entry.eventId}-${index}`}>
                  <span className="cabin-life-diary-day">{entry.day}</span>
                  <span className="cabin-life-diary-text">{t(`cabin.life.event.${entry.eventId as CabinLifeEventId}`)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
