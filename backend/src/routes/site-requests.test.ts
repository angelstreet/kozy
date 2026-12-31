import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Same set-up as sites.test.ts, with a fake email service.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-requests-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.VERCEL = '1';
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');
const { forgetNights } = await import('./sites.js');
const { forgetTries } = await import('./site-requests.js');
const { directory } = await import('../alerts/email.js');
const { deadline, runRequests, tokenFor } = await import('../sites/requests.js');
const { plusDays } = await import('../sites/price.js');
const { encryptApiKey } = await import('../encryption.js');
const { serializeSmoobuCredentials } = await import('../smoobu-client.js');

let taken: string[] = [], price = 200, mailDown = false, badAddress = '';
let mails: { to: string[]; subject: string; text: string; html: string }[] = [];
globalThis.fetch = (async (url: any, init: any = {}) => {
  const u = new URL(String(url));
  if (u.host === 'api.resend.com') {
    if (mailDown) return new Response('no', { status: 500 });
    const mail = JSON.parse(init.body);
    assert.ok(init.headers['Idempotency-Key'], 'a second try is not delivered twice');
    if (mail.to[0] === badAddress) return new Response('no', { status: 422 });
    mails.push(mail);
    return Response.json({ id: 'x' });
  }
  assert.equal(`${init.method || 'GET'} ${u.pathname}`, 'GET /api/rates', 'a request only reads prices');
  const q = u.searchParams, days: any = {};
  for (let d = q.get('start_date')!; d <= q.get('end_date')!; d = plusDays(d, 1)) days[d] = { price, min_length_of_stay: 2, available: taken.includes(d) ? 0 : 1 };
  return Response.json({ data: { [q.get('apartments[]')!]: days } });
}) as typeof fetch;
directory.addressOf = async (id) => `${id}@example.com`;

