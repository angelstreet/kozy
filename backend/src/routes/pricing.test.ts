import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Same set-up as calendar.test.ts: a throwaway SQLite file, with a fake Smoobu and a fake PriceLabs behind fetch.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-pricing-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.VERCEL = '1';
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
process.env.MESSAGING_CRON_SECRET = 'cron-secret';
const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');
const { encryptApiKey, decryptApiKey } = await import('../encryption.js');
const { serializeSmoobuCredentials } = await import('../smoobu-client.js');
const { parisClock } = await import('../cleaning/engine.js');
const { buildShadow } = await import('../pricing/shadow.js');
const { runTool } = await import('../assistant/tools.js');
const { withoutDates } = await import('../assistant/prices.js');
const { BOOKING_HISTORY_MS, fetchBookingHistory, syncSmoobuBookings } = await import('../smoobu-sync.js');

type Call = { method: string; url: URL; body: any; key: string | null };
let calls: Call[] = [];
let priceLabs: 'ok' | 'refused' | 'down' | 'empty' | 'unknown_listing' | 'no_market' = 'ok';
let smoobuDown = false;
let closed = new Set<string>();
let reservations: any[] | 'down' | 'hangs' = [];
const DAY = 86_400_000;
const span = (from: string, to: string) => {
  const out: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += DAY) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};

globalThis.fetch = (async (url: any, init: any = {}) => {
  const headers = new Headers(init.headers);
  const call = { method: init.method || 'GET', url: new URL(String(url)), body: init.body ? JSON.parse(init.body) : null, key: headers.get('X-API-Key') };
  calls.push(call);
  if (call.url.hostname === 'api.pricelabs.co') {
    if (priceLabs === 'down') return new Response('down', { status: 503 });
    if (priceLabs === 'refused' || call.key !== 'pl-key') return new Response('no', { status: 401 });
    if (call.url.pathname === '/v1/listings') {
      return Response.json({ listings: [
        { id: priceLabs === 'unknown_listing' ? '1' : '77', pms: 'smoobu', no_of_bedrooms: 1, min: 60, base: 80, max: 120 },
        { id: '77', pms: 'airbnb', no_of_bedrooms: 1, min: 1, base: 2, max: 3 },
      ] });
    }
    if (call.url.pathname === '/v1/listing_prices') {
      const l = call.body.listings[0];
      if (priceLabs === 'empty') return Response.json([{ id: l.id, pms: l.pms }]);
      return Response.json([{ id: l.id, pms: l.pms, data: span(l.dateFrom, l.dateTo).map((date) => (
        { date, price: 110, uncustomized_price: 130, min_stay: 2, demand_desc: 'Good Demand' })) }]);
    }
    if (call.url.pathname === '/v1/neighborhood_data') {
      if (priceLabs === 'no_market') return new Response('down', { status: 500 });
      const X = span(today, plus(40));
      return Response.json({ data: { 'Future Percentile Prices': {
        Labels: ['25th Percentile', '50th Percentile', '75th Percentile', 'Median Booked Price', '90th Percentile', 'N_Bookings'],
        Category: { 1: { X_values: X, Y_values: [70, 90, 115, 85, 150, 3].map((v) => X.map(() => v)) }, 4: { X_values: X, Y_values: [] } },
      } } });
    }
    return new Response('?', { status: 404 });
  }
  if (smoobuDown) return new Response('down', { status: 500 });
  if (call.method === 'GET' && call.url.pathname === '/api/rates') {
    const q = call.url.searchParams;
    const days: any = {};
    for (const d of span(q.get('start_date')!, q.get('end_date')!)) days[d] = { price: 100, min_length_of_stay: 2, available: closed.has(d) ? 0 : 1 };
    return Response.json({ data: { [q.get('apartments[]')!]: days } });
  }
  if (call.method === 'GET' && call.url.pathname === '/api/reservations') {
    if (reservations === 'down') return new Response('down', { status: 500 });
    // Never answers: only the caller's own deadline ends it.
    if (reservations === 'hangs') return new Promise((_, reject) => { init.signal.addEventListener('abort', () => reject(init.signal.reason)); });
    const page = Number(call.url.searchParams.get('page'));
    return Response.json({ bookings: reservations.slice((page - 1) * 100, page * 100), page, page_count: Math.ceil(reservations.length / 100) });
  }
  return Response.json({ success: true });
}) as typeof fetch;

