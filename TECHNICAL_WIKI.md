# Jaydr GhostCart: Technical Wiki

> **Keep this current.** When a change adds, removes or reshapes something described here, update this page in the same pull request. A stale wiki is worse than none.
>
> Rewritten against the code on 2026-12-25. The previous version described the August scaffold (stub pages, 14 migrations, no sign-in) and is in git history.

For what works and what comes next, read [Docs/PROJECT_STATUS.md](Docs/PROJECT_STATUS.md). This page covers how the code is put together.

## 1. Shape of the system

One Next.js 14 app (App Router, TypeScript) serves both the pages and the API. Postgres holds everything. Redis and a worker process are optional.

| Way of running | Imports | Scheduled work | Product refresh |
|---|---|---|---|
| **App only** (chosen for hosting), `IMPORT_MODE=inline` | Inside the request (`src/lib/import/inline.ts`) | Something calls `/api/cron/tick` | Not available |
| **App + Redis + worker** | BullMQ queue `product.import` | Worker, every 5 minutes | BullMQ queue `product.refresh` |

Rule: a new feature must work in the first way too. Give any worker job a route that does the same.

## 2. Where things are

```text
src/
  middleware.ts         sign-in check for every page and route, admin check
  app/(auth)/           sign-in, sign-up
  app/(dashboard)/      dashboard, import, products, listings, selling, notifications, settings
  app/api/              43 route files (section 4)
  components/layout/    app shell, sidebar, top bar, command palette, toasts, theme
  components/notifications/, components/ui/
  db/migrate.ts         migration runner
  db/migrations/        32 SQL files, 0001 to 0030 (0004 and 0005 each have two)
  lib/                  everything below the routes (section 3)
  worker/               index.ts, scheduler.ts, aliexpress-token-refresh.ts
  __tests__/            Vitest tests
e2e/                    Playwright tests
scripts/                backups, secrets, create-user, cron-ping, gen-vapid
public/sw.js            browser alerts
```

## 3. Libraries (`src/lib`)

| Folder | What it does |
|---|---|
| `adapters/` | Talks to outside systems. Suppliers implement `ISupplierAdapter` and are looked up in `factory.ts`: `mock`, `csv`, `aliexpress`. `normalize.ts` turns their data into one product shape and cleans untrusted text |
| `adapters/aliexpress/` | Links, request signing, tokens, search, public-page fallback |
| `adapters/ebay/` | `trading.ts` (listings, XML), `messages.ts` (message headers), `fulfillment.ts` (orders). `ebay-client.ts` handles connecting, plus the direct publish path that doesn't work yet (section 8) |
| `ebay/` | Syncing: `sync-account.ts` runs listings, orders and messages; `schedule.ts` and `run-due.ts` decide who is due; `attention.ts` holds the notice rules; `profit.ts`, `sales.ts`; `connection.ts` loads, decrypts and refreshes the seller's login |
| `notifications/` | Creating notices, preferences, delivery to `channels/` (email, push, WhatsApp), and `sources/` |
| `cron/` | `tick.ts` is the one scheduled job; `auth.ts` checks its secret |
| `listings/` | `fields.ts`: eBay fields, defaults, readiness checklist and the eBay CSV |
| `import/`, `input/` | Saving an import; forgiving parsing of links and money |
| `margin/`, `repricing/` | Profit maths; price suggestions (no screen) |
| `db/`, `auth/`, `crypto/` | Pool and `withTenant`; sign-in; AES-256-GCM encryption |
| `ai/`, `alerts/`, `queue/`, `search/`, `dashboard/`, `api/`, `validation/`, `types/` | AI client, system alerts, BullMQ queues, palette search, dashboard numbers, response helpers, Zod schemas, shared types |

## 4. API routes

All need a session unless marked. Responses use `apiSuccess` and `apiError` from `src/lib/api/response.ts`.

| Area | Routes |
|---|---|
| Public | `GET /api/health`, `/api/auth/*`, `POST /api/account/register` (invite code), `POST /api/ebay/webhook` (signature) |
| Cron secret | `/api/cron/tick`, `/api/notifications/deliver` |
| Admin emails only | `/api/admin/beta-users`, `/api/admin/feature-flags`, `/api/repricing/pause` |
| Products | `/api/products`, `/api/products/[id]` and its `approve`, `corrections`, `review-status`, `refresh` |
| Listings | `/api/listings`, `/api/listings/[id]`, `/api/listings/calculate-margin`, `/api/settings/listing-defaults` |
| eBay | `/api/ebay/authorize`, `sync`, `settings`, `export/csv`, `submit` |
| Notifications | `/api/notifications`, `[id]`, `read`, `prefs`, `push`, `test` |
| Jobs and alerts | `/api/jobs/[id]`, `[id]/retry`, `activity`, `kill`; `/api/alerts`, `/api/alerts/[id]/ack` |
| Other | `/api/search`, `/api/dashboard/metrics`, `/api/feedback`, `/api/ai/analyze`, `/api/ai/rewrite`, `/api/repricing/suggest`, `/api/repricing/apply` |

