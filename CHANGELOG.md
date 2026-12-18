# Changelog — Jaydr GhostCart

What changed, in plain terms, newest first. Created 2026-12-12 and backfilled from the merged pull-request record (dates are merge dates). Oracle maintains this file on master runs going forward: every merged change gets an entry here in the same run that verifies it landed.

## 2026-12-18 — Island UI, working pilot flow, free deploy path (branch `claude/island-ui-deploy`, not yet merged)

**What testers can now do:** sign in → dashboard → import → review → listing draft → CSV export, on a free Vercel + Supabase setup (see `DEPLOY.md`).

Look and feel
- New "island" design: the sidebar and top bar float as rounded panels, and content sits in widget cards. Light, dark and system themes. On phones, a floating dock replaces the sidebar.
- New pages: Dashboard (stat widgets, 14-day import chart, pipeline, recent imports and listings), Products, Listings, Sign-up. Sign-in, Import, Review and the listing draft editor were rebuilt.
- Product images that fail to load show a placeholder instead of a broken-image icon. Toasts no longer cover the top bar.

Sign-in and security
- Sign-in checks real accounts in the `users` table (hashed passwords, temporary lockout after 10 failures). Sign-out works. Sign-up is invite-code only and stays off unless `SIGNUP_INVITE_CODE` is set. `scripts/create-user.ts` creates or resets accounts.
- Every page and API now requires a session (new middleware). Admin APIs are limited to `ADMIN_EMAILS`.
- Removed the remaining hard-coded tenant and user IDs. AI analyze, jobs, margin calculator, product approve, repricing (pause/apply/approve/reject) and the AI cache now use the signed-in user's workspace. Repricing changes are restricted to the caller's own suggestions.
- Removed four unused cross-workspace dashboard materialized views. Row-level security can't protect them, and any workspace could read them (migration 0022).

Bugs fixed
- Every import failed on a real database: the code wrote `pending_review`, but the database only allowed `needs_review`/`ready` (migration 0020).
- Creating a listing draft crashed: it built its own non-UUID ids.
- Saving review corrections sent data in the wrong shape.
- A product URL could only exist once across all workspaces, so one workspace's import could overwrite another's (migration 0019).
- Repricing and the AI cache failed with "permission denied for schema" whenever the app used its restricted database login (migration 0021).
- The AI cache's database write always failed (it relied on a unique constraint that doesn't exist). Cached AI results are now kept per workspace.

Running it for free
- `IMPORT_MODE=inline` runs imports inside the request, so no Redis or worker is needed. `DATABASE_SSL` and `DATABASE_POOL_MAX` support hosted Postgres. `DEPLOY.md` has the step-by-step guide. The demo supplier returns realistic sample products.

Cleanup
- Removed the old `ProductCorrectionForm`/`CorrectionField`, which the review page's inline editor replaced. The basic components the blueprint calls for (Button, Input, StatusBadge, EmptyState, …) stay.

Verified: type check and lint clean, 236 unit tests pass, production build OK, 20-step browser test of the full flow against Postgres 16 with a row-level-security-restricted login.

## 2026-12-12 — Straighten-up (owner direction)

- Verified the four Pass 1 issues sweep #181 called fixed: #158 and #162 confirmed fixed on master and closed; #160 and #161 found only partly fixed, corrected on the issues and parked with exact remainders (ERR-080).
- This changelog created; errors log refreshed.
- Focus reset by the owner: visible capability first. Next build is GC-206 slice 1 (read-only paid-order detection); infrastructure work that does not block it is frozen.

## 2026-12-12

- #179 Consolidation: merge team/design to master
- #178 Consolidation: merge team/oracles to master
- #177 Consolidation: merge team/sentinels to master
- #176 Consolidation: merge team/builders to master
- #175 [REPORT] Oracle standing pass 2026-12-11 CLEAN
- #173 Oracle standing pass 2026-12-10 — CLEAN
- #168 Oracle standing pass 2026-12-09
- #174 [SECURITY] CSV Data Injection via Normalization - MEDIUM
- #171 [HIGH] Description formatter uses regex HTML stripping, wraps only the first list (Pass 1 finding 7)
- #169 [MEDIUM] Pass 1 medium findings: scheduler key, rate-limit reset, usage fail-open, marketplace IDs (findings 8, 9, 11, 12)
- #167 [BLOCKER] App throws at module load when DATABASE_URL / REDIS_URL missing (Pass 1 finding 3)
## 2026-12-09

- #166 [BLOCKER] eBay OAuth callback never checks state against the stored value (Pass 1 finding 1)
- #156 Oracle standing pass 2026-12-07 — CLEAN
- #155 [Design] Primary button renders with no background (tailwind `primary` is a scale object)
## 2026-12-06