const today = parisClock(new Date()).date;
const plus = (n: number) => new Date(Date.parse(today) + n * DAY).toISOString().slice(0, 10);
const req = async (user: string, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await app.request(url, {
    method, headers: { 'X-Local-User-Id': user, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as any };
};
const smoobuWrites = () => calls.filter((c) => c.url.hostname !== 'api.pricelabs.co' && c.method !== 'GET');
const priceLabsWrites = () => calls.filter((c) => c.url.hostname === 'api.pricelabs.co' && c.url.pathname !== '/v1/listing_prices' && c.method !== 'GET');
const count = async (table: string) => Number((await db.execute(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n);

await app.request('/api/bookings'); // creates the tables

beforeEach(async () => {
  calls = [];
  priceLabs = 'ok';
  smoobuDown = false;
  closed = new Set();
  reservations = [];
  for (const t of ['booking', 'property', 'user', 'pricing_settings', 'pricing_snapshot', 'pricing_run', 'pricelabs_rails', 'pricing_booking_history', 'pricing_change']) await db.execute(`DELETE FROM ${t}`);
  const key = encryptApiKey(serializeSmoobuCredentials({ keyId: 'usr_test', secret: 'test-secret' }));
  for (const u of ['owner', 'other']) await db.execute({ sql: 'INSERT INTO user (id, smoobu_api_key_encrypted) VALUES (?, ?)', args: [u, key] });
  await db.execute(`INSERT INTO property (id, name, user_id, smoobu_apartment_id) VALUES
    (1, 'Studio', 'owner', 77), (2, 'Loft', 'other', 78), (3, 'Barn', 'owner', NULL), (4, 'Flat', 'owner', 79)`);
});

test('another owner, or a property without Smoobu, reaches nothing', async () => {
  for (const [method, url, body] of [['GET', 'pricing'], ['PUT', 'pricing/settings', { base: 100, min: 80, max: 150 }], ['DELETE', 'pricing/settings']] as const) {
    assert.equal((await req('other', method, `/api/properties/1/${url}`, body)).status, 404);
    assert.equal((await req('owner', method, `/api/properties/3/${url}`, body)).body.error, 'not_in_smoobu');
  }
  assert.equal(calls.length, 0);
  assert.equal(await count('pricing_settings'), 0);
});

test('without a PriceLabs key: 365 nights of Kozy prices from the prices shown in Smoobu, kept for the day', async () => {
  const { status, body } = await req('owner', 'GET', '/api/properties/1/pricing');
  assert.equal(status, 200);
  assert.deepEqual([body.snapshot_date, body.pricelabs, body.rails_source, body.rails], [today, 'missing', 'smoobu', { base: 100, min: 70, max: 160 }]);
  assert.equal(body.nights.length, 365);
  assert.deepEqual([body.nights[0].date, body.nights[364].date], [today, plus(364)]);
  const far = body.nights[30];
  assert.deepEqual([far.now, far.now_min_stay, far.available, far.pricelabs, far.market_p50], [100, 2, true, null, null]);
  assert.ok(far.kozy >= 70 && far.kozy <= 160);
  assert.ok(body.nights[0].reasons.includes('last_minute'));
  assert.equal(await count('pricing_snapshot'), 365);

  // The second read comes from the stored snapshot; refresh=1 computes it again without doubling the rows.
  const before = calls.length;
  assert.deepEqual((await req('owner', 'GET', '/api/properties/1/pricing')).body, body);
  assert.equal(calls.length, before);
  await req('owner', 'GET', '/api/properties/1/pricing?refresh=1');
  assert.ok(calls.length > before);
  assert.equal(await count('pricing_snapshot'), 365);
  assert.equal(smoobuWrites().length, 0);
});

test('with PriceLabs: its prices, the market of the same size and its guard rails, read only', async () => {
  assert.deepEqual(await req('owner', 'POST', '/api/settings/pricelabs-key', { key: ' pl-key ' }), { status: 200, body: { ok: true } });
  assert.deepEqual((await req('owner', 'GET', '/api/settings/pricelabs-key-exists')).body, { exists: true });
  assert.deepEqual((await req('other', 'GET', '/api/settings/pricelabs-key-exists')).body, { exists: false });
  const stored = (await db.execute("SELECT pricelabs_api_key_encrypted AS k FROM user WHERE id = 'owner'")).rows[0].k as string;
  assert.ok(!stored.includes('pl-key'));
  assert.equal(decryptApiKey(stored), 'pl-key');

  const { body } = await req('owner', 'GET', '/api/properties/1/pricing');
  assert.deepEqual([body.pricelabs, body.rails_source, body.rails], ['connected', 'pricelabs', { base: 80, min: 60, max: 120 }]);
  const n = body.nights[20];
  assert.deepEqual([n.pricelabs, n.pricelabs_raw, n.pricelabs_min_stay, n.demand], [110, 130, 2, 'Good Demand']);
  assert.deepEqual([n.market_p25, n.market_p50, n.market_p75, n.market_p90], [70, 90, 115, 150]);
  assert.equal(body.nights[200].market_p50, null);
  assert.ok(body.nights.every((x: any) => x.kozy >= 60 && x.kozy <= 120));
  assert.equal(priceLabsWrites().length, 0);
  assert.equal(smoobuWrites().length, 0);

  // The other owner has no key: nothing of this owner's PriceLabs shows.
  assert.equal((await req('other', 'GET', '/api/properties/2/pricing')).body.pricelabs, 'missing');

  assert.equal((await req('owner', 'DELETE', '/api/settings/pricelabs-key')).status, 200);
  assert.equal((await req('owner', 'GET', '/api/properties/1/pricing')).body.pricelabs, 'missing');
});

test('PriceLabs trouble never hides Kozy prices, and says what kind of trouble', async () => {
  assert.deepEqual(await req('owner', 'POST', '/api/settings/pricelabs-key', { key: 'wrong' }), { status: 400, body: { error: 'key_refused' } });
  assert.equal((await req('owner', 'POST', '/api/settings/pricelabs-key', {})).body.error, 'key_required');
  priceLabs = 'down';
  assert.deepEqual(await req('owner', 'POST', '/api/settings/pricelabs-key', { key: 'pl-key' }), { status: 502, body: { error: 'pricelabs_unreachable' } });
  assert.deepEqual((await req('owner', 'GET', '/api/settings/pricelabs-key-exists')).body, { exists: false });
  priceLabs = 'ok';
  await req('owner', 'POST', '/api/settings/pricelabs-key', { key: 'pl-key' });

  const state = async (mode: typeof priceLabs, property = 1) => {
    priceLabs = mode;
    const body = (await req('owner', 'GET', `/api/properties/${property}/pricing?refresh=1`)).body;
    return [body.pricelabs, body.rails_source, body.nights.length, body.nights[5].pricelabs, body.nights[5].market_p50];
  };
  assert.deepEqual(await state('unknown_listing'), ['not_listed', 'smoobu', 365, null, null]);
  assert.deepEqual(await state('empty'), ['not_listed', 'pricelabs', 365, null, 90]);
  assert.deepEqual(await state('refused'), ['refused', 'smoobu', 365, null, null]);
  assert.deepEqual(await state('down'), ['error', 'pricelabs', 365, null, null]);
  assert.deepEqual(await state('no_market'), ['partial', 'pricelabs', 365, 110, null]);

  // An unreadable stored key is PriceLabs trouble too, not a broken page.
  await db.execute("UPDATE user SET pricelabs_api_key_encrypted = 'garbage' WHERE id = 'owner'");
  assert.equal((await state('ok', 4))[0], 'error');
});

test('what PriceLabs said earlier in the day survives a later failure', async () => {
  await req('owner', 'POST', '/api/settings/pricelabs-key', { key: 'pl-key' });
  const good = (await req('owner', 'GET', '/api/properties/1/pricing')).body;
  assert.equal(good.pricelabs, 'connected');

  // PriceLabs goes silent: a refresh, and a change of range, keep its prices, the market and its range.
  priceLabs = 'down';
  let body = (await req('owner', 'GET', '/api/properties/1/pricing?refresh=1')).body;
  assert.deepEqual([body.pricelabs, body.rails_source, body.rails], ['stale', 'pricelabs', good.rails]);
  assert.deepEqual(body.nights, good.nights);
  priceLabs = 'no_market';
  body = (await req('owner', 'GET', '/api/properties/1/pricing?refresh=1')).body;
  assert.deepEqual([body.pricelabs, body.nights[5].market_p50], ['partial', 90]);
  priceLabs = 'down';
  assert.deepEqual((await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 90, max: 110 })).body, { ok: true, recalculated: true });
  body = (await req('owner', 'GET', '/api/properties/1/pricing')).body;
  assert.deepEqual([body.pricelabs, body.rails_source, body.nights[5].pricelabs, body.nights[5].market_p50], ['stale', 'saved', 110, 90]);

  // Smoobu silent while the range changes: the range is saved, the day's prices stay as they were.
  smoobuDown = true;
  assert.deepEqual((await req('owner', 'DELETE', '/api/properties/1/pricing/settings')).body, { ok: true, recalculated: false });
  assert.deepEqual((await req('owner', 'GET', '/api/properties/1/pricing')).body, body);
  assert.equal(smoobuWrites().length + priceLabsWrites().length, 0);
});

test('a property that changes apartment or goes away takes its prices with it', async () => {
  const fields = { name: 'Studio', address: '', checkout_time: '11:00', checkin_time: '15:00', cleaning_mins: 60, rate: 0, sunday_rate: 0, color: '' };
  await db.batch([stay(plus(-5), 100, 'REF1')], 'write');
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 90, max: 110 });
  assert.equal(await count('pricing_snapshot'), 365);
  await req('owner', 'PUT', '/api/properties/1', { ...fields, smoobu_apartment_id: 77 });
  assert.deepEqual([await count('pricing_snapshot'), await count('pricing_booking_history')], [365, 1]);
  await req('owner', 'PUT', '/api/properties/1', { ...fields, smoobu_apartment_id: 80 });
  assert.deepEqual([await count('pricing_snapshot'), await count('pricing_run'), await count('pricing_settings'), await count('pricing_booking_history')], [0, 0, 1, 0]);
  await req('owner', 'GET', '/api/properties/1/pricing');
  await req('owner', 'DELETE', '/api/properties/1');
  assert.deepEqual([await count('pricing_snapshot'), await count('pricing_run'), await count('pricing_settings'), await count('pricing_booking_history')], [0, 0, 0, 0]);
});

