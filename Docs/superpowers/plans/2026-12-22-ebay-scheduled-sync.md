# eBay Scheduled Sync Implementation Plan

> **Built**, in pull request 187. The boxes below were never ticked; the changelog records what was done and checked.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep each connected seller's eBay data fresh without anyone pressing Sync now, and flag listings that need a look.

**Architecture:** One runner, `runDueEbaySyncs`, claims due sellers one at a time and runs a light or full sync. The worker timer and a secret-protected route both call it through `runTick`. Two SQL rules run after each sync and post grouped notices.

**Tech Stack:** Next.js 14 route handlers, raw `pg` with row-level security, Vitest, plain SQL migrations, bash.

**Spec:** `Docs/superpowers/specs/2026-12-22-ebay-scheduled-sync-design.md` ("Hosting decisions" wins where it differs from the rest)

## Global Constraints

- Nothing may require the worker; every worker job has a route twin.
- Tenant data is only touched inside `withTenant()`. Cross-workspace lookups use a SECURITY DEFINER function returning ids only, granted to `ghostcart_app`.
- Plain Postgres only: no Neon or Supabase features.
- Notices carry the seller's own listing titles at most. No buyer data, in notices or logs.
- Light clock 15 min, full clock 60 min, worker tick 5 min, claim window 10 min, due grace 2 min, start budget 40 s, backoff 15 min doubling to 120 min.
- Rules: 5 watchers, 7 days listed, no order line in 7 days; 3 units in 24 hours; re-announce after 14 days.
- Lint with zero warnings. Tests first. Commit messages end with the session's attribution lines.

## Review Focus

- eBay's listings API is down but orders work: orders keep syncing (Task 3).
- The ping lands a few seconds before a seller's clock: still due (Tasks 1 and 3).
- Two pings overlap: each seller syncs once (Tasks 3 and 6).
- An order is cancelled: its units don't count as sales in either rule (Task 2).
- A listing has no start time, or an order line has no item id: skipped, no crash (Task 2).

## Files

| File | Job |
|---|---|
| `src/db/migrations/0030_ebay_scheduled_sync.sql` | failure counter, announcement memory, due function |
| `src/lib/ebay/schedule.ts` | constants, claim, record success and failure |
| `src/lib/ebay/attention.ts` | the two rules and their memory |
| `src/lib/ebay/sync-account.ts` | split out the light sync |
| `src/lib/ebay/run-due.ts` | the runner |
| `src/lib/cron/auth.ts`, `src/lib/cron/tick.ts` | shared bearer check; delivery then syncs |
| `src/app/api/cron/tick/route.ts` | the ping route |
| `scripts/cron-ping.sh`, `.github/workflows/scheduled-tick.yml` | host cron script, opt-in fallback |

---

### Task 1: Schedule state

**Files:** Create the migration and `src/lib/ebay/schedule.ts`. Test: `src/__tests__/lib/ebay-schedule.test.ts`.

**Interfaces — Produces:**

```ts
export const LIGHT_MS, FULL_MS, CLAIM_MS, GRACE_MS, MAX_BACKOFF_MS: number;
export type SyncScope = 'light' | 'full';
export interface Claim { scope: SyncScope; firstFailure: boolean } // true when both failure counters are 0
export function backoffMs(failures: number): number; // failures counts this one, so starts at 1
export function claimSeller(tenantId: string, now: Date): Promise<Claim | null>;
export function recordSuccess(tenantId: string, scope: SyncScope, now: Date): Promise<void>;
export function recordFailure(tenantId: string, scope: SyncScope, now: Date): Promise<void>;
```

The clocks are `polling_state` rows with `resource_type` `sync_light` and `sync_full`. The existing `orders` and `messages` rows are read cursors: don't touch them. The **light row is the lock**. A seller is claimed by moving it, and the full row is only looked at in the same transaction once the light claim succeeds.

- [ ] **Step 1: Write the migration**
  - `polling_state.failures INTEGER NOT NULL DEFAULT 0`.
  - Table `ebay_attention (tenant_id, item_id TEXT, rule TEXT CHECK (rule IN ('watched','selling_fast')), announced_at TIMESTAMPTZ NOT NULL, cleared_at TIMESTAMPTZ, PRIMARY KEY (tenant_id, rule, item_id))`, with the RLS policy and grants copied from `ebay_listings`, and `ON DELETE CASCADE` from tenants.
  - `ebay_sync_tenants_due()` returns `tenant_id`, oldest due first, no light row sorting first. Includes eBay connections with `disabled_at IS NULL`, `needs_reconnect = false`, `access_token IS NOT NULL`, and a light row that is missing or has `next_poll_at <= now() + interval '2 minutes'`. Same SECURITY DEFINER, `search_path`, REVOKE and GRANT lines as `notification_tenants_due()`.
