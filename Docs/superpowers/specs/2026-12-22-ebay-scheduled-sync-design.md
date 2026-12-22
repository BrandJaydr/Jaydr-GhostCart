# eBay scheduled syncs and "Needs attention": design

Second of seven pieces agreed on 2026-12-21 (the first, the notification center, is in pull request 186). This is step 5 of `Docs/EBAY_ACCOUNT_SYNC_PLAN.md` §7. Status: **approved by the owner on 2026-12-22**, with the hosting changes listed next.

## Hosting decisions (2026-12-22, these win over anything below that differs)

- The app will live at `ghostcart.jaydr.com` on the owner's Hostinger Cloud plan (Node.js, no worker), with the database on Neon Free, used as plain Postgres so it can move later.
- The default pinger is a **host cron job** running a small script that reads the secret from a file outside the web folder. The GitHub Actions workflow stays as an opt-in fallback.
- On Neon Free the ping runs every **15 minutes**, not 5. Neon sleeps after 5 idle minutes and allows 100 compute-hours a month; a 5-minute ping never lets it sleep (about 180 at the smallest size), while 15 minutes uses roughly 70. The worker, where there is one, still ticks every 5 minutes.
- A seller counts as due up to 2 minutes early, so a 15-minute ping cannot just miss a 15-minute clock and turn it into 30.
- Each ping runs notification delivery **before** the syncs, so a slow sync cut off by the host cannot block emails. Nothing is lost: delivery waits for 10 idle minutes anyway.

## Intent

Today GhostCart reads a seller's eBay account only when someone presses **Sync now**. So the new-order and buyer-message notices, and the "reach me while I'm away" email, browser and WhatsApp alerts that the notification center built, can only fire after the seller opens the app. The goal is to keep eBay data fresh on its own, so the seller hears about orders, buyer messages and listing changes without opening GhostCart, and to flag listings that need a look.

## Goals

1. **Each connected seller is synced on a schedule, on separate clocks.** A light sync (orders and buyer messages) is due every **15 minutes**. A full sync (listings and watcher counts, plus the light sync) is due every **60 minutes**.
2. **One job runs whatever is due.** The worker runs it every **5 minutes**. Where there is no worker, a pinger calls a secret-protected route every 5 minutes. Both call the same code and can overlap safely.
3. **Two Needs attention rules**, each posting one grouped notice, never one per listing:
   - *Watched but not selling*: an active listing with **5 or more watchers**, started **7 or more days** ago, with no order line in the last 7 days. Notice: "4 listings are watched but not selling".
   - *Selling fast*: a listing with **3 or more units sold in the last 24 hours**. Notice: "2 listings are selling fast, check supplier stock".
4. **A listing is announced once per rule.** It is announced again only after it stops meeting the rule and later meets it again, or after 14 days of continuously meeting it.
5. **A default pinger ships with the repo** (a scheduled GitHub Actions workflow, every 5 minutes), so the free deploy needs no worker and no database-vendor feature.
6. The notification delivery tick moves from every minute to every 5 minutes, to match.

## Non-goals

- The two rules that need eBay traffic data (seen but not clicked, clicked but not bought). They wait for step 4.
- A dashboard "Needs attention" card, and per-seller thresholds in Settings. The numbers live in one constants file.
- eBay push notifications instead of polling, and moving syncs onto the Redis queue.

## Anti-goals (a failure even if it technically works)

- Hammering eBay: no retry storms, no syncing sellers whose connection needs reconnecting, backoff when eBay is failing.
- Spam: one notice per rule per run, never per listing. A long eBay outage must **not** become an email an hour. (Since the final review fix, a notice that regroups is queued for email again, so a failure notice that regroups every run would do exactly that. A scheduled run posts the "couldn't sync" notice only on the first failure after a success.)
- Running one seller's sync twice at once, or double-announcing an order, message or listing.
- Flooding the inbox when a seller first connects. First runs of orders and messages stay silent (existing behaviour). The attention rules can post at most two notices.
- A failed notice or rule evaluation undoing a good sync. A failed seller stopping the next one.
- Buyer data in any notice. Notices name the seller's own listing titles only.
- Depending on any database vendor's features (Supabase, Neon). The app uses plain Postgres.

## Constraints

- The free-hosting rule: nothing may require the worker, and every worker job has a route twin.
- Row-level security: only one workspace is visible at a time, so finding who is due uses a SECURITY DEFINER function that returns ids only (the same pattern as `notification_tenants_due()`).
- Hosts such as Vercel cap a request at about 60 seconds, so one ping has a time budget (stop starting new sellers after about 40 seconds). Sellers left over simply stay due for the next ping.
- Lint with zero warnings. Every behaviour is written test-first.

## Approaches considered

