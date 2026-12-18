#!/usr/bin/env node
/**
 * 查询独立网页游戏的上游稳定版元数据。
 * 用法：node games/scripts/release-info.mjs <brogue|cdda> [tag]
 * 不传 tag 时使用 GitHub Releases 的 latest（只接受非 prerelease 的稳定发布）。
 */
const REPOS = {
  brogue: 'BrogueCE/BrogueCE',
  cdda: 'CleverRaven/Cataclysm-DDA',
}

const game = process.argv[2]
const requestedTag = process.argv[3]
if (!REPOS[game]) {
  console.error(`unknown game: ${game}`)
  process.exit(1)
}
const repo = REPOS[game]
const headers = {
  'User-Agent': 'syntax-garden-games-release-check',
  Accept: 'application/vnd.github+json',
}
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
if (token) headers.Authorization = `Bearer ${token}`

async function getJson(url, tries = 4) {
  let lastError
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers })
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`)
      return await res.json()
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, 700 * (i + 1)))
    }
  }
  throw lastError
}

const release = requestedTag
  ? await getJson(`https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(requestedTag)}`).catch(() => null)
  : await getJson(`https://api.github.com/repos/${repo}/releases/latest`)

if (!release && !requestedTag) {
  throw new Error(`no release metadata for ${repo}`)
}
const tag = requestedTag || release.tag_name
if (release && release.prerelease) {
  throw new Error(`${repo} latest release ${tag} is a prerelease`)
}

const commit = await getJson(`https://api.github.com/repos/${repo}/commits/${encodeURIComponent(tag)}`)
const sha = commit.sha
const output = {
  game,
  repo,
  tag,
  name: release?.name || tag,
  publishedAt: release?.published_at || commit?.commit?.committer?.date || null,
  releaseUrl: release?.html_url || `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`,
  sourceUrl: `https://github.com/${repo}/tree/${encodeURIComponent(tag)}`,
  commit: sha,
  commitShort: sha.slice(0, 9),
}
process.stdout.write(JSON.stringify(output, null, 2) + '\n')
