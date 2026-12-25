# Notification Center Implementation Plan

> **Built**, on `master` since 2026-12-25 (pull request 186). The boxes below were never ticked; the changelog records what was done and checked.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An in-app inbox (bell, panel, `/notifications` page) fed by GhostCart system messages, eBay and AliExpress events, with browser push, idle email digests and opt-in WhatsApp alerts, all prompted by toast buttons and controlled in Settings.

**Architecture:** One `notifications` row per user. Producers call `createNotice()`, which fans out to the workspace's users, groups repeats, and never throws. The browser polls every 30 s while visible (which also marks the user "active"). A delivery job, run by the worker every minute or by a secret-protected route, sends idle email/WhatsApp digests and cleans up. Pure rule functions hold every timing rule so they can be tested without a database.

**Tech Stack:** Next.js 14 App Router, raw `pg` with `withTenant`, SQL migrations, Vitest, `web-push`, `nodemailer`, Playwright (browser checks).

**Spec:** `Docs/superpowers/specs/2026-12-21-notification-center-design.md`

## Global Constraints

- Poll interval 30 s, only while the tab is visible, and also on returning to the tab. No server-sent events.
- "Active" = visible in the last 2 minutes. "Idle" digest = unread, not yet emailed, older than 10 minutes, user not active for 10 minutes, at most one digest per user per 60 minutes. WhatsApp: same idle rule, at most one message per 60 minutes.
- Grouping: same `group_key`, unread, created within 24 h → update that row (count up, title rewritten, moved to top). A grouped notice is not pushed again within 15 minutes of its last push.
- Retention: read notices deleted after 90 days; unread kept.
- Bell badge shows 1–9 then "9+". Panel shows the 8 newest. Prompt toast: "Not now" hides it 7 days; after the second "Not now" it never shows again; never twice in one session.
- In-app can be turned off per type except `sync` and `system`. Global email, WhatsApp switches default **off**; browser alerts are on once a device is subscribed. Per-type defaults: orders/messages/sync → browser+email; attention/price → email only; system → in-app only; messages and sync also WhatsApp-eligible once WhatsApp is opted in.
- Never put buyer names, addresses, or message text in a notice, email, push payload or WhatsApp message. Browser alerts carry title and source only.
- Env vars (each channel is hidden/skipped when unset): `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, `WEB_PUSH_SUBJECT`; `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`; `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE`, `WHATSAPP_TEMPLATE_LANG`, `WHATSAPP_API_URL` (tests only); `CRON_SECRET`. Links in emails use `NEXTAUTH_URL`.
- Free-hosting rule: nothing may require the worker; every worker job has a route twin.
- All tenant data goes through `withTenant`. API handlers use `apiSuccess`/`apiError` from `@/lib/api/response` and `getAuthenticatedUserId`/`getAuthenticatedTenantId`. `npm run lint` has zero warnings allowed and must pass before `next build`.
- Migration 0027 is applied locally by copying it to `/tmp/m27.sql` (chmod 644), then `su postgres -c "psql -h /tmp -p 5433 -d ghostcart -v ON_ERROR_STOP=1 -1 -qf /tmp/m27.sql"` and inserting `'0027_notifications.sql'` into `schema_migrations(name)` (`npm run db:migrate` does not work in this environment).
- Commit messages end with the attribution lines the session specifies. Never commit credentials.

## Review Focus

1. **First eBay sync floods the inbox.** The first sync reads 90 days of orders (and old messages). Expected: it posts nothing for history; only later syncs post "new" notices. Pinned in Task 8 and Task 13.
2. **A notice failing must never break its source.** DB error inside `createNotice`, or a push/email provider throwing, must not fail registration, an eBay sync, or a worker job. Pinned in Tasks 2, 7, 8, 14.
3. **Double sends.** The worker and a cron ping overlapping, or two tabs, must not email/WhatsApp the same notice twice. Pinned in Task 10.
4. **Blocked or unconfigured channels.** Browser permission `denied`, no SMTP, no VAPID keys, no WhatsApp config: the UI hides or explains the option, the prompt never offers it, the job skips it silently. Pinned in Tasks 6, 9, 10, 11.
5. **Untrusted text.** eBay titles and supplier text can contain HTML, very long strings or emoji. Expected: shown as plain text in the app, escaped in email HTML, truncated in push/WhatsApp. Pinned in Tasks 9 and 10.

---

## File Structure

New:
- `src/db/migrations/0027_notifications.sql` — tables, `users.last_seen_at`, `notification_tenants_due()`.
- `src/lib/notifications/types.ts` — types, `DEFAULT_CHANNELS`, `canDisableInApp`.
- `src/lib/notifications/rules.ts` — pure timing rules.
- `src/lib/notifications/create.ts` — `createNotice`.
- `src/lib/notifications/store.ts` — list/read/dismiss queries.
- `src/lib/notifications/prefs.ts` — prefs queries and prompt state machine.
- `src/lib/notifications/poll.ts` — pure client helpers (arrivals → toast text).
- `src/lib/notifications/channels/{push,email,whatsapp}.ts` — one file per channel.
- `src/lib/notifications/deliver.ts` — `runDelivery`, `runAllDeliveries`.
- `src/lib/notifications/sources/{ebay,aliexpress}.ts` — notice builders for sources.
- `src/lib/adapters/ebay/messages.ts`, `src/lib/ebay/sync-messages.ts` — buyer messages.
- `src/app/api/notifications/{route.ts,read/route.ts,[id]/route.ts,prefs/route.ts,push/route.ts,test/route.ts,deliver/route.ts}`.
- `src/components/notifications/{NotificationsProvider.tsx,NotificationBell.tsx,NoticeRow.tsx}`.
- `src/app/(dashboard)/notifications/{page.tsx,NoticeList.tsx}`, `src/app/(dashboard)/settings/NotificationSettings.tsx`.
- `public/sw.js`, `scripts/gen-vapid.mjs`.
- Tests under `src/__tests__/lib/notifications-*.test.ts` and `src/__tests__/api/notifications-*.test.ts`.

Modified: `ToastProvider.tsx`, `TopNav.tsx`, `(dashboard)/layout.tsx`, `settings/page.tsx`, `nav.ts`, `CommandPalette.tsx`, `middleware.ts`, `api/account/register/route.ts`, `lib/ebay/sync-account.ts`, `lib/ebay/sync-orders.ts`, `lib/alerts/index.ts`, `worker/index.ts`, `.env.example`, `package.json`, `CHANGELOG.md`.

---

### Task 1: Database tables and shared types

**Files:**
- Create: `src/db/migrations/0027_notifications.sql`, `src/lib/notifications/types.ts`
- Test: `src/__tests__/lib/notifications-types.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  `type NoticeType = 'order'|'message'|'sync'|'attention'|'price'|'system'`; `type NoticeSeverity = 'info'|'important'`; `type NoticeSource = 'ebay'|'aliexpress'|'whatsapp'|'ghostcart'`; `type Channel = 'inapp'|'browser'|'email'|'whatsapp'`; `type PromptState = 'unasked'|'snoozed'|'declined'|'done'`; `const NOTICE_TYPES: NoticeType[]`; `type ChannelMatrix = Partial<Record<NoticeType, Partial<Record<Channel, boolean>>>>`; `const DEFAULT_CHANNELS: Record<NoticeType, Record<Channel, boolean>>`; `canDisableInApp(type: NoticeType): boolean`; `channelOn(matrix: ChannelMatrix, type: NoticeType, channel: Channel): boolean` (override wins, else default); `interface Notice { id: string; type: NoticeType; severity: NoticeSeverity; source: NoticeSource; title: string; body: string|null; link: string|null; groupKey: string|null; groupCount: number; createdAt: string; updatedAt: string; readAt: string|null; dismissedAt: string|null }`.