- #154 [Design] HeroUI theme is not wired to GhostCart design tokens
- #153 Oracle standing pass 2026-12-06 — CLEAN
- #145 Oracle standing pass 2026-12-04 — CLEAN (master green; PR #140/#142 reviewed)
- #143 Oracle standing pass 2026-12-01 (clean)
## 2026-12-03

- #144 Oracle standing pass 2026-12-02 (clean)
- #141 Oracle standing pass 2026-11-30 (clean)
- #142 Fix eBay OAuth persistence path before merging PR #128
- #140 Fix Pass 2 security findings: tenant isolation, idempotency, and rate-limit fail-closed
## 2026-11-29

- #139 Oracle standing pass 2026-11-29 (clean)
- #138 Oracle standing pass 2026-11-28 (report only)
- #137 Sentinel weekly standpass report 2026-11-26
- #136 [GC-303] AliExpress token-refresh job (scheduled, uses GC-202 provider)
- #135 [ERR-063] Gate the dev CredentialsProvider stub to development; fix DEV_TENANT_ID template + Compose wiring
- #134 [GC-121-B2] eBay publish-offer URL is wrong — use /sell/inventory/v1/offer/{offerId}/publish
- #133 [Oracle] Standing pass 2026-11-25 — master clean, no ready oracle issues
## 2026-11-24

- #132 [SECURITY] Validate eBay credentials in OAuth callback before token exchange (#118)
- #131 Sentinel weekly standpass report 2026-11-23
- #126 [GC-121-B1] eBay OAuth callback verifies stored state + freshness before token exchange
## 2026-11-22

- #122 [Oracle] Standing pass 2026-11-19 (2nd): master + team/builders clean; #117-119 awaiting Lead triage
## 2026-11-21

- #129 [GC-121-B3] Queue module throws at import when REDIS_URL is missing — lazy-init instead
## 2026-11-19

- #115 [Sentinel] Dev CredentialsProvider posture decision: keep, gate to development (#107)
- #114 [Sentinel] RANGER scan evidence for PR #102 next-auth upgrade (closes #106)
- #120 [Oracle] Standing pass 2026-11-19: master + team/builders clean; PRs #111/#112 verified
- #110 Oracle standing pass 2026-11-17: clean (master @ 07a07d6)
- #109 [Oracle] Standing pass 2026-11-15: master checks clean; #102/#103 reviewed (2 tracked low notes)
## 2026-11-18

- #112 [GC-206] Product detail + price/stock refresh: wire adapter fetchProduct into product.refresh
- #111 [GC-100-FU1] POST /api/listings returns 404 instead of 500 for a missing product
## 2026-11-15

- #103 [Seed] Redo: authenticate tenant-scoped API routes, fail closed on queue errors (from stale PR #32)
- #102 [Seed] Redo: standing security rotation pass + next-auth upgrade (from stale PR #37)
## 2026-11-14

- #87 GC-203 + GC-204: AliExpress search client and supplier adapter
## 2026-11-10

- #83 feat(gc-202): add AliExpress OAuth token provider
## 2026-11-06

- #56 docs(lane-5): §6 standing duties pass (docs hygiene & pattern review)
- #58 feat: fail closed on enqueue failure and add queue pickup tests (GC-302-FU1)
## 2026-10-29

- #29 feat: implement GC-201 AliExpress HMAC-SHA256 signer
- #25 LANE-4 Standing Security Rotation Pass & Vitest Upgrade Proposal
- #24 Complete LANE-3 (Minion 1) task: PR #19 fix-up (ERR-047) on master
- #23 Register listing.submit worker processor (GC-302)
- #27 GC-101: Environment Variable Sweep & .env.example Sync
## 2026-10-28

- #20 Complete LANE-4 Standing Security Rotation Pass
## 2026-10-27

- #18 LANE-2 Check-in and §6 Standing Duties Completion
- #17 Sync .env.example with code & script env variables (GC-101)
- #16 Pattern Hunting & System Insights Update (LANE-5 / Minion 3)
- #15 fix(security): restore fail-closed DATABASE_URL handling in src/lib/db/index.ts
- #14 fix(worker): resolve GC-301 queue routing (ERR-040) and missing cron-parser dependency (ERR-041)
- #13 GC-101: Environment variable sweep & job board status update
## 2026-10-26

- #12 LANE-5: Documentation Link Audit & Janitor Hygiene
- #11 Complete GC-S1 RANGER sweep #1 security audit
## 2026-10-25

- #10 feat(test): add AliExpress ds.text.search fixture pack (GC-T1)
- #9 feat(worker): GC-301 repeatable-job scheduler
- #8 Sync .env.example with codebase process.env references (GC-101)
## 2026-08-21

- #6 Merge pull request #5 from BrandJaydr/master
## 2026-08-14

- #5 Implement product import worker and enhance project workflows
- #3 Curser branch
- #4 Implement review workflow, UI corrections, and security scanning
## 2026-08-09

- #2 Curser branch
## 2026-08-07

- #1 Implement product.import worker, fix broken imports, add Dockerfile.d…
