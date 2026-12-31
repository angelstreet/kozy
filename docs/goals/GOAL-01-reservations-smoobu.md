# GOAL-01 — Reservations as the source of truth

**Status:** active
**Arbitrator:** the owner

Kozy runs the rentals day to day, and Smoobu stays the channel manager: Airbnb and
Booking.com have no host API, so bookings reach the channels only through Smoobu.
Kozy drives Smoobu through its API (not browser automation) and holds the booking
record the owner works from. Sources: `docs/PLAN.md` (Strategy, Phase 0, Phase 1,
Phase 3, Phase 8 create-booking) and `docs/PRD.md` (property CRUD, iCal, cleaning
tasks created from turnovers).

## End state (success criteria)

- The production database holds the real properties linked to their Smoobu apartments, with the full booking record PLAN Phase 1 names: price details, commission, city tax, guest language, notes.
- Smoobu webhooks (new, changed, and cancelled bookings, and a new guest message) update Kozy instead of polling, and webhook signatures are verified.
- The owner can create, edit, and cancel direct bookings from Kozy (`POST` / `PUT` / `DELETE /api/reservations`) after an availability check (`/booking/checkApartmentAvailability`), including owner blocks, early check-in / late check-out, and guest-count changes.
- A cleaning task follows every such change.
- The legacy `SMOOBU_API_KEY` is deleted everywhere (PLAN Phase 0, left open after 3 Nov 2026).
- PLAN Phase 8's create-booking integration action exists.

## Exists today / Gap

- **Exists:** PLAN Phase 0 is checked off: `backend/src/smoobu-client.ts` signs requests, settings take a key and a secret, and sync uses that client. Property CRUD, iCal sync, and Smoobu sync routes exist. The `booking` table has price, language, notice, channel, guest counts, deposit, and prepayment (`backend/src/migrations/add_smoobu_fields.ts`). Cleaning tasks are keyed on the Smoobu id (`booking_ref`) so a sync does not wipe them. `POST /api/messaging/webhook` exists: it checks `MESSAGING_CRON_SECRET` and then runs the message scheduler.
- **Gap:** PLAN Phase 1 and Phase 3 are still open. No commission or city-tax column is in that migration. No `POST` / `PUT` / `DELETE` for bookings or reservations is in `backend/src/index.ts`. The webhook does not verify a Smoobu signature and does not write the booking. Integration actions are the four read-only ones in `backend/src/integration/actions.ts` (`list_properties`, `get_property_occupancy`, `list_upcoming_turnovers`, `get_cleaning_summary`).
- **Ambiguous:** PLAN Phase 1 still says production holds test data. PLAN Phase 6, same date (2026-11-01), checks off "Owner's 3 properties created in prod Kozy and Smoobu history imported (804 bookings)." The docs do not say which is current. PLAN Phase 1 also still lists turning the `dev` branch into `main` ("dev is 3 ahead, 91 behind"). This checkout is `main`; that count was not re-measured.

## Guardrails

- Code changes go through a branch and a pull request. Never push to `main`.
- Never commit secrets or `.env` files. `.gitignore` ignores `.env` and `.env.*`.
- Merging and production deploys (Vercel) need the owner's approval.
- WhatsApp messages to real cleaners or guests are an arbitration gate.
- Live Smoobu reservation writes wait for an approved task. PLAN's rule is APIs, not browser automation.
- Private listing facts (ids, addresses, door codes) stay out of this public repo. PLAN says they live in the owner's private skill.

## Arbitration gates (always require human approval)

- Merging any PR.
- Any production deploy on Vercel.
- Any live Smoobu write (create, edit, or cancel a reservation) and any WhatsApp to a real cleaner or guest.
- Deleting the legacy API key from a secret store.

## Active tasks

None yet. There is no `docs/tasks/` folder yet.

## Log

- 2026-12-30 — Leaving Smoobu reviewed: [SMOOBU-MIGRATION.md](../SMOOBU-MIGRATION.md), no free partner fits, so Smoobu stays. Decision 2026-12-31: Smoobu stays until a really free solution is found.
- 2026-12-03 — Goal created from roadmap.md / PRD / PLAN.