- [ ] **Step 1: Write the failing test** `notifications-types.test.ts`: `canDisableInApp('sync')` and `('system')` are `false`, the other four `true`; `channelOn({}, 'order', 'browser')` is `true`; `channelOn({}, 'system', 'email')` is `false`; `channelOn({}, 'price', 'browser')` is `false` and `('price','email')` is `true`; `channelOn({}, 'order', 'whatsapp')` is `false`; `channelOn({}, 'message', 'whatsapp')` and `('sync','whatsapp')` are `true`; an override `{ order: { email: false } }` turns `order/email` off; an override for `sync/inapp: false` is ignored (stays `true`).
- [ ] **Step 2: Run** `npx vitest run src/__tests__/lib/notifications-types.test.ts` — expect FAIL (module missing).
- [ ] **Step 3: Implement `types.ts`** exactly as the Interfaces block; `channelOn` ignores overrides for `inapp` when `!canDisableInApp(type)`.
- [ ] **Step 4: Write `0027_notifications.sql`** (idempotent `IF NOT EXISTS`, header comment in the style of `0026`). Tables, all with `tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`, RLS enabled, policy `tenant_id = current_setting('ghostcart.tenant_id', true)::uuid`, grants to `ghostcart_app`:
  - `notifications(id uuid pk, tenant_id, user_id uuid not null references users(id) on delete cascade, type text, severity text default 'info', source text, title text, body text, link text, group_key text, group_count int default 1, created_at, updated_at, read_at, dismissed_at, emailed_at, whatsapp_at, pushed_at)` with CHECKs on type/severity/source, index `(user_id, created_at DESC)` and partial index `(user_id, group_key) WHERE read_at IS NULL AND group_key IS NOT NULL`.
  - `notification_prefs(user_id uuid pk references users(id) on delete cascade, tenant_id, channels jsonb default '{}', email_enabled bool default false, whatsapp_enabled bool default false, whatsapp_number text, whatsapp_opted_in_at timestamptz, prompt_state text default 'unasked', prompt_snoozed_until timestamptz, prompt_declines int default 0, last_digest_at timestamptz, last_whatsapp_at timestamptz)`.
  - `push_subscriptions(id uuid pk, tenant_id, user_id, endpoint text unique, p256dh text, auth text, user_agent text, created_at, last_success_at, failure_count int default 0)`.
  - `ebay_messages_seen(tenant_id, message_id text, seen_at, primary key (tenant_id, message_id))`.
  - `ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at timestamptz`.
  - `notification_tenants_due() RETURNS TABLE(tenant_id uuid)`, `SECURITY DEFINER`, `SET search_path = public`, returning tenants that have a notification with `read_at IS NULL AND dismissed_at IS NULL AND emailed_at IS NULL` older than 10 minutes, or any notification with `read_at IS NOT NULL AND read_at < now() - interval '90 days'`, or any tenant with no `marketplace_connections` ebay row and `created_at < now() - interval '1 day'` and no `notifications` row with `group_key = 'nudge-connect-ebay'`. `REVOKE ALL FROM PUBLIC; GRANT EXECUTE TO ghostcart_app`.
- [ ] **Step 5: Apply locally** with the Global Constraints procedure, then run `su postgres -c "psql -h /tmp -p 5433 -d ghostcart -c '\\d notifications' -c 'select * from notification_tenants_due()'"` — expect the table described and an empty result without error.
- [ ] **Step 6: Run** the type test — expect PASS. **Commit** `Add notification tables and shared types`.

---

### Task 2: Timing rules and `createNotice`

**Files:**
- Create: `src/lib/notifications/rules.ts`, `src/lib/notifications/create.ts`
- Test: `src/__tests__/lib/notifications-rules.test.ts`, `src/__tests__/lib/notifications-create.test.ts`

