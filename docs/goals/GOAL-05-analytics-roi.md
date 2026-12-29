# GOAL-05 — Owner analytics and ROI

**Status:** active
**Arbitrator:** the owner

The owner can see what was earned, what is coming, how each property and channel is
doing, and what it cost. `roadmap.md` (2026-03-10) asks for an Airbnb-style analytics
page: mobile first, four modules (Earnings, Performance, Quality, Reports), built from
Kozy's current data. `docs/PLAN.md` Phase 5 adds net revenue after channel commission,
property costs and yield, channel mix, and cancellation analysis. Roadmap phases 2–4
(pickup and pace, benchmarking, a recommendation feed) stay later phases of this same
goal. Roadmap V1 explicitly leaves market-benchmark ingestion, similar-listing
comparisons, a pricing automation engine, and an autonomous recommendation engine out
of the first slice.

## End state (success criteria)

Roadmap V1, then PLAN Phase 5, then the later roadmap phases.

- Four tabs — Earnings, Performance, Quality, Reports — with the same modules on mobile and desktop. Mobile is the reference layout.
- Earnings: earned this month, upcoming booked revenue, a monthly histogram split by stay overlap (not check-in month only), a distribution donut, a by-property table, and year / next 3 months / next 6 months filters.
- Performance: occupancy, cancellation rate, average stay, ADR, lead time, a by-property table, and channel cards for bookings, nights, and revenue.
- Quality: real review and rating data when Kozy has it. Until then, an empty state that says the review integration is missing, not fake scores.
- Reports: month cards, year cards, and CSV export of the current filtered view. A PDF owner summary only if it stays simple; roadmap V1 allows a placeholder.
- Shared behavior from the roadmap: filters persist in local storage, chart titles and the x-axis match the active window, and property and channel totals reconcile with the rows on screen.
- Roadmap acceptance criteria, as written: each tab understandable in under 5 seconds on mobile, no more than one main chart above the fold, every chart has an explicit time context, every top section has one dominant metric. The existing build passes, and V1 adds no backend dependency unless the owner approves it.
- PLAN Phase 5: net revenue per booking after channel commission (after checking what Smoobu `price` contains); per property, revenue, costs (cleaning, travaux, charges, loan), cash flow, and yield; channel mix and a direct-booking push; cancellation analysis per property and channel.
- Later, as the roadmap's own phases, and not before their conditions: pickup pace, month-over-month and year-over-year, weekday versus weekend, discount and minimum-stay effectiveness, gap nights, low-occupancy alerts (Phase 2); portfolio ranking and RevPAR, and market benchmarks only if a data source is known (Phase 3); a recommendation feed (Phase 4).

## Exists today / Gap

- **Exists:** The page is already tabbed (`frontend/src/components/analytics/`): Earnings, Performance, Quality, Reports. Filters (property, current month, next 3 months, next 6 months, this year, last year) persist in local storage, and the histogram title follows the period. The histogram splits nights across months by stay overlap. Channel cards show bookings, nights, and revenue. Performance shows occupancy, average stay, average rate, and booked nights, plus a by-property table (stays, nights, occupancy, ADR, cleaning, net). Reports exports three CSVs (bookings, properties, monthly revenue). Quality states that review data is missing and shows three data-quality figures (named bookings, channel tagged, cleaning logged). Roadmap's March list of what Kozy already covered — occupancy, average stay, average rate, net cashflow, revenue by property, monthly histogram, property revenue / nights / cleaning / net — is still what the page computes.
- **Gap:** Displayed revenue is nights × `property.rate`, not the booking's price (`Analytics.tsx`). The "Booked revenue" card receives that same total, so it is not a separate upcoming forecast. Cancellation rate is hardcoded `null`, and the channel section says cancellations are unavailable. Lead time is not on the Performance tab. There is no free custom date range beyond those presets (roadmap Phase 1 names one; V1 in-scope names the presets). Quality has no ratings. Reports has CSV buttons, not month cards or year cards, and the copy says PDF and scheduled reports come later. PLAN Phase 5 is unchecked: no commission, loan, yield, or direct-booking push. Roadmap phases 2–4 are not built. These roadmap data requirements are still absent: OTA commission, payouts, review scores, an inquiry funnel, market comparison data.
- **Ambiguous:** The roadmap's acceptance criteria (5 seconds, one chart above the fold) were not re-checked for this file. Net on the property table is revenue minus cleaning payments; earnings net cashflow also subtracts `monthly_charges` and `credit_mensuel`. PLAN Phase 5 asks for a different net (after commission, plus travaux, charges, and loan) and says to verify what Smoobu `price` contains first. The docs do not say which revenue the charts should use. PRD Step 2 "complex payment (invoicing, history export)" is not restated in PLAN Phase 5.

## Guardrails

- Code changes go through a branch and a pull request. Never push to `main`.
- Never commit secrets or `.env` files. `.gitignore` ignores `.env` and `.env.*`.
- Merging and production deploys (Vercel) need the owner's approval.
- WhatsApp messages to real cleaners or guests are an arbitration gate.
- Roadmap V1: no new backend dependency unless the owner explicitly approves it.
- Do not start market-benchmark ingestion until a data source is named. The roadmap says that can expand the project a lot.
- Do not put fake review scores on the Quality tab. The roadmap's fallback is an empty state.
- Pricing pushes and an autonomous recommendation engine are out of roadmap V1. Price pushes are GOAL-04.

## Arbitration gates (always require human approval)

- Merging any PR.
- Any production deploy on Vercel.
- Any new backend dependency for analytics.
- Choosing an external market-data source, and sending any recommendation to a guest or a channel.
- Any WhatsApp to a real cleaner or guest.

## Active tasks

None yet. There is no `docs/tasks/` folder yet.

## Log

- 2026-12-03 — Goal created from roadmap.md / PRD / PLAN.
