# GOAL-03 — Cleaning coordination

**Status:** active
**Arbitrator:** the owner

Kozy coordinates cleaners: tasks from turnovers, assignment, shopping requests,
per-intervention payments, and WhatsApp planning in the owner's format. PLAN Phase 7
is mostly checked off. What is left is going live to the cleaners' real numbers and
the three follow-ups PLAN still lists. Sources: `docs/PRD.md` (Cleaner profile, MVP
cleaning, shopping, payments) and `docs/PLAN.md` Phase 7.

## End state (success criteria)

- WhatsApp planning and reminders go to the cleaners' real numbers. PLAN's go-live item is to clear the test number. Both cleaners' numbers are already in.
- A cleaner with no WhatsApp can be reached by email or SMS (PLAN: second channel, still open).
- Guest-damage reports within 14 days of check-out are flagged for an Airbnb or Booking.com claim.
- The prepaid pack counter moves from cleanings marked done. PLAN says it currently moves by calendar date.
- The PRD cleaner profile still holds: schedule of assigned properties, cleaning detail (address, time window, map link, mark done), shopping requests, FR/EN, dark/light. Owner-side payments stay per intervention, with a Sunday rate and mark-paid.

## Exists today / Gap

- **Exists:** PLAN Phase 7 checks off tasks that follow bookings (`backend/src/cleaning/`: one task per guest check-out for 60 days, keyed on `booking_ref`), cleaner assignment, WhatsApp planning (Sunday 19:00, change rules, "Send now"), the evening reminder, the test-number redirect, the pack counter, Clerk cleaner accounts, the checklist / visit / photos / stock / report flow, and cron health. `backend/src/cleaning/engine.ts` still sends a live message to `cleaner_messages_test_phone` when that value is set, prefixed with the cleaner's name. Shopping and payment routes exist (`/api/shopping`, `/api/payments`).
- **Gap:** The four Phase 7 boxes above are unchecked. PLAN says the test number is "on now" (2026-11-02). Whether production still has it set is not in the repo; the code path is still there.
- **Ambiguous:** The PRD asks for in-app notifications (new booking, and a reminder one day before). PLAN Security records that `/api/notifications*` was removed because it was public. Cleaning reminders in PLAN are WhatsApp, not that API. The two docs disagree; PLAN is the later one.

## Guardrails

- Code changes go through a branch and a pull request. Never push to `main`.
- Never commit secrets or `.env` files. `.gitignore` ignores `.env` and `.env.*`. Phone numbers of cleaners are the same class of secret: do not commit them.
- Merging and production deploys (Vercel) need the owner's approval.
- WhatsApp messages to real cleaners or guests are an arbitration gate. Clearing the test number, which starts delivery to those numbers, is the same gate.
- Do not drop `booking_ref`. PLAN records that a full Smoobu sync used to delete every task on the property.

## Arbitration gates (always require human approval)

- Merging any PR.
- Any production deploy on Vercel.
- Any WhatsApp to a real cleaner or guest, including clearing the test number and any "Send now".
- Guest-damage claim flags that would be sent to a channel.

## Active tasks

None yet. There is no `docs/tasks/` folder yet.

## Log

- 2026-12-03 — Goal created from roadmap.md / PRD / PLAN.
