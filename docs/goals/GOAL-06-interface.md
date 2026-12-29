# GOAL-06 — Owner and cleaner interface

**Status:** active
**Arbitrator:** the owner

PLAN Phase 6 is a mockup-first rebuild of the owner and cleaner screens: light and
dark, mobile first, then the screens the later phases add (Inbox, Pricing, ROI).
Build v1 of the tokens, header, and five-tab nav is checked off. What is left is the
calendar and results redesign, the logo, a pass over every screen, and the debug
files still sitting in the repo root. Sources: `docs/PLAN.md` Phase 6 and Phase 8
(daily brief), and `docs/PRD.md` (navigation). PRD's four-tab bar and PLAN's five-tab
bar disagree; see the gap.

## End state (success criteria)

- Calendar and Results are redesigned, not only re-coloured. Booking bars no longer use the old channel hexes.
- Imported bookings are confirmed against a known Smoobu cancellation. PLAN's note: `status` was null on all 804 imported bookings, and the full sync already drops `type: cancellation`.
- Logo set PLAN names: a mark in light and dark from 16 px to 512 px, then `favicon.svg`, PWA 192 and 512 including maskable, `apple-touch-icon`, and `Logo.tsx`. `index.html` no longer points icons at `/kozy/`.
- Every owner screen (dashboard, calendar, properties, analytics, cleaners, payments, settings) and the cleaner screens have been audited.
- One token set and one component set (shadcn/ui is already the stack). Icons have labels. One primary action per screen.
- New screens exist for Inbox (GOAL-02), Pricing (GOAL-04), and ROI (GOAL-05), each mockup-first.
- Debug and screenshot scripts and PNGs are gone from the repo root.
- PLAN Phase 8's daily brief exists: arrivals, departures, cleanings, unanswered messages, price changes.

## Exists today / Gap

- **Exists:** PLAN checks off colour tokens (`frontend/src/index.css`), Inter, the header (language, theme, role, account), a five-tab nav (Today, Calendar, Messages, Results, More; Properties under More and the desktop sidebar), the Today and Messages screens, other screens moved onto the tokens, and emoji replaced by icons. `Logo.tsx` and `frontend/public/favicon.svg` exist.
- **Gap:** Calendar and Results redesign, the screen audit, the three new screens, and the daily brief are unchecked. The repo root still has screenshot scripts and PNGs (`screenshot.js`, `take-*-screenshot.js`, `TASK-*.png`, `kozy-*.png`, and others). PLAN's logo item is still open.
- **Code vs PLAN:** PLAN says the favicon is a house emoji, both PWA icons are 1×1 placeholders, and `index.html` points icons at `/kozy/`. The emoji favicon and the `/kozy/` links are still true (`frontend/public/favicon.svg`, `frontend/index.html`). `pwa-icon-192.png` is still 1×1. `pwa-icon-512.png` is a real 512×512 PNG, so the "both icons are 1×1" line is stale for that file. `Logo.tsx` is a Lucide house icon plus the word "kozy", not an image mark.
- **Ambiguous:** PRD navigation is a bottom bar of 4 tabs. PLAN build v1, which is later, shipped 5 tabs and checked that off. This goal keeps the 5-tab nav. PRD Step 2 lists push notifications; PLAN does not, and PLAN Security records that `/api/notifications*` was removed. The docs do not say whether push notifications are still wanted.

## Guardrails

- Code changes go through a branch and a pull request. Never push to `main`.
- Never commit secrets or `.env` files. `.gitignore` ignores `.env` and `.env.*`.
- Merging and production deploys (Vercel) need the owner's approval.
- WhatsApp messages to real cleaners or guests are an arbitration gate. A UI change does not send one.
- PLAN Phase 6: mockup first, then build, in light and dark, mobile first. A new screen (Inbox, Pricing, ROI) waits for the owner's feedback on a mockup.
- Do not reopen the public seed, reset, or dev routes, or the public notifications API. PLAN Security closed those.

## Arbitration gates (always require human approval)

- Merging any PR.
- Any production deploy on Vercel.
- Approving a mockup before a new screen is built.
- Any WhatsApp to a real cleaner or guest.

## Active tasks

None yet. There is no `docs/tasks/` folder yet.

## Log

- 2026-12-03 — Goal created from roadmap.md / PRD / PLAN.
