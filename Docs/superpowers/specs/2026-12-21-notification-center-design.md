# Notification center: design

Date: 2026-12-21. Status: **built**, on `master` since 2026-12-25.
First of seven pieces agreed on 2026-12-21. The others follow in this order: eBay scheduled syncs and "Needs attention" rules, eBay views and click-through, price history with competitor prices, where orders go, trending items and suggestions, supplier chat (WhatsApp and AliExpress link-out).

## 1. Why

Sellers work across eBay, AliExpress, WhatsApp and GhostCart itself. Important things (a new order, a buyer question, eBay asking to reconnect, a supplier price jump) are scattered across those apps and get missed. GhostCart should be the one place where they all land, so the seller can keep working in GhostCart without checking every app, and still hear about urgent things when they're away from it. GhostCart's own messages (welcome, sync problems) go to the same place.

## 2. Goals

1. An inbox inside GhostCart: a bell with an unread count in the top bar, a quick panel, and a full Notifications page.
2. Notices from other platforms come into that inbox (eBay in this piece; supplier chat later feeds it too).
3. GhostCart's own system messages, starting with a welcome message on sign-up.
4. A new notice shows a toast while GhostCart is open.
5. Outside GhostCart:
   - **Browser notifications**, sent straight away, but only when the seller isn't actively using GhostCart.
   - **Email when idle**: a digest of what's still unread.
   - **WhatsApp to the seller**, when the workspace has WhatsApp Business set up and the seller has opted in.
6. The seller is asked about outside delivery through toast buttons, right after a notice arrives, and can change it any time in Settings.

## 3. Non-goals (this piece)

- Supplier chat itself (piece 7). This piece only makes sure a supplier message *can* be a notice.
- Phone apps. Browser notifications cover phones when GhostCart is added to the home screen.
- SMS, Telegram and Messenger delivery.
- Quiet hours and per-day schedules. These can come later.
- eBay Platform Notifications (push from eBay). This piece reads eBay on each sync.

## 4. Anti-goals (would make it a failure even if it works)

- **Noise.** Ten emails for ten orders, or a browser alert *and* a toast for the same thing while the seller is looking at the app.
- **Surprise cost.** WhatsApp messages cost money per message, so they are never on by default and never sent for low-value notices.
- **Leaking private data.** Buyer names or addresses must not appear in notices, emails or WhatsApp messages. Supplier and buyer message text is shown in the app only, never in emails or on lock screens.
- **Nagging.** The "get these outside GhostCart?" toast must not appear again and again.

## 5. Approaches considered

| Decision | Chosen | Alternative | Why |
|---|---|---|---|
| Live arrival in the app | Check every 30 s, and on returning to the tab | Always-open live connection (server-sent events) | Works on any free host; long connections are cut or billed there. 30 s is fine for this kind of notice. |
| Browser notifications | Standard Web Push with the app's own keys (VAPID) and a service worker | A push vendor (OneSignal, Firebase) | Free, no outside account, no vendor code in the app. |
| Email | SMTP, any provider | A single email API vendor (Resend) | Lets the owner use Gmail (app password), Brevo's free tier or their own domain. |
| Background delivery | The existing worker every minute when it runs; otherwise a secret-protected URL pinged by a free scheduler | Worker only | The zero-cost deploy can run without the worker. |
| Who a notice belongs to | One row per user (fanned out to every user in the workspace when the notice is for the whole workspace) | One row per workspace plus a per-user "read" table | Workspaces are small; per-user rows make unread counts, email and push rules simple. |

The owner left the how to the builder; these are the builder's calls.

## 6. What the seller sees

### Top bar bell
- Bell icon next to the theme toggle, with an unread badge (1–9, then "9+").
- Click opens a panel: the 8 newest notices, each with an icon by type, title, one line of detail, time ago, and an unread dot. Clicking one marks it read and opens its link. Footer: "Mark all read" and "See all".
- On phones the bell sits in the top bar too; the panel is full width.

### Notifications page (`/notifications`)
- Tabs: **All**, **Unread**. A type filter: Orders, Messages, eBay sync, Needs attention, Prices, GhostCart.
- Each row: icon, title, detail, time, the source ("eBay", "AliExpress", "GhostCart"), a link button, and "Dismiss". "Show dismissed" brings dismissed ones back.
- Empty state: "You're all caught up."
- Added to the command palette ("Notifications").