**Interfaces:**
- Consumes: Task 1 types.
- Produces (`rules.ts`): `ACTIVE_WINDOW_MS = 120_000`, `IDLE_MS = 600_000`, `DIGEST_GAP_MS = 3_600_000`, `GROUP_WINDOW_MS = 86_400_000`, `PUSH_REGROUP_MS = 900_000`; `isActive(lastSeenAt: Date|null, now: Date): boolean`; `digestDue(i: { oldestUnsentAt: Date|null; lastSeenAt: Date|null; lastSentAt: Date|null; now: Date }): boolean`; `badgeText(unread: number): string` (`''` for 0, `'9+'` above 9).
- Produces (`create.ts`):
  ```ts
  export interface NoticeInput { tenantId: string; userId?: string; type: NoticeType; severity?: NoticeSeverity; source: NoticeSource; title: string; body?: string; link?: string; groupKey?: string; groupTitle?: (count: number) => string }
  export interface CreatedNotice { id: string; userId: string; type: NoticeType; title: string; source: NoticeSource; link: string|null; pushedAt: string|null; isRegroup: boolean }
  export async function createNotice(input: NoticeInput, deps?: { afterCreate?: (rows: CreatedNotice[]) => Promise<void> }): Promise<CreatedNotice[]>
  ```
  Behavior: loads target users (`userId` or every user of the tenant) and each user's prefs; skips a user whose in-app channel for `type` is off and `canDisableInApp(type)`; for each remaining user, if `groupKey` is set and an unread row with that key was created in the last 24 h, UPDATE it (`group_count = group_count + 1`, `title = groupTitle(newCount)`, `updated_at = now()`, `dismissed_at = NULL`), else INSERT. Title and body are truncated to 160 and 500 chars. **Never throws**: any error is logged with `console.error('[notifications] ...')` and `[]` is returned. `afterCreate` errors are also swallowed.

- [ ] **Step 1: Write rules tests:** `isActive(now-119s)` true, `(now-121s)` false, `(null)` false; `digestDue` is false when the oldest unsent notice is 9 min old, true at 10 min with user idle ≥ 10 min, false when `lastSeenAt` is 5 min ago, false when `lastSentAt` is 59 min ago, true at 61 min, false when `oldestUnsentAt` is null; `badgeText(0)===''`, `(3)==='3'`, `(9)==='9'`, `(10)==='9+'`.
- [ ] **Step 2: Write create tests** with the `withTenant` mock pattern from `src/__tests__/lib/ebay-sync-orders.test.ts` (fake client recording `{sql, params}`): (a) a tenant with two users and no `userId` inserts two rows; (b) with `userId` inserts one; (c) an existing unread row with the same `groupKey` is UPDATEd, not INSERTed, and `groupTitle(2)` is the new title; (d) a user whose prefs turn `order` in-app off gets nothing, while a `sync` notice is created for the same user; (e) when the fake client throws, `createNotice` resolves `[]` and logs; (f) a 400-character title is stored as 160 characters; (g) `afterCreate` receives the created rows, and a throwing `afterCreate` does not reject.
- [ ] **Step 3: Run** both files — expect FAIL.
- [ ] **Step 4: Implement** `rules.ts` and `create.ts` per the Interfaces block. Prefs for the in-app check come from `notification_prefs.channels` (missing row = defaults).
- [ ] **Step 5: Run** both files — expect PASS. **Commit** `Add notification timing rules and createNotice`.

---

### Task 3: Inbox queries and API

**Files:**
- Create: `src/lib/notifications/store.ts`, `src/app/api/notifications/route.ts`, `src/app/api/notifications/read/route.ts`, `src/app/api/notifications/[id]/route.ts`
- Test: `src/__tests__/api/notifications-inbox.test.ts`

**Interfaces:**
- Consumes: `Notice` (Task 1), `getAuthenticatedUserId` + `getAuthenticatedTenantId`.
- Produces (`store.ts`):
  `listNotices(tenantId, userId, o: { filter: 'all'|'unread'; type?: NoticeType; includeDismissed?: boolean; limit: number; before?: string }): Promise<Notice[]>` (newest `updated_at` first; dismissed hidden unless asked);
  `unreadCount(tenantId, userId): Promise<number>` (unread and not dismissed);
  `markRead(tenantId, userId, ids: string[] | 'all'): Promise<number>`;
  `setDismissed(tenantId, userId, id: string, dismissed: boolean): Promise<boolean>`;
  `touchSeen(tenantId, userId): Promise<void>` (sets `users.last_seen_at = now()`).
- Routes: `GET /api/notifications?filter&type&dismissed&limit(≤50, default 20)&before&visible=1` → `{ items: Notice[], unread: number, now: string }`; `visible=1` also calls `touchSeen`. `POST /api/notifications/read` body `{ ids: string[] } | { all: true }` → `{ updated }`. `PATCH /api/notifications/[id]` body `{ dismissed: boolean }` → `{ ok: true }`, 404 when not the caller's.

- [ ] **Step 1: Write route tests** (mock `@/lib/notifications/store` and the auth helpers): signed-out → 401 on all three; `GET` passes parsed options to `listNotices`, returns `unread`, calls `touchSeen` only when `visible=1`; `limit=500` is rejected with 400; `POST /read` with `{}` is 400, with `{ all: true }` calls `markRead(..., 'all')`; `PATCH` with a non-boolean `dismissed` is 400 and with an unknown id returns 404.
- [ ] **Step 2: Run** — expect FAIL. **Step 3: Implement** `store.ts` (every query scoped by `user_id` as well as RLS) and the three routes (zod bodies). **Step 4: Run** — expect PASS.
- [ ] **Step 5: Verify against the local database:** the routes need a session, so run `listNotices`'s and `unreadCount`'s SQL in `psql` against a row inserted for the test user and see it returned (the full path is exercised by the browser check in Task 4). **Commit** `Add notification inbox API`.

---

### Task 4: Toast actions, provider, bell and panel

**Files:**
- Create: `src/lib/notifications/poll.ts`, `src/components/notifications/NotificationsProvider.tsx`, `src/components/notifications/NotificationBell.tsx`, `src/components/notifications/NoticeRow.tsx`
- Modify: `src/components/layout/ToastProvider.tsx`, `src/components/layout/TopNav.tsx`, `src/app/(dashboard)/layout.tsx`
- Test: `src/__tests__/lib/notifications-poll.test.ts`

**Interfaces:**
- Consumes: `/api/notifications` (Task 3), `badgeText`, `Notice`.
- Produces: `ToastMessage` gains `actions?: { label: string; onClick: () => void }[]`; `addToast` still returns void. `poll.ts`: `newArrivals(items: Notice[], seenUpdatedAt: string | null): Notice[]` (items whose `updatedAt` is newer than the mark, newest first; `[]` when the mark is null — the first poll after page load only sets the mark); `arrivalToast(arrivals: Notice[]): { title: string; description?: string; link?: string }` (one arrival → its title and body; several → `"N new notifications"`). `NotificationsProvider` exposes via `useNotifications()`: `{ items, unread, refresh(): Promise<void>, markRead(ids|'all'), dismiss(id), undismiss(id) }` and polls every 30 s while `document.visibilityState === 'visible'`, immediately on `visibilitychange`→visible, passing `visible=1`.

