import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Same set-up as pricing.test.ts: a throwaway SQLite file and a fake Smoobu behind fetch.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-autosync-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
process.env.ENCRYPTION_KEY = 'a'.repeat(64);
process.env.MESSAGING_CRON_SECRET = 'cron-secret';
process.env.VERCEL = '1'; // index.ts then exports the app without opening a port
delete process.env.CLERK_SECRET_KEY;
delete process.env.SMOOBU_SYNC_LOOKBACK_DAYS;

const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');
const { encryptApiKey } = await import('../encryption.js');
const { serializeSmoobuCredentials } = await import('../smoobu-client.js');
const { syncSmoobuForAll, lastSmoobuSync } = await import('../smoobu-auto-sync.js');

const DAY = 86_400_000;
const plus = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const stay = (id: number, apartment: number, type = 'reservation') => (
  { id, type, arrival: plus(-40), departure: plus(-38), price: 100, apartment: { id: apartment, name: `A${apartment}` } });

let reservations: Record<string, any[]> = {};
let down = new Set<string>();
let calls: URL[] = [];
globalThis.fetch = (async (url: any, init: any = {}) => {
  const u = new URL(String(url));
  const key = new Headers(init.headers).get('X-API-Key')!;
  if (u.pathname !== '/api/reservations') return Response.json({});
  calls.push(u);
  if (down.has(key)) return new Response('down', { status: 503 });
  return Response.json({ bookings: reservations[key] ?? [], page: 1, page_count: 1 });
}) as typeof fetch;
const fetchesOf = () => calls.filter((u) => u.searchParams.get('showCancellation') === 'true');

const run = async (secret = 'cron-secret') => {
  const res = await app.request('/api/cleaning/cron/run', { method: 'POST', headers: { Authorization: `Bearer ${secret}` } });
  return { status: res.status, body: await res.json() as any };
};
const rows = async (property: number) => (await db.execute({
  sql: 'SELECT reference_id, status, price FROM booking WHERE property_id = ? ORDER BY reference_id', args: [property],
})).rows.map((r: any) => ({ reference: r.reference_id, status: r.status, price: r.price }));
const older = (property: number, reference: string) => db.execute({
  sql: 'INSERT INTO booking (property_id, reference_id, checkin_date, checkout_date, price) VALUES (?, ?, ?, ?, 100)',
  args: [property, reference, plus(-40), plus(-38)],
});

await app.request('/api/bookings'); // creates the tables

beforeEach(async () => {
  calls = [];
  reservations = {};
  down = new Set();
  for (const t of ['booking', 'property', 'user', 'user_settings']) await db.execute(`DELETE FROM ${t}`);
  for (const u of ['owner', 'other']) {
    await db.execute({ sql: 'INSERT INTO user (id, smoobu_api_key_encrypted) VALUES (?, ?)', args: [u, encryptApiKey(serializeSmoobuCredentials({ keyId: `key-${u}`, secret: 's' }))] });
  }
  await db.execute(`INSERT INTO property (id, name, user_id, smoobu_apartment_id) VALUES
    (1, 'Studio', 'owner', 77), (2, 'Loft', 'owner', 78), (3, 'Barn', 'other', 79)`);
});

test('the scheduler tick syncs every account, fetching once for all its homes, 90 days back', async () => {
  await older(1, 'smoobu-1');
  await older(2, 'smoobu-2');
  reservations = { 'key-owner': [stay(1, 77), stay(2, 78), stay(3, 78)], 'key-other': [stay(4, 79)] };
  await older(3, 'old');
  const res = await run();
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.bookings.map((r: any) => r.userId).sort(), ['other', 'owner']);
  assert.deepEqual((await rows(2)).map((r) => r.reference), ['smoobu-2', 'smoobu-3']);
  assert.deepEqual((await rows(1)).map((r) => r.reference), ['smoobu-1']);
  assert.equal(fetchesOf().length, 2);
  for (const u of fetchesOf()) assert.equal(u.searchParams.get('from'), plus(-90));
  assert.ok(await lastSmoobuSync('owner'));
});

