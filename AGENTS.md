# Kozy: guide for AI agents

Kozy is an open-source web app (AGPL-3.0) for owners of short-term rentals: calendar, bookings, cleaners, guest
messages, payments, prices and analytics. It has two roles, owner and cleaner. It can sync with Smoobu, iCal and
PriceLabs, all optional.

## Install it locally

When a user asks to install or try Kozy, this is all of it. Do not ask them for keys: none is needed.

1. Check `node -v`: 22 (from 22.12) or 24. Ports 3002 and 5002 must be free.
2. Run:
   ```bash
   git clone https://github.com/angelstreet/kozy.git
   cd kozy
   npm install
   npm run dev      # keeps running: start it in the background
   ```
   The first start creates `backend/.env` (with a generated `ENCRYPTION_KEY`) and the database `backend/db/kozy.db`.
3. Check both parts, the second one through the frontend proxy:
   ```bash
   curl -s http://127.0.0.1:5002/api/me                                              # {"role":"owner"}
   curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3002/kozy/api/properties  # 200
   ```
4. Optional demo data, only if the user wants it: `npm run seed`. It refuses to run if there is already a home or a cleaner, or a remote database.
5. Tell the user to open **http://localhost:3002/kozy/** (the `/kozy/` part is required). There is no sign-in.

To see the cleaner's view with the demo data: use the two arrows at the top of the app, or sign out and sign in with
`cleaner@example.com` / `user` (the owner is `owner@example.com` / `user`). These logins only exist without Clerk.

`/api/messaging/preview` answers 500 until a Smoobu key is entered: expected, the app shows "Connect Smoobu" instead.

To put it online for real use: [docs/DEPLOY.md](docs/DEPLOY.md).

### If it fails

| Symptom | Cause and fix |
|---|---|
| `ENCRYPTION_KEY not found` | The API was started without `npm run dev`. Use it, or export a key of 64 hex characters |
| `.env: not found` or `bad option: --env-file` | Node is too old, or `tsx` was called directly. Use `npm run dev` with Node 22.12+ |
| `EADDRINUSE`, or Vite picks another port | Something already uses 5002 or 3002. The proxy target (5002) is in `frontend/vite.config.ts` |
| Page loads but every call fails | The API is down: read the `[be]` lines of `npm run dev` |
| Not reachable from another machine | On purpose: without Clerk there is no sign-in, so it stays on 127.0.0.1. Use an SSH tunnel, or set up Clerk |
| `Unsupported state` or decryption errors | `ENCRYPTION_KEY` changed after keys were stored. Restore the old one, or enter the Smoobu key again in the app |

## Commands

| | |
|---|---|
| `npm run dev` | Frontend (3002) and API (5002), with reload |
| `npm test` | All tests. No key, network or running app needed |
| `npm run build` | Type check and build of both. There is no linter |
| `npm run seed` | Demo data in an empty local database |

Before saying a change is done: `npm test` and `npm run build`, and look at the page for a UI change.

## Where things are

- `backend/src/index.ts`: app, sign-in guard, and the older routes (properties, cleaners, tasks, payments, Smoobu keys).
- `backend/src/routes/`: the newer routes, one file per subject. Put new ones here and register them in `index.ts`.
- `backend/src/{assistant,cleaning,messaging,pricing}/`: the logic behind those routes. The assistant only proposes
  changes: the owner confirms, and the app calls the normal edit route.
- `backend/src/sites/`, `routes/sites.ts` and `frontend/site.html` + `frontend/src/site/`: the public booking website of each home (`/site/<name>`).
  A second page, without Clerk or the app's styles. `/api/site/*` is public: never return an address (only the contract of an
  approved guest has it), a door code or another guest's data. See
  [the plan](docs/DIRECT-BOOKING-SITES.md).
- `backend/src/law/` and `backend/data/law/`: French housing and labour law for the assistant, copied from the official texts by a
  weekly job. Do not edit them here: the next copy replaces them.
- `backend/src/db.ts` and `migrations/`: schema. Migrations run at startup, so each must be safe to run again.
- `backend/src/clerk-middleware.ts`: with `CLERK_SECRET_KEY`, Clerk; without it, the `X-Local-User-Id` header, or `dev-user`.
- `frontend/src/App.tsx`: pages and routes. `pages/owner/` and `pages/cleaner/` are the two roles.
- `frontend/src/demo/`: the demo (`?demo=1` host, `?demo=cleaner`). It runs the real `backend/src` in the browser on made-up data. See
  [docs/DEMO.md](docs/DEMO.md), above all when the backend starts using a new Node module or outside service.
- `frontend/src/clerk.ts`: `clerkEnabled`. Use it instead of reading the key: it is false in the demo.
- `frontend/app-version.ts` and `src/lib/appVersion.ts`: the version shown in More, and the update. The last number is the latest merged pull request.
- `frontend/public/kozy.apk`: the Android app, a shell around the live site. See [docs/ANDROID.md](docs/ANDROID.md).
- `frontend/src/i18n/`: texts in English and French. Always change both files.
- `api/index.ts` and `vercel.json`: production entry point. `scripts/openclaw/`: the owner's own scheduled jobs.
- `scripts/whatsapp/`: the WhatsApp sender (QR link, runs on an always-on machine). See its README.

Settings are described in `backend/.env.example` and `frontend/.env.example`.

## Rules

- Several owners share one database: every query on a home or its data must be limited to the signed-in user.
  Follow `ownsProperty` in `backend/src/index.ts`; `routes/property-access.test.ts` shows how to test it.
- Frontend calls use `API_BASE` (`frontend/src/apiBase.ts`), never `/api` directly: the app also runs under `/kozy/`.
- Backend imports end in `.js`, even for `.ts` files (ES modules).
- With a real Smoobu key, editing a booking or sending a message reaches real guests and calendars. Never do it to test.
- `POST /api/seed` and `/api/reset` wipe every table. Never call them with `TURSO_DATABASE_URL` set to real data.
- Never commit `.env` files or keys. Work on a branch and open a pull request; `main` goes live on Vercel.

## More

[Product](docs/PRD.md) (the original plan, partly outdated) · [Goals](docs/goals/README.md) · [Leaving Smoobu](docs/SMOOBU-MIGRATION.md) and [the Repull plan](docs/REPULL-PLAN.md) (proposed) ·
[Booking sites](docs/DIRECT-BOOKING-SITES.md) (being built) · [More platforms](docs/MORE-PLATFORMS.md) (proposed) · [Sign-in](docs/AUTHENTICATION.md) · [Integration API](docs/api.md) · [Demo](docs/DEMO.md) · [ClawBox](docs/CLAWBOX-INTEGRATION.md)