- [ ] **Step 1: Write poll tests:** `newArrivals` returns `[]` for a null mark; returns only items newer than the mark, newest first; a regrouped item (same id, newer `updatedAt`) counts as an arrival; `arrivalToast` of one item uses its title/body/link, of three says `"3 new notifications"`.
- [ ] **Step 2: Run** — expect FAIL. **Step 3: Implement `poll.ts`.** **Step 4: Run** — expect PASS.
- [ ] **Step 5: Extend `ToastProvider`:** render action buttons (same `btn` styles already used in the app, ≥44 px hit area) under the description; clicking an action calls it and removes the toast; a toast with actions defaults to `duration` 15000.
- [ ] **Step 6: Build the provider, bell and panel** per the spec's "Top bar bell": icon with `badgeText` badge, `aria-label="Notifications, N unread"`, panel of the 8 newest (`NoticeRow`: icon by type, title, one-line body, time ago, unread dot; click marks read and navigates to `link`), footer "Mark all read" and "See all" (`/notifications`), closes on outside click and Escape, full-width on phones. Mount `NotificationsProvider` inside `ToastProvider` in the dashboard layout, and `<NotificationBell />` before `<ThemeToggle />` in `TopNav`. On arrivals, call `toast.info(title, description)`; clicking the toast body is not required.
- [ ] **Step 7: Browser check** (Playwright script in the scratchpad, local app on port 3100 with `/var/tmp/gc3.env`): insert two notices by `psql` for the test user; page shows badge `2`; open panel shows both; "Mark all read" clears the badge; insert a third notice, wait ≤35 s, a toast appears and the badge shows `1`; phone viewport 390 px has no horizontal scroll. Run lint, `tsc --noEmit`. **Commit** `Add notification bell, panel and toast actions`.

---

### Task 5: Notifications page and navigation

**Files:**
- Create: `src/app/(dashboard)/notifications/page.tsx`, `src/app/(dashboard)/notifications/NoticeList.tsx`
- Modify: `src/components/layout/nav.ts`, `src/components/layout/CommandPalette.tsx`

**Interfaces:**
- Consumes: `useNotifications`, `/api/notifications`, `PATCH /api/notifications/[id]`, `NoticeRow`.
- Produces: `routeTitle('/notifications') === 'Notifications'`; a palette entry "Notifications" → `/notifications`.

- [ ] **Step 1: Add a title test** to the existing nav/route-title tests if present, else assert `routeTitle('/notifications')` in a new `notifications-nav.test.ts`. Run — expect FAIL; implement the `nav.ts` change; run — PASS.
- [ ] **Step 2: Build the page** (server component shell + client `NoticeList`): tabs All/Unread, a type filter (Orders, Messages, eBay sync, Needs attention, Prices, GhostCart), source label, link button, "Dismiss" with an undo toast (`undismiss`), "Show dismissed", empty state "You're all caught up.", "Load more" using `before`. Text is rendered as plain text only.
- [ ] **Step 3: Add the palette entry** following the existing page entries in `CommandPalette.tsx`.
- [ ] **Step 4: Browser check:** filters change the list; dismiss then Undo restores the row; "Show dismissed" lists it; palette finds "Notifications"; a notice whose title is `<img src=x onerror=alert(1)>` renders as visible text. Lint + tsc. **Commit** `Add notifications page`.

---

### Task 6: Preferences, prompt state and Settings UI

**Files:**
- Create: `src/lib/notifications/prefs.ts`, `src/app/api/notifications/prefs/route.ts`, `src/app/(dashboard)/settings/NotificationSettings.tsx`
- Modify: `src/app/(dashboard)/settings/page.tsx`, `src/components/notifications/NotificationsProvider.tsx`
- Test: `src/__tests__/lib/notifications-prefs.test.ts`, `src/__tests__/api/notifications-prefs.test.ts`

**Interfaces:**
- Consumes: Task 1 types; `pushConfigured()`, `emailConfigured()`, `whatsappConfigured()` (Tasks 9–11; until they exist the route imports them from stub-free modules created in those tasks — see Step 3).
- Produces: 
  ```ts
  export interface Prefs { channels: ChannelMatrix; emailEnabled: boolean; whatsappEnabled: boolean; whatsappNumber: string|null; whatsappOptedInAt: string|null; promptState: PromptState; promptSnoozedUntil: string|null; promptDeclines: number }
  export async function getPrefs(tenantId, userId): Promise<Prefs>   // defaults when no row
  export async function savePrefs(tenantId, userId, patch: Partial<Prefs>): Promise<Prefs>
  export function nextPromptState(cur: { state: PromptState; declines: number }, action: 'notnow'|'accepted', now: Date): { state: PromptState; snoozedUntil: string|null; declines: number }
  export function shouldShowPrompt(p: Pick<Prefs,'promptState'|'promptSnoozedUntil'>, now: Date, shownThisSession: boolean, browserPermission: NotificationPermission|'unsupported'): boolean
  ```
  `GET /api/notifications/prefs` → `{ prefs, available: { browser: boolean; email: boolean; whatsapp: boolean } }`; `PUT` body is a zod-validated partial of `Prefs` (WhatsApp number must be E.164 `^\+[1-9]\d{6,14}$`; `whatsappOptedInAt` is set by the server when `whatsappEnabled` turns on with an opt-in flag `whatsappConsent: true`, never by the client).

