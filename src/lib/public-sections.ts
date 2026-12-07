/**
 * 公共页面清单（llms.txt 与 sitemap.xml 共用）。
 *
 * 维护约定：新增/下线一个公开工具页或专题页时只改这里，
 * /llms.txt 的 Sections 与 /sitemap.xml 的静态页面条目会同时更新，
 * 避免两边各写一份、迁移时漏掉一边。
 */
export type PublicSection = {
  path: string
  label: string
  description: string
  changefreq: 'daily' | 'weekly' | 'monthly' | 'yearly'
  priority: string
  /** 默认 true；个别页面不想进 sitemap 时设 false */
  inSitemap?: boolean
  /** 默认 true；个别页面不想给 LLM 索引时设 false */
  inLlms?: boolean
}

export const PUBLIC_SECTIONS: PublicSection[] = [
  {
    path: '/games/beats',
    label: 'What Beats What',
    description: 'AI word game: name what beats the previous item, daily challenge and multiplayer rooms',
    changefreq: 'weekly',
    priority: '0.7',
  },
  {
    path: '/archive',
    label: 'Archive',
    description: 'all posts in chronological order',
    changefreq: 'weekly',
    priority: '0.6',
  },
  {
    path: '/periodic-table',
    label: 'Periodic table',
    description: '118 elements with electron configurations',
    changefreq: 'monthly',
    priority: '0.7',
  },
  {
    path: '/russian',
    label: 'Russian toolkit',
    description: 'vocabulary cards, declension, and pronunciation',
    changefreq: 'monthly',
    priority: '0.7',
  },
  {
    path: '/lessons',
    label: 'Course library',
    description: 'lesson notes organized by textbook',
    changefreq: 'monthly',
    priority: '0.7',
  },
  {
    path: '/library',
    label: 'Open course library',
    description: 'self-hosted multi-file course sites',
    changefreq: 'weekly',
    priority: '0.8',
  },
  {
    path: '/reading',
    label: 'Reading shelf',
    description: 'browser-local bookmarks, history, and reading progress',
    changefreq: 'monthly',
    priority: '0.5',
  },
  {
    path: '/series',
    label: 'Series',
    description: 'posts grouped by topic',
    changefreq: 'weekly',
    priority: '0.6',
  },
  {
    path: '/tools',
    label: 'Tools',
    description: 'index of every public tool and topic page',
    changefreq: 'monthly',
    priority: '0.6',
  },
  {
    path: '/chem-nomenclature',
    label: 'Chemical nomenclature',
    description: 'IUPAC, Chinese, and Russian naming',
    changefreq: 'monthly',
    priority: '0.7',
  },
  {
    path: '/chem-lab',
    label: 'Chemistry lab',
    description: 'interactive titration and reaction demos',
    changefreq: 'monthly',
    priority: '0.5',
  },
]

export const PUBLIC_FEEDS = [
  {
    path: '/rss.xml',
    label: 'RSS',
    description: 'syndication feeds in three languages',
  },
  {
    path: '/feed.json',
    label: 'JSON Feed',
    description: 'machine-readable feed for agents and readers',
  },
] as const
