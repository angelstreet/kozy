import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Same set-up as bookings.test.ts: a throwaway SQLite file, and a fake Smoobu behind fetch.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-calendar-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.VERCEL = '1';
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');
const { isKozyBlock } = await import('../cleaning/plan.js');
const { encryptApiKey } = await import('../encryption.js');
const { serializeSmoobuCredentials } = await import('../smoobu-client.js');

type Call = { method: string; url: URL; body: any };
let calls: Call[] = [];
let taken: string[] = [];
let gaps = false;
let answer: (call: Call) => Response;
globalThis.fetch = (async (url: any, init: any = {}) => {
  const call = { method: init.method || 'GET', url: new URL(String(url)), body: init.body ? JSON.parse(init.body) : null };
  calls.push(call);
  if (call.method === 'GET' && call.url.pathname === '/api/rates') {
    const q = call.url.searchParams;
    const days: any = {};
    for (let t = Date.parse(q.get('start_date')!); t <= Date.parse(q.get('end_date')!); t += 86400000) {
      const d = new Date(t).toISOString().slice(0, 10);
      days[d] = { price: 90, min_length_of_stay: 2, available: taken.includes(d) ? 0 : 1 };
    }
    if (gaps) delete days[q.get('end_date')!];
    return Response.json({ data: { [q.get('apartments[]')!]: days } });
  }
  return answer(call);
}) as typeof fetch;

