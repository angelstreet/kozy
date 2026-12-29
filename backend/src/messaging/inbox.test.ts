import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Hono } from 'hono';

// Throwaway SQLite file and a fake Smoobu: nothing here reaches the network. All guests are invented.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-inbox-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
const { default: db, initDB, migrate } = await import('../db.js');
const { encryptApiKey } = await import('../encryption.js');
const { clerkAuth } = await import('../clerk-middleware.js');
const { default: routes } = await import('../routes/messaging.js');
const { clearInboxCache, htmlToText, needsReply } = await import('./inbox.js');
const { previewMessages } = await import('./engine.js');

await initDB();
await migrate();
for (const u of ['owner-a', 'owner-b']) {
  await db.execute({
    sql: 'INSERT INTO user (id, smoobu_api_key_encrypted) VALUES (?, ?)',
    args: [u, encryptApiKey(JSON.stringify({ keyId: `key-${u}`, secret: 's' }))],
  });
}
await db.execute(`INSERT INTO property (id, name, user_id, smoobu_apartment_id) VALUES
  (1, 'Flat One', 'owner-a', 101), (2, 'Flat Two', 'owner-b', 202)`);
await db.execute(`INSERT INTO booking (id, property_id, reference_id, guest_name, checkin_date, checkout_date) VALUES
  (1, 1, 'HMTEST1', 'Ada Example', '2026-12-30', '2027-01-02'), (2, 2, 'smoobu-7002', 'Bob Example', '2026-12-30', '2027-01-02'),
  (3, 1, NULL, 'Ical Guest', '2026-12-30', '2027-01-02')`);
await db.execute(`INSERT INTO message_template (user_id, key, name, anchor, body_fr, body_en) VALUES
  ('owner-a', 'reply_parking', 'Parking', 'manual', 'Bonjour {first_name}', 'Hello {first_name}')`);

const app = new Hono();
app.use('/api/*', clerkAuth);
app.route('', routes);

const reservation = (id: number, apartment: number, guest: string, ref: string | null) => ({
  id, 'reference-id': ref, type: 'reservation', arrival: '2026-12-30', departure: '2027-01-02', apartment: { id: apartment, name: 'x' },
  channel: { id: 1, name: 'Airbnb' }, 'guest-name': guest, firstname: guest.split(' ')[0], language: 'en',
});
const reservations = [
  reservation(7001, 101, 'Ada Example', 'HMTEST1'), reservation(7003, 101, 'Cal Example', 'HMTEST3'),
  // Visible to owner A's Smoobu key, but its apartment is not one of A's Kozy properties.
  reservation(7009, 999, 'Zed Example', null),
];
type Call = { method: string; path: string; query: URLSearchParams; body: any };
let calls: Call[] = [];
let messages: Record<number, any[]> = {};
let sendReply: () => Response | Promise<Response>;
let threadStatus = 200;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input));
  assert.equal(url.host, 'login.smoobu.com');
  const headers = new Headers(init.headers);
  assert.ok(headers.get('X-Signature'), 'request is signed');
  const mine = headers.get('X-API-Key') === 'key-owner-a';
  const method = init.method || 'GET';
  calls.push({ method, path: url.pathname, query: url.searchParams, body: init.body ? JSON.parse(init.body) : null });
  if (method === 'POST') return sendReply();
  if (url.pathname === '/api/threads') {
    if (threadStatus !== 200) return json({ status: threadStatus }, threadStatus);
    return json({
      page_number: 1, page_size: 20, page_count: 1, total_threads: 3, unread_messages: 1,
      threads: [
        { booking: { id: 7001, guest_name: 'Ada Example' }, apartment: { id: 101, name: 'x' }, latest_message: { id: 12, text_content: 'Thanks', created_at: '2026-12-29 10:00:00' } },
        { booking: { id: 7003, guest_name: 'Cal Example' }, apartment: { id: 101, name: 'x' }, latest_message: { id: 9, text_content: '', html_content: '<p>Where to park?</p>', created_at: '2026-12-28 10:00:00' } },
        { booking: { id: 7009, guest_name: 'Zed Example' }, apartment: { id: 999, name: 'x' }, latest_message: { id: 5, text_content: 'Hi', created_at: '2026-12-29 11:00:00' } },
      ],
    });
  }
  if (url.pathname === '/api/reservations') {
    const apartment = url.searchParams.get('apartmentId'); // the message planner lists the whole account
    return json({ bookings: reservations.filter((r) => !apartment || r.apartment.id === Number(apartment)) });
  }
  const m = /^\/api\/reservations\/(\d+)(\/messages)?$/.exec(url.pathname)!;
  const r = mine && reservations.find((x) => x.id === Number(m[1]));
  if (!r) return json({ status: 404 }, 404);
  return m[2] ? json({ page_count: 1, page_size: 25, page: 1, messages: messages[r.id] || [] }) : json(r);
}) as typeof fetch;

