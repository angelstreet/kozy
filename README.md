# 🏠 Kozy

Open-source property management for short-term rental owners.

Manage your properties, coordinate cleaners, track payments — all in one clean app.

## Try the demo

Open **https://kozy-steel.vercel.app/?demo=1** as the host, or **https://kozy-steel.vercel.app/?demo=cleaner** as the cleaner. No account is
needed. Everything works on made-up homes, guests and cleanings; it runs in your browser and nothing is sent to anyone.

## Features (MVP)

- 📅 **Calendar** — Advanced views: timeline Gantt (multi-property rows, horizontal bars, upcoming check-ins), week/month with filters/modals/source colors/continuation indicators; popover details; iCal + primary Smoobu API sync (encrypted keys, full property/bookings sync); Moobu/Smoobu-style UX redesign V2 (gradients, shadows, typography, chips); mobile-optimised filter bar (icon-only toggle, viewport-friendly)
- 📊 **Analytics** — Revenue & booking trend charts (area charts via Recharts); filter by property and period (30d / 3m / 6m / 1y); breakdown by source (Airbnb, Booking.com, Smoobu, Direct) with deduplication logic; owner-only page accessible from sidebar
- 🧹 **Cleaning coordination** — Assign cleaners to properties, track task status
- 👥 **Cleaners management** — Full CRUD for cleaners (list, add, edit, delete); cleaner detail page with property assignment manager (primary/backup roles); accessible from More page (`GET /cleaners`, `PUT /cleaners/:id`, `DELETE /cleaners/:id`, `GET/PUT /cleaners/:id/assignments`)
- 🔔 **Notification system** — Weekly notifications for cleaners; bell icon with unread badge in Sidebar and BottomNav; `/c/notifications` route with mark-as-read support (`GET /api/notifications`, `PATCH /api/notifications`, `POST /api/dev/seed`)
- 💶 **Payments** — Per-intervention tracking, Sunday rates, mark as paid
- 🏗️ **Travaux (Renovation Works)** — Track renovation costs per property with automatic cashflow impact calculation
- 🛒 **Shopping requests** — Cleaners flag what's needed, owners resolve
- 🌍 **Multi-language** — French & English
- 🌙 **Dark mode** — Because why not
- 📱 **Mobile-first PWA** — Works on any phone, no install needed; compact dashboard and property cards for optimal mobile UX

## Profiles

| Feature | Owner | Cleaner |
|---------|-------|---------|
| Dashboard | ✅ | — |
| Calendar | ✅ | — |
| Properties | ✅ (CRUD) | 👀 (read-only, assigned only) |
| Cleaning tasks | ✅ | ✅ (assigned only) |
| Payments | ✅ | 👀 (own earnings) |
| Shopping requests | ✅ (resolve) | ✅ (create) |
| Analytics | ✅ | — |
| Notifications | — | ✅ (own) |
| Cleaners mgmt | ✅ (CRUD + assign) | — |

## Tech Stack

- **Frontend:** React 18 + TypeScript + Tailwind CSS
- **Backend:** Node.js + Hono
- **Database:** Turso (libSQL) in production, a local SQLite file in development
- **Deployment:** Vercel (serverless adapter)
- **Auth:** Clerk
- **PWA:** Vite PWA plugin

## Getting Started

You need Git and Node.js 22 or newer (tested on 24). No account, key or database to set up.

```bash
git clone https://github.com/angelstreet/kozy.git
cd kozy
npm install
npm run dev
```

Open http://localhost:3002/kozy/. You are the owner, with no sign-in, and the app answers on your machine only.

To try it with demo homes, bookings and cleanings, in a second terminal: `npm run seed`.

**Using an AI agent?** Ask it: *"Clone https://github.com/angelstreet/kozy, read AGENTS.md and install it locally."*
[AGENTS.md](AGENTS.md) has the checks, the settings and the common problems.

## Deployment

Kozy runs on Vercel, with a Turso database and Clerk sign-in. The steps are in [docs/DEPLOY.md](docs/DEPLOY.md).

## Project Structure

```
kozy/
├── frontend/          # React app (Vite)
├── backend/           # API (Hono) and its tests
├── api/               # Vercel entry point for the API
├── scripts/           # Local setup, demo data, scheduled jobs
├── docs/              # Product, goals, API, deployment
└── AGENTS.md          # Guide for AI agents
```

## Integration

Kozy integrates with ClawBox/OpenClaw for AI-powered property management. See [docs/CLAWBOX-INTEGRATION.md](docs/CLAWBOX-INTEGRATION.md) and [docs/api.md](docs/api.md).

## Contributing

This is an open-source project. PRs welcome!

## License

Copyright (C) 2026 angelstreet

Kozy is licensed under the [GNU Affero General Public License v3.0 only](LICENSE) (AGPL-3.0-only).

You may use, modify, and self-host it, including commercially. If you distribute Kozy, or let users interact with a modified version over a network, you must offer those users the complete corresponding source code under the same license.
