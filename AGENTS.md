# Project Guide

## Architecture

Syntax Garden is a TanStack Start application deployed on Cloudflare Workers (`worker.ts` + `@cloudflare/vite-plugin`, `nodejs_compat`). Markdown posts are compiled at build time through Content Collections. Visitor comments and accounts are stored in Neon Postgres via `@neondatabase/serverless` + Drizzle ORM. Authentication is self-hosted: PBKDF2 password hashing, HMAC JWT in the httpOnly `sg_auth` cookie, and Resend for verification/password-reset emails.

## Key Directories

- `content/posts/`: Markdown source files and frontmatter.
- `src/routes/`: Page routes plus `/api/comments` and `/api/auth` server routes.
- `src/components/`: Workbench shell, masonry feed, authentication, and comments UI.
- `src/lib/auth-client.ts`: Browser auth client (login/signup/reset/logout, `onAuthChange`).
- `src/lib/server-env.ts`: Worker env bridge — read secrets through `getEnv()`, never `process.env` directly.
- `src/lib/markdown.ts`: Safe Markdown and KaTeX rendering shared by posts and comments.
- `db/`: Drizzle schema (`users` + 10 content tables) and the Neon serverless client; tables are auto-created with idempotent SQL on first use.
- `db/d1.ts` + `db/d1-schema.sql`: X岛本地搜索索引（D1 `xdnmb-index`，FTS5 trigram）；主站只读，爬虫 Worker 读写。
- `worker/beats-*.ts`: 小游戏「什么打败什么」的 Durable Objects（`BEATS_CACHE` 64 分片判定缓存 + 首位发现、`BEATS_BOARD` 周榜、`BEATS_ROOM` 4 位房间码实时房间，WebSocket Hibernation）。类必须从 `worker.ts` 导出。
- `src/lib/beats-*.ts`: 小游戏共享层。`beats-words`（词包/emoji，零依赖，Worker 可直接引入）、`beats-types`、`beats-daily`、`beats-storage`、`beats-share`、`beats-version`、`beats-score`、`beats-room-types`、`beats-room-rules`、`beats-guard`；`beats-game.ts` 只是稳定 barrel。`/play/beats` 懒加载 `src/components/beats-play/`。
- `src/lib/i18n-messages/`: 核心三语词典（`zh.ts`/`en.ts`/`ru.ts`）与按路由懒加载的 `domains/*`（admin/beats/xdnmb/ru/cabin/video）。新增域文案时在对应路由或懒加载组件顶部 `import '@/lib/i18n-messages/domains/<domain>'`，并运行 `pnpm check:i18n`。
- `crawler/`: 独立 X岛爬虫 Worker（5 分钟 timeline 增量 + 6 小时版面枚举），部署名 `xdnmb-crawler`，与主站共享同一 D1。
- `wrangler.jsonc` / `worker.ts`: Worker config, security headers and CSP (iframe game hosts must be added to `frame-src`).

## Conventions

- Use TypeScript and functional React components.
- Keep route files focused; reusable UI belongs in `src/components/`.
- Add persistent structured data only through Neon Postgres (`db/index.ts`). Exception: the first-party mini-game uses Durable Objects (`worker/beats-*.ts`) for its judgment cache, weekly board and rooms — never route game traffic to Neon or D1.
- Secrets are Worker secrets / `.dev.vars` (`DATABASE_URL`, `RESEND_API_KEY`, `RESEND_FROM`, `ADMIN_EMAILS`); never commit them.
- Use semantic CSS variables from `src/styles.css` for both themes.
- Preserve the VS Code-inspired workbench language and compact editor chrome.
- Validate all API input with Zod and require an authenticated `sg_auth` session for comment mutations.
- Keep `src/lib/i18n-messages/*.ts` core lean; route-specific translations belong in `domains/*` so they do not enter the first-load bundle. `pnpm test` covers beats word pools/cache keys/score bounds; `pnpm check:i18n` enforces key parity and placeholders.

## Non-obvious Decisions

The blog content remains static for fast builds and straightforward editorial workflows, while comments use server-side persistence. Auth is fully self-hosted (no third-party identity widget): `/api/auth` issues signed JWTs, stores only token hashes for verification/reset links, and sets cookies directly on the returned `Response`. Without `RESEND_API_KEY` configured, new accounts are auto-confirmed (local development only). Raw HTML in Markdown is escaped, while KaTeX output is inserted only from locally rendered formula expressions.

## Multilingual URLs

Chinese is served from `loong.me.uk`, English from `en.loong.me.uk`, and Russian from `ru.loong.me.uk`. The language is derived from the request hostname (`src/lib/locale.ts`); do not add `/en` or `/ru` path prefixes. Canonical URLs, `hreflang` alternates, sitemap entries, RSS item links, and the language switcher all go through `src/lib/locale.ts`. The Worker keys HTML caches by hostname, bypasses build-time snapshots on `en`/`ru` (those pages use SSR plus edge/KV cache), and shares `sg_auth` across `*.loong.me.uk` via `Domain=.loong.me.uk`.

## Resource Consumption & Quota Register

This register tracks all free-tier quotas and mitigations. Check monthly; treat any threshold breach as a deployment blocker until resolved.

