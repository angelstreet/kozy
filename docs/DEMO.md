# The demo

Lets anyone try Kozy as the host and as the cleaner, without an account. Open it from the login page, or with `?demo=1` (host) or
`?demo=cleaner`. The bar at the top changes side, starts again and leaves.

## How it works

The demo has no server. The browser runs the real API code (`backend/src`) on an SQLite database in memory (sql.js), so a change
in the API shows up in the demo without extra work. It is downloaded only when the demo is opened.

| File in `frontend/` | Role |
|---|---|
| `demo-backend.ts` | Vite plugin: gives the backend code browser versions of the Node modules it uses |
| `src/demo/mode.ts` | Is this tab in the demo, and on which side |
| `src/demo/server.ts` | Answers the page's API calls, and does what the scheduled jobs do online |
| `src/demo/store.ts` | Keeps the data in the browser (IndexedDB), shared between tabs |
| `src/demo/seed.ts`, `stays.ts`, `homes.ts` | The made-up data, always dated around today |
| `src/demo/smoobu.ts`, `pricelabs.ts` | Pretend Smoobu and PriceLabs |
| `src/demo/node/` | The browser versions of Node modules |

## Rules

- **Nothing leaves the browser.** Backend code in the demo gets `outsideFetch` as its `fetch`: it answers for the pretend services
  and refuses every other address. A new outside service needs a pretend one in `outside.ts`.
- The chat assistant has no AI there: `assistant.ts` recognises a few questions and never uses a key.
- **A new Node module or SDK in the backend** needs a stand-in in `demo-backend.ts`; the build stops for a Node module without one.
- **What a page remembers in the browser** (filters, tabs, the chat) goes through `demoKey()` from `mode.ts`, so that the demo's homes
  never filter the real calendar.
- **The data starts again each day**, so that there is always a cleaning today. Raise `VERSION` in `server.ts` when you change the
  made-up data.
- `src/demo/demo.test.ts` (part of `npm test`) makes every screen's calls as both sides.