test('the history shapes the price: a dear month stays dear', async () => {
  // Last year: July at 200 a night, every other month at 100.
  const year = Number(today.slice(0, 4)) - 1;
  for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, '0');
    for (const [from, to] of [['01', '11'], ['11', '21']]) await db.execute({ sql: 'INSERT INTO booking (property_id, checkin_date, checkout_date, price, status) VALUES (1, ?, ?, ?, NULL)',
      args: [`${year}-${mm}-${from}`, `${year}-${mm}-${to}`, m === 7 ? 2000 : 1000] });
  }
  await db.execute({ sql: "INSERT INTO booking (property_id, checkin_date, checkout_date, price, status) VALUES (1, ?, ?, 90000, 'cancelled')",
    args: [`${year}-03-01`, `${year}-03-21`] });
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 50, max: 400 });
  const { body } = await req('owner', 'GET', '/api/properties/1/pricing');
  assert.equal(body.history_nights, 240);
  assert.equal(body.rails_source, 'saved');
  const avg = (month: string) => {
    const ns = body.nights.filter((n: any) => n.date.slice(5, 7) === month && !n.reasons.includes('last_minute'));
    return ns.reduce((s: number, n: any) => s + n.kozy_raw, 0) / ns.length;
  };
  const [july, october] = [avg('07'), avg('10')];
  assert.ok(july > 1.7 * october, `${july} vs ${october}`);
});

test('the pace comes from the booking days read in Smoobu; without them the prices still come out', async () => {
  // Every night of last year booked five days ahead; this year two nights in three are already sold, 60 to 120 days ahead.
  const stays = [
    ...span(plus(-364), plus(-1)).map((d) => ({ from: d, booked: new Date(Date.parse(d) - 5 * DAY).toISOString().slice(0, 10) })),
    ...span(plus(60), plus(120)).filter((_, i) => i % 3).map((d) => ({ from: d, booked: plus(-1) })),
  ].map((x, i) => ({ ...x, id: i + 1, ref: i % 2 ? `REF${i}` : `smoobu-${i + 1}` }));
  await db.batch(stays.map((x) => ({ sql: 'INSERT INTO booking (property_id, reference_id, checkin_date, checkout_date, price) VALUES (1, ?, ?, ?, 100)',
    args: [x.ref, x.from, new Date(Date.parse(x.from) + DAY).toISOString().slice(0, 10)] })), 'write');
  reservations = stays.map((x) => ({ id: x.id, 'reference-id': x.ref.startsWith('REF') ? x.ref : '', arrival: x.from,
    departure: new Date(Date.parse(x.from) + DAY).toISOString().slice(0, 10), price: 100, 'created-at': `${x.booked} 10:00`, apartment: { id: 77 } }));
  closed = new Set(stays.map((x) => x.from));
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 50, max: 400 });
  const at90 = async () => (await req('owner', 'GET', '/api/properties/1/pricing?refresh=1')).body.nights[90];
  const fast = await at90();
  assert.ok(fast.reasons.includes('ahead'));
  const read = calls.filter((c) => c.url.pathname === '/api/reservations');
  assert.ok(read.length >= 5 && read.every((c) => c.url.searchParams.get('apartmentId') === '77' && c.url.searchParams.get('pageSize') === '100'));

  // The same lines while Smoobu shows the nights free: they are old lines, not sales.
  closed = new Set();
  assert.ok(!(await at90()).reasons.includes('ahead'));
  closed = new Set(stays.map((x) => x.from));

  // Smoobu stops giving them: the ones read earlier today still count, and a new range is still applied.
  const before = (await req('owner', 'GET', '/api/properties/1/pricing?refresh=1')).body;
  reservations = 'down';
  assert.deepEqual((await req('owner', 'GET', '/api/properties/1/pricing?refresh=1')).body, before);
  assert.equal(before.booking_days, true);
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 50, max: fast.kozy - 1 });
  const capped = (await req('owner', 'GET', '/api/properties/1/pricing')).body;
  assert.deepEqual([capped.booking_days, capped.nights[90].kozy, capped.nights[90].kozy_raw], [true, fast.kozy - 1, fast.kozy_raw]);
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 50, max: 400 });

  // Read on another day only: not used.
  await db.execute({ sql: 'UPDATE pricing_booking_history SET read_on = ?', args: [plus(-1)] });
  const plain = await at90();
  assert.equal((await req('owner', 'GET', '/api/properties/1/pricing')).body.booking_days, false);
  assert.ok(!plain.reasons.includes('ahead'));
  assert.ok(plain.kozy > 0 && plain.kozy < fast.kozy);
  assert.equal(smoobuWrites().length, 0);
});

const stay = (from: string, price: number, ref: string) => ({ sql: 'INSERT INTO booking (property_id, reference_id, checkin_date, checkout_date, price) VALUES (1, ?, ?, ?, ?)',
  args: [ref, from, new Date(Date.parse(from) + DAY).toISOString().slice(0, 10), price] });

const line = (id: number, from: string, nights: number, price: number, booked: string, over: object = {}) => ({ id, type: 'reservation', 'reference-id': `REF${id}`,
  arrival: from, departure: new Date(Date.parse(from) + nights * DAY).toISOString().slice(0, 10), price, 'created-at': `${booked} 10:00`, apartment: { id: 77 },
  'guest-name': 'Invented Guest', email: 'guest@example.com', phone: '+33600000001', ...over });
/** Last year, every night sold and known to the table; the nights around the 90th from now, a year before, booked on `booked`. */
const lastYear = async (booked: (d: string) => string) => {
  const nights = span(plus(-364), plus(-1));
  await db.batch(nights.map((d, i) => stay(d, 100, `REF${i + 1}`)), 'write');
  return nights.map((d, i) => line(i + 1, d, 1, 100, booked(d)));
};
const fiveBefore = (d: string) => new Date(Date.parse(d) - 5 * DAY).toISOString().slice(0, 10);
const upcoming = span(plus(60), plus(120)).filter((_, i) => i % 3);
const night90 = async () => (await req('owner', 'GET', '/api/properties/1/pricing?refresh=1')).body.nights[90];

test('stays that only Smoobu knows count for the pace, faster or slower than last year', async () => {
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 50, max: 400 });
  const past = await lastYear(fiveBefore);
  reservations = [...past, ...upcoming.map((d, i) => line(1001 + i, d, 1, 100, plus(-1)))];
  closed = new Set(upcoming);
  assert.ok((await night90()).reasons.includes('ahead'));
  assert.equal(calls.filter((c) => c.url.pathname === '/api/reservations' && c.url.searchParams.get('page') === '1').length, 2); // one read per build

  // What is kept says nothing about the guests, and serves when Smoobu goes silent.
  const kept = String((await db.execute('SELECT history FROM pricing_booking_history')).rows[0].history);
  assert.ok(kept.includes('REF1001') && !/Invented|example\.com|\+336/.test(kept));
  reservations = 'down';
  assert.ok((await night90()).reasons.includes('ahead'));

  // Kept by an older version, without the stays: the table alone, as before.
  const { stays: _, ...old } = JSON.parse(kept);
  await db.execute({ sql: 'UPDATE pricing_booking_history SET history = ?', args: [JSON.stringify(old)] });
  const { status, body } = await req('owner', 'GET', '/api/properties/1/pricing?refresh=1');
  assert.deepEqual([status, body.booking_days, body.nights.some((n: any) => n.reasons.includes('ahead'))], [200, true, false]);

  // Last year one night in three was booked by this day; this year one in five. Behind, but less than with none sold.
  const few = span(plus(60), plus(120)).filter((_, i) => i % 5 === 0 && i !== 30);
  const slower = past.map((r, i) => (i % 3 ? r : { ...r, 'created-at': `${plus(-500)} 10:00` }));
  closed = new Set(few);
  reservations = [...slower, ...few.map((d, i) => line(1001 + i, d, 1, 100, plus(-1)))];
  const some = await night90();
  reservations = slower;
  const none = await night90();
  assert.ok(some.reasons.includes('behind') && none.reasons.includes('behind'));
  assert.ok(some.kozy_raw > none.kozy_raw, `${some.kozy_raw} vs ${none.kozy_raw}`);
});