## 5. Data

Plain SQL, no ORM. `npm run db:migrate` applies each new file once and records it in `schema_migrations`. Never edit a migration that has been merged; add a new one. Take the next free number across **all** branches, because `team/builders` also has an `0018` (ERR-087).

| Tables | Holds |
|---|---|
| `tenants`, `users` | Workspaces and accounts |
| `products`, `product_sources`, `product_variants`, `suppliers` | Imported products |
| `listing_drafts`, `tenant_listing_defaults` | Drafts and their defaults |
| `marketplace_connections`, `ebay_oauth_states` | eBay login (encrypted) and connecting |
| `ebay_listings`, `ebay_orders`, `ebay_order_lines`, `ebay_messages_seen`, `ebay_attention`, `polling_state` | What the sync reads and when |
| `notifications`, `notification_prefs`, `push_subscriptions` | The inbox and delivery |
| `jobs`, `dead_letter_queue`, `scheduled_refreshes`, `audit_events`, `alert_events` | Background work and history |
| `repricing_*`, `price_history`, `fee_structures`, `shipping_cost_rules`, `tax_jurisdictions` | Pricing |
| `ai_insights`, `usage_limits`, `rate_limits`, `rate_limit_violations`, `integration_rate_limits`, `webhook_events`, `feedback` | Support |
| `feature_flags`, `beta_users` | Beta; nothing reads them yet |
| `listings` | **Old and never filled.** Drafts live in `listing_drafts`. Only the direct publish path and the webhook still use it |

**Keeping workspaces apart.** Tables with a `tenant_id` have row-level security. Use `withTenant(tenantId, fn)` from `src/lib/db/index.ts`, and get the id from the session, never from the request. The database owner skips these rules, so the app must connect as a member of `ghostcart_app`.

Money is stored in whole cents.

## 6. Main flows

**Import.** `POST /api/products` → adapter → `normalize.ts` → `import/persist.ts` saves the product, source and variations → the review page.

**Draft to eBay.** Approve → `POST /api/listings` creates a draft with defaults filled in → `checkEbayReadiness` → `GET /api/ebay/export/csv`. Photos go out as links in `PicURL`, up to 24.

**eBay sync.** **Sync now** or the cron tick → `sync-account.ts` → listings, orders and message headers are saved → notices. The scheduled version claims each seller first, so overlapping runs are safe, and backs off (15 minutes up to 2 hours) when eBay has trouble.

**Notices.** A notice goes into the inbox. If the person is away for 10 minutes, the tick sends it to their chosen channels, at most once an hour.

## 7. Working on it

[README](README.md#run-it-locally) covers setup. `.env.example` lists the settings. Test-only overrides (`EBAY_TRADING_URL`, `EBAY_REST_URL`, `WHATSAPP_API_URL`) point calls at a stand-in server and must stay unset in real use.

- `npm test` runs Vitest. Database tests are skipped unless `DATABASE_URL` is set.
- `npm run test:e2e` runs Playwright.
- `ci.yml` runs lint, types, migrations, build, tests and a backup-and-restore test on every pull request and on pushes to `master`.
- `security.yml` runs a secret scan, CodeQL and the dependency audit on pull requests to `master`. The audit is expected to fail until the planned upgrades.
- `scheduled-tick.yml` calls the cron route, only if switched on.

Conventions: `@/` means `src/`. Outside data goes through an adapter and `normalize.ts`. Never put buyer names, addresses or message text in a notice, log or table.

## 8. Known traps

- **Direct publish doesn't work** (`/api/ebay/submit` and the worker's `listing.submit`): it reads `listings`, and `ebay-client.ts` is never given the seller's token (ERR-095).
- **Flags do nothing**, and both admin `PATCH` actions fail because the files aren't in an ID folder (ERR-096).
- **Two designs for `ebay_orders`** exist on different branches (ERR-088).
- **Next's image service is unused.** Pictures use `SafeImage`, a plain `<img>`, because suppliers host them on many sites.
- `docker-compose.yml` and `Dockerfile.dev` are for local development. There is no production Dockerfile, and the chosen host doesn't need one.

## 9. Not part of the app

`.brainsync/`, `.jules/`, `.cortex/`, `.agent-mem/`, `.windsurf/`, `Docs/Agents/` and `Focused SKills/` are for the coding agents. `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` and similar files are written by BrainSync; change BrainSync's memory instead of editing them. `phpcs.xml` is left over from an early WordPress idea.
