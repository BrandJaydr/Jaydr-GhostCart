# Changelog — Jaydr GhostCart

What changed, in plain terms, newest first. Created 2026-12-12 and backfilled from the merged pull-request record (dates are merge dates). Oracle maintains this file on master runs going forward: every merged change gets an entry here in the same run that verifies it landed.

## 2026-12-25 — Documents match the app again (pull request 187, not yet merged)

- **New: [Where GhostCart stands](Docs/PROJECT_STATUS.md).** One page with what works, what only looks finished, decisions, next steps and open problems.
- README and the technical wiki rewritten from the code. Both still described the August version.
- The deploy guide now leads with the chosen setup (Hostinger and Neon). It has not been deployed.
- **Corrected:** publishing straight to eBay was listed as done, but can't work yet. The CSV export is the way onto eBay (ERR-095). Feature flags and beta access don't control anything yet (ERR-096).
- The Next.js 15 plan now says plainly that switching off Next's image service leaves product photos alone, and adds a test for it.
- `.env.example` lists the eBay settings it was missing. Old plans and early-vision documents say what they are.
- Error log: entries checked against the code, and closed only where the fix was found.

No app code changed.

## 2026-12-23 — CI runs again (merged 2026-12-25, pull request 186)

- `ci.yml` had a step with nothing in it, so GitHub rejected the whole file and no checks ran.
- Behind that: the restore test could not run (scripts not executable, and the backup checksum recorded a path that did not resolve), and two database tests inserted rows the schema rejects. All fixed.
- The restore job now runs on Ubuntu 24.04, whose Postgres tools match the version 16 server; newer tools write dumps it can't load.
- Both workflows named a `main` branch that doesn't exist. They now run for `master`, so the security scan (secrets, dependency audit, CodeQL) runs on pushes and pull requests to it.
- **Security: Next.js 14.2.5 → 14.2.35.** The old version let one request header skip the sign-in check, which was enough to reach the admin routes. Checked against a local build before and after. The dependency audit still fails: other Next.js flaws are fixed only in version 15, and several other packages need upgrades.

## 2026-12-22 — Scheduled eBay syncs and "Needs attention" (pull request 187, not yet merged)

GhostCart now keeps your eBay data fresh on its own. **Sync now** still works and still does everything at once.

- **Two clocks per seller:** orders and buyer messages about every 15 minutes, listings and watchers about every hour. If eBay is having trouble, GhostCart waits longer each time (15 minutes, up to 2 hours) and tells you once, not on every try. If only the listings service is down, orders keep coming in.
- **Two new notices.** *Watched but not selling*: 5 or more watchers, listed for a week, no sale in 7 days. *Selling fast*: 3 or more sold in 24 hours, so check your supplier's stock. Each is one grouped notice, and a listing is announced once, then again only if it stops and starts matching, or after 14 days.
- **Reconnect notices** now also come from the orders and messages reads, not just listings. A seller who needs to reconnect is left alone until they do.
- **One address starts all scheduled work:** `POST /api/cron/tick`, with the `CRON_SECRET` token. It sends waiting notifications, then syncs whoever is due. Overlapping calls are safe. The worker now does the same every 5 minutes (it used to send notifications every minute).
- **Ways to call it:** `scripts/cron-ping.sh` for a host's own cron, and an opt-in GitHub Actions workflow as a fallback. The README explains both, and why Neon's free plan needs 15 minutes between calls.
- **eBay requests now give up after 20 seconds** instead of waiting for minutes, so one stuck connection can't hold up everyone else. Not reaching eBay at all now counts as an eBay problem.
- New migration `0030_ebay_scheduled_sync.sql`. No new environment variables.

Verified honestly: type check, lint (0 warnings), unit tests (744 passing) and a production build all pass. Against real Postgres and a local stand-in for eBay, through the real route, I checked: a first sync that stays quiet about history; a light run that skips listings and an hourly run that reads them; the 15, 30, 60 minute back-off with a single notice; recovery; one reconnect notice; both rules, including their edges; five racing claims with one winner; and the pinger script with a right, wrong and missing secret.

**Not verified from here:** real eBay, a real host cron job, the GitHub Actions workflow, Neon itself, and the worker's timer, which needs Redis.

## 2026-12-22 — Notification center (merged 2026-12-25, pull request 186)

Important things now reach you, in GhostCart and outside it.

