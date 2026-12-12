# Pass 2 security fixes — 2026-11-29 — Tony

- Issue: Change Reviewer Pass 2 findings 1–10 (8 routes using `DEV_TENANT_ID`, NULL `source_url` duplicate check, fail-open rate limiter).
- Branch: `workers/builders/tony-rss-fixes` from `team/builders` at `8b50369`.
- PR: https://github.com/BrandJaydr/Jaydr-GhostCart/pull/140 (opened into `team/builders`; not merged by this agent).

## Files changed
- Routes: `src/app/api/alerts/route.ts`, `src/app/api/feedback/route.ts`, `src/app/api/jobs/kill/route.ts`, `src/app/api/repricing/suggest/route.ts`, `src/app/api/products/[id]/refresh/route.ts`, `src/app/api/products/[id]/review-status/route.ts`, `src/app/api/ebay/submit/route.ts`, `src/app/api/ebay/webhook/route.ts`.
- Helpers: `src/lib/adapters/ebay/webhook-handler.ts`, `src/lib/repricing/engine.ts`, `src/lib/api/idempotency.ts`, `src/lib/middleware/rate-limit.ts`, `src/lib/auth/session-user.ts` (new).
- Tests: `src/__tests__/api/ebay-submit.test.ts`, `src/__tests__/api/products-stage2.test.ts`.
- This report: `reports/builders/2026-11-29-tony-rss-fixes.md`.

## Checks
- `npm ci` — pass.
- `npm test` — pass: 160 passed, 3 skipped, 0 failures; 4 known DB-less suites fail to load without `DATABASE_URL`.
- `npx tsc --noEmit` — pass.
- `npm run lint` — pass.
- `npm run build` — pass.
- Published blob SHAs matched local `git hash-object` for all 15 code/test files.

## Loose ends
- No live Postgres/Redis or real eBay signature verification was available in this session; coverage is via test doubles and static/build gates.
- No GitHub issue number accompanied the findings, so the PR body contains no `Closes #n` line.
- Awaiting Lead/Change Reviewer review; no merge performed.
