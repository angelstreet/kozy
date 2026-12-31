import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Same set-up as calendar.test.ts: a throwaway SQLite file, and a fake Smoobu behind fetch.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-sites-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.VERCEL = '1';
process.env.STRIPE_SECRET_KEY = 'sk_live_fake'; process.env.STRIPE_OWNERS = 'owner-a,owner-b';
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');
const { forgetNights } = await import('./sites.js');
const { quote, siteNights, plusDays } = await import('../sites/price.js');
const { encryptApiKey } = await import('../encryption.js');
const { serializeSmoobuCredentials } = await import('../smoobu-client.js');

let reads = 0;
let taken: string[] = [];
let down = false;
globalThis.fetch = (async (url: any, init: any = {}) => {
  const u = new URL(String(url));
  assert.equal(`${init.method || 'GET'} ${u.pathname}`, 'GET /api/rates', 'a booking site only reads prices');
  reads++;
  if (down) return new Response('no', { status: 500 });
  const q = u.searchParams, days: any = {};
  for (let d = q.get('start_date')!; d <= q.get('end_date')!; d = plusDays(d, 1)) days[d] = { price: 200, min_length_of_stay: 2, available: taken.includes(d) ? 0 : 1 };
  return Response.json({ data: { [q.get('apartments[]')!]: days } });
}) as typeof fetch;

