# GOAL-04 — Pricing that replaces PriceLabs

**Status:** active
**Arbitrator:** the owner

PriceLabs pushes daily prices to Smoobu today. Kozy computes the daily price and the
minimum stay, shows them beside the current Smoobu rate, and only later pushes them
with `POST /api/rates`. Smoobu stays the pipe. PriceLabs is cancelled only after Kozy
has matched or beaten it for a full month. Sources: `docs/PLAN.md` Phase 4 and Phase 8
(price-preview). `docs/PRD.md` Step 2 says "PriceLabs integration", which is the
opposite direction; PLAN is later and this goal follows PLAN. `roadmap.md` V1 lists a
pricing automation engine as out of scope for the analytics work; the analytics view
of demand is GOAL-05.

## End state (success criteria)

- Shadow mode: Kozy computes a daily price and a minimum stay per property for 365 days and shows them next to the current Smoobu rate (`GET /api/rates`). Nothing is pushed.
- Inputs are the ones PLAN names: own history (ADR, occupancy by month and weekday), booking pace versus the same date last year, lead time, season, school holidays (zones A/C), events (Disneyland, Marseille / Aix), gap nights, last-minute discounts, and min/max guardrails per property.
- A 4–6 week comparison of Kozy versus PriceLabs versus what actually booked.
- Push via `POST /api/rates` (price and minimum stay), an owner switch per property, a daily job, and an audit log.
- PriceLabs cancelled once Kozy has matched or beaten it for a full month.
- The PriceLabs account cleaned up. PLAN's snapshot (2026-11-01): 7 listings tracked, only 3 push.
- PLAN Phase 8's price-preview integration action exists.

## Exists today / Gap

- **Exists:** Nothing in this repo calls `/api/rates` or computes a daily price. PLAN Phase 4 is entirely unchecked. The integration actions are read-only and have no price-preview.
- **Gap:** The whole phase. Roadmap gap 4 (booking window, pickup pace, weekday versus weekend, discount effectiveness, seasonality, dynamic pricing recommendations) names related analytics; those views belong to GOAL-05 unless the owner ties them to this engine.
- **Ambiguous:** The PRD's "PriceLabs integration" can be read as connecting to PriceLabs rather than replacing it. PLAN Phase 4 is explicit about replacement. This goal follows PLAN until the owner says otherwise.

## Guardrails

- Code changes go through a branch and a pull request. Never push to `main`.
- Never commit secrets or `.env` files. `.gitignore` ignores `.env` and `.env.*`.
- Merging and production deploys (Vercel) need the owner's approval.
- WhatsApp messages to real cleaners or guests are an arbitration gate.
- Shadow mode until the owner switches a property on. No `POST /api/rates` without that switch and an approved task.
- Keep the per-property min/max guardrails PLAN names. Do not drop them to force a push.
- APIs only. PLAN rules out browser automation against PriceLabs or the channels.

## Arbitration gates (always require human approval)

- Merging any PR.
- Any production deploy on Vercel.
- Any `POST /api/rates`, any per-property push switch, and cancelling PriceLabs.
- Any WhatsApp to a real cleaner or guest.

## Active tasks

None yet. There is no `docs/tasks/` folder yet.

## Log

- 2026-12-03 — Goal created from roadmap.md / PRD / PLAN.