### Toasts
- Each check that finds new notices shows one toast: the newest notice's title, or "3 new notifications" when there are several. The toast links to it. "New" means newer than what this tab has already seen: the first check after a page load only sets the starting point and never toasts old notices.
- **The delivery prompt**: the first time a new notice arrives and the seller hasn't chosen yet, the toast carries buttons:
  - "Browser alerts" (asks the browser for permission, which needs this click),
  - "Email me when I'm away",
  - "Not now".
  "Not now" (or closing it) hides the prompt for 7 days; after the second "Not now" it stops appearing. The prompt never shows twice in one session.

### Settings → Notifications
- **Channels**:
  - Browser alerts: on/off *for this device*, with "Send a test". Shows a note if the browser has blocked notifications.
  - Email: on/off; the address is the account email.
  - WhatsApp: only shown when the workspace has WhatsApp Business set up. Phone number, an opt-in checkbox ("I agree to receive GhostCart alerts on WhatsApp. Messages may be charged to this workspace."), "Send a test". Off by default.
- **What to send where**: a table with one row per type and a column per channel (In app, Browser, Email, WhatsApp). In app is always on and can't be turned off for "GhostCart" and "eBay sync" (they carry account problems).

Defaults:

| Type | In app | Browser | Email (idle) | WhatsApp |
|---|---|---|---|---|
| Orders | on | on | on | off |
| Messages (buyers, suppliers) | on | on | on | on* |
| eBay sync problems | on | on | on | on* |
| Needs attention | on | off | on | off |
| Prices and stock | on | off | on | off |
| GhostCart (system) | on | off | off | off |

\* only once the seller has turned WhatsApp on and opted in.

## 7. Delivery rules

- **Active** means GhostCart was open and visible in the last 2 minutes. The 30-second check updates the user's `last_seen_at`, but only while the tab is visible.
- **Browser alerts**: sent when the notice is created, if the type is on for browser, the user has a subscription, and the user is **not active**. While active, the toast covers it. A browser alert shows the title and the source only, never message text.
- **Email when idle**: every run of the delivery job finds, per user, notices that are unread, not yet emailed, more than 10 minutes old, and of a type on for email. If there are any, the user hasn't been active for 10 minutes, and no digest went out in the last 60 minutes, it sends **one** email:
  - subject "3 things waiting in GhostCart",
  - up to 10 titles with links ("and 4 more"),
  - a link to Settings to change this.
  Those notices are marked emailed, so they're never emailed twice. Message text is not included.
- **WhatsApp**: same idle rule as email, but only for types on for WhatsApp, at most one message per 60 minutes per user, using one Meta-approved utility template: "{{1}} new in GhostCart: {{2}}. Open: {{3}}". A failed send is logged and not retried more than once.
- **Grouping**: a new notice with the same `group_key` as an unread notice from the last 24 hours updates that one instead of adding a row: the count goes up, the title is rewritten ("3 new eBay orders"), and it moves to the top. A grouped notice is not pushed again within 15 minutes of its last push.
- **Retention**: read notices are deleted after 90 days; unread ones are kept.

## 8. Data

New migration `0027_notifications.sql`, all tables tenant-scoped with RLS like the rest:

- `notifications`: id, tenant_id, user_id, type (`order`, `message`, `sync`, `attention`, `price`, `system`), severity (`info`, `important`), source (`ebay`, `aliexpress`, `whatsapp`, `ghostcart`), title, body, link, group_key, group_count, created_at, updated_at, read_at, dismissed_at, emailed_at, whatsapp_at, pushed_at.
- `notification_prefs`: user_id, tenant_id, per-type channel settings (JSONB), email_enabled, whatsapp_enabled, whatsapp_number, whatsapp_opted_in_at, prompt_state (`unasked`, `snoozed`, `declined`, `done`), prompt_snoozed_until, last_digest_at, last_whatsapp_at.
- `push_subscriptions`: id, tenant_id, user_id, endpoint (unique), p256dh, auth, user_agent, created_at, last_success_at, failure_count. A subscription that the push service reports as gone (HTTP 404/410) is deleted.
- `users.last_seen_at` (new column).
- `ebay_messages_seen`: tenant_id, message_id, so an eBay message is announced once.

## 9. Where notices come from (this piece)

1. **GhostCart system**: a welcome notice on sign-up, with a link to Import. A "Connect eBay" nudge, sent once by the delivery job to workspaces more than 1 day old with no eBay connection (its `group_key` marks it as sent).
2. **eBay sync** (from the existing Sync now and, later, the scheduled sync):
   - new orders since the last sync, grouped ("3 new eBay orders", link to Sales & profit);
   - sync failure and "reconnect eBay" (important);
   - **buyer messages**, read from eBay's `GetMyMessages` (Trading API, same login): "New message from an eBay buyer about <item>", link to the message on eBay. The text itself stays in the app.
