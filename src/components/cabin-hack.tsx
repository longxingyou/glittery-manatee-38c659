import * as React from 'react'

import {
  HACK_INPUT_MAX,
  clearHackState,
  evaluateHack,
  normalizeHackLang,
  readHackState,
  writeHackState,
  type CabinHackState,
} from '@/lib/cabin-hack'
import { useI18n, useT } from '@/lib/i18n'

/**
 * 彩蛋《黑进小屋》：规则递进型密码谜题。
 * 输入变化即时校验，规则逐条解锁；进度只写入本地 localStorage。
 */
export function CabinHack({ onCompletedChange }: { onCompletedChange?: (completed: boolean) => void }) {
  const { lang: rawLang } = useI18n()
  const lang = normalizeHackLang(rawLang)
  const t = useT()
  const [hack, setHack] = React.useState<CabinHackState | null>(null)
  const [hintId, setHintId] = React.useState<string | null>(null)
  const [confirmReset, setConfirmReset] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const [, setTick] = React.useState(0)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const copyTimer = React.useRef(0)

  React.useEffect(() => {
    const stored = readHackState(lang)
    setHack(stored)
    setHintId(null)
    setConfirmReset(false)
    setCopied(false)
  }, [lang])

  const evaluation = React.useMemo(
    () => (hack ? evaluateHack(hack.value, hack.lang) : null),
    [hack],
  )

  const completed = Boolean(hack?.completedAt)

  React.useEffect(() => {
    onCompletedChange?.(completed)
  }, [completed, onCompletedChange])

  React.useEffect(() => {
    if (completed || !hack?.startedAt) return
    const id = window.setInterval(() => setTick((value) => value + 1), 30000)
    return () => window.clearInterval(id)
  }, [completed, hack?.startedAt])

  React.useEffect(() => () => {
    if (copyTimer.current) window.clearTimeout(copyTimer.current)
  }, [])

  if (!hack || !evaluation) {
    return <div className="cabin-hack cabin-hack-loading">…</div>
  }

  const currentRuleId = evaluation.currentRuleId
  const startedAt = hack.startedAt ?? hack.completedAt ?? Date.now()
  const elapsedMinutes = Math.max(1, Math.round(((hack.completedAt ?? Date.now()) - startedAt) / 60000))

  const onChange = (raw: string) => {
    if (hack.completedAt) return
    const value = raw.slice(0, HACK_INPUT_MAX)
    const nextEval = evaluateHack(value, hack.lang)
    const now = Date.now()
    const next: CabinHackState = {
      ...hack,
      value,
      startedAt: hack.startedAt ?? (value.trim() ? now : null),
      completedAt: nextEval.complete ? now : null,
    }
    setHack(next)
    writeHackState(next)
  }

  const doReset = () => {
    const fresh = clearHackState(lang)
    setHack(fresh)
    setConfirmReset(false)
    setHintId(null)
    setCopied(false)
    window.setTimeout(() => inputRef.current?.focus(), 40)
  }

  const copyShare = async () => {
    const text = t('cabin.hack.share', { minutes: elapsedMinutes })
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      if (copyTimer.current) window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopied(false), 2200)
    } catch {
      setCopied(false)
    }
  }

  const visibleRules = evaluation.results.filter((rule) => rule.visible)

  return (
    <div className="cabin-hack">
      <div className="cabin-hack-top">
        <div className="cabin-hack-progress">
          <span className="cabin-hack-progress-label">{t('cabin.hack.progress', { solved: evaluation.solvedCount, total: evaluation.total })}</span>
          <span className="cabin-hack-bar" aria-hidden="true">
            <i style={{ width: `${Math.round((evaluation.solvedCount / evaluation.total) * 100)}%` }} />
          </span>
          <span className="cabin-hack-time">{t('cabin.hack.elapsed', { minutes: elapsedMinutes })}</span>
        </div>
        <div className="cabin-hack-top-actions">
          {!completed && (
            <button
              type="button"
              className="cabin-hack-btn"
              aria-pressed={confirmReset}
              onClick={() => setConfirmReset((value) => !value)}
            >
              {t('cabin.hack.reset')}
            </button>
          )}
          {completed && (
            <button type="button" className="cabin-hack-btn" onClick={() => setConfirmReset(true)}>
              {t('cabin.hack.replay')}
            </button>
          )}
        </div>
      </div>

      {confirmReset && (
        <div className="cabin-hack-confirm" role="alertdialog" aria-label={t('cabin.hack.reset.confirm')}>
          <span>{t('cabin.hack.reset.confirm')}</span>
          <button type="button" className="cabin-hack-btn is-danger" onClick={doReset}>
            {t('cabin.hack.reset.yes')}
          </button>
          <button type="button" className="cabin-hack-btn" onClick={() => setConfirmReset(false)}>
            {t('cabin.hack.reset.no')}
          </button>
        </div>
      )}

      <div className="cabin-hack-terminal">
        <label className="cabin-hack-label" htmlFor="cabin-hack-input">
          {t('cabin.hack.input.label')}
        </label>
        <div className="cabin-hack-inputline">
          <span className="cabin-hack-dollar" aria-hidden="true">visitor@cabin:~$</span>
          <input
            ref={inputRef}
            id="cabin-hack-input"
            value={hack.value}
            onChange={(event) => onChange(event.target.value)}
            maxLength={HACK_INPUT_MAX}
            readOnly={completed}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            inputMode="text"
            placeholder={t('cabin.hack.input.ph')}
            aria-label={t('cabin.hack.input.label')}
            aria-describedby="cabin-hack-feedback"
          />
        </div>
        <p id="cabin-hack-feedback" className={`cabin-hack-feedback${completed ? ' is-done' : ''}`} aria-live="polite">
          {completed
            ? t('cabin.hack.solved')
            : currentRuleId
              ? `${t('cabin.hack.unmet')} ${t(`cabin.hack.rule.${currentRuleId}`)}`
              : ''}
        </p>
      </div>

      {completed && (
        <div className="cabin-hack-receipt" role="status">
          <div className="cabin-hack-receipt-head">
            <span>[ ACCESS GRANTED ]</span>
            <span>{t('cabin.hack.receipt.title')}</span>
          </div>
          <p className="cabin-hack-receipt-pass">{t('cabin.hack.receipt.pass')}</p>
          <p className="cabin-hack-receipt-meta">
            {t('cabin.hack.receipt.meta', { minutes: elapsedMinutes, total: evaluation.total })}
          </p>
          <div className="cabin-hack-receipt-actions">
            <button type="button" className="cabin-hack-btn is-primary" onClick={() => void copyShare()}>
              {copied ? t('cabin.hack.share.copied') : t('cabin.hack.share.copy')}
            </button>
          </div>
          <p className="cabin-hack-reward">{t('cabin.hack.reward')}</p>
        </div>
      )}

      <ol className="cabin-hack-rules" aria-live="polite">
        {visibleRules.map((rule) => {
          const isCurrent = !rule.satisfied && rule.id === currentRuleId
          const hintOpen = hintId === rule.id
          return (
            <li
              key={rule.id}
              data-rule={rule.id}
              className={`cabin-hack-rule${rule.satisfied ? ' is-done' : ''}${isCurrent ? ' is-current' : ''}`}
            >
              <span className="cabin-hack-rule-mark" aria-hidden="true">
                {rule.satisfied ? '[x]' : isCurrent ? '[>]' : '[ ]'}
              </span>
              <span className="cabin-hack-rule-index" aria-hidden="true">{String(rule.index + 1).padStart(2, '0')}</span>
              <div className="cabin-hack-rule-body">
                <p>{t(`cabin.hack.rule.${rule.id}`)}</p>
                {!rule.satisfied && (
                  <button
                    type="button"
                    className="cabin-hack-hint-btn"
                    aria-expanded={hintOpen}
                    onClick={() => setHintId(hintOpen ? null : rule.id)}
                  >
                    {t('cabin.hack.hint')}
                  </button>
                )}
                {!rule.satisfied && hintOpen && (
                  <p className="cabin-hack-hint-text">{t(`cabin.hack.hint.${rule.id}`)}</p>
                )}
              </div>
            </li>
          )
        })}
      </ol>
      <p className="cabin-hack-foot">{t('cabin.hack.foot', { max: HACK_INPUT_MAX })}</p>
    </div>
  )
}