test('blocks and long lets that only Smoobu knows hold their nights: no sale, no busy fortnight', async () => {
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 50, max: 400 });
  const past = await lastYear(fiveBefore);
  closed = new Set(upcoming);
  for (const [price, over] of [[100, { 'is-blocked-booking': true }], [0, {}]] as const) {
    reservations = [...past, ...upcoming.map((d, i) => line(1001 + i, d, 1, price, plus(-1), over))];
    const { reasons } = await night90();
    assert.ok(!reasons.includes('ahead') && !reasons.includes('busy'), reasons.join());
  }
  // Two paid lets of 32 and 31 nights, one on each side of the only free night.
  closed = new Set(span(plus(58), plus(121)).filter((d) => d !== plus(90)));
  reservations = [...past, line(1001, plus(58), 32, 3000, plus(-1)), line(1002, plus(91), 31, 3000, plus(-1))];
  const { reasons } = await night90();
  assert.ok(!reasons.includes('ahead') && !reasons.includes('busy'), reasons.join());
});

test('a priced block copied into the table is still a block: Smoobu says so', async () => {
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 50, max: 400 });
  const past = await lastYear(fiveBefore);
  await db.batch(upcoming.map((d, i) => stay(d, 100, `REF${1001 + i}`)), 'write');
  closed = new Set(upcoming);
  const at90 = async (over: object) => {
    reservations = [...past, ...upcoming.map((d, i) => line(1001 + i, d, 1, 100, plus(-1), over))];
    return (await night90()).reasons;
  };
  assert.ok((await at90({})).includes('ahead')); // the same lines as guests' stays
  const reasons = await at90({ 'is-blocked-booking': true });
  assert.ok(!reasons.includes('ahead') && !reasons.includes('busy'), reasons.join());
});

test('a future stay moved in Smoobu counts on its new dates, not on the ones our table still has', async () => {
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 50, max: 400 });
  const past = await lastYear(fiveBefore);
  const later = upcoming.map((d) => new Date(Date.parse(d) + 140 * DAY).toISOString().slice(0, 10));
  closed = new Set([...upcoming, ...later]);
  const reasonsAt = async (table: string[], smoobu: string[]) => {
    await db.execute("DELETE FROM booking WHERE CAST(substr(reference_id, 4) AS INTEGER) > 1000");
    await db.batch(table.map((d, i) => stay(d, 100, `REF${1001 + i}`)), 'write');
    reservations = [...past, ...smoobu.map((d, i) => line(1001 + i, d, 1, 100, plus(-1)))];
    const { nights } = (await req('owner', 'GET', '/api/properties/1/pricing?refresh=1')).body;
    return [nights[90], nights[230]].map((n: any) => n.reasons.includes('ahead'));
  };
  assert.deepEqual(await reasonsAt(later, upcoming), [true, false]);
  assert.deepEqual(await reasonsAt(upcoming, later), [false, true]);
});

test('an old block, or a stay outside the period looked at, does not put the home on the market earlier', async () => {
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 50, max: 400 });
  const guests = span(plus(-150), plus(-1)).map((d, i) => line(i + 1, d, 1, 100, fiveBefore(d)));
  const prices = async (...more: any[]) => {
    reservations = [...guests, ...more];
    const { history_nights, nights } = (await req('owner', 'GET', '/api/properties/1/pricing?refresh=1')).body;
    return { history_nights, nights };
  };
  const plain = await prices();
  assert.equal(plain.history_nights, 150);
  assert.ok(!plain.nights.some((n: any) => n.reasons.includes('quiet_month')));
  assert.deepEqual(await prices(line(901, plus(-600), 1, 0, plus(-610), { 'is-blocked-booking': true })), plain);
  // The Christmas weeks are looked at over three years: a stay outside the period is taken away from them.
  const old = [-740, -780].find((d) => !span(plus(d), plus(d + 3)).some((x) => x.slice(5) >= '12-20' || x.slice(5) <= '01-02'))!;
  assert.deepEqual(await prices(line(902, plus(old), 3, 300, plus(old - 20)), line(903, plus(370), 3, 300, plus(-1))), plain);
  // Inside the period, a guest's stay does: the empty months after it were for sale.
  assert.ok((await prices(line(904, plus(-600), 1, 100, plus(-610)))).nights.some((n: any) => n.reasons.includes('quiet_month')));
});

test('a reservation both in the table and in Smoobu counts once; one that only Smoobu has is added, whatever the table holds', async () => {
  const nights = async () => (await req('owner', 'GET', '/api/properties/1/pricing?refresh=1')).body.history_nights;
  // An empty table first: Smoobu is read all the same.
  reservations = [line(1, plus(-10), 2, 200, plus(-30))];
  assert.equal(await nights(), 2);
  // Smoobu's line stands for its reference: the table's old dates add nothing.
  await db.batch([stay(plus(-20), 100, 'REF1')], 'write');
  assert.equal(await nights(), 2);
  // A line Smoobu does not return is only in the table: it still counts.
  await db.batch([stay(plus(-25), 100, 'REF9')], 'write');
  assert.equal(await nights(), 3);
  reservations = [...reservations, line(2, plus(-15), 3, 300, plus(-30))];
  assert.equal(await nights(), 6);
  // Cancelled in our table: gone, unless it is live in Smoobu, where it was made again.
  await db.execute("UPDATE booking SET status = 'cancelled'");
  assert.equal(await nights(), 5);
});

test('Smoobu hanging on the booking days: the prices come out within the deadline, are marked, and are done again', async () => {
  await req('owner', 'POST', '/api/settings/pricelabs-key', { key: 'pl-key' });
  await db.batch(span(plus(-60), plus(-1)).map((d, i) => stay(d, 100, `REF${i}`)), 'write');
  assert.ok(BOOKING_HISTORY_MS <= 15_000);
  reservations = 'hangs';
  const keepAlive = setTimeout(() => {}, 5000); // AbortSignal.timeout alone does not keep the process up
  const start = Date.now();
  const shadow = await buildShadow('owner', { id: 1, smoobu_apartment_id: 77 }, today, 100);
  clearTimeout(keepAlive);
  assert.ok(Date.now() - start < 3000);
  assert.deepEqual([shadow.booking_days, shadow.pricelabs, shadow.nights.length], [false, 'connected', 365]);
  // PriceLabs was read meanwhile, not after.
  assert.equal(calls.filter((c) => c.url.pathname === '/api/reservations').length, 1);
  assert.ok(calls.some((c) => c.url.hostname === 'api.pricelabs.co'));

  // Kept for the day and said on the page, but the daily run comes back for it.
  assert.equal((await req('owner', 'GET', '/api/properties/1/pricing')).body.booking_days, false);
  const run = (query = '') => req('nobody', 'POST', `/api/pricing/run${query}`, undefined, { Authorization: 'Bearer cron-secret' });
  assert.ok((await run()).body.pending.includes(1));
  reservations = [];
  assert.equal((await run('?property=1')).body.stored, true);
  assert.ok(!(await run()).body.pending.includes(1));
  assert.equal((await req('owner', 'GET', '/api/properties/1/pricing')).body.booking_days, true);
});

