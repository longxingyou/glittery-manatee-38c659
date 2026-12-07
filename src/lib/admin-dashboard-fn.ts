/**
 * 后台仪表盘的 SSR loader 数据获取。
 *
 * 单独成文件，避免 router.tsx 为了静态引用 dashboardFn 而把整个后台 UI 模块
 * （以及 admin 文案域）拖进首屏 bundle。
 */

import { createServerFn } from '@tanstack/react-start'
import type { AttachmentPublic, CategoryInfo, PostData } from '@/lib/utils'

export const dashboardFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<{ posts: PostData[]; categories: CategoryInfo[]; attachments: AttachmentPublic[] }> => {
    const mod = await import('../../db/index.js')
    await mod.requireAdmin()
    // 三个独立查询并行化（原来是串行 await，冷启动时 3× Neon HTTP 往返）
    // 附件是辅助数据：查询失败时降级为空数组，不能拖垮整个仪表盘（文章表格必须可用）。
    // 分类信息内部已有静态降级；文章列表是核心数据，失败则按错误抛出。
    const [posts, categories, attachments] = await Promise.all([
      mod.listDbPosts(true),
      mod.listCategoryInfo(),
      mod.listAttachmentsAdmin().catch(() => [] as AttachmentPublic[]),
    ])
    return { posts, categories, attachments }
  },
)
