# Next.js 15 Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move GhostCart from Next.js 14.2.35 to 15.5.31 before it goes online, with no change in what a signed-in person sees.

**Architecture:** One pull request into `master`, started after #187 is merged. Upgrade Next, React and the few tools that must move with them, then adapt the code to the one large change: `params` and `searchParams` are now promises.

**Tech Stack:** Next.js 15.5.31, React 19.3.1, next-auth 4.24.15 (unchanged), Vitest 2 (unchanged).

**Spec:** none. The requirement is the dependency audit on `master` plus the [Next.js 15 upgrade guide](https://github.com/vercel/next.js/blob/v15.5.31/docs/01-app/02-guides/upgrading/version-15.mdx).

## Why

14.2.35 is the last 14 release. Critical flaws in its image service (GHSA-2464-fhr4-w9xw, GHSA-2xp9-vwfh-vxw4) and several high ones are fixed only in 15.5.

## What this does not touch: product photos

"Image service" here means one Next.js feature, `/_next/image`, that shrinks pictures for display. GhostCart has never used it. Product photos are saved as web addresses, shown with a plain `<img>` (`src/components/ui/SafeImage.tsx`), and handed to eBay as those addresses in the CSV's `PicURL` column. Switching the service off changes none of that. It closes an address that anyone can call without signing in and that has had critical flaws. If we later want resized pictures, delete one line of config.

## Already tried

On 2026-12-25 the whole change was applied to a throwaway copy of the step 5 branch: types, lint, build and 744 tests passed (26 database tests skipped), and `next`, `postcss` and `sharp` left the audit's high and critical list. Not tried: a real database, signing in, or clicking through the pages. Task 4 covers those.

## Global Constraints

- Versions, exact: `next` `15.5.31`, `eslint-config-next` `15.5.31`, `react` and `react-dom` `19.3.1`, `@types/react` `^19`, `@types/react-dom` `^19`, `@testing-library/react` `^16.3.3`, `@playwright/test` `1.66.1`.
- Overrides: `"postcss": "$postcss"` and `"sharp": "^0.35.5"`. Next 15 alone still pulls a flagged PostCSS, and 0.35.5 is the advisory's floor for `sharp`.
- No `--force` and no `--legacy-peer-deps`: `npm ci` must work as CI runs it.
- Node `>=20.0.0` stays.
- No new features, and no other major upgrades (see Out of scope).

## Review Focus

1. A signed-out or forged-header request still gets 401 on APIs and a redirect on pages (Task 4).
2. Sign-in with `?callbackUrl=//evil.example` still lands on `/dashboard` (Task 4).
3. Product and listing pages load the item named in the address, not an empty screen (Task 4).
4. Filters and paging on Products and Selling still follow the address bar (Task 4).
5. Product photos still show on Products, review and draft pages, and still reach the eBay CSV (Task 1, Task 4).
6. Moving between pages shows fresh data, and feels no slower: Next 15 stops reusing visited pages in the browser (Task 4).

---

### Task 1: Versions, config and the image service

**Files:**
- Modify: `package.json`, `package-lock.json`, `.eslintrc.json`
- Create: `next.config.mjs`
- Test: `src/__tests__/lib/product-photos.test.tsx`

This task leaves types and the build failing until Task 2. Commit them together.

- [ ] **Step 1:** Set the versions and overrides from Global Constraints, then run `npm install`. Expected: exit 0 with no `ERESOLVE` error.
- [ ] **Step 2:** Create `next.config.mjs` exporting `{ images: { unoptimized: true } }`, with a comment: the app shows no `next/image` pictures, so the image service stays off. It is reachable without signing in (`src/middleware.ts` skips `_next/image`).
- [ ] **Step 3:** Add `"next-env.d.ts"` to `ignorePatterns` in `.eslintrc.json`. Next 15.5 writes a line into it that the lint rules reject.
- [ ] **Step 4:** Add a guard test, `product photos do not use the image service`: `SafeImage` renders an `<img>` whose `src` is exactly `https://ae01.alicdn.com/kf/a.jpg`, and `listingsToEbayCsv` for a draft with two photo addresses puts both, joined by `|`, in `PicURL`. Expected: passes before and after the upgrade.
- [ ] **Step 5:** Run `npm ls next react react-dom sharp postcss`. Expected: one version of `next` and `react`, `sharp` at 0.35.5 or later, nothing marked `invalid`.

### Task 2: Promise `params` and `searchParams`

**Files:**
- Modify routes, under `src/app/api/`: `jobs/[id]`, `jobs/[id]/retry`, `notifications/[id]`, `products/[id]` and its `refresh`, `corrections`, `review-status`, `approve`, `alerts/[id]/ack`, `listings/[id]` (each `route.ts`)
- Modify pages: `src/app/(auth)/sign-in/page.tsx`, `src/app/(dashboard)/selling/page.tsx`, `.../products/page.tsx`, `.../products/[id]/review/page.tsx`, `.../listings/[id]/draft/page.tsx`
- Modify: `.../products/[id]/review/client.tsx`, `.../listings/[id]/draft/ListingDraftEditor.tsx`
- Test: `src/__tests__/api/` `products`, `products-stage2`, `jobs`, `listing-fields-routes`, `notifications-inbox` (`.test.ts`)

**Interfaces:**
- Produces: every dynamic route handler takes `{ params }: { params: Promise<{ id: string }> }`; every page takes `params` or `searchParams` as a `Promise` and awaits it.

- [ ] **Step 1:** In the five test files pass `{ params: Promise.resolve({ id: … }) }` instead of `{ params: { id: … } }`.
- [ ] **Step 2:** Run `npx vitest run`. Expected: FAIL in `jobs`, `products-stage2`, `listing-fields-routes` and `notifications-inbox`.
- [ ] **Step 3:** Change the routes and pages to the signature above. Make the two server pages with `params` `async`.
- [ ] **Step 4:** Give both `useRef<ReturnType<typeof setTimeout>>()` calls an initial `undefined` (React 19 types require an argument).
- [ ] **Step 5:** Run `npx vitest run`. Expected: all pass. `npx tsc --noEmit` still fails on the two admin routes, which Task 3 fixes.
- [ ] **Step 6:** Commit Tasks 1 and 2.

### Task 3: The two admin actions that never worked

`PATCH` in `api/admin/beta-users/route.ts` and `api/admin/feature-flags/route.ts` reads an ID from the address, but neither file sits in an ID folder, so both actions have always failed. Next 15's build refuses this. Nothing in the app calls them yet.

The owner wants both for the beta, so they are fixed, not removed. This task only makes the two actions work. Flags still won't control anything until code reads them, and there is still no admin screen; that is separate work, listed in `Docs/PROJECT_STATUS.md`.

**Files:**
- Create: `src/app/api/admin/beta-users/[id]/route.ts`, `src/app/api/admin/feature-flags/[key]/route.ts`
- Modify: the two parent `route.ts` files (remove `PATCH`; move `FlagUpdateSchema` with it)
- Test: `src/__tests__/api/admin-patch.test.ts`

**Interfaces:**
- Produces: `PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> })` and the same with `{ key: string }`.

- [ ] **Step 1:** Write tests, with `db.query` mocked: `beta-users PATCH updates the row named in the address` (status `accepted`, expect 200 and the id as the last query value); `feature-flags PATCH updates the flag named in the address` (`{ enabled: true }`, expect 200 and the key in the query values); `middleware refuses a non-admin on /api/admin/beta-users/abc` (signed-in non-admin token, expect 403).
- [ ] **Step 2:** Run `npx vitest run src/__tests__/api/admin-patch.test.ts`. Expected: the two `PATCH` tests FAIL (no such module); the middleware test passes, because it guards existing behaviour.
- [ ] **Step 3:** Move each `PATCH` to its new file, awaiting `params`. Do not otherwise change the logic.
- [ ] **Step 4:** Run `npm run lint && npx tsc --noEmit && npx vitest run && npm run build`. Expected: all exit 0.
- [ ] **Step 5:** Commit.

### Task 4: Prove it in a running app, then document

**Files:**
- Modify: `CHANGELOG.md`, `Docs/PROJECT_STATUS.md`, and `README.md`, `TECHNICAL_WIKI.md` and `DEPLOY.md` where they name Next.js 14

- [ ] **Step 1:** Run both CI jobs locally against a fresh Postgres 16 and Redis, as `.github/workflows/ci.yml` does. Expected: all tests pass, including the database ones; restore test passes.
- [ ] **Step 2:** Start the production build with that database. With `curl`: `/api/admin/feature-flags` and `/api/products` return 401, `/dashboard` returns 307, the same with an `x-middleware-subrequest` header, and `/_next/image?url=%2Fsw.js&w=64&q=75` returns 404.
- [ ] **Step 3:** With the pre-installed Chromium, sign up, sign in (once with `?callbackUrl=//evil.example`), import a product, open its review page and listing draft, check its photos show on both and that the exported CSV lists them, filter and page through Products and Selling, open the command palette, the notification bell and dialogs, and switch light/dark. Expected: every Review Focus line holds, and the browser console shows no errors. Screenshot each page before and after the upgrade and compare.
- [ ] **Step 4:** Update the docs, commit, push, open the pull request and wait for its checks. Expected: tests, restore, secret scan and CodeQL pass. The dependency audit stays red for the packages below.

---

## Out of scope

The audit will still fail after this. Remaining high or critical, to plan separately:

| Packages | Reaches the running app? | Fix |
|---|---|---|
| `nodemailer`, and `next-auth` through it | Yes, sends email | Major upgrade; next-auth asks for nodemailer 7 |
| `zod` | Yes, checks input | Major upgrade |
| `ws`, `cross-spawn`, `brace-expansion`, `js-yaml`, `nanoid`, `source-map-js` | Some | `npm audit fix` |
| `vitest`, `vite`, `tinypool`, `jsdom`, `parse5` | No, test tools | Major upgrades |

Next.js 16 is also out of scope: 15.5 is still receiving fixes and is a smaller step.

## Rollback

Revert the pull request. No database changes are involved.