test('one deadline for all the pages together, not one per page', async () => {
  reservations = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1, arrival: today, departure: plus(1), 'created-at': `${today} 10:00`, apartment: { id: 77 } }));
  const quick = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => {
    await new Promise((resolve) => setTimeout(resolve, 60));
    init.signal?.throwIfAborted();
    return quick(url, init);
  }) as typeof fetch;
  try {
    await assert.rejects(fetchBookingHistory({ keyId: 'x' }, 77, today, plus(1), 200), { name: 'TimeoutError' });
    assert.ok(calls.length < 10);
    assert.equal((await fetchBookingHistory({ keyId: 'x' }, 77, today, plus(1), 5000)).days.size, 1000);
  } finally { globalThis.fetch = quick; }
});

test('a stay Smoobu calls cancelled is left out, even when our table still has it', async () => {
  const nights = span(plus(-200), plus(-1));
  await db.batch(nights.map((d, i) => stay(d, i % 2 ? 100 : 900, `REF${i}`)), 'write');
  reservations = nights.flatMap((d, i) => {
    const line = { id: i + 1, 'reference-id': `REF${i}`, arrival: d, departure: new Date(Date.parse(d) + DAY).toISOString().slice(0, 10), price: 100,
      'created-at': `${plus(-260)} 10:00`, 'modified-at': `${plus(-250)} 10:00`, apartment: { id: 77 } };
    // REF1 was called off and made again under the same reference: it stands.
    return i === 1 ? [{ ...line, type: 'reservation' }, { ...line, id: 9000, type: 'cancellation' }] : [{ ...line, type: i % 2 ? 'reservation' : 'cancellation' }];
  });
  const { body } = await req('owner', 'GET', '/api/properties/1/pricing');
  assert.equal(body.history_nights, 100);
  assert.ok(calls.filter((c) => c.url.pathname === '/api/reservations').every((c) => c.url.searchParams.get('showCancellation') === 'true'));
  // Asked with `from`: with only `arrivalFrom`, Smoobu leaves out every stay that ended before today.
  const asked = calls.filter((c) => c.url.pathname === '/api/reservations').map((c) => c.url.searchParams);
  assert.ok(asked.length && asked.every((q) => q.get('from')! < plus(-700) && q.get('to')! > plus(300) && !q.has('arrivalFrom')));
});

test('an owner block that was lifted is no stay, and no lost demand either', async () => {
  const line = { arrival: plus(-30), departure: plus(-28), price: 100, 'created-at': `${plus(-60)} 10:00`, 'modified-at': `${plus(-40)} 10:00`, apartment: { id: 77 } };
  reservations = [{ ...line, id: 1, type: 'cancellation', 'is-blocked-booking': true }, { ...line, id: 2, type: 'cancellation', 'is-blocked-booking': false },
    { ...line, id: 3, type: 'cancellation', 'is-blocked-booking': true }, { ...line, id: 3, type: 'reservation' }];
  const { calledOff, cancelled } = await fetchBookingHistory({ keyId: 'x' }, 77, plus(-60), today);
  assert.deepEqual(calledOff, ['smoobu-1', 'smoobu-2']);
  assert.deepEqual(cancelled.map((c) => c.reference), ['smoobu-2']);
  // Still in our table: the block and the stay are both left out. The third stands, with the two nights Smoobu gives it.
  await db.batch([stay(plus(-30), 100, 'smoobu-1'), stay(plus(-20), 100, 'smoobu-2'), stay(plus(-10), 100, 'smoobu-3')], 'write');
  assert.equal((await req('owner', 'GET', '/api/properties/1/pricing')).body.history_nights, 2);
});

test('a sync brings back a stay made again under a reference that was cancelled', async () => {
  await db.batch([stay(plus(5), 100, 'REF1'), stay(plus(10), 100, 'REF2'), stay(plus(15), 100, 'REF3')], 'write');
  await db.execute("UPDATE booking SET status = 'cancelled' WHERE reference_id IN ('REF1', 'REF2')");
  const line = (id: number, from: number, type: string) => ({ id, type, 'reference-id': `REF${id}`, arrival: plus(from), departure: plus(from + 1), price: 100, apartment: { id: 77, name: 'Studio' } });
  reservations = [line(1, 5, 'reservation'), line(2, 10, 'cancellation'), line(3, 15, 'cancellation')];
  assert.equal((await syncSmoobuBookings(1, { keyId: 'x' }, 77)).mode, 'incremental');
  const rows = (await db.execute('SELECT reference_id, status FROM booking ORDER BY reference_id')).rows.map((r: any) => [r.reference_id, r.status]);
  assert.deepEqual(rows, [['REF1', null], ['REF2', 'cancelled'], ['REF3', 'cancelled']]);
});

test('the cleaning fee: saved with or without a range, taken out of past stays, and kept when the range is reset', async () => {
  const put = (body: unknown) => req('owner', 'PUT', '/api/properties/1/pricing/settings', body);
  const get = async () => (await req('owner', 'GET', '/api/properties/1/pricing')).body;
  // One-night stays at 100 plus 50 of cleaning.
  await db.batch(span(plus(-364), plus(-1)).map((d, i) => stay(d, 150, `REF${i}`)), 'write');
  const before = await get();
  assert.equal(before.cleaning_fee, 0);
  for (const fee of [-1, 12.5, 1001, '25', null]) assert.deepEqual(await put({ cleaning_fee: fee }), { status: 400, body: { error: 'invalid', fields: ['cleaning_fee'] } });
  assert.deepEqual((await put({ base: 100, cleaning_fee: 25 })).body.fields, ['min', 'max']);
  assert.equal(await count('pricing_settings'), 0);

  assert.deepEqual((await put({ cleaning_fee: 50 })).body, { ok: true, recalculated: true });
  let body = await get();
  // Last year's own prices now give the range, whatever PriceLabs or today's prices say.
  assert.deepEqual([body.cleaning_fee, body.rails_source], [50, 'last_year']);
  assert.ok(Math.abs(body.rails.base - 100) <= 1 && body.nights.every((n: any) => n.kozy >= n.base * 0.8 - 0.5 && n.kozy <= n.base * 1.2 + 0.5));
  const at = (b: any) => b.nights[60].kozy_raw;
  assert.ok(Math.abs(at(body) / at(before) - 100 / 150) < 0.02, `${at(body)} against ${at(before)}`);

  // The range alone keeps the fee; the fee alone keeps the range; both at once work.
  await put({ base: 100, min: 50, max: 400 });
  body = await get();
  assert.deepEqual([body.cleaning_fee, body.rails_source], [50, 'saved']);
  await put({ cleaning_fee: 0 });
  assert.deepEqual([(await get()).cleaning_fee, (await get()).rails], [0, { base: 100, min: 50, max: 400 }]);
  await put({ base: 110, min: 60, max: 300, cleaning_fee: 65 });
  assert.deepEqual([(await get()).cleaning_fee, (await get()).rails.base], [65, 110]);

  await req('owner', 'DELETE', '/api/properties/1/pricing/settings');
  body = await get();
  assert.deepEqual([body.cleaning_fee, body.rails_source], [65, 'last_year']);
  assert.equal(smoobuWrites().length, 0);
});