- **A bell in the top bar** with an unread badge (1 to 9, then 9+), a panel with your 8 newest, and a **Notifications** page with the full list (filter, mark read, dismiss). New notices pop up as a toast while you work; checking happens every 30 seconds, and only while the tab is visible.
- **What lands there:** a welcome message; new eBay orders ("3 new eBay orders", grouped, not one per order); new eBay buyer messages (a count and a link to your eBay inbox, never who wrote or what they said); eBay sync problems ("Reconnect eBay", "eBay sync failed"); a supplier price move of 5% or more, or a sell-out, for any product you have an eBay draft of; GhostCart's own alerts; and a one-time "Connect your eBay account" nudge a day after sign-up. The first eBay sync reads history and says nothing, so connecting never floods your inbox.
- **Reaching you outside GhostCart,** only when you have been away for 10 minutes and a notice is at least 10 minutes old, at most once an hour: **browser alerts** (a pop-up from your browser), an **email** with a short list, and **WhatsApp** (one short template message). Only headlines and a link are ever sent.
- **You choose.** After your first notice arrives, a prompt asks whether to get these outside GhostCart ("Not now" snoozes it for 7 days; a second "Not now" stops it). **Settings → Notifications** has a switch and a "Send a test" button for each channel, plus a table for which kinds of notice go to which channel. Account problems and GhostCart's own messages can't be hidden from the inbox. A channel that isn't set up on the server doesn't appear at all. WhatsApp needs your number and a consent tick, and is off until you turn it on.
- **Private by design:** buyer names, addresses and message text never appear in a notice, email, browser alert or WhatsApp message. The eBay message check reads only a message id, the item and the read flag.
- **Free-hosting friendly:** the away-delivery job runs inside the worker every minute, or from any free cron service calling `POST /api/notifications/deliver` with a `CRON_SECRET` token. Both together are safe; each email is claimed first and sent once. Read notices are deleted after 90 days.
- Also fixed: on a phone the Settings table of channels no longer hides its last column behind a sideways scroll, and page titles in the top bar are no longer cut off at 360 to 412 px wide.
- **Fixed in the final review (four things I found reading the whole branch):** browser alerts are now only sent to the real push services (Google, Mozilla, Apple, Microsoft), because before, a signed-in user could register any https address and make the server call it; **Send a test** is limited to one a minute per person (unlimited tests would have cost an email or a WhatsApp message each); when more orders arrive into a notice that was already emailed, it is queued for email and WhatsApp again, where before orders 2, 3, 4 never left the app; and two quick Settings changes can no longer undo each other. Migration `0029` adds the test timer.
- New migrations `0027_notifications.sql` and `0028_notification_due_tightened.sql`; new variables in `.env.example` (all optional) and a setup note in the README. 250 new unit tests (695 passing).

Verified honestly: type check, lint (0 warnings), the full unit suite and a production build with no outside channel configured all pass. Against real Postgres, in a real browser, I checked: sign-up posts the welcome notice; the toast and prompt appear; choosing email in the prompt turns it on; a user who has been away 11 minutes gets exactly one email in a local mail sink and a second delivery call sends none, even with two processes racing; browser alerts are encrypted and signed correctly and a dead subscription is removed (against a local stand-in for a push service); WhatsApp posts the right template message, retries a 5xx once and a 4xx never (against a local stand-in for Meta); eBay orders and messages post once, history is silent, and a failing eBay read leaves the rest of the sync intact (against a local stand-in for eBay); light and dark themes are legible and nothing scrolls sideways at 360 to 412 px.

**Not verified from here:** a real browser push subscription and delivery through Google, Mozilla or Apple (headless Chrome refuses to subscribe); a real SMTP provider; real WhatsApp delivery through Meta (the message template must also be approved in Meta Business Manager first); eBay's `GetMyMessages` against real eBay, because no fresh sandbox token was available (the response shape and the inbox link come from documentation; see `Docs/EBAY_ACCOUNT_SYNC_PLAN.md`); and the worker's one-minute tick and the supplier refresh job, which need Redis.

## 2026-12-20 — eBay orders and real profit (eBay account sync step 3, merged 2026-12-25, pull request 186)

