// The demo's server: the real Kozy API, running in this tab on a made-up database. Loaded only in the demo.
import type { Database } from 'sql.js';
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import app from 'virtual:kozy-backend';
import { API_BASE } from '@/apiBase';
import { today } from './dates';
import { DEMO_OWNER, demoSession, forgetChoices, setDemoSession } from './mode';
import { useDatabase } from './node/libsql';
import { seedDemo } from './seed';
import { connectSmoobu } from './smoobu';
import * as store from './store';

/** Raise it when the made-up data changes: everyone's demo then starts again from the new one. */
const VERSION = 2;

const INVITED = 'demo-invite-';

let SQL: Awaited<ReturnType<typeof initSqlJs>>;
let db: Database;
let savedStamp: string | null = null;
let savedChanges = 0;
let madeOn = '';

const changes = () => Number(db.exec('SELECT total_changes()')[0].values[0][0]);

function open(bytes?: Uint8Array) {
  db?.close();
  db = new SQL.Database(bytes);
  useDatabase(db);
  connectSmoobu(db);
  savedChanges = changes();
}

async function save() {
  if (changes() === savedChanges) return;
  const next = crypto.randomUUID();
  await store.save({ version: VERSION, day: madeOn, stamp: next, bytes: db.export() });
  savedStamp = store.stamp();
  savedChanges = changes();
}

/** Someone who joined by an invite is unknown to data made again since: they become the usual cleaner. */
function lostInvite() {
  const user = demoSession()?.userId;
  if (!user?.startsWith(INVITED) || db.exec('SELECT 1 FROM cleaner WHERE clerk_user_id = ?', [user]).length) return false;
  setDemoSession('cleaner');
  return true;
}

const usable = (s?: store.Saved) => (s && s.version === VERSION && s.day === today() ? s : null);

/** One API request as `user`. `path` starts after /api. */
async function ask(user: string, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.delete('Authorization');
  headers.set('X-Local-User-Id', user);
  return app.fetch(new Request(`http://demo.invalid/api${path}`, { ...init, headers }));
}

async function call(method: string, path: string, body?: unknown, user = DEMO_OWNER) {
  const res = await ask(user, path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) });
  if (!res.ok) throw new Error(`Demo: ${method} ${path} answered ${res.status} ${await res.text()}`);
  return res.json();
}

const BOOKINGS_CHANGED = /^\/(properties\/\d+\/(reservations|blocks|sync)|bookings\/\d+)/;

/** What scheduled jobs do for a real host every few minutes: follow the bookings, and send what is waiting. */
async function scheduledJobs(path: string) {
  if (BOOKINGS_CHANGED.test(path)) {
    await call('POST', '/cleaning/run');
    await call('POST', '/messaging/run-mine');
  }
  db.run("UPDATE cleaner_message SET status = 'sent', sent_at = datetime('now') WHERE status = 'queued'");
}

/** One request from the page. */
export function handle(path: string, init: RequestInit = {}): Promise<Response> {
  return store.inTurn(async () => {
    const reload = () => { window.location.reload(); return new Promise<Response>(() => {}); };
    if (madeOn !== today()) return reload(); // left open since yesterday
    if (store.stamp() !== savedStamp) { // another tab changed something, or started the demo again
      const saved = usable(await store.load());
      if (!saved) return reload();
      open(saved.bytes);
      savedStamp = saved.stamp;
      if (lostInvite()) return reload();
    }
    const invite = path.match(/^\/invite\/(\w+)/)?.[1];
    const user = invite ? `${INVITED}${invite}` : demoSession()?.userId ?? DEMO_OWNER; // an invite is for someone new
    const res = await ask(user, path, init);
    if (res.ok && init.method && init.method !== 'GET') {
      await scheduledJobs(path).catch((e) => console.error(e));
      if (invite && path.endsWith('/accept')) setDemoSession('cleaner', user);
    }
    await save();
    return res;
  });
}

/** Opens the database: the one kept from earlier today, or a new one. */
export async function openDemoData(wasmBinary: ArrayBuffer) {
  SQL ??= await initSqlJs({ wasmBinary });
  await store.inTurn(async () => {
    const saved = usable(await store.load());
    open(saved?.bytes);
    madeOn = today();
    if (saved) { savedStamp = saved.stamp; lostInvite(); return; }
    forgetChoices();
    await seedDemo(db, call);
    await scheduledJobs('');
    await save();
    lostInvite();
  });
}

/** Starts the demo in this tab: from here on, the page's calls to the API are answered by it and nothing else goes out. */
export async function startDemo() {
  const real = window.fetch.bind(window);
  const wasm = await real(wasmUrl);
  if (!wasm.ok) throw new Error('The demo could not be downloaded');
  await openDemoData(await wasm.arrayBuffer());
  window.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== window.location.origin) throw new TypeError(`The demo does not reach ${url.hostname}`);
    if (!url.pathname.startsWith(`${API_BASE}/`)) return real(input, init);
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
    return handle(url.pathname.slice(API_BASE.length) + url.search, { method: request.method, headers: request.headers, body });
  };
}

/** Forgets everything done in the demo. The page must be loaded again after. */
export const forgetDemo = () => store.inTurn(store.clear);
