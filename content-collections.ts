import { defineCollection, defineConfig } from '@content-collections/core'
import { z } from 'zod'

const posts = defineCollection({
  name: 'posts',
  directory: 'content/posts',
  include: '**/*.md',
  schema: z.object({
    title: z.string(),
    summary: z.string(),
    categories: z.array(z.string()),
    slug: z.string().optional(),
    image: z.string().optional(),
    download: z.boolean().optional(),
    author: z.string().optional(),
    /** 显式合集名（可选）；用于 /series 页面与文章页合集进度 */
    series: z.string().optional(),
    /** 合集内顺序：数字越小越靠前；缺省按日期 */
    seriesOrder: z.number().optional(),
    date: z.string(),
    content: z.string(),
  }),
  transform: async (doc) => {
    return {
      ...doc,
      slug: doc.slug || doc.title
        .toLowerCase()
        .replace('.md', '')
        .replace(/[^\w-]+/g, '_'),
      readingTime: Math.max(2, Math.ceil(doc.content.replace(/[#*`>$\[\]()_-]/g, '').length / 500)),
    }
  },
})

export default defineConfig({
  collections: [posts],
})