3. **AliExpress product refresh** (existing scheduled refresh): price change of 5% or more, or out of stock, on a product that has an eBay listing or draft. Grouped per product.
4. **Existing alerts** (`alert_events`, e.g. a job that failed for good): mirrored as a `system` notice for the workspace's users. `alert_events` stays as the operations log.

Producers call one function, `notify({ tenantId, userId? , type, severity, source, title, body, link, groupKey })`. Without `userId` it goes to every user in the workspace.

## 10. Configuration

Environment variables. Each channel is simply hidden until its settings exist:

- Browser: `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, `WEB_PUSH_SUBJECT` (a `mailto:` contact). A small script generates the key pair.
- Email: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`.
- WhatsApp: `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE`, `WHATSAPP_TEMPLATE_LANG`. `WHATSAPP_API_URL` exists only for tests.
- Scheduled ping: `CRON_SECRET`, sent as a Bearer token to `POST /api/notifications/deliver`.

## 11. Constraints

- Free hosting first: nothing may require a permanently running process; the worker is optional.
- Browser push on iPhone works only for a home-screen web app (iOS 16.4+). The settings page says so.
- WhatsApp Business needs a Meta business account, a phone number registered to it (not one already used in the ordinary WhatsApp app), and an approved template. Meta charges per template message, varying by country. None of this can be verified without the owner's Meta setup.
- Email deliverability depends on the provider and sender domain (SPF/DKIM). Gmail with an app password is fine for a pilot.

## 12. Testing

- Unit: grouping, active/idle rules, digest selection and rate limit, prompt state machine, prefs defaults, push cleanup on 410, WhatsApp template payload.
- Browser run against local stand-ins: a tiny SMTP catcher, a fake push endpoint, a fake WhatsApp API and the existing fake eBay (with `GetMyMessages`). Check: bell and badge, panel, page, toast and the delivery prompt, settings table, idle email sent once, nothing sent while active, phone layout.
- Real services checked only where possible from here: eBay `GetMyMessages` against the sandbox. Real email, push and WhatsApp need the owner's accounts.

## 13. Builder notes (found while reading this as the builder)

- **Crossing workspaces.** The worker reads all workspaces directly, but the app's database role is locked to one workspace at a time. So the delivery URL can't simply list everyone's unread notices. Add a `SECURITY DEFINER` function (like `auth_register`) that returns only the workspace ids with delivery work due; then deliver per workspace inside `withTenant`. The worker uses the same path, so there is one code path.
- **Sign-in gate.** `/sw.js` and `POST /api/notifications/deliver` must be let through the sign-in middleware (`src/middleware.ts` matcher). The deliver route checks `CRON_SECRET` itself and refuses when it is unset.
- **Two runs at once.** The worker and a scheduled ping could overlap. Claim work with `UPDATE ... SET emailed_at = now() WHERE ... RETURNING` (and the same for WhatsApp) so a notice is sent once even if two runs race; rate limits are checked in the same statement on `notification_prefs`.
- **Existing alerts.** Mirror `alert_events` at the point where they're written (`src/lib/alerts/index.ts`), not by copying old rows.

## 14. Looking ahead: supplier chat (piece 7)

Recorded here so this piece leaves the right hooks. Nothing below is built in this piece.

- **Chatwoot as an optional sidecar.** Chatwoot is an open-source shared inbox (Rails, Postgres, Redis, Docker) with an official WhatsApp Cloud API channel, plus Telegram, Messenger and email. GhostCart would connect to it when configured (one Chatwoot account per workspace, through its Platform API and webhooks) and turn its "new message" events into `message` notices through `createNotice`. It needs an always-on host (about 2-4 GB RAM), so it stays optional and hidden when not configured.
- **Only the official WhatsApp channel.** Unofficial WhatsApp gateways (WhatsApp Web emulators such as Evolution API or WAHA) and the Matrix WhatsApp/Messenger bridges risk getting the seller's number banned, so they are not used.
- **Counterparty rules still apply.** WhatsApp's business API may start a conversation only with someone who has opted in, through approved templates. Telegram and Messenger bots can only reply to someone who wrote first. So supplier outreach starts as a "Message on WhatsApp" link (`wa.me` with prefilled text) that GhostCart logs; an in-app inbox only fills once a supplier has replied to the number set up for it. AliExpress has no public buyer-messaging API, so it stays a link-out.
- **What this piece must leave in place:** `createNotice` accepts `type: 'message'` and `source: 'whatsapp'`, and message text is never put in emails, push alerts or WhatsApp notifications (section 4).

## 15. Left to the builder

Icons, exact copy, panel layout details, the service worker's caching (none beyond what push needs), the SMTP library (nodemailer) and push library (web-push), and how the delivery job is split into files.