- [ ] **Step 2: Write failing tests** (mock `withTenant` as `ebay-sync-orders.test.ts` does)
  - `backoffMs`: 1 → 15 min, 2 → 30, 3 → 60, 4 → 120, 9 → 120.
  - `claimSeller`: returns null when the light upsert returns no row, and doesn't query the full row; `full` when the full row is also claimed; `light` when it isn't; `firstFailure` false when either counter is above 0.
  - `recordSuccess('full')` sets both clocks (+15, +60 min) and both counters to 0; `'light'` sets only the light row.
  - `recordFailure('full')` backs off the full row and makes the light row due now, so orders still sync next tick; `'light'` backs off the light row only.
- [ ] **Step 3: Run** `npx vitest run src/__tests__/lib/ebay-schedule.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 4: Implement.** The claim is one atomic statement per row: `INSERT … ON CONFLICT … DO UPDATE SET next_poll_at = EXCLUDED.next_poll_at WHERE polling_state.next_poll_at <= $grace RETURNING failures`.
- [ ] **Step 5: Run again.** Expected: PASS.
- [ ] **Step 6: Apply the migration to local Postgres** and, as `ghostcart_app`, confirm the function lists a connected seller and omits needs-reconnect, disabled and tokenless ones.
- [ ] **Step 7: Commit** "Add eBay sync schedule state".

### Task 2: Needs attention rules

**Files:** Create `src/lib/ebay/attention.ts`. Modify `src/lib/notifications/sources/ebay.ts`. Tests: `src/__tests__/lib/ebay-attention.test.ts`, and add to `notifications-ebay-sources.test.ts`.

**Interfaces — Produces:**

```ts
export type AttentionRule = 'watched' | 'selling_fast';
export interface AttentionItem { itemId: string; title: string; n: number } // watchers, or units sold
export function evaluateRule(tenantId: string, rule: AttentionRule, now: Date): Promise<AttentionItem[]>; // newly announced, highest n first
export function runAttention(tenantId: string, rules: AttentionRule[], now: Date): Promise<void>; // never throws
export function postAttentionNotice(tenantId: string, rule: AttentionRule, items: AttentionItem[]): Promise<void>;
```

- [ ] **Step 1: Write failing tests**
  - `postAttentionNotice` posts nothing for an empty list. Otherwise: type `attention`, source `ebay`, severity `info`, link `/selling`, group keys `ebay-attention-watched` and `ebay-attention-selling-fast`, `count` = number of items.
  - Titles: "1 listing is watched but not selling" / "4 listings are watched but not selling"; "1 listing is selling fast, check supplier stock" / "2 listings are selling fast, check supplier stock".
  - Bodies: `Most watched: <title> (12 watchers).` and `Fastest: <title> (5 sold in 24 hours).`, title cut to 60 characters.
  - `runAttention` swallows a database error, and one rule failing doesn't stop the other.
- [ ] **Step 2: Run both files.** Expected: FAIL.
- [ ] **Step 3: Implement.** In one transaction: select matches, set `cleared_at` on announced rows that no longer match, then upsert matches `WHERE cleared_at IS NOT NULL OR announced_at <= now - 14 days` with `RETURNING item_id`. The returned ids are the news. Post after the commit.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Check the SQL on real Postgres** with a scratch script: exactly 5 watchers and exactly 7 days match; 4 watchers don't; a sale 6 days ago blocks *watched*; a cancelled sale doesn't block it and doesn't count toward *selling fast*; quantity 3 on one line matches; null start time and null item id are skipped; a second run announces nothing; leaving and re-entering announces again; day 14 announces again; two parallel runs announce once.
- [ ] **Step 6: Commit** "Add Needs attention rules for eBay listings".

### Task 3: Light sync and the runner

**Files:** Modify `src/lib/ebay/sync-account.ts`. Create `src/lib/ebay/run-due.ts`. Tests: extend `ebay-sync-account.test.ts`; create `ebay-run-due.test.ts`.

**Interfaces — Consumes:** Tasks 1 and 2. **Produces:**

```ts
export interface ActivitySummary {
  orders: { synced: number; linesWithoutCost: number } | null;
  warnings: string[];
  needsReconnect: boolean;
  ebayError: string | null; // set when the orders read failed with kind 'ebay_error'
}
export function syncEbayActivity(tenantId: string, deps?: SyncDeps): Promise<ActivitySummary>;
export function syncEbayAccount(tenantId: string, deps?: SyncDeps, opts?: { notifyFailure?: boolean }): Promise<AccountSyncSummary>; // default true
export interface DueSummary { due: number; synced: number; failed: number; skipped: number }
export function runDueEbaySyncs(deps?: { now?: () => Date; budgetMs?: number }): Promise<DueSummary>;
```

- [ ] **Step 1: Write failing tests for the split.** All existing `syncEbayAccount` tests stay unchanged and pass. New:
  - `syncEbayActivity` never calls listings.
  - A `needs_reconnect` from orders posts one reconnect notice, sets `needsReconnect`, and skips messages; from messages it does the same and keeps the orders result.
  - `notifyFailure: false` posts no failure notice but still rethrows.
  - After a full sync both rules run; after a light one only `selling_fast`; none when orders couldn't be read, except `watched` after a good listings read.
- [ ] **Step 2: Write failing tests for the runner**
  - Sync success → `recordSuccess` with the claimed scope.
  - `claimSeller` null → counted as skipped, no sync.
  - Light `ebayError`, or a full sync throwing `ebay_error` → `recordFailure`; "couldn't sync" is posted only when `firstFailure`.
  - Listings are good but orders failed in a full run → full recorded as success, then light as failure.
  - `needs_reconnect` or `not_connected` → no failure recorded, no second notice.
  - An unexpected error → `recordFailure`, no notice, next seller still runs.
  - Past the 40 s budget → no further claims; the rest stay due.
  - The due query failing → zero counts, no throw.
- [ ] **Step 3: Run both.** Expected: new tests FAIL.
- [ ] **Step 4: Implement.** Claims happen one by one, right before each sync, so unreached sellers are never held. Logs carry error messages only, never tenant data.
- [ ] **Step 5: Run again.** Expected: PASS.
- [ ] **Step 6: Commit** "Sync due eBay accounts on separate clocks".

### Task 4: Ping route and worker timer

**Files:** Create `src/lib/cron/auth.ts`, `src/lib/cron/tick.ts`, `src/app/api/cron/tick/route.ts`. Modify the delivery route (use the shared check), `src/middleware.ts` (`PUBLIC_PATHS`), `src/worker/index.ts`. Tests: `src/__tests__/api/cron-tick.test.ts`, `src/__tests__/lib/cron-tick.test.ts`.

**Interfaces — Produces:**

```ts
export function checkCronAuth(req: NextRequest): 'ok' | 'unset' | 'denied';
export function runTick(): Promise<{ delivery: DeliverySummary | null; ebay: DueSummary | null }>;
```

- [ ] **Step 1: Write failing tests**
  - Route: 503 unset, 401 wrong or missing token, 200 with counts for POST and GET.
  - `runTick`: delivery runs before syncs; either one throwing gives null for its part and the other still runs; a second call in the same process while one is running returns nulls without starting work.
  - Middleware lets `/api/cron/tick` through without a session.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Move the bearer check as is. The worker replaces its 60 s delivery timer with one 5-minute `runTick` timer; the supplier refresh and token timers don't change.
- [ ] **Step 4: Run the full suite.** Expected: PASS, including the existing delivery route tests.
- [ ] **Step 5: Commit** "Add the scheduled tick route and worker timer".

### Task 5: Pingers and docs

**Files:** Create `scripts/cron-ping.sh`, `.github/workflows/scheduled-tick.yml`. Modify `README.md`, `DEPLOY.md`, `.env.example`, `CHANGELOG.md`, `Docs/EBAY_ACCOUNT_SYNC_PLAN.md` (mark step 5 done).

- [ ] **Step 1: Write the script.** It reads `APP_URL` and `CRON_SECRET` from a file (default `~/.ghostcart-cron`, first argument overrides), exits 1 with a clear message if the file or a value is missing, and POSTs with a 55 s limit. The token goes to curl through `--config -` on stdin, so it never shows in the process list. It prints only the HTTP status, and exits non-zero unless it is 200.
- [ ] **Step 2: Check it** against the local app: right secret → 200, exit 0; wrong secret → 401, non-zero exit; missing file → message; output never contains the secret.
- [ ] **Step 3: Write the workflow.** Every 15 minutes plus manual run, `if: vars.SCHEDULED_TICK == 'on'`, `permissions: {}`, a concurrency group, 2-minute timeout, secrets `APP_URL` and `CRON_SECRET`.
- [ ] **Step 4: Update the docs.** Host cron first, then the workflow, then other pingers. Explain why Neon Free needs 15 minutes. Add Neon next to Supabase as a Postgres host.
- [ ] **Step 5: Commit** "Add cron pingers and deployment notes".

### Task 6: Verify end to end

- [ ] **Step 1:** `npm run lint`, `npx tsc --noEmit`, `npx vitest run`, `npm run build`. Expected: all clean.
- [ ] **Step 2:** Against real Postgres and the stand-in eBay server, through the real route: a new seller is synced on the first ping with no order or message notices; an immediate second ping syncs nobody; with the clock moved 15 min the run is light (no listings call); at 60 min it is full; two simultaneous pings sync once; three failing pings post one failure notice; recovery resets the counters; a rejected token posts one reconnect notice and the seller is skipped after that; both rules post one notice each.
- [ ] **Step 3:** Self-review the whole branch diff, fix what turns up, push. Report what couldn't be checked: real eBay, a real host cron, Neon itself, and the worker timer (no Redis here).
