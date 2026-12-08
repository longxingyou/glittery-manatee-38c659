import '@/lib/i18n-messages/domains/beats-landing'
import { useEffect, useRef, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { ArrowRight, Sparkles } from 'lucide-react'

import { useT } from '@/lib/i18n'
import { weeklyThemeId } from '@/lib/beats-game'
import { pageHead } from '@/lib/seo'

/**
 * /games/beats —— 可被搜索引擎索引的落地页。
 *
 * 游戏本体仍在 /play/beats（分享链 ?c= 保持 noindex）；
 * 这里只放规则、玩法入口与 FAQ，给「什么打败什么 / what beats what」这类搜索一个可读页面。
 */

export const Route = createFileRoute('/games/beats')({
  head: (ctx) => pageHead(ctx.matches, '/games/beats', 'beats.landing.title', 'beats.landing.desc'),
  component: BeatsLanding,
})

const MODES = [
  { icon: '🪨', title: 'beats.landing.modes.solo.title', desc: 'beats.landing.modes.solo' },
  { icon: '📅', title: 'beats.landing.modes.daily.title', desc: 'beats.landing.modes.daily' },
  { icon: '🛰️', title: 'beats.landing.modes.rooms.title', desc: 'beats.landing.modes.rooms' },
] as const

function BeatsLanding() {
  const t = useT()
  const weekly = weeklyThemeId()
  const heroRef = useRef<HTMLElement>(null)
  const finalRef = useRef<HTMLElement>(null)
  const [showSticky, setShowSticky] = useState(false)

  // 手机端：滚过 hero 后出现底部常驻 CTA，到页尾 CTA 出现时自动收起
  useEffect(() => {
    const hero = heroRef.current
    const final = finalRef.current
    if (!hero || !final || typeof IntersectionObserver === 'undefined') return
    let heroVisible = true
    let finalVisible = false
    const update = () => setShowSticky(!heroVisible && !finalVisible)
    const heroObserver = new IntersectionObserver(
      ([entry]) => {
        heroVisible = entry?.isIntersecting ?? false
        update()
      },
      { rootMargin: '-72px 0px 0px' },
    )
    const finalObserver = new IntersectionObserver(
      ([entry]) => {
        finalVisible = entry?.isIntersecting ?? false
        update()
      },
      // 页尾 CTA 真正进入视野后再收起悬浮按钮，避免刚滚过 hero 就消失
      { rootMargin: '0px 0px -35% 0px' },
    )
    heroObserver.observe(hero)
    finalObserver.observe(final)
    return () => {
      heroObserver.disconnect()
      finalObserver.disconnect()
    }
  }, [])

  return (
    <div className="beats-page beats-page-landing">
      <div className="beats-inner beats-landing">
        <a className="beats-back" href="/">
          <ArrowRight size={14} className="beats-back-arrow" /> {t('beats.back')}
        </a>

        <section ref={heroRef} className="beats-landing-hero">
          <div className="beats-landing-copy">
            <p className="beats-kicker">
              <span className="beats-kicker-dot" aria-hidden="true" />
              {t('beats.landing.kicker')}
            </p>
            <h1>{t('beats.landing.h1')}</h1>
            <p className="beats-landing-lead">{t('beats.landing.lead')}</p>

            <div className="beats-landing-actions">
              <a className="primary-button beats-landing-cta" href="/play/beats">
                <Sparkles size={16} /> {t('beats.landing.cta')} <ArrowRight size={16} />
              </a>
              <a className="ghost-button beats-landing-secondary" href="#how">
                {t('beats.landing.secondary')}
              </a>
            </div>

            <div className="beats-landing-meta">
              <span>{t('beats.landing.meta.noAccount')}</span>
              <span>{t('beats.landing.meta.mobile')}</span>
              <span>{t('beats.landing.meta.daily')}</span>
            </div>

            <p className="beats-landing-theme">
              <span aria-hidden="true">◈</span>
              {t('beats.room.theme.weekly', { theme: t(`beats.room.theme.${weekly}`) })}
            </p>
          </div>

          <div className="beats-landing-demo" aria-hidden="true">
            <div className="beats-demo-head">
              <span className="beats-demo-dots"><i /><i /><i /></span>
              <em>beats · {t('beats.landing.demo.title')}</em>
              <span className="beats-demo-live">LIVE</span>
            </div>
            <div className="beats-demo-body">
              <div className="beats-demo-turn">
                <b>{t('beats.landing.demo.you')}</b>
                <span className="beats-demo-word">🪨 {t('beats.landing.demo.prev')}</span>
              </div>
              <div className="beats-demo-turn is-accent">
                <b>{t('beats.landing.demo.you')}</b>
                <span className="beats-demo-word">📄 {t('beats.landing.demo.next')}</span>
              </div>
              <div className="beats-demo-verdict">
                <span aria-hidden="true">⚖️</span>
                <div>
                  <strong>{t('beats.landing.demo.verdict')}</strong>
                  <p>{t('beats.landing.demo.note')}</p>
                </div>
              </div>
            </div>
            <div className="beats-demo-foot">
              <span className="beats-demo-cursor" aria-hidden="true" />
              {t('beats.landing.demo.foot')}
            </div>
          </div>
        </section>

        <section className="beats-landing-section" id="how">
          <div className="beats-landing-section-head">
            <span className="beats-landing-index" aria-hidden="true">01</span>
            <h2>{t('beats.landing.how.title')}</h2>
          </div>
          <ol className="beats-landing-steps">
            {[1, 2, 3].map((n) => (
              <li key={n}>
                <span className="beats-step-num" aria-hidden="true">{n}</span>
                <p>{t(`beats.landing.how.${n}`)}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="beats-landing-section">
          <div className="beats-landing-section-head">
            <span className="beats-landing-index" aria-hidden="true">02</span>
            <h2>{t('beats.landing.modes.title')}</h2>
          </div>
          <div className="beats-landing-grid">
            {MODES.map((mode) => (
              <a className="beats-landing-card" href="/play/beats" key={mode.title}>
                <span className="beats-landing-card-icon" aria-hidden="true">{mode.icon}</span>
                <div>
                  <strong>{t(mode.title)}</strong>
                  <p>{t(mode.desc)}</p>
                </div>
              </a>
            ))}
          </div>
        </section>

        <section className="beats-landing-section">
          <div className="beats-landing-section-head">
            <span className="beats-landing-index" aria-hidden="true">03</span>
            <h2>{t('beats.landing.faq.title')}</h2>
          </div>
          <div className="beats-landing-faq">
            {[1, 2, 3, 4].map((n) => (
              <details key={n}>
                <summary>
                  <span>{t(`beats.landing.faq.q${n}`)}</span>
                  <span className="beats-faq-mark" aria-hidden="true">+</span>
                </summary>
                <p>{t(`beats.landing.faq.a${n}`)}</p>
              </details>
            ))}
          </div>
        </section>

        <section ref={finalRef} className="beats-landing-final">
          <div>
            <h2>{t('beats.landing.final.title')}</h2>
            <p>{t('beats.landing.final.desc')}</p>
            <p className="beats-tip">{t('beats.landing.note')}</p>
          </div>
          <a className="primary-button beats-landing-cta" href="/play/beats">
            {t('beats.landing.cta')} <ArrowRight size={16} />
          </a>
        </section>
      </div>

      <a
        className={`primary-button beats-sticky-cta${showSticky ? ' is-visible' : ''}`}
        href="/play/beats"
        aria-hidden={!showSticky}
        tabIndex={showSticky ? 0 : -1}
      >
        <Sparkles size={16} /> {t('beats.landing.cta')} <ArrowRight size={16} />
      </a>
    </div>
  )
}
