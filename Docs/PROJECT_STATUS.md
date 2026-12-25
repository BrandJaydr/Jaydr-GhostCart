# Where GhostCart stands

Last checked against the code: **2026-12-25** (branch `claude/ebay-scheduled-sync`, which is `master` plus pull request 187).

Read this page first. It says what works, what doesn't, what we decided and what comes next. If another document disagrees with it, trust this page, then fix the other one. Update it in the same change as anything that makes it untrue.

## In one paragraph

A seller signs in, imports a supplier product, reviews it, turns it into an eBay listing draft and downloads a file eBay can upload. GhostCart also reads the seller's eBay account (listings, watchers, orders, profit) and tells them when something needs attention. It is one Next.js app with a Postgres database. It has not been put online for users yet.

## What works

| Area | What a person can do | Checked how |
|---|---|---|
| Accounts | Sign in, sign up with an invite code, own workspace per account | Real Postgres and browser |
| Import | Paste an AliExpress link, use a CSV feed, or use the demo supplier | Real AliExpress pages give title and photos. The full import (price, variations) needs AliExpress keys and has only been tested with recorded answers |
| Review | Edit details, see photos and variations, approve or reject | Browser |
| Listing draft | eBay fields, defaults, checklist, live profit estimate | Browser |
| Getting onto eBay | **Download an eBay CSV**, with photo links included | The file is tested; uploading it to eBay is not |
| Selling page | See eBay listings, watchers, orders and real profit; **Sync now** | Listings against eBay's sandbox; orders only against a stand-in |
| Notifications | Bell, inbox, toasts; browser, email and WhatsApp alerts when away | Stand-ins for each outside service |
| Scheduled syncs (PR 187) | Orders and messages about every 15 minutes, listings hourly; "Watched but not selling" and "Selling fast" notices | Real Postgres, stand-in for eBay |
| Look and feel | Light, dark and system themes, phone layout, command palette (Ctrl/Cmd K) | Browser |

## What looks finished but isn't

These have code, and older documents call them done. Don't rely on them.

| Thing | What's really true |
|---|---|
| **Publish straight to eBay** (`/api/ebay/submit`) | Can't work today. It looks for the draft in the old `listings` table, while drafts are saved in `listing_drafts`; it never loads the seller's eBay login; it needs the worker; and no button calls it. The CSV is the only way onto eBay. ERR-095 |
| **Feature flags and beta users** | Stored in the database, but nothing reads them, so switching a flag changes nothing. Updating a flag or a beta user always fails. No admin screen. ERR-096 |
| **Repricing, AI rewrite and analysis, feedback, product refresh** | Server routes exist; no screen uses them. Refresh also needs the worker |
| **Scheduled price and stock refresh** | Runs only in the worker, which the chosen host won't have, so it needs a cron version first |
| **eBay webhook** | Checks a signature format eBay doesn't use (ERR-027) and updates the old `listings` table. Syncing covers the need for now |
| **Amazon, Etsy, Shopify, Facebook** | Ideas only. No code |

## Not proven with the real service yet

eBay connect and token refresh from the app, real eBay orders and messages, an eBay upload of our CSV, AliExpress with keys, email through Gmail, browser alerts through Google/Mozilla/Apple, WhatsApp through Meta, Hostinger, and Neon.

## How photos travel

1. An import saves the **web addresses** of the supplier's photos with the product.
2. The review and draft pages show them with an ordinary image tag.
3. The CSV puts the same addresses in eBay's `PicURL` column, and eBay fetches the photos itself.

Next.js also has an "image service" that shrinks pictures for display. GhostCart has never used it. Switching it off (in the Next.js 15 plan) changes none of the steps above.

## Feature flags, beta access and LaunchDarkly

A feature flag is an on/off switch for part of the app, so a few testers can try something first. LaunchDarkly is an outside service that provides those switches. GhostCart has its own small version (`feature_flags` and `beta_users` tables), which is enough for a beta. It still needs three things: working update actions (Task 3 of the Next.js 15 plan), code that checks the flags, and an admin screen. LaunchDarkly isn't used and isn't needed now.