test('guard rails: checked by name, used at once, and removable', async () => {
  for (const [body, fields] of [[{ base: 100, min: 120, max: 150 }, ['min']], [{ base: 100, min: 80, max: 90 }, ['max']],
    [{ base: 5, min: 80.5, max: 20000 }, ['base', 'min', 'max']], [null, ['base', 'min', 'max']]] as const) {
    assert.deepEqual((await req('owner', 'PUT', '/api/properties/1/pricing/settings', body)).body, { error: 'invalid', fields });
  }
  await req('owner', 'GET', '/api/properties/1/pricing');
  assert.equal((await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 200, min: 190, max: 210 })).status, 200);
  let body = (await req('owner', 'GET', '/api/properties/1/pricing')).body;
  assert.deepEqual([body.rails_source, body.rails], ['saved', { base: 200, min: 190, max: 210 }]);
  assert.ok(body.nights.every((n: any) => n.kozy >= 190 && n.kozy <= 210));
  assert.ok(body.nights.some((n: any) => n.reasons.includes('floor')));
  await req('owner', 'DELETE', '/api/properties/1/pricing/settings');
  body = (await req('owner', 'GET', '/api/properties/1/pricing')).body;
  assert.deepEqual([body.rails_source, body.rails.base], ['smoobu', 100]);
  assert.equal(smoobuWrites().length, 0);
});

test('Smoobu trouble is said plainly and stores nothing', async () => {
  smoobuDown = true;
  assert.deepEqual(await req('owner', 'GET', '/api/properties/1/pricing'), { status: 502, body: { error: 'smoobu_refused' } });
  await db.execute("UPDATE user SET smoobu_api_key_encrypted = NULL WHERE id = 'owner'");
  assert.deepEqual(await req('owner', 'GET', '/api/properties/1/pricing'), { status: 409, body: { error: 'no_smoobu_key' } });
  assert.equal(await count('pricing_run'), 0);
});

test('the daily run needs the secret, stores one property per call, and comes back for an incomplete day', async () => {
  const run = (query = '', secret = 'cron-secret') => req('nobody', 'POST', `/api/pricing/run${query}`, undefined, { Authorization: `Bearer ${secret}` });
  assert.equal((await run('', 'wrong')).status, 401);
  assert.equal((await run('?property=1', '')).status, 401);
  assert.equal(calls.length, 0);

  await req('owner', 'POST', '/api/settings/pricelabs-key', { key: 'pl-key' });
  await db.execute("UPDATE user SET smoobu_api_key_encrypted = NULL WHERE id = 'other'");
  assert.deepEqual((await run()).body, { date: today, pending: [1, 2, 4] });
  priceLabs = 'down';
  assert.deepEqual((await run('?property=1')).body, { date: today, property: 1, stored: true, pricelabs: 'error' });
  priceLabs = 'ok';
  assert.deepEqual((await run('?property=2')).body, { date: today, property: 2, stored: false, error: 'no_smoobu_key' });
  assert.deepEqual((await run('?property=4')).body, { date: today, property: 4, stored: true, pricelabs: 'not_listed' });
  assert.deepEqual((await run('?property=3')).body, { date: today, property: 3, stored: false, error: 'not_pending' });

  // Property 1 has no PriceLabs figures yet: it is asked again, and then left alone.
  assert.deepEqual((await run()).body.pending, [1, 2]);
  assert.equal((await run('?property=1')).body.pricelabs, 'connected');
  assert.deepEqual((await run()).body.pending, [2]);
  assert.equal((await run('?property=1')).body.error, 'not_pending');
  assert.equal(await count('pricing_run'), 2);
  assert.equal(await count('pricing_snapshot'), 730);
  assert.equal(smoobuWrites().length + priceLabsWrites().length, 0);
});

test('preview: other settings, night by night, without storing, sending or asking Smoobu anything', async () => {
  const PREVIEW = '/api/properties/1/pricing/preview';
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 50, max: 200, seasons: [{ from: '01-01', to: '12-31', min_stay: 3 }] });
  const stored = (await req('owner', 'GET', '/api/properties/1/pricing')).body;
  calls = [];
  const before = await db.execute('SELECT * FROM pricing_settings');

  const same = (await req('owner', 'POST', PREVIEW, {})).body;
  assert.deepEqual(same.nights.map((n: any) => [n.date, n.now.price]), stored.nights.map((n: any) => [n.date, n.kozy]), 'the saved settings give the day’s prices');
  assert.ok(same.nights.every((n: any) => !n.next && n.now.min_stay === 3 && n.shown_min_stay === 2));
  assert.ok(same.nights.every((n: any) => n.now.base + n.now.steps.reduce((s: number, [, e]: any) => s + e, 0) === n.now.price), 'the steps add up');
  assert.deepEqual([same.settings.min, same.settings.own_range, same.settings.rules.room, same.learnt], [50, true, 20, { late: 15, early: 5 }]);

  const cut = (await req('owner', 'POST', PREVIEW, { rules: { late: 0 }, base: 100, min: 50, max: 104 })).body;
  assert.equal(cut.version, same.version);
  assert.deepEqual([cut.nights[0].now.price < 100, cut.nights[0].next.price > cut.nights[0].now.price], [true, true]);
  assert.ok(cut.nights.every((n: any) => (n.next ?? n.now).price <= 104));
  assert.ok(cut.nights.filter((n: any) => n.now.price <= 104).slice(20).every((n: any) => !n.next), 'nights the change does not touch say nothing');
  assert.equal((await req('owner', 'POST', PREVIEW, { min_stay: 5, seasons: [] })).body.nights[9].next.min_stay, 5);

  for (const bad of [{ rules: { room: 25 } }, { rules: { nope: 1 } }, { rules: [] }, { min: 50 }, { seasons: 'x' }]) assert.equal((await req('owner', 'POST', PREVIEW, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await req('owner', 'POST', PREVIEW, {})).status, 200);
  assert.equal((await req('owner', 'POST', '/api/properties/2/pricing/preview', {})).status, 404, 'another owner’s home');
  assert.equal(calls.length, 0);
  assert.deepEqual((await db.execute('SELECT * FROM pricing_settings')).rows, before.rows);
});

test('preview of a home without a range: the range follows the cleaning fee, as it will once saved', async () => {
  // Two years sold: enough for a range from last year.
  for (let i = 0; i < 100; i++) {
    await db.execute({ sql: "INSERT INTO booking (property_id, reference_id, checkin_date, checkout_date, price) VALUES (1, ?, ?, ?, ?)",
      args: [`p${i}`, plus(-7 * (i + 1)), plus(-7 * (i + 1) + 5), 500 + (i % 9) * 40] });
  }
  const added = (n: any) => n.base + n.steps.reduce((s: number, [, e]: any) => s + e, 0) === n.price;
  assert.equal((await req('owner', 'GET', '/api/properties/1/pricing')).body.rails_source, 'last_year');
  const draft = (await req('owner', 'POST', '/api/properties/1/pricing/preview', { cleaning_fee: 100 })).body;
  assert.ok(draft.nights.every((n: any) => added(n.now) && (!n.next || added(n.next))));
  assert.ok(draft.nights.filter((n: any) => n.next).length > 200);
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { cleaning_fee: 100 });
  const saved = (await req('owner', 'GET', '/api/properties/1/pricing')).body;
  assert.deepEqual(draft.nights.map((n: any) => (n.next ?? n.now).price), saved.nights.map((n: any) => n.kozy));
});