const T = (s: string) => ({ fr: s, en: s });
const content = { name: 'Villa Test', title: T('A'), town: 'Town', region: 'R', adults: 9, children: 3, photos: [], rules: [], registration: '1' };
const req = async (user: string | null, method: string, url: string, body?: unknown) => {
  const res = await app.request(url, { method, headers: { ...(user && { 'X-Local-User-Id': user }), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) as any };
};
const day = (n: number) => plusDays(new Date().toISOString().slice(0, 10), n);
const ask = (more: object = {}) => req(null, 'POST', '/api/site/villa-test/requests', {
  first_name: 'Claire', last_name: 'Martin', email: 'claire@example.com', phone: '06 00 00 00 00', address: '12 rue des Lilas, Lyon', message: 'Hello <b>you</b>',
  adults: 2, children: 1, from: day(40), to: day(43), total: 3 * 180 + 40, lang: 'en', ...more,
});
const last = async () => (await db.execute('SELECT * FROM booking_request ORDER BY rowid DESC LIMIT 1')).rows[0] as any;
const url = (id: string, role: 'owner' | 'guest', end = '') => `/api/site/villa-test/requests/${tokenFor(id, role)}${end}`;
const answer = (id: string, approve: boolean, role: 'owner' | 'guest' = 'owner') => req(null, 'POST', url(id, role, '/answer'), { approve });

await app.request('/api/bookings'); // creates the tables
process.env.CLERK_SECRET_KEY = 'test'; process.env.RESEND_API_KEY = 'test'; process.env.EMAIL_FROM = 'Kozy <k@example.com>'; // email on
beforeEach(async () => {
  taken = []; price = 200; mailDown = false; badAddress = ''; mails = []; forgetNights(); forgetTries();
  for (const t of ['booking_request', 'booking_site', 'property', 'user']) await db.execute(`DELETE FROM ${t}`);
  await db.execute("INSERT INTO property (id, name, user_id, smoobu_apartment_id, address) VALUES (1, 'A', 'owner-a', 77, '1 secret street')");
  await db.execute({ sql: 'INSERT INTO user (id, smoobu_api_key_encrypted) VALUES (?, ?)', args: ['owner-a', encryptApiKey(serializeSmoobuCredentials({ keyId: 'k', secret: 's' } as any))] });
  await db.execute({ sql: "INSERT INTO booking_site (property_id, slug, enabled, content, discount, cleaning_fee, deposit, min_nights, preview_token) VALUES (1, 'villa-test', 1, ?, 10, 40, 500, 3, 'peek')", args: [JSON.stringify(content)] });
});

test('a request is stored at the server price, and the owner gets one email with both answers', async () => {
  assert.equal((await ask()).status, 201);
  const r = await last();
  assert.deepEqual([r.status, r.rent, r.cleaning, r.total, r.deposit, r.test, r.mail_due], ['pending', 540, 40, 580, 500, 0, null]);
  assert.equal(mails.length, 1);
  assert.deepEqual(mails[0].to, ['owner-a@example.com']);
  assert.match(mails[0].text, /do=approve[\s\S]*do=decline/);
  assert.ok(!mails[0].html.includes('<b>you'), 'the guest cannot put HTML in the email');
  // A double click is one request.
  assert.equal((await ask()).status, 201);
  assert.equal(mails.length, 1);
});

test('a wrong price, taken dates or bad details are refused', async () => {
  const wrong = await ask({ total: 100 });
  assert.deepEqual([wrong.status, wrong.body.error, wrong.body.total], [409, 'price_changed', 580]);
  taken = [day(41)];
  assert.equal((await ask()).status, 409);
  taken = [];
  assert.equal((await ask({ from: day(0), to: day(4) })).body.error, 'dates');
  for (const to of ['y', `${day(43)} hello <x>`, '2027-02-30']) assert.deepEqual((await ask({ to })).body.fields, ['dates'], to);
  assert.deepEqual((await ask({ email: 'a@b..com' })).body.fields, ['email']);
  const bad = await ask({ email: 'a@b', phone: 'call me', adults: 10, children: -1, first_name: 'A\r\nBcc: x', message: 5 });
  assert.deepEqual(bad.body.fields.sort(), ['adults', 'children', 'email', 'first_name', 'message', 'phone']);
  assert.equal(await last(), undefined);
  assert.equal(mails.length, 0);
});

test('tries and waiting requests are limited', async () => {
  for (let i = 0; i < 3; i++) assert.equal((await ask({ from: day(50 + i * 5), to: day(53 + i * 5) })).status, 201);
  assert.equal((await ask({ from: day(90), to: day(93) })).status, 429);
  for (let i = 0; i < 6; i++) await ask({ total: 1 });
  assert.equal((await ask({ email: 'other@example.com', from: day(100), to: day(103) })).status, 429);
});

test('requests sent at the same moment keep to the limits', async () => {
  await Promise.all(Array.from({ length: 5 }, () => ask()));
  const count = async () => Number((await db.execute('SELECT COUNT(*) AS n FROM booking_request')).rows[0].n);
  assert.equal(await count(), 1);
  assert.equal(mails.length, 1);
  await Promise.all([50, 55, 60, 65].map((n) => ask({ from: day(n), to: day(n + 3) })));
  assert.equal(await count(), 3);
});

test('a test request never closes nights for real guests', async () => {
  await ask();
  const { id } = await last();
  await db.execute({ sql: "UPDATE booking_request SET test = 1, status = 'approved', pay_by = ?", args: [`${day(1)}T00:00:00.000Z`] });
  assert.equal((await ask({ email: 'real@example.com' })).status, 201);
  const real = await last();
  assert.notEqual(real.id, id);
  assert.equal((await answer(real.id, true)).body.request.status, 'approved');
});

test('an address that is refused is dropped, and failing emails hold up nobody', async () => {
  await ask();
  const { id } = await last();
  badAddress = 'claire@example.com';
  await answer(id, false);
  assert.equal((await last()).mail_due, null);
  // Twenty that failed before, older than the one that was never tried.
  await db.execute("UPDATE booking_request SET mail_due = 'declined', mail_tried = NULL");
  const columns = 'property_id, status, checkin, checkout, adults, first_name, last_name, email, phone, address, lang, rent, cleaning, total, deposit, answer_by';
  for (let i = 0; i < 20; i++) await db.execute({
    sql: `INSERT INTO booking_request (id, created_at, mail_due, mail_tried, ${columns}) SELECT ?, ?, 'declined', ?, ${columns} FROM booking_request WHERE id = ?`,
    args: [String(i).padStart(24, '0'), new Date(Date.now() - 3_600_000).toISOString(), new Date().toISOString(), id],
  });
  badAddress = ''; mails = [];
  await runRequests();
  assert.equal((await db.execute({ sql: 'SELECT mail_due FROM booking_request WHERE id = ?', args: [id] })).rows[0].mail_due, null);
});

test('only the owner link answers, and looking at it changes nothing', async () => {
  await ask();
  const { id } = await last();
  const seen = await req(null, 'GET', url(id, 'owner'));
  assert.deepEqual([seen.body.status, seen.body.phone], ['pending', '06 00 00 00 00']);
  const guest = await req(null, 'GET', url(id, 'guest'));
  assert.equal(guest.status, 200);
  for (const k of ['phone', 'email', 'last_name', 'address', 'message']) assert.ok(!(k in guest.body), k);
  assert.ok(!JSON.stringify([seen.body, guest.body]).includes('secret street'));
  assert.equal((await answer(id, true, 'guest')).status, 404);
  assert.equal((await req(null, 'POST', `/api/site/villa-test/requests/${tokenFor(id, 'guest').replace('guest', 'owner')}/answer`, { approve: true })).status, 404);
  assert.equal((await last()).status, 'pending');
});

test('approving holds the dates, tells the guest, and works once', async () => {
  await ask();
  const first = await last();
  await ask({ email: 'two@example.com', from: day(42), to: day(45) });
  const second = await last();
  mails = [];
  const done = await answer(first.id, true);
  assert.deepEqual([done.status, done.body.request.status, done.body.emailed], [200, 'approved', true]);
  assert.deepEqual([mails[0].to, mails[0].subject], [['claire@example.com'], 'Your request is approved · Villa Test']);
  assert.equal((await answer(first.id, false)).body.error, 'answered');
  assert.equal((await answer(second.id, true)).body.error, 'taken', 'the same nights are not promised twice');
  const { body } = await req(null, 'GET', '/api/site/villa-test/nights');
  assert.deepEqual([39, 40, 42, 43].map((n) => body.nights.find((x: any) => x.date === day(n)).free), [true, false, false, true]);
  assert.equal((await answer(second.id, false)).body.request.status, 'declined');
  assert.match(mails[1].text, /Nothing was charged/);
});

test('approving is refused when Smoobu sold the nights meanwhile', async () => {
  await ask();
  taken = [day(41)];
  const { id } = await last();
  assert.equal((await answer(id, true)).body.error, 'taken');
  assert.equal((await last()).status, 'pending');
});

test('time runs out: no answer, then no payment, each told once', async () => {
  await ask();
  const { id } = await last();
  await db.execute("UPDATE booking_request SET answer_by = '2020-01-01T00:00:00.000Z'");
  assert.equal((await answer(id, true)).body.error, 'answered');
  mails = [];
  assert.deepEqual(await runRequests(), { closed: 1, sent: 1 });
  assert.deepEqual(await runRequests(), { closed: 0, sent: 0 });
  assert.equal(mails[0].subject, 'Your request was not answered in time · Villa Test');
  await db.execute("UPDATE booking_request SET status = 'approved', pay_by = '2020-01-01T00:00:00.000Z'");
  await runRequests();
  assert.equal((await last()).status, 'lapsed');
  assert.equal(mails[1].subject, 'The time to pay is over · Villa Test');
  // Close to arrival, the time to answer is shorter.
  assert.equal(deadline('2027-05-02', Date.parse('2027-05-01T20:00:00Z')), '2027-05-02T10:00:00.000Z');
});

test('an email that failed goes out with the next run', async () => {
  mailDown = true;
  assert.equal((await ask()).status, 201);
  assert.equal((await last()).mail_due, 'asked');
  mailDown = false;
  assert.equal((await runRequests()).sent, 1);
  assert.equal((await last()).mail_due, null);
});

test('refused guests are forgotten after a month', async () => {
  await ask();
  await db.execute("UPDATE booking_request SET status = 'declined', created_at = '2020-01-01T00:00:00.000Z'");
  await runRequests();
  assert.equal(await last(), undefined);
});

test('a site that is off takes test requests through its preview only', async () => {
  await db.execute('UPDATE booking_site SET enabled = 0');
  assert.equal((await ask()).status, 404);
  assert.equal((await req(null, 'POST', '/api/site/villa-test/requests?preview=peek', {})).status, 400);
});

test('the list of requests is for the owner of the home', async () => {
  await ask();
  delete process.env.CLERK_SECRET_KEY; // the local sign-in, for these two calls
  try {
    const { body } = await req('owner-a', 'GET', '/api/properties/1/site/requests');
    assert.deepEqual([body.requests.length, body.requests[0].name], [1, 'Claire Martin']);
    assert.equal((await req('owner-b', 'GET', '/api/properties/1/site/requests')).status, 404);
  } finally { process.env.CLERK_SECRET_KEY = 'test'; }
});
