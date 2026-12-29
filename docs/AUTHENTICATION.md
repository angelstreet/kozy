# Sign-in

Kozy has two modes, chosen by the Clerk keys. Set both keys or neither.

| | Without Clerk (default, local) | With Clerk (production) |
|---|---|---|
| `CLERK_SECRET_KEY` (API) | unset | `sk_...` |
| `VITE_CLERK_PUBLISHABLE_KEY` (frontend, read at build time) | unset | `pk_...` |
| Who you are | `dev-user`, who sees everything, or `dev-cleaner` in the cleaner's view | the Clerk user, as owner or cleaner |
| Reachable from | this machine only | the network |

## Without Clerk

The app opens as the owner, with no sign-in. After signing out, `owner@example.com` / `user` opens it again.
`cleaner@example.com` / `user` opens the demo cleaner's view (needs `npm run seed`; demo data from
before 29 December 2026 lacks it: delete `backend/db/kozy.db`, restart and seed again). These test logins only switch the view: they protect nothing.

Because there is no protection, the API listens on `127.0.0.1` (`HOST` is ignored) and so do the Vite dev and preview
servers, even with `--host`. To use the app from another machine, set up Clerk or use an SSH tunnel.

## With Clerk

1. Create an application on https://dashboard.clerk.com and copy its two keys.
2. Local: put them in `backend/.env` and `frontend/.env`. Vercel: in the project's environment variables.
3. Vite reads `CLERK_SECRET_KEY` from the shell only. To reach the dev server from another machine, export it before
   `npm run dev`.

The browser sends the Clerk token as `Authorization: Bearer ...` and `backend/src/clerk-middleware.ts` checks it.
`GET /api/me` gives the role: `cleaner` for an account linked from a cleaner invite, `owner` for any other.

## Routes without a Clerk token

- `/api/external/*`: an owner's API token (`GET /api/settings/api-token`), which opens that owner's homes only.
- The scheduled jobs and the Smoobu webhook: `MESSAGING_CRON_SECRET`.
- `/api/invite/*` and `/api/s/*`: the personal link sent to the cleaner.
- `/api/seed`, `/api/reset`, `/api/dev/*`: open, but refused on Vercel and with `NODE_ENV=production`.