const call = async (user: string, method: string, p: string, body?: unknown) => {
  const res = await app.request(`/api/messaging${p}`, {
    method, headers: { 'X-Local-User-Id': user, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as any };
};
const posts = () => calls.filter((c) => c.method === 'POST');
let n = 0;
const id = () => `request-${String(++n).padStart(4, '0')}`;

beforeEach(async () => {
  calls = [];
  clearInboxCache();
  threadStatus = 200;
  sendReply = () => json({ status: 201, title: 'Resource created successfully' }, 201);
  messages = {
    7001: [{ id: 12, subject: '', message: 'Thanks', type: 2 }, { id: 11, subject: '', message: 'All good', type: 1 }],
    7003: [{ id: 9, subject: '', message: '', messageHtml: '<p>Where to park?</p>', type: 1 }],
  };
  await db.execute('DELETE FROM message_log');
});

test('conversations: only own properties, unanswered first, and cached', async () => {
  const { status, body } = await call('owner-a', 'GET', '/conversations');
  assert.equal(status, 200);
  assert.deepEqual(body.conversations.map((c: any) => [c.bookingId, c.guestName, c.propertyName, c.lastMessage, c.needsReply]), [
    [7003, 'Cal Example', 'Flat One', 'Where to park?', true],
    [7001, 'Ada Example', 'Flat One', 'Thanks', false],
  ]);
  assert.equal(calls.length, 3); // one list call, one per own conversation

  await call('owner-a', 'GET', '/conversations');
  assert.equal(calls.length, 3); // short cache
  await call('owner-a', 'GET', '/conversations?refresh=1');
  assert.equal(calls.length, 4); // latest messages unchanged: only the list is read again
});

test('conversations: an automatic message after a guest question does not count as an answer', async () => {
  await db.execute(`INSERT INTO message_log (user_id, smoobu_booking_id, template_key, mode, status, body)
    VALUES ('owner-a', 7001, 'checkin', 'live', 'sent', 'Thanks')`);
  const { body } = await call('owner-a', 'GET', '/conversations');
  assert.equal(body.conversations.find((c: any) => c.bookingId === 7001).needsReply, true);
  assert.equal(needsReply([{ id: 1, from: 'host', text: 'Hello' }], ['Hello']), false);
});

test('conversations: a conversation to answer previews the guest question, not the automatic message after it', async () => {
  messages[7001] = [
    { id: 11, subject: '', message: 'Where do I park?', type: 1 },
    { id: 12, subject: '', message: 'Thanks', type: 2 },
  ];
  await db.execute(`INSERT INTO message_log (user_id, smoobu_booking_id, template_key, mode, status, body)
    VALUES ('owner-a', 7001, 'checkin', 'live', 'sent', 'Thanks')`);
  const { body } = await call('owner-a', 'GET', '/conversations');
  const c = body.conversations.find((x: any) => x.bookingId === 7001);
  assert.deepEqual([c.lastMessage, c.needsReply], ['Where do I park?', true]);
});

test('preview: a sent message is no longer coming up, a tested one is marked', async () => {
  await db.execute(`INSERT INTO message_template (user_id, key, name, anchor, offset_days, send_time, body_fr, body_en)
    VALUES ('owner-a', 'pre_arrival', 'Before arrival', 'arrival', -1, '18:00', 'Bonjour', 'Hello')`);
  const planned = async () => (await previewMessages('owner-a', 7, new Date('2026-12-28T12:00:00Z'))).messages
    .map((m) => [m.bookingId, m.tested]).sort();
  try {
    assert.deepEqual(await planned(), [[7001, false], [7003, false], [7009, false]]);
    await db.execute(`INSERT INTO message_log (user_id, smoobu_booking_id, template_key, mode, status) VALUES
      ('owner-a', 7001, 'pre_arrival', 'live', 'sent'), ('owner-a', 7003, 'pre_arrival', 'dry_run', 'dry_run'),
      ('owner-b', 7003, 'pre_arrival', 'live', 'sent')`);
    assert.deepEqual(await planned(), [[7003, true], [7009, false]]);
  } finally {
    await db.execute("DELETE FROM message_template WHERE key = 'pre_arrival'");
  }
});

test('conversations: no Smoobu key, refused key, rate limit and outage each have a code', async () => {
  const none = await call('owner-c', 'GET', '/conversations');
  assert.deepEqual([none.status, none.body.code], [409, 'smoobu_not_connected']);
  for (const [smoobu, status, code] of [[401, 502, 'smoobu_auth'], [429, 429, 'smoobu_rate_limit'], [500, 502, 'smoobu_unavailable']] as const) {
    threadStatus = smoobu;
    const r = await call('owner-a', 'GET', '/conversations');
    assert.deepEqual([r.status, r.body.code], [status, code]);
  }
});

test('thread: oldest first, by Smoobu id or by Kozy booking id of an Airbnb booking', async () => {
  for (const ref of ['smoobu-7001', '7001', '1']) {
    const { status, body } = await call('owner-a', 'GET', `/conversations/${ref}`);
    assert.equal(status, 200, ref);
    assert.deepEqual(body.booking, {
      bookingId: 7001, guestName: 'Ada Example', propertyName: 'Flat One', channel: 'Airbnb', arrival: '2026-12-30', departure: '2027-01-02',
    });
    assert.deepEqual(body.messages, [{ id: 11, from: 'guest', text: 'All good' }, { id: 12, from: 'host', text: 'Thanks' }]);
  }
  const ical = await call('owner-a', 'GET', '/conversations/3');
  assert.deepEqual([ical.status, ical.body.code], [409, 'booking_not_smoobu']);
});

test('ownership: thread, send and quick reply are refused for bookings of others', async () => {
  // 7009: an apartment outside the owner's properties. 7001 for B, and B's own booking row 2 for A: another owner.
  for (const [user, ref] of [['owner-a', '7009'], ['owner-b', '7001'], ['owner-a', '7002'], ['owner-a', '2']]) {
    assert.equal((await call(user, 'GET', `/conversations/${ref}`)).status, 404, `thread ${user} ${ref}`);
    assert.equal((await call(user, 'POST', `/conversations/${ref}/send`, { text: 'Hi', requestId: id() })).status, 404, `send ${user} ${ref}`);
  }
  assert.equal((await call('owner-a', 'POST', '/reply/7009', { key: 'reply_parking', send: true })).status, 404);
  assert.equal(posts().length, 0);
  assert.equal((await db.execute('SELECT * FROM message_log')).rows.length, 0);
});

test('send: empty text, too long text and a missing request id are refused before Smoobu', async () => {
  for (const [body, code] of [
    [{ text: '  \n ', requestId: id() }, 'empty_text'], [{ requestId: id() }, 'empty_text'],
    [{ text: 'a'.repeat(10_001), requestId: id() }, 'text_too_long'], [{ text: 'Hi' }, 'invalid_request'],
  ] as const) {
    const r = await call('owner-a', 'POST', '/conversations/7001/send', body);
    assert.deepEqual([r.status, r.body.code], [400, code]);
  }
  assert.equal(calls.length, 0);
});

test('send: the exact text goes out once per confirm, even with automatic mode off', async () => {
  assert.equal((await call('owner-a', 'GET', '/settings')).body.mode, 'off');
  const requestId = id();
  const body = { text: 'Park in bay 4.\nSee you soon', requestId };
  const results = await Promise.all([1, 2, 3].map(() => call('owner-a', 'POST', '/conversations/7001/send', body)));
  results.push(await call('owner-a', 'POST', '/conversations/7001/send', body));
  assert.equal(posts().length, 1);
  assert.equal(posts()[0].path, '/api/reservations/7001/messages/send-message-to-guest');
  assert.deepEqual(posts()[0].body, { messageBody: 'Park in bay 4.\nSee you soon' });
  assert.equal(results.at(-1)!.body.outcome, 'sent');
  const log = (await db.execute('SELECT template_key, mode, status, guest_name FROM message_log')).rows as any[];
  assert.equal(log.length, 1);
  assert.deepEqual([log[0].template_key, log[0].mode, log[0].status], [`manual:${requestId}`, 'reply', 'sent']);

  await call('owner-a', 'POST', '/conversations/7001/send', { ...body, requestId: id() });
  assert.equal(posts().length, 2); // a new confirm is a new message
});

test('send: a refusal is failed, a server error or lost connection is unknown, and neither is retried', async () => {
  const cases: [() => Response, string, RegExp][] = [
    [() => json({ detail: 'Failed validation' }, 400), 'failed', /^400 .*Failed validation/],
    [() => json({}, 429), 'failed', /^429/],
    [() => json({}, 503), 'unknown', /^503/],
    [() => { throw new Error('socket hang up'); }, 'unknown', /No answer/],
  ];
  for (const [reply, outcome, error] of cases) {
    sendReply = reply;
    calls = [];
    const body = { text: 'Hi', requestId: id() };
    for (let i = 0; i < 2; i++) {
      const r = await call('owner-a', 'POST', '/conversations/7001/send', body);
      assert.equal(r.status, 200);
      assert.equal(r.body.outcome, outcome);
      assert.match(r.body.error, error);
    }
    assert.equal(posts().length, 1);
  }
});

test('quick reply: preview by Kozy booking id sends nothing', async () => {
  const { status, body } = await call('owner-a', 'POST', '/reply/1', { key: 'reply_parking' });
  assert.equal(status, 200);
  assert.deepEqual([body.bookingId, body.sent, body.body], [7001, false, 'Hello Ada']);
  assert.equal(posts().length, 0);
});

test('message HTML becomes plain text', () => {
  assert.equal(htmlToText('<p>Hello <b>you</b>,<br />see &amp; go</p>\n<script>x()</script><p>Caf&#233;</p>'), 'Hello you,\nsee & go\nCafé');
});