test('rules are saved one by one, within their range; a save made from an older view is refused', async () => {
  const S = '/api/properties/1/pricing/settings';
  const view = async () => (await req('owner', 'POST', '/api/properties/1/pricing/preview', {})).body;
  const first = await view();
  assert.equal((await req('owner', 'PUT', S, { rules: { late: 0 }, version: first.version })).status, 200);
  assert.equal((await req('owner', 'PUT', S, { rules: { gap: 0 } })).status, 200);
  const now = await view();
  assert.deepEqual([now.settings.rules.late, now.settings.rules.gap, now.settings.rules.month], [0, 0, 10]);
  assert.notEqual(now.version, first.version);
  assert.deepEqual((await req('owner', 'PUT', S, { rules: { late: 5 }, version: first.version })), { status: 409, body: { error: 'settings_changed' } });
  for (const bad of [{ rules: { room: 21 } }, { rules: { late: 1.5 } }, { rules: { month: null } }, { rules: {}, version: 3 }]) assert.equal((await req('owner', 'PUT', S, bad)).status, 400);
  assert.equal((await view()).version, now.version);
  const stored = (await req('owner', 'GET', '/api/properties/1/pricing')).body;
  assert.deepEqual(stored.nights.map((n: any) => n.kozy), now.nights.map((n: any) => n.now.price), 'the day is priced again with the rule');
});

test('own dates and minimum stays: saved, previewed the same, refused when wrong', async () => {
  const S = '/api/properties/1/pricing/settings';
  const view = async (body = {}) => (await req('owner', 'POST', '/api/properties/1/pricing/preview', body)).body;
  const plain = await view();
  assert.deepEqual([plain.settings.dates, plain.settings.stays], [[], { weekend: null, gaps: 0, late: false }]);
  const free = plain.nights.find((n: any, i: number) => n.free && i > 40);
  const price = Math.round((plain.settings.min + plain.settings.max) / 2);
  const changes = { dates: [{ from: free.date, to: free.date, price }], stays: { weekend: 2 }, min_stay: 3 };
  const draft = await view(changes);
  assert.equal(draft.nights.find((n: any) => n.date === free.date).next.price, price);
  assert.equal((await req('owner', 'PUT', S, changes)).status, 200);
  assert.equal((await req('owner', 'PUT', S, { stays: { late: true } })).status, 200);
  const saved = await view();
  assert.deepEqual([saved.settings.dates, saved.settings.stays], [[{ from: free.date, to: free.date, price, percent: null }], { weekend: 2, gaps: 0, late: true }]);
  assert.equal(saved.nights.find((n: any) => n.date === free.date).now.price, price);
  assert.equal((await req('owner', 'PUT', S, { stays: { gaps: 'yes' } })).status, 400);
  assert.equal((await req('owner', 'PUT', S, { dates: [{ from: free.date, to: free.date }] })).status, 400);
});

test('every change of the settings is kept with what it was before, and can be put back', async () => {
  const S = '/api/properties/1/pricing/settings', L = '/api/properties/1/pricing/changes';
  const log = async () => (await req('owner', 'GET', L)).body.changes;
  const view = async () => (await req('owner', 'POST', '/api/properties/1/pricing/preview', {})).body;
  assert.deepEqual(await log(), []);
  const first = await view();
  assert.equal(first.settings.own_range, false);
  await req('owner', 'PUT', S, { base: 90, min: 70, max: 150 });
  await req('owner', 'PUT', S, { rules: { late: 0 }, source: 'chat' });
  assert.equal((await req('owner', 'PUT', S, { rules: { late: 0 } })).status, 200);
  const two = await log();
  assert.deepEqual(two.map((x: any) => [x.source, x.before.rules.late, x.after.rules.late, x.before.min, x.after.min]), [['chat', null, 0, 70, 70], ['page', null, null, null, 70]], 'a save that changes nothing is not a change');
  assert.ok(Math.abs(Date.parse(two[0].at) - Date.now()) < 60_000);

  // Back to no range of the owner's own: previewed and saved like any other change, with the same prices as at the start.
  const back = { base: null, min: null, max: null, rules: { late: null } };
  const seen = (await req('owner', 'POST', '/api/properties/1/pricing/preview', back)).body;
  assert.equal((await req('owner', 'PUT', S, { ...back, version: seen.version, source: 'undo' })).status, 400, 'an undo says what it takes back');
  assert.equal((await req('owner', 'PUT', S, { ...back, version: seen.version, source: 'undo', undoes: two[1].id })).status, 409, 'not the latest any more');
  assert.equal((await req('owner', 'PUT', S, { ...back, version: seen.version, source: 'undo', undoes: two[0].id })).status, 200);
  const now = await view();
  assert.deepEqual(now.settings, first.settings);
  assert.deepEqual(now.nights.map((n: any) => n.now.price), first.nights.map((n: any) => n.now.price));
  assert.equal((await log())[0].source, 'undo');

  assert.equal((await req('owner', 'PUT', S, { cleaning_fee: 5, source: 'someone' })).status, 400);
  assert.equal((await req('owner', 'PUT', S, { base: null, min: 70, max: null })).status, 400);
  assert.equal((await req('other', 'GET', L)).status, 404, 'another owner sees nothing');
  await req('owner', 'DELETE', S);
  assert.equal((await log()).length, 3, 'a reset that changes nothing is not a change');
  for (const fee of [1, 2, 3]) await req('owner', 'PUT', S, { cleaning_fee: fee });
  assert.deepEqual((await log()).map((x: any) => x.after.cleaning_fee), [3, 2, 1, 0], 'the four latest, newest first');
});

test('taking the own range away from a home with little history: the preview gives the prices the save will give', async () => {
  const S = '/api/properties/1/pricing/settings', back = { base: null, min: null, max: null };
  await req('owner', 'PUT', S, { base: 60, min: 50, max: 70 });
  const seen = (await req('owner', 'POST', '/api/properties/1/pricing/preview', back)).body;
  assert.ok(seen.nights.some((n: any) => n.next && n.next.price !== n.now.price));
  assert.equal(seen.settings.base, 60, 'the settings are the saved ones');
  await req('owner', 'PUT', S, back);
  const now = (await req('owner', 'POST', '/api/properties/1/pricing/preview', {})).body;
  assert.deepEqual(seen.nights.map((n: any) => (n.next ?? n.now).price), now.nights.map((n: any) => n.now.price));
  assert.deepEqual(seen.range, now.range);
});

test('two changes at the same instant: one is saved, the other is told, and the log says what happened', async () => {
  const { settingsToChange } = await import('../pricing/shadow.js');
  const { writeSettings } = await import('../pricing/log.js');
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { cleaning_fee: 5 });
  const { saved, revision } = await settingsToChange(1);
  const fee = (n: number) => writeSettings(1, revision, 'page', saved, { ...saved, cleaningFee: n }, [{ sql: 'UPDATE pricing_settings SET cleaning_fee = ? WHERE property_id = 1', args: [n] }]);
  assert.deepEqual((await Promise.all([fee(10), fee(20)])).sort(), [false, true]);
  const after = await settingsToChange(1), { changes } = (await req('owner', 'GET', '/api/properties/1/pricing/changes')).body;
  assert.equal(changes.length, 2);
  assert.equal(changes[0].after.cleaning_fee, after.saved.cleaningFee);
  assert.equal(after.revision, revision + 1);
});

const chat = async (name: string, input: Record<string, unknown>, user = 'owner') => {
  const r = await runTool(user, name, { property_id: 1, ...input });
  return { ...r, said: r.isError ? r.content : JSON.parse(r.content) };
};