- [ ] **Step 1: Write prefs tests:** first "Not now" → `snoozed`, `snoozedUntil` = now + 7 days, `declines 1`; second → `declined`; `accepted` → `done`; `shouldShowPrompt` is false for `done`/`declined`, false while `snoozedUntil` is in the future, true after it, false when `shownThisSession`, false when permission is `'denied'` or `'unsupported'`; route tests: bad E.164 → 400, enabling WhatsApp without `whatsappConsent` → 400, signed-out → 401, `available.whatsapp` mirrors config.
- [ ] **Step 2: Run** — expect FAIL. **Step 3: Implement** `prefs.ts` and the route. The three `*Configured()` functions are created in their own tasks; until then, create `channels/{push,email,whatsapp}.ts` containing only the `*Configured` function (env check) so imports resolve — later tasks extend those files.
- [ ] **Step 4: Run** — expect PASS.
- [ ] **Step 5: Build the settings section** per the spec: channel cards (Browser: on/off for this device via `enableBrowserAlerts()`/`disableBrowserAlerts()` from Task 9 — wire the buttons in Task 9; Email on/off; WhatsApp number + consent checkbox "I agree to receive GhostCart alerts on WhatsApp. Messages may be charged to this workspace."), a type × channel matrix honoring `canDisableInApp`, "Send a test" buttons (wired in Tasks 9–12), an iPhone note ("Browser alerts on iPhone need GhostCart added to your Home Screen"), a "blocked in this browser" note when permission is `denied`. Channels not in `available` are hidden. Add it to `settings/page.tsx` below the listing defaults.
- [ ] **Step 6: Wire the prompt toast** in `NotificationsProvider`: on the first non-empty arrival (not the initial poll) where `shouldShowPrompt(...)` is true, show a toast with actions "Browser alerts" (disabled/omitted when push unavailable), "Email me when I'm away" (omitted when email unavailable), "Not now". Actions call `PUT /api/notifications/prefs` with `nextPromptState`; "Browser alerts" calls `enableBrowserAlerts()` (Task 9) from the click handler. Track `shownThisSession` in `sessionStorage` inside try/catch.
- [ ] **Step 7: Browser check:** with email available (stubbed env) the prompt appears once after an arrival, "Not now" hides it, a reload does not re-show it, settings matrix toggles persist across reload, and `in-app` checkboxes for eBay sync and GhostCart are disabled. Lint + tsc. **Commit** `Add notification preferences and settings`.

---

### Task 7: Welcome message and alert mirroring

**Files:**
- Modify: `src/app/api/account/register/route.ts`, `src/lib/alerts/index.ts`
- Test: `src/__tests__/lib/notifications-system-sources.test.ts`

**Interfaces:**
- Consumes: `createNotice`; `auth_register` returns `{ user_id, tenant_id }` rows.
- Produces: after a successful registration a `system` notice "Welcome to GhostCart" with body "Import your first product to see it here." and link `/import`, `userId` = the new user, `source: 'ghostcart'`; `notify()` in `alerts/index.ts`, after persisting an alert that has a `tenantId`, calls `createNotice({ tenantId, type: 'system', severity: alert.severity === 'info' ? 'info' : 'important', source: 'ghostcart', title: alert.message, link: '/notifications', groupKey: `alert:${alertType}` })`.

- [ ] **Step 1: Write tests:** with `createNotice` mocked: registration success calls it once with the returned `user_id`/`tenant_id`; registration still returns 201 when `createNotice` rejects; `notify()` with a `tenantId` mirrors (`critical`→`important`, `info`→`info`), without a `tenantId` does not, and a rejecting `createNotice` does not change the returned alert id.
- [ ] **Step 2: Run** — expect FAIL. **Step 3: Implement** both hooks, wrapping each call so failure is only logged. **Step 4: Run** — expect PASS. Run the existing alerts and register tests too (`npx vitest run src/__tests__ -t "alert|register"`) — expect PASS. **Commit** `Send welcome notice and mirror alerts to the inbox`.

---

### Task 8: eBay order and sync notices

**Files:**
- Create: `src/lib/notifications/sources/ebay.ts`
- Modify: `src/lib/ebay/sync-orders.ts`, `src/lib/ebay/sync-account.ts`
- Test: `src/__tests__/lib/notifications-ebay-sources.test.ts`; update `ebay-sync-orders.test.ts`, `ebay-sync-account.test.ts`

**Interfaces:**
- Consumes: `createNotice`, `EbaySyncError`.
- Produces: `OrderSyncSummary` gains `newOrders: number` and `firstRun: boolean` (`firstRun` = no `polling_state` row existed; `newOrders` = rows inserted this run, counted with `RETURNING (xmax = 0) AS inserted` on the order upsert). `sources/ebay.ts`: `postOrderNotices(tenantId, s: { newOrders: number; firstRun: boolean }): Promise<void>` (nothing when `firstRun` or `newOrders === 0`; else `type 'order'`, `groupKey 'ebay-orders'`, link `/selling?status=sales`, title for count `n`: `"New eBay order"` for 1 else `` `${n} new eBay orders` `` via `groupTitle`, with the count of this batch added to the group); `postReconnectNotice(tenantId, message: string): Promise<void>` (`type 'sync'`, `severity 'important'`, `groupKey 'ebay-reconnect'`, link `/selling`, title "Reconnect eBay"); `postSyncFailureNotice(tenantId, message)` (`type 'sync'`, `groupKey 'ebay-sync-failed'`, title "eBay sync failed").
  `syncEbayAccount` calls `postOrderNotices` after orders succeed, `postReconnectNotice` when listings throw `EbaySyncError` of kind `needs_reconnect` (then rethrows), and `postSyncFailureNotice` for kind `ebay_error` (then rethrows). It never calls them for `not_connected`.

- [ ] **Step 1: Write tests** (mock `createNotice`): `firstRun: true, newOrders: 90` posts nothing; `firstRun: false, newOrders: 3` posts one grouped notice for 3; zero posts nothing; a rejecting `createNotice` does not throw; `syncEbayAccount` posts the reconnect notice and rethrows the same error for `needs_reconnect`, posts nothing for `not_connected`; the order-sync test asserts `newOrders` counts only inserted rows and `firstRun` is true only without a polling row (extend the existing fake: rows returned with `inserted` true/false).
- [ ] **Step 2: Run** — expect FAIL. **Step 3: Implement.** Keep `createNotice` calls outside the order-sync transaction. **Step 4: Run** the three test files plus `ebay-sync-route.test.ts` — expect PASS.
- [ ] **Step 5: Browser check** with the fake eBay: first "Sync now" produces no order notice; add a new order to the fake, sync again — exactly one "New eBay order" notice appears and links to Sales & profit; revoke the token to force reconnect — a "Reconnect eBay" notice appears. **Commit** `Post eBay order and sync notices`.

---

### Task 9: Browser alerts (Web Push)