const req = async (user: string, method: string, url: string, body?: unknown) => {
  const res = await app.request(url, {
    method, headers: { 'X-Local-User-Id': user, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as any };
};
const bookings = async () => (await db.execute('SELECT * FROM booking ORDER BY id')).rows as any[];
const writes = () => calls.filter((c) => c.method !== 'GET');
const Y = new Date().getUTCFullYear() + 1;
const dates = { from: `${Y}-05-10`, to: `${Y}-05-13` };
const guest = { ...dates, first_name: 'Test', last_name: 'Guest', adults: 2, children: 1, price: 300, phone: '', email: 'g@example.com' };

await app.request('/api/bookings'); // creates the tables

beforeEach(async () => {
  calls = [];
  taken = [];
  gaps = false;
  answer = (c) => Response.json(c.method === 'POST' && c.url.pathname === '/api/reservations' ? { id: 906 } : { success: true });
  for (const t of ['booking', 'property', 'user']) await db.execute(`DELETE FROM ${t}`);
  const key = encryptApiKey(serializeSmoobuCredentials({ keyId: 'usr_test', secret: 'test-secret' }));
  for (const u of ['owner', 'other']) await db.execute({ sql: 'INSERT INTO user (id, smoobu_api_key_encrypted) VALUES (?, ?)', args: [u, key] });
  await db.execute(`INSERT INTO property (id, name, user_id, smoobu_apartment_id, checkin_time, checkout_time) VALUES
    (1, 'Studio', 'owner', 77, '15:00', '10:00'), (2, 'Loft', 'other', 78, NULL, NULL), (3, 'Barn', 'owner', NULL, NULL, NULL)`);
});

test('another owner, or a property without Smoobu, never reaches Smoobu', async () => {
  for (const [method, url, body] of [['GET', `rates?from=${dates.from}&to=${dates.to}`], ['POST', 'rates', { ...dates, price: 80 }],
    ['POST', 'reservations', guest], ['POST', 'blocks', dates]] as const) {
    assert.equal((await req('other', method, `/api/properties/1/${url}`, body)).status, 404);
    assert.equal((await req('owner', method, `/api/properties/3/${url}`, body)).body.error, 'not_in_smoobu');
  }
  assert.equal(calls.length, 0);
});

test('wrong values are refused by name before Smoobu is called', async () => {
  const bad: Array<[string, any, string[]]> = [
    ['reservations', { ...guest, from: '2020-01-01' }, ['from']], ['reservations', { ...guest, to: guest.from }, ['to']],
    ['reservations', { ...guest, from: `${Y}-02-30` }, ['from']], ['reservations', { ...guest, price: 0 }, ['price']],
    ['reservations', { ...guest, first_name: ' ', adults: 0 }, ['first_name', 'adults']], ['reservations', { ...guest, email: 'x' }, ['email']],
    ['reservations', dates, ['first_name', 'last_name', 'adults', 'price']],
    ['blocks', { ...dates, price: 5 }, ['price']], ['blocks', { from: dates.from }, ['to']],
    ['rates', { ...dates, price: 5 }, ['price']], ['rates', { ...dates, price: 80, min_stay: 0 }, ['min_stay']], ['rates', null, ['from', 'to', 'price']],
  ];
  for (const [url, body, fields] of bad) {
    const res = await req('owner', 'POST', `/api/properties/1/${url}`, body);
    assert.deepEqual([res.status, res.body], [400, { error: 'invalid', fields }], JSON.stringify(body));
  }
  assert.equal(calls.length, 0);
});

test('a booking goes to Smoobu as a direct booking, then into Kozy under the reference the sync uses', async () => {
  assert.equal((await req('owner', 'POST', '/api/properties/1/reservations', guest)).status, 201);
  assert.deepEqual(writes().map((c) => [c.method, c.url.pathname, c.body]), [['POST', '/api/reservations', {
    apartmentId: 77, channelId: 13, arrivalDate: dates.from, departureDate: dates.to, arrivalTime: '15:00', departureTime: '10:00',
    firstName: 'Test', lastName: 'Guest', adults: 2, children: 1, price: 300, priceStatus: 0, email: 'g@example.com',
  }]]);
  const [b, ...rest] = await bookings();
  assert.equal(rest.length, 0);
  assert.deepEqual([b.property_id, b.reference_id, b.checkin_date, b.checkout_date, b.guest_name, b.price, b.channel_name, b.source],
    [1, 'smoobu-906', dates.from, dates.to, 'Test Guest', 300, 'Direct booking', 'direct booking']);
});

test('taken dates are refused, the morning of departure does not count', async () => {
  taken = [`${Y}-05-12`];
  assert.deepEqual(await req('owner', 'POST', '/api/properties/1/blocks', dates), { status: 409, body: { error: 'dates_taken' } });
  assert.equal(writes().length, 0);
  taken = [dates.to];
  assert.equal((await req('owner', 'POST', '/api/properties/1/blocks', dates)).status, 201);
});

test('a block uses the blocked channel, or a direct booking without a price when the account has none', async () => {
  assert.equal((await req('owner', 'POST', '/api/properties/1/blocks', { ...dates, notice: 'Works' })).status, 201);
  assert.deepEqual([writes()[0].body.channelId, writes()[0].body.notice, writes()[0].body.price], [11, 'Works', undefined]);
  assert.equal((await bookings())[0].channel_name, 'Blocked channel');

  calls = [];
  await db.execute('DELETE FROM booking');
  answer = (c) => (c.body.channelId === 11 ? Response.json({ validation_messages: { channelId: ['Unknown channel'] } }, { status: 400 }) : Response.json({ id: 907 }));
  assert.equal((await req('owner', 'POST', '/api/properties/1/blocks', dates)).status, 201);
  assert.deepEqual(writes().map((c) => c.body.channelId), [11, 13]);
  assert.equal(isKozyBlock({ price: 0, notice: writes()[1].body.notice }), true); // no cleaning after it
  assert.equal(isKozyBlock({ price: 0, notice: 'Friends' }), false);
  assert.deepEqual([(await bookings())[0].channel_name, (await bookings())[0].price], ['Direct booking', null]);
});

test('dates Smoobu gives no availability for are not booked', async () => {
  gaps = true;
  assert.equal((await req('owner', 'POST', '/api/properties/1/blocks', dates)).body.error, 'smoobu_unreachable');
  assert.equal(writes().length, 0);
});

test('nothing is stored when Smoobu refuses, fails or does not answer', async () => {
  answer = () => Response.json({ validation_messages: { error: 'There exists already a reservation' } }, { status: 400 });
  assert.deepEqual(await req('owner', 'POST', '/api/properties/1/reservations', guest),
    { status: 502, body: { error: 'smoobu_refused', detail: 'There exists already a reservation' } });
  answer = () => new Response('', { status: 503 });
  assert.equal((await req('owner', 'POST', '/api/properties/1/blocks', dates)).body.error, 'smoobu_unreachable');
  answer = () => { throw new Error('network'); };
  assert.equal((await req('owner', 'POST', '/api/properties/1/reservations', guest)).body.error, 'smoobu_unreachable');
  assert.equal((await bookings()).length, 0);
});

test('prices: every night is read, and a change covers the nights but not the departure day', async () => {
  const read = await req('owner', 'GET', `/api/properties/1/rates?from=${dates.from}&to=${dates.to}`);
  assert.deepEqual(read.body.nights.map((n: any) => n.date), [10, 11, 12].map((d) => `${Y}-05-${d}`));
  assert.deepEqual(read.body.nights[0], { date: dates.from, price: 90, min_stay: 2, available: true });
  assert.equal((await req('owner', 'POST', '/api/properties/1/rates', { ...dates, price: 110, min_stay: 3 })).status, 200);
  assert.deepEqual(writes()[0].body, { apartments: [77], operations: [{ dates: [`${Y}-05-10:${Y}-05-12`], daily_price: 110, min_length_of_stay: 3 }] });
  answer = () => Response.json({ detail: 'No price' }, { status: 500 });
  assert.deepEqual((await req('owner', 'POST', '/api/properties/1/rates', { ...dates, price: 110 })).body, { error: 'smoobu_refused', detail: 'No price' });
});

test('only an owner block can be freed, whatever Kozy has stored', async () => {
  await db.execute(`INSERT INTO booking (id, property_id, reference_id, checkin_date, checkout_date, channel_name, source, price) VALUES
    (1, 1, 'smoobu-906', '${dates.from}', '${dates.to}', 'Blocked channel', 'blocked channel', NULL),
    (2, 1, 'HMTEST', '${dates.from}', '${dates.to}', 'Airbnb', 'airbnb', 200)`);
  const live = (channel: string, price: number, apartment = 77, guest = '') => {
    answer = (c) => (c.method === 'GET' ? Response.json({ id: 906, price, 'guest-name': guest, channel: { name: channel }, apartment: { id: apartment } }) : Response.json({ success: true }));
  };
  live('Blocked channel', 0);
  assert.equal((await req('other', 'DELETE', '/api/bookings/1/block')).status, 404);
  assert.equal((await req('owner', 'DELETE', '/api/bookings/2/block')).body.error, 'not_a_block');
  for (const [name, price, apt, who] of [['Airbnb', 0], ['Direct booking', 120], ['Blocked channel auto', 0], ['Blocked channel', 0, 78], ['Direct booking', 0, 77, 'A Friend']] as const) {
    live(name, price, apt, who);
    assert.equal((await req('owner', 'DELETE', '/api/bookings/1/block')).body.error, 'not_a_block', name);
  }
  assert.equal(writes().length, 0);
  live('Direct booking', 0);
  assert.equal((await req('owner', 'DELETE', '/api/bookings/1/block')).status, 200);
  assert.deepEqual(writes().map((c) => [c.method, c.url.pathname]), [['DELETE', '/api/reservations/906']]);
  assert.deepEqual((await bookings()).map((b) => b.status), ['cancelled', (await bookings())[1].status]);
  assert.notEqual((await bookings())[1].status, 'cancelled');
});