- **Sync now** now also reads your eBay orders. No reconnect needed: GhostCart already asked for the order permission.
- New **Sales & profit** tab on the Selling page, with 7, 30 or 90 days: profit, sales, eBay fees and order count, then each order with its fees, supplier cost and profit. A small **eBay sales, last 30 days** widget on the dashboard links to it, and appears once there are orders.
- Profit is what the buyer paid for the items and shipping, minus eBay's fees, refunds and what the item cost you from the supplier. Tax eBay collects is not counted as income. Supplier cost is taken from the GhostCart product behind the listing and kept at the time of sale, so a later supplier price change doesn't change past profit.
- It doesn't guess. An order whose item can't be matched to a GhostCart product shows "Cost unknown" and is left out of the profit figure, with a note saying how many. Fully refunded orders show as Refunded and cancelled ones as Cancelled, and neither counts. Postage you pay a carrier isn't included, because GhostCart doesn't know it.
- Only the buyer's country is stored. Buyer names, usernames and addresses are never saved.
- Also fixed: on a phone, a long title in the dashboard's Recent imports or Recent listings box could make the whole page scroll sideways.
- New migration `0026_ebay_orders.sql`. 54 new unit tests (445 passing).

Verified honestly: unit tests, and a browser run against a local stand-in for eBay checked the numbers by hand (profit $31.02 from five sample orders), the supplier-cost snapshot, incremental syncing, the reconnect banner and the phone layout. **The orders call has not been made against real eBay**: the sandbox has no orders yet (a second buyer account is needed), and two details of eBay's order format are unconfirmed (see `Docs/EBAY_ACCOUNT_SYNC_PLAN.md`).

## 2026-12-20 — Selling page checked against eBay's real sandbox

- Ran the Selling on eBay sync's request and parser against eBay's sandbox with a test seller and three test listings (fixed price with Best Offer, fixed price, auction). Listings, prices, quantities, SKUs and photos all read correctly; empty Sold and Unsold lists work; a bad token gives error 931, which the app treats as "reconnect".
- **Fixed:** "time left" would have been blank for every real listing. eBay sends no end date for active listings, only a countdown. The app now works out the end time from the countdown, and shows nothing for good-til-cancelled listings, whose countdown is a rolling 30 days.
- Added recorded eBay responses as test fixtures (7 more tests; 399 passing).
- Still unchecked against real eBay: watcher counts above zero, listings in the Sold and Unsold lists, the app's own Connect eBay flow and token refresh, and the other error codes. See `Docs/EBAY_ACCOUNT_SYNC_PLAN.md`.

## 2026-12-20 — Selling on eBay: see your live listings and watchers (eBay account sync steps 1 and 2, merged 2026-12-25, pull request 186)

GhostCart can now read what a connected eBay account is selling, not only publish to it.

- New **Selling** page in the sidebar, the phone dock and the command palette. Tabs for Active, Sold (last 60 days), Unsold and Ended; each row shows the photo, title (links to eBay), price, quantity, SKU, **watchers**, Best Offer or bid count and time left. Sort by most watched, ending soon or highest price. Listings that came from a GhostCart draft link back to it, matched by eBay item number or SKU.
- **Sync now** pulls Active, Sold and Unsold lists from eBay's `GetMyeBaySelling` call and updates the table in place, so repeat syncs don't duplicate rows. An active listing that disappears from eBay is marked Ended. Nothing is ever written to eBay by this.
- Failures say what to do. If eBay rejects the saved login, the page shows "eBay needs you to reconnect" with a Reconnect button and hides Sync now. If eBay is temporarily down, the page keeps the last data and reports a plain error without asking you to reconnect. If only the Sold or Unsold list fails, the sync keeps the rest and warns.
- New migration `0025_ebay_account_sync.sql` (`ebay_listings` with tenant isolation, plus sync status on the eBay connection).
- Not in this step: orders and profit, views and click-through (needs a new eBay permission, so sellers will reconnect once), and automatic scheduled syncs. They're steps 3 to 5 in `Docs/EBAY_ACCOUNT_SYNC_PLAN.md`, which now records what is built.

Verified honestly: 47 new unit tests (XML parser, request and response handling, upsert and linking, route errors); type check, lint, production build and the full unit suite pass (392 passed, 26 skipped). A browser run against a local stand-in for eBay's server covered the first sync, tabs and sorting, a second sync with changed watchers and a vanished listing, a rejected login, an outage and the phone layout. The first version was only run against a stand-in server; it has since been run against eBay's real sandbox (see the next entry).

## 2026-12-20 — A clear finish, and a tidier sidebar (UI plan Phase E4 and E1, merged 2026-12-25, pull request 186)

