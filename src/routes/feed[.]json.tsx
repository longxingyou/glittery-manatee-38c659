import { createFileRoute } from '@tanstack/react-router'

import { handleFeedJson } from './api.comments'

// /feed.json：JSON Feed 1.1。与 RSS 一样必须用文件路由，
// 这样 server.handlers 会在客户端构建中被剥离，不会把 db 链路打进浏览器包。
export const Route = createFileRoute('/feed.json')({
  server: {
    handlers: {
      GET: ({ request }) => handleFeedJson(request),
    },
  },
})