test('the chat explains a price from its steps, and links the night asked about', async () => {
  await req('owner', 'GET', '/api/properties/1/pricing');
  const { said, night } = await chat('get_price_details', { from: plus(5), to: plus(6) });
  assert.deepEqual(night, { id: 1, date: plus(5) });
  const [n] = said.nights;
  assert.equal(n.starts_from + Object.values<number>(n.steps).reduce((t, by) => t + by, 0), n.price);
  assert.equal(said.settings.gap, 10);
  assert.ok(said.settings.automatic.includes('late'));
  assert.equal((await chat('get_price_details', { from: plus(5), to: plus(60) })).said.nights.length, 14);
  assert.equal((await chat('get_price_details', { from: plus(400), to: plus(401) })).isError, true);
});

test('a change prepared in the chat writes and sends nothing, and gives on the page the very prices it announced', async () => {
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 80, max: 150 });
  const kept = [await count('pricing_settings'), await count('pricing_change')];
  calls = [];
  const { proposal, said } = await chat('propose_price_dates', { periods: [{ from: plus(10), to: plus(12), price: 140 }] });
  assert.equal(calls.length, 0);
  assert.deepEqual([await count('pricing_settings'), await count('pricing_change')], kept);
  assert.equal(said.free_nights_with_a_new_price, 3);
  const { patch, version, prices, average } = proposal!.prices!;
  const seen = (await req('owner', 'POST', '/api/properties/1/pricing/preview', patch)).body;
  assert.equal(seen.version, version);
  const moved = seen.nights.filter((n: any) => n.free && n.next);
  assert.deepEqual(moved.map((n: any) => [n.date, n.next.price]), [10, 11, 12].map((d) => [plus(d), 140]));
  assert.deepEqual([prices, average], [3, Math.round(moved.reduce((t: number, n: any) => t + n.next.price - n.now.price, 0) / 3)]);
  // Saved as any change is; what was prepared before is then out of date.
  assert.equal((await req('owner', 'PUT', '/api/properties/1/pricing/settings', { ...patch, version, source: 'chat' })).status, 200);
  assert.equal((await req('owner', 'PUT', '/api/properties/1/pricing/settings', { rules: { gap: 0 }, version, source: 'chat' })).status, 409);
  assert.equal((await chat('propose_price_dates', { periods: [{ from: plus(10), to: plus(12), price: 140 }] })).isError, true);
  const back = await chat('propose_price_dates', { periods: [{ from: plus(11), to: plus(11), remove: true }] });
  assert.deepEqual(back.proposal!.prices!.patch.dates!.map((d) => [d.from, d.to]), [[plus(10), plus(10)], [plus(12), plus(12)]]);
  assert.equal(smoobuWrites().length, 0);
});

test('asked for more than a limit allows, the chat stops and prepares the nearest allowed value', async () => {
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 80, max: 150 });
  const stopped = async (name: string, input: Record<string, unknown>) => { const r = await chat(name, input); assert.equal(r.isError, false, r.content); return r.proposal!.prices!; };
  const on = { from: plus(20), to: plus(22) };
  const low = await stopped('propose_price_dates', { periods: [{ ...on, price: 60 }] });
  assert.deepEqual([low.stopped, low.patch.dates![0].price], [[{ field: 'price', asked: 60, limit: 80 }], 80]);
  const twice = await stopped('propose_price_dates', { periods: [{ ...on, percent: 100 }] });
  assert.deepEqual([twice.stopped, twice.patch.dates![0].percent], [[{ field: 'percent', asked: 100, limit: 20 }], 20]);
  const late = await stopped('propose_price_rules', { late: 45, weekend: 5 });
  assert.deepEqual([late.stopped, late.patch.rules], [[{ field: 'late', asked: 45, limit: 20 }], { late: 20, weekend: 5 }]);
  // The usual price follows the limits, and no limit is moved to let it through.
  assert.deepEqual((await stopped('propose_price_rules', { min: 120 })).patch, { min: 120, max: 150, base: 120 });
  assert.deepEqual((await stopped('propose_price_rules', { base: 300 })).patch, { min: 80, max: 150, base: 150 });
  // Already at the limit: nothing to prepare, and the model is told why.
  assert.match((await chat('propose_price_rules', { room: 50 })).said, /already so\. room: 50 is not allowed, the nearest allowed value is 20/);
});

test('a season with a lower limit is said; dates gone by are no change', async () => {
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 80, max: 150, seasons: [{ from: plus(31).slice(5), to: plus(33).slice(5), max_price: 110 }] });
  const r = await chat('propose_price_dates', { periods: [{ from: plus(30), to: plus(34), price: 140 }] });
  assert.deepEqual([r.proposal!.prices!.stopped, r.proposal!.prices!.patch.dates![0].price], [[{ field: 'season', asked: 140, limit: 110 }], 140]);
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { dates: [{ from: plus(5), to: plus(6), price: 90 }] });
  await db.execute({ sql: 'UPDATE pricing_settings SET dates = REPLACE(REPLACE(dates, ?, ?), ?, ?)', args: [plus(5), plus(-6), plus(6), plus(-5)] });
  assert.match(String((await db.execute('SELECT dates FROM pricing_settings WHERE property_id = 1')).rows[0].dates), new RegExp(plus(-5)));
  const none = await chat('propose_price_dates', { periods: [{ from: plus(40), to: plus(41), remove: true }] });
  assert.deepEqual([none.isError, none.proposal], [true, undefined], none.content);
  const more = await chat('propose_price_dates', { periods: [{ from: plus(40), to: plus(41), price: 120 }] });
  assert.deepEqual(more.proposal!.prices!.before.dates, [], 'a date gone by is not shown as taken away');
});

test('a wrong request to the chat prepares nothing', async () => {
  await req('owner', 'PUT', '/api/properties/1/pricing/settings', { base: 100, min: 80, max: 150 });
  for (const bad of [{}, { min: 200 }, { late: '3' }, { late: 3, automatic: ['late'] }, { automatic: ['room'] }, { seasons: [] }, { shorter_last_minute: 1 }, { min: 80 }]) {
    const r = await chat('propose_price_rules', bad);
    assert.deepEqual([r.isError, r.proposal], [true, undefined], JSON.stringify(bad));
  }
  const on = { from: plus(3), to: plus(4) };
  for (const periods of [undefined, [], [null], [on], [{ ...on, price: 90, percent: 5 }], [{ ...on, percent: 0 }], [{ from: plus(4), to: plus(3), price: 90 }], [{ from: plus(-4), to: plus(-3), price: 90 }],
    [{ from: plus(3), to: plus(900), price: 90 }], [{ ...on, remove: true }], [{ ...on, price: 90, min_stay: 1 }]]) {
    const r = await chat('propose_price_dates', { periods });
    assert.deepEqual([r.isError, r.proposal], [true, undefined], JSON.stringify(periods));
  }
});

test('taking nights out of the owner’s dates leaves the rest', () => {
  const d = (from: string, to: string) => ({ from, to, price: 90, percent: null });
  const cut = (list: any[]) => withoutDates(list, '2027-05-10', '2027-05-12').map((x) => `${x.from.slice(8)}-${x.to.slice(8)}`);
  assert.deepEqual(cut([d('2027-05-01', '2027-05-31')]), ['01-09', '13-31']);
  assert.deepEqual(cut([d('2027-05-10', '2027-05-12'), d('2027-05-08', '2027-05-10'), d('2027-05-12', '2027-05-14'), d('2027-05-13', '2027-05-13')]), ['08-09', '13-14', '13-13']);
});
