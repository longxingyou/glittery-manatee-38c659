import { createFileRoute } from '@tanstack/react-router'
import { useMemo } from 'react'
import BlogPosts from '@/components/blog-posts'
import { publicServerFns } from '@/components/public-fns'
import { tFor, useCatName } from '@/lib/i18n'
import { usePublishedPosts } from '@/lib/use-published-posts'
import { canonicalFor, langFor } from '@/lib/seo'

type CategoryLabel = { name: string; nameEn?: string | null; nameRu?: string | null }

export const Route = createFileRoute('/category/$category')({
  component: RouteComponent,
  loader: async ({ params }) => {
    const all = await publicServerFns.publishedPostsFn()
    const posts = all.filter((post) => post.categories.includes(params.category))
    return { category: params.category, posts }
  },
  head: ({ params, matches }) => {
    const lang = langFor(matches)
    const labels = (matches[0]?.loaderData as { categories?: CategoryLabel[] } | undefined)?.categories
    const label = labels?.find((item) => item.name === params.category)
    const name = lang === 'en'
      ? label?.nameEn || params.category
      : lang === 'ru'
        ? label?.nameRu || label?.nameEn || params.category
        : params.category
    const title = tFor(lang, 'meta.category.title', { name })
    const description = tFor(lang, 'meta.category.desc', { name })
    const canonical = canonicalFor(matches, `/category/${params.category}`)
    return {
      meta: [
        { title },
        { name: 'description', content: description },
        { property: 'og:title', content: title },
        { property: 'og:description', content: description },
        { property: 'og:url', content: canonical },
        { name: 'twitter:title', content: title },
        { name: 'twitter:description', content: description },
      ],
      links: [{ rel: 'canonical', href: canonical }],
    }
  },
})
function RouteComponent() {
  const { category, posts: ssrPosts } = Route.useLoaderData()
  // hook 补拉返回的是完整已发布列表（冷启动降级时补入 DB 文章），再按当前分类过滤
  const all = usePublishedPosts(ssrPosts)
  const posts = useMemo(() => all.filter((p) => p.categories.includes(category)), [all, category])
  // 标题按当前语言展示；URL / loader 过滤仍使用权威中文名
  const catName = useCatName()
  return <BlogPosts title={catName(category)} posts={posts} />
}