## Decisions

| Decision | Choice |
|---|---|
| Address | `ghostcart.jaydr.com` |
| App host | The owner's Hostinger Cloud plan, as a Node.js app, with no worker |
| Database | Neon Free, used as plain Postgres so it can move later |
| Scheduled work | Host cron every 15 minutes calling `/api/cron/tick`; a GitHub Actions workflow is the fallback |
| Email | Gmail SMTP |
| Beta | Keep both admin actions (update a beta user, change a flag) and make them work |
| Hosting rule | Every feature must work without the worker, unless marked otherwise |
| Attention rules | 5 watchers, 7 days, no sale; or 3 sold in 24 hours |
| AliExpress | Never get around its bot checks |
| Privacy | No buyer names, addresses or message text stored or sent in notices |

## What's next, in order

1. Merge PR 187 (scheduled syncs, and these documents).
2. Settle the two eBay orders versions (see below).
3. [Next.js 15 upgrade](superpowers/plans/2026-12-25-nextjs-15-upgrade.md), before going online.
4. Go online at `ghostcart.jaydr.com` ([DEPLOY.md](../DEPLOY.md)).
5. Make beta access and flags control something, with an admin screen.
6. The feature list agreed on 2026-12-21: eBay traffic (views and clicks) → price history → where orders go → trending items and suggestions → supplier chat (WhatsApp inbox, AliExpress link-out).

Direct publishing to eBay isn't on this list yet. It needs a decision on when.

## Open problems

- **Two versions of eBay orders.** `team/builders` has an unmerged one with order cards showing paid, ship-by and shipped (issue 180). `master` has another, with profit. Both create a table called `ebay_orders` with different columns, so whichever reaches a database first breaks the other. **Don't run migrations from both branches on one database.** Suggested fix: keep `master`'s table and move the order cards onto it. ERR-087, ERR-088.
- **The job board's freeze.** `Docs/agent-job-board.md` records a pause on this work from December 20. The owner merged PR 186 on December 25. The board needs the owner's word on whether the pause is over.
- **Netlify.** A Netlify project builds a preview for every pull request, so a copy of the app may be open to the public. The repo has no Netlify settings; check in Netlify who can open it and which database it uses.
- **Dependency audit is red** on purpose until the upgrades land. Next.js 15 removes some; `nodemailer`, `next-auth` and `zod` need their own upgrades.
- **Smaller bugs:** ERR-084, 085, 086, 089 and 090 in [the error log](../.logs/errors.md).

## Which document is for what

| Read this | For |
|---|---|
| This page | Current state, decisions, next steps |
| [README](../README.md) | What GhostCart is, running it locally, settings |
| [CHANGELOG](../CHANGELOG.md) | What changed and when |
| [TECHNICAL_WIKI](../TECHNICAL_WIKI.md) | How the code is laid out |
| [DEPLOY](../DEPLOY.md) | Putting it online |
| [Error log](../.logs/errors.md) | Known bugs, ERR numbers |
| [Job board](agent-job-board.md), [todo](../tasks/todo.md) | Coordination between agents, and its history |
| [eBay sync plan](EBAY_ACCOUNT_SYNC_PLAN.md), [listing fields plan](EBAY_LISTING_FIELDS_PLAN.md), [UI plan](UI_TWEAK_PLAN.md) | Detail for each feature |
| `superpowers/` | Designs and build plans |

**Ideas and history, not the current app:** `tasks/plan.md`, `Jaydr GhostCart Plan`, `Jaydr Ghostcart Project Concept.txt`, `Frontend UI Component Tree.md`, `CHECK LIST AND FAQ.md`, `connector-scan-report-2026-10-22.md` and the `Prism Working` folder. They describe microservices, a WordPress plugin and marketplaces that don't exist here.