const T = (s: string) => ({ fr: s, en: s });
const content = (more: object = {}) => ({
  name: 'Villa Test', title: T('A villa'), town: 'Town', region: 'Region', adults: 9, children: 3, bedrooms: 4, beds: 5, baths: 1,
  airbnb: { rating: 4.7, reviews: 12 }, photos: [] as string[], highlights: [], intro: T('Quiet.'), more: [], topics: [], sleeping: [], features: [],
  amenities: [{ group: T('Kitchen'), items: [T('Oven')] }], map: null, arrival: T('From 4 pm'), rules: [T('No parties')], safety: T('Smoke alarm'),
  host: { name: 'Host', photo: null, reviews: 0, rating: 0, years: 1 }, professional: false, registration: null as string | null, pool: 'none', contact: 'host@example.com', ...more,
});
const site = (more: object = {}, c: object = {}) => ({ slug: 'villa-test', discount: 10, cleaning_fee: 40, deposit: 500, min_nights: 3, content: content(c), ...more });
const req = async (user: string | null, method: string, url: string, body?: unknown) => {
  const raw = body instanceof Uint8Array;
  const res = await app.request(url, {
    method, headers: { ...(user && { 'X-Local-User-Id': user }), ...(!raw && { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : raw ? body as any : JSON.stringify(body),
  });
  return { status: res.status, body: await res.clone().json().catch(() => null) as any, res };
};
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

await app.request('/api/bookings'); // creates the tables
beforeEach(async () => {
  reads = 0; taken = []; down = false; forgetNights();
  for (const t of ['booking_site_photo', 'booking_site', 'pricing_settings', 'property', 'user']) await db.execute(`DELETE FROM ${t}`);
  await db.executeMultiple(`INSERT INTO property (id, name, user_id, smoobu_apartment_id, address) VALUES (1, 'A', 'owner-a', 77, '1 secret street'), (2, 'B', 'owner-b', 88, NULL);`);
  await db.execute({ sql: 'INSERT INTO user (id, smoobu_api_key_encrypted) VALUES (?, ?)', args: ['owner-a', encryptApiKey(serializeSmoobuCredentials({ keyId: 'k', secret: 's' } as any))] });
});

/** Owner A's site, with one photo and a registration number, turned on. */
async function live() {
  const { body } = await req('owner-a', 'POST', '/api/properties/1/site/photos', JPEG);
  assert.equal((await req('owner-a', 'PUT', '/api/properties/1/site', site({}, { photos: [body.id], registration: '1234567890123' }))).status, 200);
  assert.equal((await req('owner-a', 'PUT', '/api/properties/1/site/enabled', { enabled: true })).status, 200);
  return body.id as string;
}

test('only the owner of a home reads or changes its website', async () => {
  const photo = await live();
  for (const [method, url, body] of [
    ['GET', '/site', undefined], ['PUT', '/site', site({ slug: 'mine-now' })], ['PUT', '/site/enabled', { enabled: false }],
    ['POST', '/site/photos', JPEG], ['DELETE', `/site/photos/${photo}`, undefined],
  ] as const) assert.equal((await req('owner-b', method, `/api/properties/1${url}`, body)).status, 404, `${method} ${url}`);
  // Their own home cannot take over the address, nor show the other owner's photo.
  assert.equal((await req('owner-b', 'PUT', '/api/properties/2/site', site())).status, 409);
  assert.deepEqual((await req('owner-b', 'PUT', '/api/properties/2/site', site({ slug: 'other' }, { photos: [photo] }))).body.fields, ['photos']);
  assert.equal((await req(null, 'GET', '/api/site/villa-test')).status, 200);
});

test('a site is hidden until it is on, except with its preview link', async () => {
  const saved = (await req('owner-a', 'PUT', '/api/properties/1/site', site())).body.site;
  assert.equal(saved.enabled, false);
  for (const end of ['', '/nights', '/quote?from=2027-01-01&to=2027-01-05', '?preview=', `?preview=${'0'.repeat(32)}`]) {
    assert.equal((await req(null, 'GET', `/api/site/villa-test${end}`)).status, 404, end);
  }
  const seen = await req(null, 'GET', `/api/site/villa-test?preview=${saved.preview_token}`);
  assert.equal(seen.body.live, false);
  assert.equal(reads, 0);
});

test('it goes on only with an address, an answer about the pool and a contact', async () => {
  await live();
  await db.execute('UPDATE property SET address = NULL WHERE id = 1');
  const res = await req('owner-a', 'PUT', '/api/properties/1/site', site({}, { registration: '1', photos: [], pool: undefined, contact: undefined }));
  assert.deepEqual([res.status, res.body.fields], [409, ['home_address', 'pool', 'contact', 'photos']]);
  assert.deepEqual((await req('owner-a', 'PUT', '/api/properties/1/site', site({}, { pool: 'moat', contact: 'nobody' }))).body.fields, ['contact', 'pool']);
});

test('it goes on only with a registration number and a photo', async () => {
  await req('owner-a', 'PUT', '/api/properties/1/site', site());
  const no = await req('owner-a', 'PUT', '/api/properties/1/site/enabled', { enabled: true });
  assert.equal(no.status, 409);
  assert.deepEqual(no.body.fields, ['registration', 'photos']);
  process.env.STRIPE_OWNERS = 'owner-b'; // the Stripe account is not this owner's
  assert.deepEqual((await req('owner-a', 'PUT', '/api/properties/1/site/enabled', { enabled: true })).body.fields, ['registration', 'photos', 'payment']);
  process.env.STRIPE_OWNERS = 'owner-a,owner-b';
});

test('guests get the page and nothing private', async () => {
  await live();
  const { body } = await req(null, 'GET', '/api/site/villa-test');
  assert.deepEqual(Object.keys(body).sort(), ['cleaning_fee', 'content', 'deposit', 'live', 'min_nights', 'slug']);
  assert.doesNotMatch(JSON.stringify(body), /secret street|owner-a|preview|discount|77/);
});

test('content with a missing, wrong or unknown field is refused', async () => {
  for (const [change, field] of [[{ title: 'one language' }, 'title'], [{ adults: 0 }, 'adults'], [{ door_code: '1234' }, 'door_code'], [{ rules: [{ fr: 'x', en: 'x', by: 'y' }] }, 'rules']] as const) {
    assert.deepEqual((await req('owner-a', 'PUT', '/api/properties/1/site', site({}, change))).body.fields, [field]);
  }
  for (const slug of ['www', 'Villa', 'a', '-x-', 'a--b', 'a.b']) assert.deepEqual((await req('owner-a', 'PUT', '/api/properties/1/site', site({ slug }))).body.fields, ['slug'], slug);
});

test('photos: real images only, shown only when the page uses them', async () => {
  assert.equal((await req('owner-a', 'POST', '/api/properties/1/site/photos', new TextEncoder().encode('<svg onload=alert(1)>'))).status, 400);
  const used = await live();
  const spare = (await req('owner-a', 'POST', '/api/properties/1/site/photos', JPEG)).body.id;
  const { res } = await req(null, 'GET', `/api/site/villa-test/photo/${used}`);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), JPEG);
  assert.equal((await req(null, 'GET', `/api/site/villa-test/photo/${spare}`)).status, 404);
  assert.equal((await req('owner-a', 'DELETE', `/api/properties/1/site/photos/${used}`)).status, 409);
  assert.equal((await req('owner-a', 'DELETE', `/api/properties/1/site/photos/${spare}`)).status, 200);
});

test('nights and prices come from Smoobu, less the discount, and are read once for many visitors', async () => {
  await live();
  const { nights } = (await req(null, 'GET', '/api/site/villa-test/nights')).body;
  assert.equal(nights.length, 365);
  assert.deepEqual({ ...nights[10], date: '' }, { date: '', price: 180, min: 3, free: true });
  const from = nights[10].date;
  const q = await req(null, 'GET', `/api/site/villa-test/quote?from=${from}&to=${plusDays(from, 3)}`);
  assert.deepEqual(q.body, { nights: 3, rent: 540, cleaning: 40, total: 580 });
  assert.equal(reads, 1);
});

test('the owner’s lowest price holds, and a silent Smoobu sells nothing', async () => {
  await live();
  await db.execute('INSERT INTO pricing_settings (property_id, base_price, min_price, max_price) VALUES (1, 250, 190, 900)');
  assert.equal((await req(null, 'GET', '/api/site/villa-test/nights')).body.nights[0].price, 190);
  down = true; forgetNights();
  assert.equal((await req(null, 'GET', '/api/site/villa-test/nights')).status, 503);
  const before = reads;
  assert.equal((await req(null, 'GET', '/api/site/villa-test/nights')).status, 503);
  assert.equal(reads, before, 'visitors do not keep asking a Smoobu that is down');
  down = false;
  await new Promise((r) => setImmediate(r));
  const now = Date.now;
  Date.now = () => now() + 60_000;
  try { assert.equal((await req(null, 'GET', '/api/site/villa-test/nights')).status, 200, 'a failure is forgotten after a minute'); } finally { Date.now = now; }
});

test('a stay is refused when a night is taken, unknown or it is too short', () => {
  const terms = { discount: 10, cleaning_fee: 30, min_nights: 2 };
  const nights = siteNights(['01', '02', '03', '04', '05'].map((d) => ({ date: `2027-05-${d}`, price: d === '05' ? null : 101, min_stay: 1, available: d !== '03' })), terms);
  assert.deepEqual(quote(nights, '2027-05-01', '2027-05-03', terms), { nights: 2, rent: 182, cleaning: 30, total: 212 });
  assert.deepEqual(quote(nights, '2027-05-01', '2027-05-02', terms), { error: 'too_short', min: 2 });
  assert.deepEqual(quote(nights, '2027-05-02', '2027-05-04', terms), { error: 'taken' });
  assert.deepEqual(quote(nights, '2027-05-04', '2027-05-06', terms), { error: 'taken' }, 'no price, not for sale');
  for (const [a, b] of [['2027-05-04', '2027-05-08'], ['2027-05-02', '2027-05-02'], ['', ''], ['2027-05-03', '2027-05-01']]) {
    assert.notEqual((quote(nights, a, b, terms) as any).error, undefined, `${a} ${b}`);
  }
});

test('a deleted home takes its website with it', async () => {
  await live();
  assert.equal((await req('owner-a', 'DELETE', '/api/properties/1')).status, 200);
  assert.equal((await req(null, 'GET', '/api/site/villa-test')).status, 404);
  assert.equal(Number((await db.execute('SELECT COUNT(*) n FROM booking_site_photo')).rows[0].n), 0);
});

test('a season has its own lowest price', () => {
  const summer = { from: '07-01', to: '08-31', min_price: 400 } as any;
  const terms = { discount: 10, cleaning_fee: 0, min_nights: 1, floor: 220, seasons: [summer] };
  const night = (date: string, price: number) => siteNights([{ date, price, min_stay: 1, available: true }], terms)[0].price;
  assert.equal(night('2027-07-10', 420), 400);
  assert.equal(night('2027-05-10', 420), 378);
  assert.equal(night('2027-05-10', 230), 220);
});

test('a site that is on stays complete, and goes when its home is switched off', async () => {
  const photo = await live();
  const res = await req('owner-a', 'PUT', '/api/properties/1/site', site({}, { photos: [photo] }));
  assert.deepEqual([res.status, res.body.fields], [409, ['registration']]);
  assert.equal((await req(null, 'GET', '/api/site/villa-test')).body.content.registration, '1234567890123');
  await db.execute('UPDATE property SET enabled = 0 WHERE id = 1');
  assert.equal((await req(null, 'GET', '/api/site/villa-test')).status, 404);
});

test('photos no longer used make room, but not at once', async () => {
  const photo = await live();
  const { body: old } = await req('owner-a', 'POST', '/api/properties/1/site/photos', JPEG);
  await db.execute({ sql: "UPDATE booking_site_photo SET created_at = datetime('now', '-2 days') WHERE id IN (?, ?)", args: [photo, old.id] });
  const { body: recent } = await req('owner-a', 'POST', '/api/properties/1/site/photos', JPEG);
  await req('owner-a', 'PUT', '/api/properties/1/site', site({}, { photos: [photo], registration: '1234567890123' }));
  const left = (await db.execute('SELECT id FROM booking_site_photo')).rows.map((r) => r.id);
  assert.deepEqual(left.sort(), [photo, recent.id].sort());
});