**Files:**
- Create: `public/sw.js`, `scripts/gen-vapid.mjs`, `src/app/api/notifications/push/route.ts`, `src/app/api/notifications/test/route.ts`
- Modify: `src/lib/notifications/channels/push.ts`, `src/lib/notifications/create.ts`, `src/middleware.ts`, `package.json`, `NotificationSettings.tsx`, `NotificationsProvider.tsx`
- Test: `src/__tests__/lib/notifications-push.test.ts`

**Interfaces:**
- Consumes: `isActive`, `channelOn`, `PUSH_REGROUP_MS`, `CreatedNotice`.
- Produces (`push.ts`): `pushConfigured(): boolean`; `buildPushPayload(n: { title: string; source: NoticeSource; link: string|null }): string` (JSON `{ title: ≤80 chars, body: source label, url }` — never the notice body); `sendBrowserAlerts(rows: CreatedNotice[]): Promise<void>` (the default `afterCreate`; for each row: skip if the user is active, if `channelOn(...,'browser')` is false, if `isRegroup` and `pushedAt` within 15 min; send to each of the user's subscriptions with `web-push`; delete a subscription on HTTP 404/410; bump `failure_count` otherwise; set `pushed_at`); client helpers in `src/lib/notifications/push-client.ts`: `enableBrowserAlerts(): Promise<'ok'|'denied'|'unsupported'|'unconfigured'>`, `disableBrowserAlerts(): Promise<void>`. Routes: `POST /api/notifications/push` `{ endpoint, keys: { p256dh, auth } }` stores a subscription; `DELETE` with `{ endpoint }` removes it; `POST /api/notifications/test` `{ channel: 'browser'|'email'|'whatsapp' }` sends a test through that channel to the caller (email and WhatsApp wired in Tasks 10, 12) and replies `{ sent: boolean }`.

- [ ] **Step 1:** `npm install web-push` and `npm install -D @types/web-push`. `scripts/gen-vapid.mjs` prints a `WEB_PUSH_PUBLIC_KEY`/`WEB_PUSH_PRIVATE_KEY` pair using `web-push`'s `generateVAPIDKeys()`.
- [ ] **Step 2: Write tests** with `web-push` mocked: payload has title ≤ 80 chars, no notice body, and a 300-character title is cut with an ellipsis; an active user gets no push; a user with browser off for the type gets none; a regroup 5 minutes after `pushedAt` is skipped, 20 minutes after is sent; a 410 deletes the subscription; a 500 increments `failure_count` and keeps it; `pushConfigured()` is false when any VAPID var is missing and `sendBrowserAlerts` then does nothing and does not throw.
- [ ] **Step 3: Run** — expect FAIL. **Step 4: Implement** `push.ts` and make `createNotice`'s default `afterCreate` be `sendBrowserAlerts`. **Step 5: Run** — expect PASS.
- [ ] **Step 6: Service worker** `public/sw.js`: `push` event shows a notification from the payload (title, body, `data.url`, tag = url so repeats replace each other); `notificationclick` focuses an open GhostCart window and navigates it to `data.url`, else opens it. No caching. Add `/sw.js` to `PUBLIC_PATHS` in `middleware.ts`. `push-client.ts` registers `/sw.js`, requests permission **inside the click handler**, subscribes with the public key from `GET /api/notifications/prefs` (`available.browser`, plus a `vapidPublicKey` field added to that response only when push is configured), and posts to the push route.
- [ ] **Step 7: Wire** the settings Browser card and the prompt toast's "Browser alerts" button to `enableBrowserAlerts`, showing the "blocked" note on `'denied'`; wire the browser "Send a test" button.
- [ ] **Step 8: Browser check** with Playwright (`permissions: ['notifications']`, VAPID keys from the script): enabling subscribes and a row appears in `push_subscriptions`; disabling removes it; with permission denied the settings card shows the blocked note and the prompt omits the button. Delivery to a real push service cannot be verified from this environment, so say so in the commit message. Lint + tsc. **Commit** `Add browser alerts with Web Push`.

---

### Task 10: Idle email digest

**Files:**
- Create: `src/lib/notifications/deliver.ts`
- Modify: `src/lib/notifications/channels/email.ts`, `package.json`
- Test: `src/__tests__/lib/notifications-email.test.ts`, `src/__tests__/lib/notifications-deliver.test.ts`

**Interfaces:**
- Consumes: `digestDue`, `isActive`, `channelOn`, `getPrefs`, `Notice`.
- Produces (`email.ts`): `emailConfigured(): boolean`; `buildDigest(items: { title: string; link: string|null }[], baseUrl: string): { subject: string; text: string; html: string }` (subject `"N thing(s) waiting in GhostCart"` — singular for 1; at most 10 titles then `"and K more"`; each link is `baseUrl` + path; a footer link to `/settings`; HTML-escaped; titles truncated to 120 chars; no notice bodies); `sendEmail(to: string, msg: { subject; text; html }): Promise<boolean>` using `nodemailer` with the SMTP env vars (`secure` when port 465).
- Produces (`deliver.ts`): `runDelivery(tenantId: string, now?: Date, deps?: { sendEmail?: (to: string, msg: { subject: string; text: string; html: string }) => Promise<boolean>; sendWhatsApp?: (to: string, count: number, firstTitle: string, url: string) => Promise<boolean> }): Promise<{ emails: number; whatsapp: number; nudges: number; purged: number }>`. Email part: for each user with `email_enabled`, claim candidates with a single statement — `UPDATE notifications SET emailed_at = $now WHERE id IN (…unread, undismissed, emailed_at IS NULL, updated_at < now-10min, type allowed for email…) RETURNING id, title, link` — only after `digestDue` passes for that user and the user's `last_digest_at` update (`UPDATE notification_prefs SET last_digest_at = $now WHERE user_id = $1 AND (last_digest_at IS NULL OR last_digest_at < $now - interval '60 minutes') RETURNING 1`) succeeds, so a racing second run claims nothing. If sending fails, set the claimed rows' `emailed_at` back to NULL and `last_digest_at` back to its old value.

- [ ] **Step 1:** `npm install nodemailer` and `npm install -D @types/nodemailer`.
- [ ] **Step 2: Write email tests:** `buildDigest` for 1, 3 and 14 items (subject text, `"and 4 more"`), a title `<script>alert(1)</script>` is escaped in `html` and untouched in `text`, a 300-char title is cut, links are absolute, no body text appears; `emailConfigured()` false without `SMTP_HOST`/`EMAIL_FROM`.
- [ ] **Step 3: Write deliver tests** (fake `withTenant` client plus injected `sendEmail`): one idle user with two old unread notices gets exactly one email listing both; a user active 1 minute ago gets none; a user emailed 30 minutes ago gets none; a notice younger than 10 minutes is left; `email_enabled = false` sends nothing; running `runDelivery` twice concurrently against the same fake rows (the fake honors the claim `UPDATE`) sends one email total; a failing `sendEmail` leaves the rows unclaimed so the next run retries; with SMTP unconfigured nothing is attempted and nothing throws.
- [ ] **Step 4: Run** — expect FAIL. **Step 5: Implement** both files. **Step 6: Run** — expect PASS.
- [ ] **Step 7: Wire** the Email card's "Send a test" through `/api/notifications/test` (`channel: 'email'` sends `buildDigest` of one sample item to the user's account email). **Step 8: Verify with a local SMTP sink** (a throwaway `net` server in the scratchpad that logs the DATA it receives): set the SMTP vars to it, backdate two notices with `psql`, call `runDelivery` through the Task 11 route once it exists — or via a one-off `npx tsx` call now — and see one message with both titles. **Commit** `Add idle email digest`.

