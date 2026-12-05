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
- `wrangler.jsonc` / `worker.ts`: Worker config, security headers and CSP (iframe game hosts must be added to `frame-src`).

## Conventions

- Use TypeScript and functional React components.
- Keep route files focused; reusable UI belongs in `src/components/`.
- Add persistent structured data only through Neon Postgres (`db/index.ts`).
- Secrets are Worker secrets / `.dev.vars` (`DATABASE_URL`, `RESEND_API_KEY`, `RESEND_FROM`, `ADMIN_EMAILS`); never commit them.
- Use semantic CSS variables from `src/styles.css` for both themes.
- Preserve the VS Code-inspired workbench language and compact editor chrome.
- Validate all API input with Zod and require an authenticated `sg_auth` session for comment mutations.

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
| **Cloudflare Workers** | 100,000 req/day | `wenyuan-sync` batched at ≤12 PUT + ≤10 DELETE per hourly tick. Scanner probes (`/sql`, `*.php`, `/.env`) short-circuit to plain 404 before SSR. | Low | Increase tick interval or add request sampling. |
| **CF KV Writes (SG_CACHE)** | 1,000/day | `wenyuan-sync` only writes state when `updated > 0`; X岛收藏/订阅/饼干降级镜像只在管理员操作时写。 | Low | Batch more aggressively or move mirror to VPS degraded store. |
| **VPS 降级库 (`/data/degraded`)** | ~100 MB disk | Neon 不可用时后台文章/分类/设置/评论快照；手动同步与回灌，默认无自动轮询。 | Very Low | Prune old snapshots / raise volume. |
| **Resend** | Free tier (domain not verified) | Registration/reset emails only. | Medium | Verify domain or switch to SMTP relay if volume grows. |
| **OSCA Storage** | 1 TB | Daily Wenyuan backup adds ~70 MB/day (~2.1 GB/month). | Very Low | N/A for foreseeable future. |
| **Azure VPS Bandwidth** | ~100 GB/month (student) | Daily SCP pull of ~70 MB for backup = ~2.1 GB/month. | Low | Monitor Azure Cost Management; reduce backup frequency if needed. |

**Monitoring procedure** (monthly, first week):
1. Neon Dashboard → Usage → Compute hours.
2. Cloudflare Dashboard → Workers → Analytics (requests) + KV → SG_CACHE (writes).
3. Azure Portal → Cost Management → Bandwidth.
4. OSCA Dashboard → Storage usage.

If any metric exceeds 70 % of quota, open an issue and adjust before the 90 % mark.
