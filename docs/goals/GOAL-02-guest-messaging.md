# GOAL-02 — Guest messaging

**Status:** active
**Arbitrator:** the owner

Kozy sends guest messages itself through Smoobu
`POST /api/reservations/{id}/messages/send-message-to-guest`, for every channel
including direct bookings. Smoobu's templates, Guest Guide, and Online Check-in are
not an API, and neither are the channels' scheduled messages. The owner approves
texts before they go live. Anything about money, refunds, dates, or complaints waits
for the owner. Sources: `docs/PLAN.md` (Automatic guest messages, Phase 2, Phase 8
draft-reply). `docs/PRD.md` Step 2 also says "in-app chat (simple, per property)",
which is not the same thing; see the gap.

## End state (success criteria)

- A dry-run week has happened: Kozy shows what it would send, and the owner has approved the texts.
- Messages are live on Airbnb first (PLAN: nothing runs there today), then on Booking.com, and the owner has switched off Booking.com's scheduled messages in the extranet once, so guests are not messaged twice.
- Threads can be read (`GET /api/reservations/{id}/messages`). An inbox shows unanswered messages first, per property, with booking context.
- Drafted replies use the guest's language and a per-property knowledge base (access, wifi, parking, check-in/out, house rules, local tips). The owner approves, then Kozy sends.
- Scheduled messages cover booking confirmation, pre-arrival instructions, a mid-stay check, check-out, and a review request.
- Auto-send stays limited to safe templates.
- PLAN Phase 8's draft-reply integration action exists.

The review-via-Telegram idea is marked "not now" (2026-11-01) and is not part of this end state.

## Exists today / Gap

- **Exists:** PLAN checks off the message engine in `backend/src/messaging/`: modes off / dry_run / live per channel, a send log, and encrypted per-apartment placeholders. A scheduler (`POST /api/messaging/run`, every 10 min via the documented cron) and `POST /api/messaging/webhook` both sit behind `MESSAGING_CRON_SECRET`. The scheduler skips cancelled, blocked, and owner-block bookings. The Messages screen (`frontend/src/pages/owner/Messages.tsx`) sets the mode, toggles rules, shows a 7-day preview, offers quick replies, and shows the log. The UI labels six keys: confirmation, pre_arrival, checkin, checkout_reminder, checkout_day, review (`TEMPLATE_LABELS` in `Dashboard.tsx`). Template bodies are database rows, not files.
- **Gap:** PLAN's dry-run week and go-live are unchecked. No route reads a guest thread. There is no inbox of unanswered messages. The draft-reply integration action does not exist. Phase 2's mid-stay check has no matching label in the UI.
- **Ambiguous:** PLAN says the engine has 5 templates × FR/EN; the UI names 6 keys. The docs do not say which list is complete, or whether production rows match either list. PRD Step 2's in-app chat (per property) is not restated in PLAN. This goal follows PLAN Phase 2 (guest threads through Smoobu) until the owner says otherwise.

## Guardrails

- Code changes go through a branch and a pull request. Never push to `main`.
- Never commit secrets or `.env` files. `.gitignore` ignores `.env` and `.env.*`.
- Merging and production deploys (Vercel) need the owner's approval.
- WhatsApp messages to real cleaners or guests are an arbitration gate. So is a live guest message through Smoobu.
- Do not switch a channel to `live`, and do not call `send-message-to-guest`, until the owner has approved the texts (PLAN's dry-run week).
- Do not auto-send anything about money, refunds, dates, or complaints (PLAN Phase 2).
- Message text that contains door codes stays out of this repo. PLAN says those texts are kept privately.
- Do not leave Booking.com's scheduled messages running once Kozy's versions are live. That extranet switch is manual and owner-owned.

## Arbitration gates (always require human approval)

- Merging any PR.
- Any production deploy on Vercel.
- Approving message texts, switching a channel to `live`, and any send to a real guest.
- Any WhatsApp to a real cleaner or guest.
- Switching off Booking.com scheduled messages in the extranet.

## Active tasks

None yet. There is no `docs/tasks/` folder yet.

## Log

- 2026-12-03 — Goal created from roadmap.md / PRD / PLAN.