---

### Task 11: Delivery entry points, retention and the Connect-eBay nudge

**Files:**
- Create: `src/app/api/notifications/deliver/route.ts`
- Modify: `src/lib/notifications/deliver.ts`, `src/worker/index.ts`, `src/middleware.ts`, `.env.example`
- Test: `src/__tests__/api/notifications-deliver.test.ts`; extend `notifications-deliver.test.ts`

**Interfaces:**
- Consumes: `runDelivery`, `notification_tenants_due()` (Task 1).
- Produces: `runAllDeliveries(now?: Date): Promise<{ tenants: number; emails: number; whatsapp: number; nudges: number; purged: number }>` (calls `SELECT tenant_id FROM notification_tenants_due()` on the shared pool, then `runDelivery` per tenant, isolating failures per tenant); `POST /api/notifications/deliver` requires `Authorization: Bearer ${CRON_SECRET}` compared with `timingSafeEqual`; returns 503 when `CRON_SECRET` is unset, 401 on a wrong or missing token, else 200 with the summary; `/api/notifications/deliver` added to `PUBLIC_PATHS`. The worker runs `runAllDeliveries()` every 60 s (same pattern as `SCHEDULER_INTERVAL_MS`). `runDelivery` additionally: deletes read notices older than 90 days (`purged`); posts the nudge once — `type 'system'`, title "Connect your eBay account", link `/selling`, `groupKey 'nudge-connect-ebay'` — to tenants older than 1 day with no eBay connection and no existing nudge.

- [ ] **Step 1: Write route tests:** no `CRON_SECRET` → 503; no header → 401; wrong token → 401; right token → 200 and `runAllDeliveries` called once. **Step 2: Write deliver tests:** a read notice 91 days old is deleted, one 89 days old is not, an unread 200-day-old one is kept; the nudge is posted once for a 2-day-old tenant without eBay, not for a 12-hour-old tenant, not for a connected tenant, not again on a second run; one tenant throwing does not stop the next.
- [ ] **Step 3: Run** — expect FAIL. **Step 4: Implement.** **Step 5: Run** — expect PASS.
- [ ] **Step 6: Document** all new env vars in `.env.example` with one-line comments (leave values empty) and note the cron setup (call the route every 5 minutes with the bearer token) in `README.md`'s ops section.
- [ ] **Step 7: Verify locally:** `curl -X POST -H "Authorization: Bearer test" localhost:3100/api/notifications/deliver` with `CRON_SECRET=test` returns the summary JSON and with no secret set returns 503. **Commit** `Add notification delivery job, retention and nudge`.

---

### Task 12: WhatsApp alerts

**Files:**
- Modify: `src/lib/notifications/channels/whatsapp.ts`, `src/lib/notifications/deliver.ts`, `NotificationSettings.tsx`, `src/app/api/notifications/test/route.ts`
- Test: `src/__tests__/lib/notifications-whatsapp.test.ts`

**Interfaces:**
- Consumes: `getPrefs` (WhatsApp number and consent), `channelOn`, `digestDue`.
- Produces: `whatsappConfigured(): boolean` (needs `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE`); `buildTemplatePayload(to: string, count: number, firstTitle: string, url: string): object` — Cloud API body `{ messaging_product: 'whatsapp', to: <digits only>, type: 'template', template: { name, language: { code: WHATSAPP_TEMPLATE_LANG ?? 'en_US' }, components: [{ type: 'body', parameters: [count, firstTitle (≤60 chars), url] as text params }] } }` for the template "{{1}} new in GhostCart: {{2}}. Open: {{3}}"; `sendWhatsApp(to, count, firstTitle, url): Promise<boolean>` POSTing to `${WHATSAPP_API_URL ?? 'https://graph.facebook.com/v20.0'}/${PHONE_NUMBER_ID}/messages` with a Bearer token, one retry on a network error or 5xx, no retry on 4xx. `runDelivery` sends one WhatsApp message per eligible user using the same claim pattern as email (`whatsapp_at` on rows, `last_whatsapp_at` on prefs, 60-minute gap), only when `whatsapp_enabled` and `whatsapp_opted_in_at` are set, the user is idle, and the type is WhatsApp-eligible.

- [ ] **Step 1: Write tests** with `fetch` mocked: payload shape and digits-only `to`; a 400-char title is cut to 60; unconfigured → no fetch; opted-out or not-enabled users get nothing; a 5xx retries once then returns false; a 4xx does not retry; a second `runDelivery` within an hour sends nothing; message text never appears in the payload.
- [ ] **Step 2: Run** — expect FAIL. **Step 3: Implement** and wire the test button. **Step 4: Run** — expect PASS.
- [ ] **Step 5: Verify** against a throwaway local HTTP server standing in for the Cloud API (set `WHATSAPP_API_URL`): the settings "Send a test" results in one POST with the template body. Record in the commit that real Meta delivery is unverified. **Commit** `Add WhatsApp alerts`.

---

