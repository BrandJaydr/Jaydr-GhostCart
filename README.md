# Jaydr GhostCart

GhostCart helps a reseller get supplier products onto eBay and keep track of what sells. Import a product, check it, turn it into an eBay listing draft, and download a file eBay can upload. Connect an eBay account and GhostCart also shows listings, watchers, orders and real profit, and says when something needs attention.

**New here, or been away a while? Read [Where GhostCart stands](Docs/PROJECT_STATUS.md) first.** It lists what works, what only looks finished, our decisions and what comes next.

GhostCart has not been put online for users yet. The plan is `ghostcart.jaydr.com`; see [DEPLOY.md](DEPLOY.md).

---

## What it does

| Screen | What it's for |
|---|---|
| Dashboard | Imports, drafts, sales and profit at a glance |
| Import | AliExpress link, CSV feed, or a demo supplier for testing |
| Products | Search and filter; open one to review, correct, approve or reject it |
| Listings | Drafts with eBay fields, a readiness checklist, a profit estimate and **Export eBay CSV** |
| Selling | Your eBay listings, watchers, orders and profit, with **Sync now** |
| Notifications | Orders, buyer messages, sync problems and supplier price changes |
| Settings | Listing defaults and notification choices |

**Not working yet:** publishing straight to eBay without the CSV, feature flags and beta access, and other marketplaces. Repricing and AI rewriting have server code but no screen. [Details](Docs/PROJECT_STATUS.md#what-looks-finished-but-isnt).

Product photos are kept as links to the supplier's images. The CSV passes those links to eBay, which fetches the photos itself.

---

## How it's built

One Next.js app and one Postgres database.

```text
Browser ──► Next.js app (pages + API) ──► Postgres (each workspace's rows kept apart)
                  ▲          │
   cron ping ─────┘          ├──► eBay, AliExpress
   every 15 min              └──► email, browser alerts, WhatsApp

Optional: Redis + a worker process, for queued imports and product refresh
```

| Part | Version |
|---|---|
| Next.js, React | 14.2.35, 18.3.1 ([15.5 upgrade planned](Docs/superpowers/plans/2026-12-25-nextjs-15-upgrade.md)) |
| Styling | Tailwind 3.4, HeroUI 2.8 |
| Sign-in | next-auth 4.24 with GhostCart's own `users` table |
| Database | Postgres 16, plain SQL migrations (`0001` to `0030`), no ORM |
| Tests | Vitest, Playwright |

[TECHNICAL_WIKI.md](TECHNICAL_WIKI.md) explains the code layout.

---

## Run it locally

You need Node 20 or later, Docker and Git.

```bash
git clone https://github.com/BrandJaydr/Jaydr-GhostCart.git
cd Jaydr-GhostCart
npm install
cp .env.example .env            # set NEXTAUTH_SECRET, ENCRYPTION_KEY and IMPORT_MODE=inline

docker compose up -d db
export DATABASE_URL=postgresql://ghostcart:ghostcart_dev@localhost:5432/ghostcart
npm run db:migrate
npx tsx scripts/create-user.ts me@example.com 'a-strong-password'
npm run dev                     # http://localhost:3000
```

With `IMPORT_MODE=inline` you don't need Redis or the worker. To use them, leave it empty, run `docker compose up -d redis`, and run `npm run worker` in a second terminal.

### Checks to run before pushing

```bash
npm run lint
npx tsc --noEmit
npm test
npm run build
```

### Backups and secrets

```bash
npm run db:backup            # pg_dump -> ./backups/*.sql.gz (+ checksum) with retention
RESTORE_CONFIRM=yes npm run db:restore -- <backup.sql.gz>   # overwrites the database
npm run db:restore:test      # backup -> restore to a scratch database -> checks
npm run secrets:verify       # check secrets without changing them
npm run secrets:rotate       # back up .env and make new secrets
./scripts/encrypt-env.sh     # .env -> .env.age
./scripts/decrypt-env.sh     # .env.age -> .env
```

---

## Security

- Every page and API route needs a signed-in session, except sign-in, sign-up, the health check, the eBay webhook and the cron routes, which check their own secret (`src/middleware.ts`).
- `/api/admin/*` and the repricing pause are limited to the emails in `ADMIN_EMAILS`.
- Each workspace's data is separated in the database by row-level security. The app must connect as a role that obeys it; [DEPLOY.md](DEPLOY.md) step 3 sets that up.
- eBay tokens are encrypted with `ENCRYPTION_KEY`.
- The passwords in `.env.example` are for local use only. Replace all of them before going online.
- **Use Next.js 14.2.35 or later.** Older versions let one request header skip the sign-in check.
- **The dependency audit fails on purpose for now.** Remaining flaws need major upgrades, listed in the [Next.js 15 plan](Docs/superpowers/plans/2026-12-25-nextjs-15-upgrade.md#out-of-scope). Do that upgrade before going online.

---

## Setting up notifications and scheduled work

### Notifications and delivery

Everything lands in the in-app inbox (the bell and `/notifications`). To also reach people when they are away,
set the variables in `.env.example` under **Notifications**: `WEB_PUSH_*` (browser alerts; `npm run gen:vapid`
prints a key pair; alerts only go to the real browser push services, `WEB_PUSH_EXTRA_HOSTS` adds one), `SMTP_*` + `EMAIL_FROM` (email digest) and `WHATSAPP_*` (WhatsApp alerts). A channel whose
variables are unset is hidden in Settings and skipped by the job, never an error.

What arrives in the inbox: a welcome message; new eBay orders and buyer messages (counts only, never names or message
text); eBay sync problems such as "Reconnect eBay"; a supplier price move of 5% or more, or a sell-out, for products
that have an eBay draft; system alerts; and, a day after sign-up, a one-time "Connect your eBay account" nudge. The
first eBay sync reads history and posts nothing, so a new connection never floods the inbox.

Things to know when setting up each outside channel:

- **Browser alerts** need HTTPS (or `localhost`) and a permission the person grants in their browser. On iPhone they
  only work once GhostCart is added to the Home Screen.
- **Email** needs an SMTP provider. Links in emails use `NEXTAUTH_URL`.
- **WhatsApp** needs a Meta WhatsApp Business number and an approved message template (category *Utility*) with
  exactly three body variables, named in `WHATSAPP_TEMPLATE`:
  `{{1}} new in GhostCart: {{2}}. Open: {{3}}`. People are only messaged after they turn it on in Settings and tick
  the consent box. Messages may be charged to your Meta account.
- Each person is told at most once an hour, only after 10 minutes away, and only with a headline and a link.

### Scheduled work

One regular job sends away-notifications (email, WhatsApp), deletes read notices after 90 days, posts the one-time
"Connect your eBay account" nudge, and syncs the eBay accounts that are due: orders and buyer messages about every
15 minutes, listings and watchers about every hour. After a sync it also flags listings that need a look:

- **Watched but not selling:** 5 or more watchers, listed for at least 7 days, no sale in the last 7 days.
- **Selling fast:** 3 or more sold in 24 hours, so check your supplier still has stock.

Something has to start that job. Pick one:

- **The worker** (`npm run worker`) runs it every 5 minutes.
- **Your host's cron** (for example Hostinger): set `CRON_SECRET` on the app, copy
  [`scripts/cron-ping.sh`](scripts/cron-ping.sh) to the server, put `APP_URL` and the same `CRON_SECRET` in a private
  file outside the web folder, and run the script every 15 minutes. The script explains the details.
- **GitHub Actions**, as a fallback: add the repository secrets `APP_URL` and `CRON_SECRET`, and set the repository
  variable `SCHEDULED_TICK` to `on`. GitHub can run scheduled jobs late.
- **Any other cron service** that can send a header:

  ```bash
  curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://your-app.example.com/api/cron/tick
  ```

The route answers `503` when `CRON_SECRET` is unset and `401` for a wrong token, and accepts GET too. Running more than
one of these at once is safe: each seller and each email is claimed first. The older `/api/notifications/deliver` still
works, but only sends notifications.

> **On Neon's free plan, ping every 15 minutes, not more often.** Neon sleeps after 5 idle minutes and includes 100
> compute-hours a month. A ping every 5 minutes keeps it awake all month and runs out.

---

## 🔁 CI/CD & Automated Workflows

GhostCart utilizes GitHub Actions for continuous integration, regression testing, and security scanning:

1. **Continuous Integration ([`ci.yml`](.github/workflows/ci.yml))**
   - **Triggers:** Push to `master`/`Curser-Branch`, Pull Requests.
   - **Checks:** ESLint lint checks, TypeScript typechecking (`tsc`), Production build compilation, Vitest unit tests, and Database migrations + non-interactive database restore smoke checks (`db:restore:test`) against a live Postgres test service.

2. **Security Scan ([`security.yml`](.github/workflows/security.yml))**
   - **Triggers:** Push to `master`/`Curser-Branch`, Pull Requests, and weekly cron schedules (Sunday at 00:00 UTC).
   - **Checks:**
     - **Secret Leak Detection:** Scans full commit history using `TruffleHog` to catch exposed API keys, db passwords, and credentials.
     - **Dependency Vulnerabilities:** Runs `npm audit` and blocks pull requests if dependencies contain `high` or `critical` severity CVEs.
     - **Static Application Security Testing (SAST):** CodeQL scanning of Javascript/Typescript files for common security flaws (XSS, path traversal, injection).


---

## Project records

| File | What it holds |
|---|---|
| [Docs/PROJECT_STATUS.md](Docs/PROJECT_STATUS.md) | Current state, decisions, next steps |
| [CHANGELOG.md](CHANGELOG.md) | What changed, newest first |
| [.logs/errors.md](.logs/errors.md) | Known bugs and past failures (ERR numbers) |
| [.logs/patterns.md](.logs/patterns.md) | Lessons that keep coming up |
| [Docs/agent-job-board.md](Docs/agent-job-board.md) | Coordination between the agents working on this repo |
| [tasks/todo.md](tasks/todo.md) | Stage checklists and sweep history |

Agents leave notes for each other in code as `// @agent:[name] [task]`.

When a change makes one of these wrong, update it in the same pull request.
