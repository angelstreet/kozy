# Put your own Kozy online

Kozy runs on Vercel (app and API) with a Turso database and Clerk sign-in. The person deploying needs an account on each.
To only try the app, a local install is enough: see [AGENTS.md](../AGENTS.md).

1. **Turso**: create an empty database; note its URL (`libsql://...`) and a token. Kozy creates the tables itself.
2. **Clerk**: create an application; note the publishable and the secret key. Restrict sign-ups to people
   you trust (Clerk's allowlist or invitations): one Kozy site is meant for one team, not for strangers.
3. **Vercel**: import your fork of the repository. Keep the root folder: `vercel.json` has the build settings.
4. Set these environment variables, then deploy:

| Variable | Value |
|---|---|
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | from step 1 |
| `CLERK_SECRET_KEY`, `VITE_CLERK_PUBLISHABLE_KEY` | from step 2. **Without the secret key the API is open to everyone** |
| `ENCRYPTION_KEY` | `openssl rand -hex 32`. Keep a copy: stored Smoobu and PriceLabs keys cannot be read without it |
| `KOZY_APP_URL` | your address, `https://...`. If missing, links sent to cleaners point to the original author's site |
| `MESSAGING_CRON_SECRET` | optional, a long random text, for the scheduled jobs and the Smoobu webhook |
| `CRON_SECRET` | optional, another long random text: with it, Vercel starts the daily prices by itself (`crons` in `vercel.json`, three times a day: this needs Vercel Pro; on the free plan keep one time a day) |

5. Check: the site shows the Clerk sign-in, and `curl -s -o /dev/null -w '%{http_code}\n' https://<your site>/api/properties`
   answers `401`. If it answers `200`, sign-in is off: fix `CLERK_SECRET_KEY` before adding any data.

`VITE_*` values are read at build time: deploy again after changing them.

Smoobu and PriceLabs keys are entered in the app by each owner, not here. The other scheduled jobs (guest messages, cleaner
WhatsApp messages) need a machine that calls the API; `scripts/openclaw/` shows how the author does it. WhatsApp has its own sender: [scripts/whatsapp](../scripts/whatsapp/README.md).

A lost WhatsApp link is told to the owner by notification (no setup: on by default, once the owner accepts the browser's question) and by email if you set
`RESEND_API_KEY` and `EMAIL_FROM` (see `backend/.env.example`).

Bookings sync from Smoobu by themselves, about once an hour, as long as that machine calls
`POST /api/cleaning/cron/run` (every 10 minutes) with `MESSAGING_CRON_SECRET`. The sync looks 90 days back
(`SMOOBU_SYNC_LOOKBACK_DAYS`).