### Task 13: eBay buyer messages

**Files:**
- Create: `src/lib/adapters/ebay/messages.ts`, `src/lib/ebay/sync-messages.ts`, `src/__tests__/fixtures/ebay/get-my-messages.xml`
- Modify: `src/lib/ebay/sync-account.ts`, `src/lib/notifications/sources/ebay.ts`
- Test: `src/__tests__/adapters/ebay-messages.test.ts`, `src/__tests__/lib/ebay-sync-messages.test.ts`

**Interfaces:**
- Consumes: `tradingUrl`, `TRADING_COMPATIBILITY_LEVEL`, `EbayTradingError`, `getEbayAccess` (the helper from `connection.ts` used by `sync-listings.ts` — read it first and reuse it exactly), `createNotice`.
- Produces: `buildGetMyMessagesRequest(sinceIso: string): string` (XML with `DetailLevel ReturnHeaders`, `FolderID 0`, `StartTime`); `parseGetMyMessages(xml: string): { messageId: string; itemId: string|null; receivedAt: string; read: boolean }[]` (drops sender and subject entirely); `syncEbayMessages(tenantId, deps?): Promise<{ newMessages: number; firstRun: boolean }>` — reads headers since the last poll (`polling_state` resource `'messages'`, 1 h overlap; first run looks back 7 days), inserts unseen ids into `ebay_messages_seen`, and returns how many of the unseen unread ones are new; `postMessageNotices(tenantId, { newMessages, firstRun })` in `sources/ebay.ts` (`type 'message'`, `source 'ebay'`, `groupKey 'ebay-messages'`, title "New eBay buyer message" / `` `${n} new eBay buyer messages` ``, body "Open your eBay inbox to read and reply.", link `EBAY_INBOX_URL`, a constant defined next to it — **confirm the current eBay inbox URL by hand when verifying**). `syncEbayAccount` calls it after orders and, like orders, turns failures into a warning only. First run marks headers seen and posts nothing.

- [ ] **Step 1: Write the fixture and tests.** The XML fixture is **hand-written from eBay's `GetMyMessages` documentation, not recorded** — note that in a comment and in the plan's status line in `Docs/EBAY_ACCOUNT_SYNC_PLAN.md`. Tests: parser returns two headers and no sender/subject text; an `Ack=Failure` response throws `EbayTradingError` like the listings parser; the first run posts nothing but records ids; a second run with one new unread id yields `newMessages: 1`; an already-read message never notifies; the same id seen twice notifies once.
- [ ] **Step 2: Run** — expect FAIL. **Step 3: Implement**, mirroring the structure of `fetchSellingPage` for the HTTP call. **Step 4: Run** — expect PASS plus `ebay-sync-account.test.ts` (extend: a message-sync failure becomes a warning and keeps the rest).
- [ ] **Step 5: Real-sandbox attempt:** if a fresh sandbox user token is available through the proxy, call `GetMyMessages` once with curl and compare the response shape to the fixture; otherwise say plainly in the commit message and `Docs/EBAY_ACCOUNT_SYNC_PLAN.md` that messages are not verified against real eBay. **Commit** `Bring eBay buyer messages into the inbox`.

---

### Task 14: AliExpress price and stock notices

**Files:**
- Create: `src/lib/notifications/sources/aliexpress.ts`
- Modify: `src/worker/index.ts`
- Test: `src/__tests__/lib/notifications-aliexpress.test.ts`

**Interfaces:**
- Consumes: `createNotice`; the `product.refresh` worker's `oldPrice`, `product.supplierPriceCents`, `oldStock`, `product.availability`.
- Produces: `priceChangeNotice(i: { title: string; oldCents: number|null; newCents: number|null; oldStock: number|null; inStock: boolean }): { title: string; body: string } | null` — returns `null` unless the price moved ≥ 5 % (and both values are positive) or stock went from positive to out of stock; titles: `"Supplier price up 12%: <product>"` / `"…down…"` / `"Out of stock at supplier: <product>"`; `postSupplierChangeNotice(tenantId, productId, i): Promise<void>` posts `type 'price'`, `source 'aliexpress'`, link `/products/<productId>` (check the existing product route and use it), `groupKey `price:${productId}``, **only when** the product has at least one `listing_drafts` row for marketplace `ebay`. The worker calls it after a successful refresh and ignores failures.

- [ ] **Step 1: Write tests:** +4.9 % → null, +5 % → "up 5%", −12.4 % → "down 12%", price null/0 → null, stock 5 → out of stock gives the stock notice, out of stock → still out gives null; `postSupplierChangeNotice` posts nothing for a product with no eBay draft, posts one with; a rejecting `createNotice` does not throw.
- [ ] **Step 2: Run** — expect FAIL. **Step 3: Implement** and hook into the refresh worker after `persistImport` succeeds. **Step 4: Run** — expect PASS plus the existing `src/__tests__/worker` suite. **Commit** `Notify on supplier price and stock changes`.

---

### Task 15: Documentation, full verification and push

**Files:**
- Modify: `CHANGELOG.md`, `README.md`, `Docs/EBAY_ACCOUNT_SYNC_PLAN.md` (messages status line only)

- [ ] **Step 1:** Add a `CHANGELOG.md` entry: the inbox, bell, page, settings, each outside channel and what was and was not verified (real push service, real SMTP provider, real WhatsApp/Meta, real eBay messages: not verified from this environment unless Steps above achieved it).
- [ ] **Step 2: Full checks:** `npm run lint` (0 warnings), `npx tsc --noEmit`, `npx vitest run` without DB env (expect all new tests pass; the only failures allowed are the pre-existing DB-integration suites noted in earlier verification), then `npx next build` with `/var/tmp/gc3.env` loaded.
- [ ] **Step 3: End-to-end browser pass** (Playwright, fake eBay on 3199, local SMTP sink): register a new user (welcome notice appears), arrivals toast + prompt, enable email, backdate a notice 11 minutes and make the user idle, call the deliver route, see exactly one email in the sink; call it again, no second email; phone viewport 390 px has no horizontal scroll on `/notifications`, `/settings` and the bell panel; light and dark themes both legible.
- [ ] **Step 4: Commit and push** `git push -u origin claude/island-ui-pages` (retry up to 4 times with backoff). Do not open a PR.
