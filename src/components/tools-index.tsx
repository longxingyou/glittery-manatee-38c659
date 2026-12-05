import { Link } from '@tanstack/react-router'
import { ArrowUpRight } from 'lucide-react'
import { useT } from '@/lib/i18n'
import { TOOLS } from './tool-links'

/**
 * /tools：公开工具的紧凑索引。
 * 入口数据直接复用 ToolLinks 的 TOOLS，新增工具只需改一处；
 * 每项只保留名称 + 一句用途，便于快速跳转与搜索引擎抓取。
 */
export function ToolsIndex() {
  const t = useT()
  return (
    <div className="page-view">
      <div className="tabs-row">
        <div className="editor-tab active"><span className="md-icon">M↓</span>tools.md<span className="tab-dot" /></div>
      </div>
      <div className="article-scroll">
        <article className="article-page">
          <header className="article-header">
            <h1>{t('tools.index.title')}</h1>
            <p className="article-meta">{t('tools.index.desc')}</p>
          </header>
          <ul className="tools-index-list">
            {TOOLS.map((item) => (
              <li key={item.key}>
                <Link to={item.to} className="tools-index-item" preload="intent">
                  <span className="tools-index-text">
                    <span className="tools-index-name">{t(`tools.${item.key}.name`)}</span>
                    <span className="tools-index-desc">{t(`tools.${item.key}.desc`)}</span>
                  </span>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </article>
      </div>
    </div>
  )
}
