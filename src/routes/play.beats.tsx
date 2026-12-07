import { lazy, Suspense } from 'react'
import { createFileRoute } from '@tanstack/react-router'

// 游戏组件与 beats 文案域只在进入本页时加载，避免拖进首屏包。
const BeatsGame = lazy(() => import('@/components/beats-play/beats-game').then((m) => ({ default: m.BeatsGame })))

// /play/beats：路由只做 head 与组件挂载，玩法实现见 components/beats-play。
export const Route = createFileRoute('/play/beats')({
  head: () => ({
    meta: [
      { title: '什么打败什么 · 小游戏' },
      { name: 'robots', content: 'noindex' },
      { name: 'description', content: '说出一个能打败前一个的东西，和 AI 裁判、全网玩家比脑洞。' },
      { property: 'og:title', content: '什么打败什么 · 小游戏' },
      { property: 'og:description', content: '说出一个能打败前一个的东西，和 AI 裁判、全网玩家比脑洞。' },
      { property: 'og:type', content: 'website' },
      { name: 'twitter:card', content: 'summary' },
    ],
  }),
  component: () => (
    <Suspense fallback={<div className="beats-page"><div className="beats-inner" style={{ padding: 96, textAlign: 'center' }}>…</div></div>}>
      <BeatsGame />
    </Suspense>
  ),
})