- After **Save & mark ready**, the draft's action box turns into a finish card: a tick, "Ready for eBay", and one main button, **Export eBay CSV**, with a line on where to upload it (Seller Hub → Reports → Uploads). "Move back to draft" is a quiet link underneath. If anything on the checklist is still missing, the card says how many items and warns that eBay may reject the file. Editing a ready draft shows "Save changes".
- The checklist box is now titled "eBay checklist", so "Ready for eBay" only ever means the finished state.
- Sidebar: the greyed-out Jobs and Repricing entries are now one quiet line, "Coming soon: Jobs, Repricing". Settings stays as a real link.

Verified: type check and lint clean, production build OK. A new browser check covers the finish card, the single primary button, the sidebar line and the phone layout; the listing-fields, flow, palette, forgiving-input, Phase B and motion checks still pass.

## 2026-12-19 — Plans: eBay account sync and Phase E (docs only)

- New `Docs/EBAY_ACCOUNT_SYNC_PLAN.md`. GhostCart doesn't read the seller's eBay account yet: it connects, publishes and exports. The plan covers how to show active, sold and unsold listings with watchers, views, impressions, click-through, conversion and sales: which eBay API supplies each value, new tables, a "Sync now" button that works without the worker, and the screens. It also lists what's needed from the owner (eBay sandbox keys and a test seller account).
- `Docs/UI_TWEAK_PLAN.md` Phase E now explains the idea behind each item (Hick's law, Tesler's law, Zeigarnik effect, peak-end rule, Fitts's law), what's done and the suggested order.

## 2026-12-19 — eBay listing fields (Phase 1 of `Docs/EBAY_LISTING_FIELDS_PLAN.md`, merged 2026-12-25, pull request 186)

A listing draft now holds everything eBay's bulk upload needs, and the exported file uploads without editing it in a spreadsheet first.

- New draft sections: **Category & condition** (eBay category number, condition, condition details for used or refurbished items), **Item specifics** (Brand, MPN and any others; several values separated by commas), **Inventory & offers** (SKU, quantity, Best Offer with an optional floor price) and **Shipping & returns** (business policy names, handling days, item postcode and country).
- **Ready for eBay** checklist on each draft. It updates as you type and says what's left (for example "Enter the eBay category number").
- **Settings → Listing defaults** (Settings is no longer "Soon"). Set category, condition, quantity, Best Offer, policies, handling time and location once; every new draft starts with them. Existing drafts keep their values. Settings is also in the account menu (for phones) and the command palette ("Edit listing defaults").
- New drafts also get a SKU (the variant SKU for single-variant products, otherwise `GC-` plus the product id) and starter item specifics: Brand and MPN from the supplier, or "Unbranded" / "Does not apply", plus UPC/EAN when known and one row per variation name (Color, Size…).
- **Export eBay CSV** now writes eBay's Seller Hub bulk-upload template: `*Action(SiteID=US…)`, `CustomLabel`, `*Category`, `*ConditionID`, `*Format`, `*Duration`, `*Quantity`, Best Offer, one `C:` column per item specific, policy names, `*DispatchTimeMax`, location. The old seven-column file is still there as "Simple CSV for spreadsheets" (`?format=simple`).
- Inputs are forgiving: "Category #20349" becomes 20349 and "us" becomes US. Wrong values get a message under the field, and Save moves focus to it.
- Database: migration `0024_listing_fields.sql` adds the columns to `listing_drafts` and a `tenant_listing_defaults` table with row-level security. Safe to run twice.

Verified: type check and lint clean, 345 unit tests pass (24 new: prefill, checklist, CSV shape and escaping, schemas, and the create, update and defaults routes), production build OK. A new browser check covers defaults → new draft pre-filled → edit → checklist complete → saved → CSV columns, plus phone layout. The earlier flow, palette, forgiving-input, Phase B and motion checks still pass.

## 2026-12-19 — Motion with a purpose (UI plan Phase D, merged 2026-12-25, pull request 186)

- Pop-up notices slide in from the right (150 ms) and slide back out (120 ms) when closed or timed out, instead of blinking on and off.
- Sign-in: a wrong email or password gives the form one short shake (250 ms) next to the error message, so it's noticed at a glance.
- Review page: after Approve or Reject, the status badge and the message in the bottom bar fade to the new state rather than snapping.
- The command palette stays instant on purpose.
- Everything is switched off for people who set "reduce motion" on their device.

Verified: type check and lint clean, production build OK. A new browser check covers the shake (and that it's cut short under reduced motion), toast in and out, and the review-bar update. The 20-step flow, command palette, forgiving inputs and Phase B checks still pass.

## 2026-12-19 — Type and colour (UI plan Phase C, merged 2026-12-25, pull request 186)

- Font: the app now ships the Geist typeface with the app itself (the `geist` package, no outside font request). Before, the CSS asked for Inter but never loaded it, so each device fell back to its own system font. Every device now looks the same. SKUs use Geist Mono.
- Headings: page and card titles use a tighter line height, so two-line product titles read as one block.
- Dark mode: the accent blue is softer (#7cc4ec for links, #6cb8e4 for the primary button), and the dashboard chart and pipeline bars use it too, so nothing glares on the dark background.
- Buttons have the same rounded corners as fields and cards (12 px) instead of full pills. Pills are now only used for status badges.
- Body text weight was already 400 with 600 for titles and numbers; no change needed.
- Fixed: pressing Esc right after opening the command palette didn't close it, because the search box takes focus a frame later. Esc now closes it either way.

Verified: lint clean, 321 unit tests pass, production build OK, and all browser checks pass (20-step flow, command palette, forgiving inputs, Phase B). Before and after screenshots compared for dashboard, products, review, listings, listing draft and import in light, dark and phone.

## 2026-12-18 — Feedback, tap targets and safer buttons (UI plan Phase B3–B7, merged 2026-12-25, pull request 186)

- Loading placeholders: Dashboard, Products, Listings, a product's review page and a listing draft now show their layout in grey the moment you click, instead of the old page sitting there until the new one is ready. The review and draft pages use the same shapes while their data loads, so nothing jumps.
- Saving shows where you're looking. On a listing draft the Save button reads "Saving…", then "Saved", then "All changes saved"; there's no pop-up for a plain save. On the review page, "Saved. The supplier's original values are kept." appears beside Edit for a few seconds. Approve, reject and mark-ready still use pop-ups, since they change the item's state.
- Bigger tap targets: the theme switch, the phone search button, the account menu and the close button on pop-ups are at least 44 × 44 px, and on touch screens every button is at least 44 px tall. Image delete buttons on a listing draft are 44 px on phones.
- Dashboard "Recent listings" with no drafts now says what to do next and has a button: "Open approved products" when some are approved, otherwise "Review products". The box-inside-a-card is gone, as is a leftover blurred glow on the "Getting started" card.
- Review page: Reject moved to the far left of the decision bar, away from Approve, so a slip doesn't reject a product.

Verified: type check and lint clean, 321 unit tests pass, production build OK. A new 19-step browser check covers each item on desktop and phone (including that opening a review page doesn't flash the products grid placeholder). The 20-step flow, the command palette and the forgiving-input checks still pass.

## 2026-12-18 — Forgiving inputs (UI plan Phase B1–B2, merged 2026-12-25, pull request 186)

Links and prices are accepted the way people actually type or paste them.

- Import link: a link without `https://` works (`a.aliexpress.com/_mKeMeJp`). So does a whole share message from the AliExpress app ("Check this out! US $12.40 | … https://a.aliexpress.com/…"): GhostCart picks out the link, drops punctuation stuck to the end, and shows the clean link when you leave the field. The supplier is still picked automatically from the link. Text with no link gets a plain message instead of the browser's "Please enter a URL".
- The import API accepts the same input, so scripts and future integrations get the same leniency. Non-web links (`javascript:`, `ftp://`) are still refused.
- Supplier cost (review page) and list price (listing draft) accept "$12.40", "US $12.40", "12.40 USD", "12,40 €", "1,234.50", "1.234,50" and "12". The field shows the clean amount ("12.40") when you leave it. Anything that isn't one amount (letters only, a range, two numbers, a negative) gets a message under the field, and Save puts the cursor back in it instead of sending anything.
- Fields with a problem now get a red border, not only the red message under them.

Verified: type check and lint clean, 321 unit tests pass (46 new for link and money parsing), production build OK. A new 18-step browser check covers the link field, the API, the cost field and the price field. The 20-step flow and command palette checks still pass.

## 2026-12-18 — De-slop pass (UI plan Phase A, merged 2026-12-25, pull request 186)

Cleanup of design habits that make an app look machine-made, following Phase A of `Docs/UI_TWEAK_PLAN.md`. No behaviour changes.

- Sign-in: removed the made-up stats ("Imported 128 / Approved 96 / Drafts 41") and the two blurred glow blobs. The headline and bullet points now say what GhostCart does (paste an AliExpress link, fix the details, export a CSV for eBay).
- One colour instead of sky-to-purple gradients: the logo, the imports chart (today solid, earlier days lighter), the pipeline bars and the page background. The avatar is now neutral, so the blue buttons are the only bright focus.
- Labels are sentence case at normal size: "Workflow", "Coming next", palette group names. Marketplaces read "eBay" instead of "EBAY" or "ebay".
- Removed the icon-in-a-box from every widget title, stat card and recent-listing row. The empty-state illustrations stay.
- Toasts no longer have a coloured stripe on the left; the icon already shows the type. The Demo supplier uses a flask icon instead of sparkles.
- Review page: data-quality rows use plain names ("Photos", "Cost" instead of "Primary Image Url", "Supplier Price Cents"). A warning that applies to several fields is shown once ("Description, cost, variations and availability: …") instead of four times.
- Dashboard recent imports show "Cost needed" instead of $0.00.

Verified: type check and lint clean, 275 unit tests pass, production build OK, the 20-step browser flow and command palette checks pass. Before and after screenshots were compared for sign-in, dashboard (light, dark, phone), import and review.

## 2026-12-18 — AliExpress link import, command palette, Products page (merged 2026-12-25, pull request 186)

**What testers can now do:** paste an AliExpress link, including a short `a.aliexpress.com` share link, and get the product with its photos. With AliExpress API keys, they also get every variation with its price, stock and photo. They can press ⌘K / Ctrl+K anywhere to search and jump.

Import
- AliExpress links of every kind now work: full, mobile, regional (`aliexpress.us`) and short share links. Share links are followed to the product, and every product is stored under one canonical link, so the same product pasted twice is refreshed, not duplicated.
- Without API keys, a link imports the title and the full photo gallery from the public product page. Price, variations, stock and description need the official API, because AliExpress serves them from a bot-protected endpoint. The review page says so, and GhostCart does not try to get past AliExpress's checks. When AliExpress asks for a verification check, the import says to wait a minute and try again.
- With API keys, an import keeps every variation: its options (e.g. Color, Size), SKU, price, stock and photo. Photo lists that AliExpress sends as one `;`-joined string are split correctly. Placeholder keys copied from `.env.example` no longer count as configured.
- New `product_variants` table with workspace row-level security (migration 0023). Each import or re-import replaces a product's variations. AliExpress is added as a supplier for every workspace.
- Fixed: re-importing a product recorded the job and audit entries against a random id instead of the product's real one.
- The Import page picks the supplier automatically from a pasted link.

Review page
- Shows the supplier, photo count and variation count, and a new Variations widget (photo, options, SKU, cost, stock / sold out). The thumbnail strip wraps instead of overflowing.

Products page
- Status tabs show counts. Search covers title, SKU and link, and there is a sort menu. Results are paginated (24 per page) instead of stopping silently at 100.
- Cards show photo and variation counts, and "Cost needed" instead of $0.00 when the cost is unknown. The supplier shown is the latest source, not an arbitrary one.
- Removed the duplicate "Import product" button on desktop (the top bar has it). On phones, the filter tabs scroll sideways instead of wrapping.

Command palette (restored)
- The top bar has a "Search or jump to…" box again. ⌘K / Ctrl+K or "/" opens a palette that searches products and listings, jumps to pages, and runs actions (import, review pending, export CSV, switch theme, sign out). New `GET /api/search`, scoped to the caller's workspace.

Layout
- The sidebar now runs the full page height in both themes. Measured at the same window size, the two themes were already identical; the difference came from comparing a full-page screenshot.

Docs
- `Docs/EBAY_LISTING_FIELDS_PLAN.md`: what eBay's bulk upload needs compared with what a draft has (11 required fields missing), and a four-phase build plan.
- `DEPLOY.md`: AliExpress with and without API keys. GC-204 (variation gap) marked resolved.

Verified: type check and lint clean, 275 unit tests pass (39 new), production build OK, the 20-step browser flow passes, command palette checks pass, a live import of `https://a.aliexpress.com/_mKeMeJp` through the UI (5 photos, then re-imported into the same product), and row-level security on `product_variants` checked with the restricted app login.

## 2026-12-18 — Island UI, working pilot flow, free deploy path (merged 2026-12-25, pull request 186)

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