| Service | Quota / Limit | Current Mitigation | Risk Level | Action if Exceeded |
|---------|--------------|-------------------|------------|-------------------|
| **Neon Compute** | 100 CU-h/month (free plan, 0.25 CU default; ~400 wall-hours) | Cron `0 * * * *` ≈ 15 CU-h/month. Converter 5-second idle polling is gated by the `preview:pending` KV marker so idle polls no longer query Neon. Free plan pins autoscaling to 0.25 CU and fixes auto-suspend at 5 min (`suspend_timeout_seconds=0` = default 300 s; the suspend interval is not editable on free plan — API returns "modifying the suspend interval is not permitted on this account"). Daily logical backup to OSCA (`neondb/snapshots/`, task `NeonDailyBackup` 04:20, 7-day retention). | Medium | If usage again approaches 80 %, raise cron to 2 h (KV TTL 3 h) or rely on the VPS degraded store. |
| **Neon Storage** | 500 MB | Static posts + comments only. Monitor via Neon dashboard. | Low | Prune old comments / backfill from VPS degraded store if >400 MB. |
| **Cloudflare Workers** | 100,000 req/day | `wenyuan-sync` batched at ≤12 PUT + ≤10 DELETE per hourly tick. Scanner probes (`/sql`, `*.php`, `/.env`) short-circuit to plain 404 before SSR. `xdnmb-crawler` 5 分钟 cron ≈ 9.5k 子请求/天（独立 Worker，但与主站共用账号额度）。游戏新增 `/api/beats/run|event|daily` 均为轻量 JSON，事件在客户端按 8 秒/20 条批量发送。 | Low | Increase tick interval or add request sampling. |
| **CF Durable Objects** | Free plan: 100k requests/day, 5M row reads/day, 100k row writes/day, 5 GB SQLite. WebSocket connect = 1 request, downstream messages free, upstream counted 20:1. | `BEATS_CACHE` 64 分片（判定缓存 + 首位发现 + 提示来源 + 提示缓存 + 匿名日聚合；`hits` 60 秒去抖，判定 90 天 / 提示 30 天 TTL 清理）、`BEATS_BOARD` 周榜（一次性 run token + 服务端计时）与每日挑战聚合（一局完成一条写入）、`BEATS_ROOM` 一个 4 位房间码一个实例（WebSocket Hibernation，AI 补位与断线接管，大厅 2h 无人 / 结束后 30min 自动清理）。游戏不写 Neon / D1。 | Low | 提示优先读缓存；必要时把 `BEATS_CACHE` 分片数从 64 调大或降低提示频率。 |
| **CF KV Writes (SG_CACHE)** | 1,000/day | `wenyuan-sync` only writes state when `updated > 0`; X岛收藏/订阅/饼干降级镜像只在管理员操作时写。 | Low | Batch more aggressively or move mirror to VPS degraded store. |
| **CF D1 (`xdnmb-index`)** | 5 GB storage / 5M rows read / 100k rows written per day | 爬虫 5 分钟增量（每轮约 25 次 D1 查询）+ 6 小时 catalog；GitHub Actions 承担全量枚举与积压消化（每 2 小时认领 250 串）。 | Low | 爬虫降频（5→15 分钟）或暂停 deep-crawl workflow。 |
| **CF Pages（课程站）** | 500 builds/月，单站 20,000 文件，静态请求不限量 | 16 个多文件课程站（MIT OCW 等）由 `scripts/deploy-library-sites.mjs` 直传独立项目（`sg-lib-*`，已绑定 `*.loong.me.uk`），默认生成 Pagefind 站内搜索（`--max-fragments 400`，部署前 19,500 文件保护），主站 `web.json` 只存链接，无构建步骤。 | Low | 合并低频站点或只保留访问量高的课程站。 |
| **VPS 降级库 (`/data/degraded`)** | ~100 MB disk | Neon 不可用时后台文章/分类/设置/评论快照；手动同步与回灌，默认无自动轮询。 | Very Low | Prune old snapshots / raise volume. |
| **Resend** | Free tier (domain not verified) | Registration/reset emails only. | Medium | Verify domain or switch to SMTP relay if volume grows. |
| **OSCA Storage** | 1 TB | Daily Wenyuan backup adds ~70 MB/day (~2.1 GB/month). | Very Low | N/A for foreseeable future. |
| **Azure VPS Bandwidth** | ~100 GB/month (student) | Daily SCP pull of ~70 MB for backup = ~2.1 GB/month. | Low | Monitor Azure Cost Management; reduce backup frequency if needed. |

**Monitoring procedure** (monthly, first week):
1. Neon Dashboard → Usage → Compute hours.
2. Cloudflare Dashboard → Workers → Analytics (requests) + KV → SG_CACHE (writes).
3. Cloudflare Dashboard → D1 → `xdnmb-index`（rows read/written、storage）。
4. GitHub Actions → 3 个 `XDNMB *` workflow 的运行时长与失败率。
5. Azure Portal → Cost Management → Bandwidth.
6. OSCA Dashboard → Storage usage.

If any metric exceeds 70 % of quota, open an issue and adjust before the 90 % mark.
