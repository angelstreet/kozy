import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// A throwaway SQLite file and no Clerk key: the caller is whoever X-Local-User-Id says.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-bookings-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.VERCEL = '1'; // index.ts then exports the app without opening a port
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');
const { encryptApiKey } = await import('../encryption.js');
const { serializeSmoobuCredentials } = await import('../smoobu-client.js');

// Smoobu is never called: every fetch lands here.
let calls: Array<{ method: string; url: URL; body: any; headers: any }> = [];
let respond: (call: (typeof calls)[number]) => Response;
globalThis.fetch = (async (url: any, init: any = {}) => {
  const call = { method: init.method || 'GET', url: new URL(String(url)), body: init.body ? JSON.parse(init.body) : null, headers: init.headers };
  calls.push(call);
  return respond(call);
}) as typeof fetch;

const as = (user: string, id: number | string, body?: unknown) => app.request(`/api/bookings/${id}`, {
  method: body === undefined ? 'GET' : 'PATCH',
  headers: { 'X-Local-User-Id': user, 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
});
const row = async (id: number) => ({ ...(await db.execute({ sql: 'SELECT * FROM booking WHERE id = ?', args: [id] })).rows[0] }) as any;

await app.request('/api/bookings'); // creates the tables

beforeEach(async () => {
  calls = [];
  respond = () => Response.json({ status: 200, title: 'Resource updated successfully', detail: '' });
  for (const t of ['cleaning_task', 'booking', 'property', 'cleaner', 'user']) await db.execute(`DELETE FROM ${t}`);
  const key = encryptApiKey(serializeSmoobuCredentials({ keyId: 'usr_test', secret: 'test-secret' }));
  for (const u of ['owner', 'other']) await db.execute({ sql: 'INSERT INTO user (id, smoobu_api_key_encrypted) VALUES (?, ?)', args: [u, key] });
  await db.execute("INSERT INTO property (id, name, user_id, smoobu_apartment_id) VALUES (1, 'Studio', 'owner', 77), (2, 'Loft', 'other', 78)");
  await db.execute("INSERT INTO cleaner (id, name) VALUES (5, 'Maya')");
  await db.execute(`INSERT INTO booking (id, property_id, reference_id, ical_uid, checkin_date, checkout_date, guest_name, source,
      adults, children, checkin_time, checkout_time, phone, notice, price) VALUES
    (10, 1, 'smoobu-500', NULL, '2027-01-04', '2027-01-08', 'Test Guest', 'airbnb', 2, NULL, '16:00', '11:00', '+33600000000', NULL, 400),
    (11, 1, 'HMTEST1', NULL, '2027-02-01', '2027-02-03', 'Second Guest', 'airbnb', 2, 1, '16:00', '11:00', NULL, NULL, 200),
    (12, 1, NULL, 'uid-1', '2027-03-01', '2027-03-03', '', 'airbnb', NULL, NULL, NULL, NULL, NULL, NULL, NULL)`);
});

test('another owner can neither read nor edit the booking', async () => {
  const before = await row(10);
  assert.equal((await as('other', 10)).status, 404);
  assert.equal((await as('other', 10, { adults: 3 })).status, 404);
  assert.equal(calls.length, 0);
  assert.deepEqual(await row(10), before);
});

test('invalid values and fields that are not editable are refused before Smoobu is called', async () => {
  const before = await row(10);
  const bad: Array<[unknown, string[]]> = [
    [{ checkin_time: '25:00' }, ['checkin_time']], [{ checkout_time: null }, ['checkout_time']],
    [{ adults: 0 }, ['adults']], [{ adults: '3' }, ['adults']], [{ children: 1.5 }, ['children']],
    [{ phone: 'call me' }, ['phone']], [{ notice: 'x'.repeat(2001) }, ['notice']],
    [{ adults: 3, price: 1 }, ['price']], [{ checkin_date: '2027-01-05' }, ['checkin_date']],
    [{ constructor: 'x' }, ['constructor']], [[], []], ['not json', []],
  ];
  for (const [body, fields] of bad) {
    const res = await as('owner', 10, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(await res.json(), { error: 'invalid', fields });
  }
  assert.equal((await as('owner', 10, { adults: 2, children: 0, notice: '' })).status, 400); // same as stored
  assert.equal(calls.length, 0);
  assert.deepEqual(await row(10), before);
});

test('an edit sends only what changed, signed, then updates our copy', async () => {
  const res = await as('owner', 10, { checkin_time: '18:30', checkout_time: '11:00', adults: 3, children: 1, phone: '', notice: ' Baby bed ' });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'PUT');
  assert.equal(calls[0].url.pathname, '/api/reservations/500');
  assert.ok(calls[0].headers['X-Signature']);
  assert.deepEqual(calls[0].body, { arrivalTime: '18:30', adults: 3, children: 1, guestPhone: '', notice: 'Baby bed' });
  const after = await row(10);
  assert.deepEqual(
    [after.checkin_time, after.checkout_time, after.adults, after.children, after.phone, after.notice, after.price],
    ['18:30', '11:00', 3, 1, null, 'Baby bed', 400],
  );
});

test('a refusal or no answer from Smoobu leaves our copy unchanged', async () => {
  const before = await row(10);
  respond = () => Response.json({ detail: 'Failed validation', validation_messages: { arrivalTime: { wrongFormat: 'Please enter a valid time.' } } }, { status: 400 });
  let res = await as('owner', 10, { adults: 4 });
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { error: 'smoobu_refused', detail: 'Please enter a valid time.' });
  assert.deepEqual(await row(10), before);

  respond = () => { throw new TypeError('fetch failed'); };
  res = await as('owner', 10, { adults: 4 });
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { error: 'smoobu_unreachable' });
  assert.deepEqual(await row(10), before);
});

