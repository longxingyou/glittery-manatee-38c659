import { Link } from '@tanstack/react-router'
import { useT } from '@/lib/i18n'

export type ToolKey = 'periodic' | 'russian' | 'lessons' | 'chem' | 'chemlab' | 'reading' | 'series'

/** 公开工具页的统一入口表：ToolLinks 与 /tools 索引页共用，避免两处漂移。 */
export const TOOLS: Array<{ key: ToolKey; to: string }> = [
  { key: 'periodic', to: '/periodic-table' },
  { key: 'russian', to: '/russian' },
  { key: 'lessons', to: '/lessons' },
  { key: 'chem', to: '/chem-nomenclature' },
  { key: 'chemlab', to: '/chem-lab' },
  { key: 'reading', to: '/reading' },
  { key: 'series', to: '/series' },
]

/**
 * 公开工具页底部的轻量互链。
 * 与 amp4 的「other services」同理：给阅读者下一页入口，也给搜索引擎稳定内链。
 * 当前页不重复展示；文案由 i18n 提供中 / 英 / 俄三语。
 */
export function ToolLinks({ current }: { current?: ToolKey }) {
  const t = useT()
  const items = TOOLS.filter((item) => item.key !== current)
  if (items.length === 0) return null
  return (
    <section className="tool-links" aria-labelledby="tool-links-title">
      <div className="tool-links-head">
        <h2 id="tool-links-title">{t('tools.more.title')}</h2>
        <span>{t('tools.more.desc')}</span>
        <Link to="/tools" className="tool-links-all">{t('tools.all')} →</Link>
      </div>
      <div className="tool-links-grid">
        {items.map((item) => (
          <Link key={item.key} to={item.to} preload="intent" className="tool-link">
            <span className="tool-link-name">{t(`tools.${item.key}.name`)}</span>
            <span className="tool-link-desc">{t(`tools.${item.key}.desc`)}</span>
          </Link>
        ))}
      </div>
    </section>
  )
}
