import '@/lib/i18n-messages/domains/beats-landing'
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

function BeatsLanding() {
  const t = useT()
  const weekly = weeklyThemeId()
  return (
    <div className="beats-page">
      <div className="beats-inner beats-landing">
        <a className="beats-back" href="/">
          <ArrowRight size={14} className="beats-back-arrow" /> {t('beats.back')}
        </a>

        <header className="beats-landing-hero">
          <div className="beats-landing-mark" aria-hidden="true">🪨 → 📄 → ✂️ → 🕳️</div>
          <h1>{t('beats.landing.h1')}</h1>
          <p className="beats-landing-lead">{t('beats.landing.lead')}</p>
          <p className="beats-tip">{t('beats.room.theme.weekly', { theme: t(`beats.room.theme.${weekly}`) })}</p>
          <a className="primary-button beats-landing-cta" href="/play/beats">
            <Sparkles size={16} /> {t('beats.landing.cta')}
          </a>
          <p className="beats-tip">{t('beats.landing.note')}</p>
        </header>

        <section className="beats-landing-section">
          <h2>{t('beats.landing.how.title')}</h2>
          <ol className="beats-landing-steps">
            <li>{t('beats.landing.how.1')}</li>
            <li>{t('beats.landing.how.2')}</li>
            <li>{t('beats.landing.how.3')}</li>
          </ol>
        </section>

        <section className="beats-landing-section">
          <h2>{t('beats.landing.modes.title')}</h2>
          <div className="beats-landing-grid">
            <div className="beats-landing-card">
              <span aria-hidden="true">🪨</span>
              <p>{t('beats.landing.modes.solo')}</p>
            </div>
            <div className="beats-landing-card">
              <span aria-hidden="true">📅</span>
              <p>{t('beats.landing.modes.daily')}</p>
            </div>
            <div className="beats-landing-card">
              <span aria-hidden="true">🛰️</span>
              <p>{t('beats.landing.modes.rooms')}</p>
            </div>
          </div>
        </section>

        <section className="beats-landing-section">
          <h2>{t('beats.landing.faq.title')}</h2>
          <div className="beats-landing-faq">
            {[1, 2, 3, 4].map((n) => (
              <details key={n}>
                <summary>{t(`beats.landing.faq.q${n}`)}</summary>
                <p>{t(`beats.landing.faq.a${n}`)}</p>
              </details>
            ))}
          </div>
        </section>

        <a className="primary-button beats-landing-cta" href="/play/beats">
          {t('beats.landing.cta')} <ArrowRight size={16} />
        </a>
      </div>
    </div>
  )
}
