# Deploying GhostCart for human testing ($0)

This sets up a private pilot that testers can use from a browser:
**sign in → dashboard → import → review → listing draft → CSV export.**

| Piece | Free service | Why |
|---|---|---|
| Next.js app | **Vercel Hobby** | Native Next.js hosting, HTTPS, preview URLs |
| Postgres | **Supabase Free** (just used as Postgres) | 500 MB, pooled connections, works with the existing `pg` code and SQL migrations |
| Queue / worker | *none* | `IMPORT_MODE=inline` runs imports inside the request, so Redis and the BullMQ worker aren't needed for the pilot |

> GhostCart doesn't use the Supabase SDK, Supabase Auth or Supabase's API.
> Supabase is only the Postgres host. Users live in GhostCart's own `users`
> table, and RLS policies isolate each workspace.

Expect about 20 minutes. You need Node 20+, a GitHub account, and the repo pushed to GitHub.

---

## 1. Create the database (Supabase)

1. Go to <https://supabase.com> → **New project**. Pick a region close to your testers and save the database password it generates.
2. **Project Settings → Database → Connection string**, copy two URIs:
   - **Direct / Session** (port `5432`): used from your machine for migrations.
   - **Transaction pooler** (port `6543`): used by Vercel.

## 2. Run migrations from your machine

```bash
# in the repo
npm ci
export DATABASE_SSL=true
export DATABASE_URL='postgresql://postgres.<project-ref>:<db-password>@aws-0-<region>.pooler.supabase.com:5432/postgres'
npm run db:migrate          # applies 0001 … 0022
```

## 3. Create a login role for the app (important for tenant isolation)

The table owner (`postgres`) **bypasses row-level security**. The app has to
connect as a separate role that is subject to RLS. In Supabase, open **SQL Editor** and run:

```sql
CREATE ROLE ghostcart_web LOGIN PASSWORD 'choose-a-long-random-password' NOBYPASSRLS;
GRANT ghostcart_app TO ghostcart_web;   -- ghostcart_app is created by migration 0003
```

The app's connection string then uses that role through the transaction pooler
(Supabase's pooler expects `<role>.<project-ref>` as the username):

```
postgresql://ghostcart_web.<project-ref>:<that-password>@aws-0-<region>.pooler.supabase.com:6543/postgres
```

## 4. Create the first tester account(s)

You can create accounts yourself:

```bash
# still using the postgres DATABASE_URL from step 2
npx tsx scripts/create-user.ts tester1@example.com 'a-strong-password' "Tester One" "Tester One's Shop"
```

Running it again for the same email resets that user's password. Each new email gets its own workspace.

You can also let testers sign up themselves with an invite code (step 5, `SIGNUP_INVITE_CODE`).

## 5. Deploy the app (Vercel)

1. <https://vercel.com/new> → import the GitHub repo. The framework is detected as Next.js, so keep the default build settings.
2. Add these **Environment Variables** before the first deploy:

| Name | Value |
|---|---|
| `DATABASE_URL` | the `ghostcart_web` pooler URL from step 3 (port 6543) |
| `DATABASE_SSL` | `true` |
| `DATABASE_POOL_MAX` | `3` |
| `NEXTAUTH_SECRET` | output of `openssl rand -base64 32` |
| `NEXTAUTH_URL` | `https://<your-project>.vercel.app` (fill in after the first deploy, then redeploy) |
| `IMPORT_MODE` | `inline` |
| `SIGNUP_INVITE_CODE` | *optional*: a code you give testers so they can create their own workspace. Leave it unset to disable sign-up |
| `ADMIN_EMAILS` | *optional*: comma-separated emails allowed to call `/api/admin/*` |

3. Click **Deploy**. When it finishes, open the URL, sign in, and run the flow.

Redis, eBay, AliExpress and AI keys are **not** needed for the pilot.

## 6. What testers can do

1. **Sign in** (or **Create workspace** with the invite code).
2. **Dashboard**: stat widgets, a 14-day import chart, the pipeline, recent activity.
3. **Import**: pick *Demo supplier*, then click *Use a sample URL* (or paste any URL). The demo supplier returns a realistic product picked deterministically from the URL.
4. **Review**: edit title, description, cost and availability, then **Approve**.
5. **Create listing draft**: prefilled title, description, images and a suggested price, with live profit and fee estimates. **Save & mark ready**.
6. **Export CSV** from the draft or from Listings (all listings), ready for eBay's bulk upload tool.

Light/dark/system theme is in the top bar. Sign out is in the avatar menu.

## Notes and limits

- **Free tier pauses**: Supabase pauses free projects after about a week with no activity. Click *Restore* in the dashboard if testers report the app can't reach the database.
- **Real suppliers**: the *AliExpress* option needs API keys. *CSV feed* needs `CSV_FEED_URL`. Use the demo supplier for testing.
- **Login lockout**: 10 failed attempts for one email within 15 minutes blocks that email temporarily (per server instance).
- **Going beyond the pilot**: switch `IMPORT_MODE` off and run `npm run worker` with a `REDIS_URL` to use the durable BullMQ queue.

## Local run (same setup)

```bash
docker compose up -d db                       # or any Postgres 16
export DATABASE_URL=postgresql://ghostcart:ghostcart_dev@localhost:5432/ghostcart
npm run db:migrate
npx tsx scripts/create-user.ts me@example.com 'a-strong-password'
NEXTAUTH_SECRET=dev-secret IMPORT_MODE=inline npm run dev
```