**Where the schedule runs.**
- *Worker only.* Breaks the free-hosting rule.
- *Route and pinger only.* Works everywhere, but a host with a worker gets nothing from it.
- **Both, calling one shared runner (chosen).** Same shape as notification delivery.

**Who pings, where there is no worker.**
- *A database scheduler (Supabase `pg_cron`).* Ties the deploy to one database vendor. Rejected by the owner: the app uses Supabase only as a Postgres host.
- *Vercel Cron.* The free Hobby plan allows one run a day, too slow. Fine on Pro, so it is documented as an alternative.
- **A scheduled GitHub Actions workflow (chosen as the default).** The repo is public, so standard runners cost nothing. The shortest interval is 5 minutes. GitHub may delay or drop runs under load, which only delays a sync (nothing is lost). It works with any host because it only calls a web address.
- *Any free external pinger* (for example cron-job.org). Documented as an alternative.

**What one tick syncs.**
- *The whole account every time.* Re-reads every listing page every 15 minutes: heavy on eBay's API for little gain.
- **Separate clocks (chosen).**

**Needs attention memory.**
- *Stateless, relying on notice grouping.* Would announce the same listing every day.
- **Remember, per listing and rule, when it was last announced and whether it has since cleared (chosen).**

## The design

**What is due.** Each seller has two due-times, light and full, kept as `polling_state` rows (the table already holds orders and messages poll times). A connected seller with no rows yet is due at once, and their first runs are the usual silent first runs. A seller whose connection is marked needs-reconnect, disabled, or without tokens is skipped. A due full sync also does the light work and resets both clocks.

**Claiming.** A seller is claimed with a single statement that moves their due-time forward a few minutes (the "claim window") and returns the row only to the run that moved it. A crash mid-sync therefore delays that seller, it does not wedge them or run twice. On success the clocks are set 15 and 60 minutes ahead. A **Sync now** click is not blocked by a claim: syncs are upserts, and orders and messages are already counted once (inserts that report only what is new).

**Failure.** When eBay itself fails (not a reconnect problem), the seller's next due-time backs off, doubling from 15 minutes up to 2 hours, and resets on success. The "couldn't sync" notice is posted on the first failure after a success only. A reconnect problem found by **any** step (the first call that touches eBay might now be the orders call, not listings) posts the one reconnect notice and marks the connection; that seller is then skipped.

**The shared runner.** `runDueEbaySyncs` lists due sellers (oldest due first), claims each, runs the account sync with a scope of light or full (Sync now stays full), evaluates the rules, and moves on. One seller failing never stops the next. It returns counts only.

**Rules.** *Watched but not selling* is evaluated after a full sync (watcher counts come from listings). *Selling fast* is evaluated after any sync that read orders, summing quantities from non-cancelled order lines in the last 24 hours. Per rule, the run works out the listings that now meet it, drops the ones already announced (not cleared, under 14 days), marks listings that no longer meet it as cleared, and posts one grouped notice for the new ones: type `attention`, source eBay, severity info, grouped by rule so unread ones merge. The body names the most-watched (or fastest) listing, with the title cut short and no buyer data. The link goes to the Selling page. Email is on by default for this type, browser and WhatsApp are off (existing defaults).

**The ping route.** A new `/api/cron/tick` (POST and GET, bearer `CRON_SECRET`, constant-time check, shared with the existing delivery route) runs due eBay syncs and then the notification delivery job. It answers 503 when `CRON_SECRET` is unset and 401 for a wrong token. `/api/notifications/deliver` keeps working. The worker runs the same code on one 5-minute timer in place of its current one-minute delivery timer.

**The default pinger.** `.github/workflows/scheduled-tick.yml`: every 5 minutes, plus manual run; one `curl` with the bearer token; secrets `APP_URL` and `CRON_SECRET`; a quiet exit when they are unset (so forks do not fail); no overlapping runs; a short timeout. `DEPLOY.md` and the README gain a short "keep things moving without a worker" section listing the alternatives.

## Calls I made (for you to check)

- The tick is 5 minutes, and the existing delivery tick moves to match. (On Neon Free the ping is every 15 minutes; see Hosting decisions.)
- "No sales" means no order line for that listing in the last 7 days, not never sold.
- *Selling fast* is evaluated after every sync that read orders (so within about 15 minutes), not only after hourly full syncs.
- The Selling page's "Last synced" keeps meaning "listings last read". No page change.
- A new route `/api/cron/tick` rather than widening the delivery route's name.

## Left to the builder

The migration's exact shape (columns for failure counts and for remembering announced listings), file names, and the test layout. Real-Postgres checks run against the stand-in eBay server, as for earlier steps. Nothing here can be checked against real eBay or a real scheduler from this environment, and the notes will say so.