test('a wrong secret syncs nothing', async () => {
  assert.equal((await run('nope')).status, 401);
  assert.equal(calls.length, 0);
});

test('about once an hour, whatever the tick', async () => {
  const start = new Date();
  await syncSmoobuForAll(start);
  assert.deepEqual(await syncSmoobuForAll(new Date(start.getTime() + 50 * 60_000)), []);
  assert.equal((await syncSmoobuForAll(new Date(start.getTime() + 60 * 60_000))).length, 2);
});

test('a cancellation updates the row already there, and a stay made again stands', async () => {
  await older(1, 'smoobu-1');
  await older(1, 'smoobu-2');
  await older(2, 'x');
  await older(3, 'x');
  reservations = { 'key-owner': [stay(1, 77, 'cancellation'), stay(2, 77, 'cancellation'), stay(2, 77)] };
  await syncSmoobuForAll();
  assert.deepEqual((await rows(1)).map((r) => [r.reference, r.status]), [['smoobu-1', 'cancelled'], ['smoobu-2', null]]);
  const listed = await app.request('/api/bookings', { headers: { 'X-Local-User-Id': 'owner' } });
  const references = (await listed.json() as any[]).map((b) => b.reference_id);
  assert.ok(!references.includes('smoobu-1'));
});

test('one account failing stops neither the others nor the cleaning run, and is tried again', async () => {
  down.add('key-owner');
  reservations = { 'key-other': [stay(4, 79)] };
  const res = await run();
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.results));
  assert.match(res.body.bookings.find((r: any) => r.userId === 'owner').error, /503/);
  assert.equal((await rows(3)).length, 1);
  assert.equal(await lastSmoobuSync('owner'), null);
  down.clear();
  assert.deepEqual((await syncSmoobuForAll()).map((r: any) => r.userId), ['owner']);
});

test('More learns the last sync, also after the Sync button', async () => {
  const status = async () => (await app.request('/api/settings/smoobu-key-exists', { headers: { 'X-Local-User-Id': 'owner' } })).json() as any;
  assert.deepEqual(await status(), { exists: true, lastSync: null, automatic: true });
  await app.request('/api/smoobu-sync', { method: 'POST', headers: { 'X-Local-User-Id': 'owner' } });
  assert.ok((await status()).lastSync);
});

test('a home not linked to an apartment does not receive every apartment’s stays', async () => {
  await db.execute("INSERT INTO property (id, name, user_id) VALUES (9, 'Unlinked', 'owner')");
  reservations = { 'key-owner': [stay(1, 77), stay(2, 78)] };
  await app.request('/api/smoobu-sync', { method: 'POST', headers: { 'X-Local-User-Id': 'owner' } });
  assert.deepEqual(await rows(9), []);
  assert.equal((await rows(1)).length, 1);
});

test('a stay moved to another apartment leaves its first home', async () => {
  await older(1, 'smoobu-1');
  await older(2, 'x');
  await older(3, 'x');
  reservations = { 'key-owner': [stay(1, 78)] };
  await syncSmoobuForAll();
  assert.deepEqual((await rows(1)).map((r) => r.status), ['cancelled']);
  assert.deepEqual((await rows(2)).filter((r) => r.reference === 'smoobu-1').map((r) => r.status), [null]);
});

test('a home that never had a stay asks for the whole history once, not every hour', async () => {
  const start = Date.now();
  await syncSmoobuForAll(new Date(start));
  assert.ok(fetchesOf().every((u) => u.searchParams.get('from') === '2020-01-01'));
  calls = [];
  await syncSmoobuForAll(new Date(start + 60 * 60_000));
  assert.equal(fetchesOf().length, 2);
  assert.ok(fetchesOf().every((u) => u.searchParams.get('from') === plus(-90)));
});