test('a channel reference is looked up in Smoobu by exact match', async () => {
  const list = [{ id: 900, 'reference-id': 'HMOTHER' }, { id: 901, 'reference-id': 'HMTEST1' }];
  respond = (call) => (call.method === 'GET' ? Response.json({ bookings: list }) : Response.json({ status: 200 }));
  assert.equal((await as('owner', 11, { adults: 3 })).status, 200);
  assert.equal(calls[0].url.search, '?from=2027-02-01&arrivalFrom=2027-02-01&arrivalTo=2027-02-01&pageSize=100&apartmentId=77');
  assert.equal(calls[1].url.pathname, '/api/reservations/901');
  assert.equal((await row(11)).adults, 3);

  list.pop();
  calls = [];
  const res = await as('owner', 11, { adults: 4 });
  assert.deepEqual([res.status, await res.json()], [409, { error: 'smoobu_not_found' }]);
  assert.deepEqual(calls.map((c) => c.method), ['GET']);
  assert.equal((await row(11)).adults, 3);
});

test('an iCal booking cannot be edited', async () => {
  const res = await as('owner', 12, { adults: 2 });
  assert.deepEqual([res.status, await res.json()], [409, { error: 'not_in_smoobu' }]);
  assert.equal(calls.length, 0);
});

test('one booking comes with its cleaning', async () => {
  await db.execute(`INSERT INTO cleaning_task (id, property_id, booking_id, booking_ref, date, status, assigned_to) VALUES
    (1, 1, NULL, '500', '2027-01-09', 'pending', 5), (2, 1, NULL, '901', '2027-02-03', 'done', 5), (3, 2, NULL, '1', '2027-03-03', 'pending', 5)`);
  const cleaning = async (id: number) => ((await (await as('owner', id)).json()) as any).cleaning;
  assert.deepEqual([(await cleaning(10)).id, (await cleaning(10)).cleaner_name], [1, 'Maya']); // by reservation id, even on another day
  assert.equal((await cleaning(11)).id, 2); // by check-out day
  assert.equal(await cleaning(12), null); // another property's cleaning is not shown
});
