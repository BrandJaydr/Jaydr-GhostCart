# UI tweak plan (from the design cheat sheet)

Status (2026-12-25): phases A to D are done and on `master`. Phase E is in progress; its table shows each item. Source: "Vibecoded App Research" cheat sheet, sections 1–10.
Each item was checked against the current code. An item is listed only if I think it will
improve GhostCart. Cheat-sheet items that don't fit are listed at the end, with the reason.

Section references: S1 = De-slop, S2 = UX & animation, S3 = UX laws, S4 = Slop indicators,
S5 = Unslop, S7 = Practical tips, S8 = UI styles, S10 = Side navigation.

## What already matches (no work needed)

- **Tabular numbers** on prices, stats and counts. Numbers are right-aligned in the variations table (S5 #10).
- **Two-layer shadow** on islands (`--island-shadow`), not one big drop shadow (S7 #4).
- **Grays are already tinted blue**: canvas `#eef1f6`, muted text `#5b6b82` (S7 #1).
- **Visible labels** on form fields. Search boxes use a screen-reader label plus a placeholder, which is the "drop redundant labels" case (S5 #1).
- **Empty state with a next step** on Products ("Import a product") (S7 #9).
- **No bouncing or scroll-fade animations**, and reduced-motion is respected globally (S1 #19, S4 #13).
- **Headlines use `text-balance`** on product titles and the sign-in tagline (S5 #8).
- **One primary action per screen** on most pages (S1 #10, S3 Von Restorff).
- **No pulsing status dots or numbered sections** (S4 #8, #9).

## Phase A — De-slop pass (small, low risk)

**Done (2026-12-18).** Also done in this pass: plain field names and grouped warnings in the review page's data-quality widget, and "Cost needed" in the dashboard's recent imports.

Mostly CSS and copy. About half a day. No behaviour changes.

| # | Where | Today | Change | Cheat sheet |
|---|---|---|---|---|
| A1 | Sign-in brand panel (`AuthFrame.tsx`) | Fake stats "Imported 128 / Approved 96 / Drafts 41" | Remove them. They're made-up numbers on a real product. Show a small, real preview instead (a cropped review-page screenshot) or nothing | S1 #11, #15; S4 made-up stats; S5 show the product |
| A2 | Sign-in brand panel | Two blurred sky/violet glow blobs | Remove | S1 #3, #4 |
| A3 | Sign-in tagline | "From supplier catalog to marketplace listing, in one calm workspace." | Say what it does: "Import supplier products, check them, and export eBay-ready listings." "Calm" is the same filler as "quiet" | S1 #7, #8; S4 #7 |
| A4 | Brand mark, avatar, dashboard chart, pipeline bars, page background | Sky → violet gradients everywhere | One hue (the sky accent). Chart: solid bars, with today's bar darker. Pipeline: solid accent bars. Background: drop the violet glow and keep one faint sky tint, or go flat | S1 #1, #20; S7 #6 |
| A5 | Sidebar section headers, palette group headers, marketplace name | Tiny ALL-CAPS labels ("WORKFLOW", "COMING NEXT", "PRODUCTS", "EBAY") | Sentence case at normal size: "Workflow", "Coming next", "Products", "eBay" | S1 #16 |
| A6 | Every widget title, plus every row in "Recent listings" | An icon in a tinted box (`.icon-chip`) | Remove from widget titles; the title text is enough. Remove from list rows. Keep icons only where they tell rows apart (the palette) | S1 #17; S5 #6 |
| A7 | Dashboard "Pipeline" widget | Uses an arrow as its title icon | Removed with A6. Keep the arrow only on the "Review products →" link, where it means "go there" | S4 #1 |
| A8 | Toasts | Colored left border stripe (`border-l-4`) | Drop the stripe; the colored icon already shows the type | S4 #10 |
| A9 | Import page, Demo supplier | Sparkles icon | A neutral icon (e.g. a box or flask). Sparkles reads as "AI" and this isn't AI | S4 #5 |

## Phase B — Forgiving inputs, feedback, hit areas (usability)

About a day. These change behaviour, so each gets a test.

**Phase B done (2026-12-18).** B1 and B2: Parsing lives in `src/lib/input/forgiving.ts`, tested in `src/__tests__/lib/forgiving-input.test.ts`. Invalid fields also get a red border (`.field[aria-invalid='true']`). B3: placeholders live in `src/components/ui/LoadingSkeleton.tsx`; `products/loading.tsx` and `listings/loading.tsx` pick the list or detail shape from the URL, because Next 14.2 doesn't use a `loading.tsx` inside a route group on navigation. B5 also adds a touch-only rule: every `.btn` is at least 44 px tall under `pointer: coarse`.

| # | Where | Today | Change | Cheat sheet |
|---|---|---|---|---|
| B1 | Import URL field | `type="url"` rejects `a.aliexpress.com/_mKeMeJp` (no `https://`) with a browser error | Accept it and add `https://`. Also trim pasted share text ("Check this out! https://…") down to the link | S2 #18 Postel; S3 #13 |
| B2 | Cost (review) and price (draft) fields | `type="number"` rejects "$12.40", "12,40", "12.4 USD" | Text input with `inputMode="decimal"`. Parse money leniently and show the clean value when the field loses focus | S2 #18 |
| B3 | Products, Listings, Dashboard | No `loading.tsx`, so the old page stays on screen with no sign of progress while the server renders | Add island-shaped skeletons (same layout as the page) for each route | S5 #11; S2 #17 |
| B4 | Review and draft "Save" | A toast appears after the save | The button changes in place: "Saving…" → "Saved ✓" (about 1.5 s), so feedback appears within 100 ms, where the user is looking | S2 #17 Doherty |
| B5 | Toast close button, theme toggle, mobile search | The toast "×" is a bare 16 px icon. The toggle and search are 40 × 40 px | Hit areas of at least 44 × 44 px (padding, not bigger icons) | S2 #13, #14 |
| B6 | Dashboard "Recent listings" empty state | Text only, inside a nested box | Add a button ("Review products" or "Open approved products") and drop the nested box | S7 #9; S4 #6 |
| B7 | Review: Reject sits right next to Approve | They're adjacent in the sticky bar | Move Reject to the left side of the bar (`margin-right: auto` on the group). Reject can be undone, so this is lower priority than a true Delete. Apply the same rule to any future Delete | S7 #2 |

## Phase C — Type and color tokens

About half a day. Global, so it needs before/after screenshots in both themes.

**Done (2026-12-19).** C1 uses Geist via the `geist` package (bundled, no Google Fonts request). C2 tightens `text-xl/2xl/3xl` line heights in `tailwind.config.ts`. C3 sets the dark accent to `#7cc4ec` and the dark primary button to `#6cb8e4`. C4 makes `.btn` `rounded-xl`. C5 needed no change.

| # | Where | Today | Change | Cheat sheet |
|---|---|---|---|---|
| C1 | Font | CSS asks for Inter but never loads it. People without Inter installed get their system font, so the app looks different on Windows, Mac and phones | Load one font through `next/font` so every device matches. Not Inter. Candidates: **Geist** (neutral, made for UIs), **IBM Plex Sans** (more character, great numbers) or **Manrope** (friendlier). Use **Geist Mono / Plex Mono** only for SKUs and IDs | S1 #14; S5 #2, #3 |
| C2 | Page and card headings | Default line-height on two-line titles (about 1.33) | `leading-tight` (1.2) on headings, with more space above a heading than below | S7 #3; S1 #12 |
| C3 | Dark mode accent | Bright `#0ea5e9` primary button and `#38bdf8` links glare on the dark canvas (visible on the phone screenshot) | Mute the dark-mode accent (lower saturation, e.g. toward `#7cc4ec`), and keep dark text on the primary button | S7 #8 |
| C4 | Buttons next to fields | Buttons are full pills (`rounded-full`); fields and islands are `rounded-xl` | Give buttons the same `rounded-xl`, so the search field and its Apply button match. Keep full pills only for status badges | S1 #13; S3 similarity |
| C5 | Body weight | Mostly 400 already; check the stat labels and list titles | Keep body text at 400 and reserve 600 for titles and numbers, so emphasis still means something | S1 #16 (expansion) |

## Phase D — Motion with a purpose

About half a day. Everything under 200 ms, ease-out, and off under reduced motion.

**Done (2026-12-19).** Keyframes live in `tailwind.config.ts` (`toast-in`, `toast-out`, `shake`, `fade-in`). D1: `ToastProvider` marks a toast as leaving and removes it 120 ms later. D2: `SignInForm` adds `animate-shake` on a failed sign-in and clears it on `animationend`. D3: the status pill and the decision-bar message are keyed on the status, so they fade in (180 ms) when it changes. D4: the palette is untouched. The existing global `prefers-reduced-motion` rule cuts all of these to almost nothing.

| # | Where | Change | Cheat sheet |
|---|---|---|---|
| D1 | Toasts | Slide and fade in (150 ms) and out (120 ms). Today they appear and disappear instantly | S2 #6, #9 |
| D2 | Sign-in, wrong password | One short horizontal shake of the form island (about 250 ms) alongside the error text | S2 #10 |
| D3 | Approve | The status pill crossfades to "Approved" and the sticky bar's message updates in place, so the end of the review feels finished | S2 #8; S3 peak-end |
| D4 | Command palette | Keep it instant. It's used constantly, so it shouldn't animate | S2 #20 |

## Phase E — Flow and structure

Phases A–D polished individual screens. Phase E is about **the path through the app**: how much a person has to choose, type and remember between "I found a product" and "it's on eBay". Each item has the idea behind it, what it means here, and how we'd check it.

| # | Where | Change | Idea | Status |
|---|---|---|---|---|
| E1 | Sidebar | Show only what works. Settings is now a real page under "Workspace". Fold Jobs and Repricing into one muted "Coming soon" line, or hide them until they ship | Hick's law; Occam's razor | **Done** (Settings 2026-12-19; Jobs and Repricing folded into one line 2026-12-20) |
| E2 | Listing draft | Pre-fill category, condition, policies, handling time and location from workspace defaults | Tesler's law | **Done** (eBay fields Phase 1, 2026-12-19) |
| E3 | Dashboard | "Pick up where you left off": the oldest product waiting for review, the newest unfinished draft, and (after account sync) the listing that needs attention | Zeigarnik effect; serial position | Planned |
| E4 | After "Save & mark ready" | A clear finish: "Ready for eBay", with **Export eBay CSV** as the only primary button | Peak-end rule; goal gradient | **Done** (2026-12-20) |
| E5 | 1024–1279 px screens | Collapse the sidebar to an icon rail so tables and the draft's two columns get room. Keep the floating island at 1280 px and up, and the bottom dock on phones | Responsive density; Fitts's law | Optional |

### The ideas, in plain terms

**E1. Hick's law and Occam's razor: fewer choices, faster decisions.**
- Hick's law says the time to decide grows with the number of options. Every menu item is read, even the greyed-out ones.
- Two "Soon" items under "Coming next" are still read and still look clickable. They also say "this app is unfinished" on every screen.
- Occam's razor, as a design rule: don't add anything that doesn't do work.
- So the sidebar shows the workflow (Dashboard → Import → Products → Listings), then Settings, and nothing else. Future features can sit behind a single quiet "Coming soon" line or appear when they ship.
- How we'd check: testers find Settings without help, and nobody clicks a dead item. Today the "Soon" items are blocked with a tooltip, so a click there means the label misled them.

**E2. Tesler's law (conservation of complexity): someone has to carry the complexity, so let the software carry it.**
- eBay needs about a dozen fields on every listing: category, condition, policies, handling time, location and so on.
- That complexity can't be removed, only moved. Without defaults, the seller types the same eight values on every draft.
- With workspace defaults, they type them once and GhostCart carries them. That's what Settings → Listing defaults now does.
- Item specifics follow the same idea: Brand / MPN / Color are pre-filled from the supplier, so the seller only corrects them.
- How we'd check: the number of fields a tester touches on a second draft (target: price and maybe the title).

**E3. Zeigarnik effect and serial position: unfinished work pulls people back, and the first and last things on a screen are remembered.**
- People remember interrupted tasks better than finished ones, and they want to close them. The Zeigarnik effect is why a "continue where you left off" row works.
- Serial position: the first and last items in a list get the most attention. So the dashboard's top row should be the next action, not a vanity number.
- The row would show at most three cards:
  - "3 products waiting for review", which opens the oldest;
  - "Draft: *Clear phone case*, 2 fields left", which opens it;
  - after account sync, "*Leather wallet* has 14 watchers and no sales", which opens it.
- How we'd check: testers start their next task from that row instead of from the sidebar.

**E4. Peak-end rule and goal gradient: people judge an experience by its best moment and its ending, and they speed up as the finish gets close.**
- Today, marking a draft ready ends with a small toast and the page looks the same. The ending is flat.
- The change: after "Save & mark ready", the checklist widget becomes a clear finish state:
  - a big tick and "Ready for eBay";
  - one primary button, **Export eBay CSV**;
  - a one-line reminder of where to upload it in Seller Hub.
- Goal gradient is why the checklist already counts down ("2 of 12 still to do"). Showing progress makes people finish.
- How we'd check: testers export right after marking ready, without hunting for the export button in the header.

**E5. Responsive density and Fitts's law: use the space the screen has, and keep frequent targets big and close.**
- Between 1024 and 1279 px the 240 px sidebar takes a large share of the width, which squeezes the draft's two columns and the products grid.
- An icon rail (about 72 px, labels in tooltips) gives that width back.
- Fitts's law says bigger, closer targets are faster to hit. The rail icons stay 44 px, and the primary actions stay where they are.
- Optional, because it only matters on laptop-width screens. Worth doing if testers use 13-inch laptops.

### Order

1. ~~E4~~ and ~~E1~~: done.
2. E3, after the eBay account sync, so the third card has real data.
3. E5, only if testers report cramped screens.

## Not adopting (and why)

- **"Everything in a card" (S4 #6)**: the floating islands *are* the chosen theme, so they stay. The fix is narrower: stop putting cards inside cards (Phase A6, B6, and the warning boxes inside "Data quality").
- **Interpuncts (S4 #2)**: in our metadata lines ("AliExpress · 7m ago · 5 images") they separate real data fields, which is a standard and readable pattern. The cheat sheet targets marketing filler such as "macOS · Linux · MIT". Keep them.
- **Switching style (S8, S8B)**: we've committed to floating islands with frosted bars, which sits between Glassmorphism and Swiss clean. Changing styles would undo work for no gain. The S8 checklist rule still applies: commit to the style and don't mix in others.
- **Squash and stretch, anticipation, arcs, follow-through, 3D (S2 #1, #2, #5, #7, #11)**: these suit playful or consumer apps. In a data-entry tool they slow people down.
- **Bigger landing-page CTAs, hero and stat banners (S1 #10b, S6)**: there's no marketing page. If one gets built, revisit S1 and S6.
- **OTP pattern (S9)**: there's no phone or email code verification today. If two-factor sign-in is added, follow it, including one fixed code length.
- **Toast side padding (S7 #7)**: toasts already have 16 px on every side, so no change is needed.

## Suggested order and how each phase is checked

1. **Phase A** first: it's the most visible improvement for the least risk.
2. **Phase B**: it fixes real tester friction (B1 is the AliExpress short link typed without `https://`).
3. **Phase C**: do the font change (C1) with screenshots before and after.
4. **Phases D and E**: alongside feature work.

Every phase is checked the same way: type check, lint, unit tests, the 20-step browser flow, and
screenshots of every page in light, dark and phone sizes, compared before and after.
