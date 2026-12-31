import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Signing and paying, with a stand-in for Smoobu, Stripe and the email service.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-pay-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.VERCEL = '1';
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
process.env.STRIPE_SECRET_KEY = 'sk_live_fake'; process.env.STRIPE_TEST_SECRET_KEY = 'sk_test_fake'; process.env.STRIPE_OWNERS = 'other, owner-a';
process.env.KOZY_SITE_HOSTS = 'villa-test.example.com, other.example.com';
const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');
const { forgetNights } = await import('./sites.js');
const { directory } = await import('../alerts/email.js');
const { owesGuests, ownAddress, requestUrl, runRequests, tokenFor } = await import('../sites/requests.js');
const { runPayments } = await import('../sites/pay.js');
const { freeUntil } = await import('../sites/contract.js');
const { plusDays } = await import('../sites/price.js');
const { encryptApiKey } = await import('../encryption.js');
const { serializeSmoobuCredentials } = await import('../smoobu-client.js');

let taken: string[] = [], mails: any[] = [], log: string[] = [], keys = new Set<string>();
let sessions: Record<string, any> = {}, payments: Record<string, any> = {}, reservations: any[] = [];
let smoobu = 'ok', capture = 'ok';
const stripeNo = (status: number, code: string) => Response.json({ error: { code } }, { status });
globalThis.fetch = (async (url: any, init: any = {}) => {
  const u = new URL(String(url)), method = init.method || 'GET', p = u.pathname;
  if (u.host === 'api.resend.com') { mails.push(JSON.parse(init.body)); return Response.json({ id: 'x' }); }
  if (u.host === 'api.stripe.com') {
    keys.add(init.headers.Authorization.slice(7, 14));
    const [, , kind, id, action] = p.split('/')[2] === 'checkout' ? ['', '', 'session', p.split('/')[4], p.split('/')[5]] : ['', '', 'payment', p.split('/')[3], p.split('/')[4]];
    if (kind === 'session') {
      if (method === 'POST' && !id) {
        const n = `cs_${Object.keys(sessions).length + 1}`, body = new URLSearchParams(init.body);
        return Response.json(sessions[n] = { id: n, status: 'open', url: `https://pay.example/${n}`, customer: 'cus_1', amount: Number(body.get('line_items[0][price_data][unit_amount]')), capture: body.get('payment_intent_data[capture_method]') });
      }
      if (action === 'expire') sessions[id].status = 'expired';
      return Response.json({ ...sessions[id], payment_intent: payments[sessions[id].payment] ?? null });
    }
    if (p === '/v1/refunds') {
      const of = u.searchParams.get('payment_intent');
      if (method === 'GET') return Response.json({ data: log.includes('refund') && of ? [{ status: 'succeeded' }] : [] });
      log.push('refund'); return Response.json({ status: 'succeeded' });
    }
    const pay = payments[id];
    if (action === 'capture') {
      log.push('capture');
      if (capture === 'down') return stripeNo(500, 'api_error');
      if (capture === 'refused') return stripeNo(402, 'card_declined');
      if (pay.status !== 'requires_capture') return stripeNo(400, 'payment_intent_unexpected_state');
      pay.status = 'succeeded';
      if (capture === 'lost') { capture = 'ok'; throw new Error('timeout'); }
    }
    if (action === 'cancel') { log.push('release'); pay.status = 'canceled'; }
    return Response.json(pay);
  }
  if (p === '/api/rates') {
    const q = u.searchParams, days: any = {};
    for (let d = q.get('start_date')!; d <= q.get('end_date')!; d = plusDays(d, 1)) days[d] = { price: 200, min_length_of_stay: 2, available: taken.includes(d) ? 0 : 1 };
    return Response.json({ data: { [q.get('apartments[]')!]: days } });
  }
  if (p === '/api/reservations' && method === 'GET') return Response.json({ bookings: reservations });
  if (p === '/api/reservations') {
    log.push('book');
    if (smoobu === 'refused') return Response.json({ detail: 'no' }, { status: 400 });
    reservations.push({ id: 900 + reservations.length, ...JSON.parse(init.body) });
    if (smoobu === 'lost') { smoobu = 'ok'; throw new Error('timeout'); }
    return Response.json({ id: reservations.at(-1).id });
  }
  if (method === 'GET' && p.startsWith('/api/reservations/')) { const x = reservations.find((y) => String(y.id) === p.split('/').pop()); return x ? Response.json(x) : Response.json({}, { status: 404 }); }
  if (method === 'DELETE') { log.push('cancel'); reservations = []; return Response.json({ success: true }); }
  throw new Error(`unexpected ${method} ${u}`);
}) as typeof fetch;
directory.addressOf = async (id) => `${id}@example.com`;

const T = (s: string) => ({ fr: s, en: s });
const content = { name: 'Villa Test', title: T('A'), town: 'Town', adults: 9, children: 3, bedrooms: 4, beds: 5, photos: [], rules: [T('No party')], registration: '1', host: { name: 'Host' }, professional: false };
const post = async (id: string, what: string, body: object = {}, role: 'owner' | 'guest' = 'guest') => {
  const res = await app.request(`/api/site/villa-test/requests/${tokenFor(id, role)}/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() as any };
};
const get = (id: string, end: string) => app.request(`/api/site/villa-test/requests/${tokenFor(id, 'guest')}${end}`);
const day = (n: number) => plusDays(new Date().toISOString().slice(0, 10), n);
const A = 'a'.repeat(24), B = 'b'.repeat(24);
const approved = (id: string, test = 0) => db.execute({
  sql: `INSERT INTO booking_request (id, property_id, status, test, checkin, checkout, adults, children, first_name, last_name, email, phone, address, message, lang, rent, cleaning, total, deposit, created_at, answer_by, pay_by)
        VALUES (?, 1, 'approved', ?, ?, ?, 2, 1, 'Claire', 'Martin', 'claire@example.com', '0600000000', '12 rue des Lilas', 'Hi', 'en', 540, 40, 580, 500, ?, ?, ?)`,
  args: [id, test, day(40), day(43), new Date().toISOString(), new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString()],
});
const row = async (id: string) => (await db.execute({ sql: 'SELECT * FROM booking_request WHERE id = ?', args: [id] })).rows[0] as any;
const sign = async (id: string) => post(id, 'sign', await (await get(id, '/contract')).json() as object);
/** Signs, opens Stripe's page and blocks the card there. */
const pay = async (id: string) => {
  assert.equal((await sign(id)).status, 200);
  assert.match((await post(id, 'pay')).body.url, /^https:\/\/pay\.example\//);
  const s = sessions[(await row(id)).session_id];
  s.status = 'complete'; s.payment = `pi_${s.id}`;
  payments[s.payment] = { id: s.payment, status: 'requires_capture' };
};
const later = () => db.execute("UPDATE booking_request SET claimed_at = '2020-01-01T00:00:00.000Z'");

await app.request('/api/bookings'); // creates the tables
process.env.CLERK_SECRET_KEY = 'test'; process.env.RESEND_API_KEY = 'test'; process.env.EMAIL_FROM = 'Kozy <k@example.com>';
beforeEach(async () => {
  taken = []; mails = []; log = []; keys = new Set(); sessions = {}; payments = {}; reservations = []; smoobu = 'ok'; capture = 'ok'; forgetNights();
  for (const t of ['booking_request', 'booking_site', 'property', 'user']) await db.execute(`DELETE FROM ${t}`);
  await db.execute("INSERT INTO property (id, name, user_id, smoobu_apartment_id, address, checkin_time, checkout_time) VALUES (1, 'A', 'owner-a', 77, '1 secret street', '18:00', '10:00')");
  await db.execute({ sql: 'INSERT INTO user (id, smoobu_api_key_encrypted) VALUES (?, ?)', args: ['owner-a', encryptApiKey(serializeSmoobuCredentials({ keyId: 'k', secret: 's' } as any))] });
  await db.execute({ sql: "INSERT INTO booking_site (property_id, slug, enabled, content, discount, cleaning_fee, deposit, min_nights, preview_token) VALUES (1, 'villa-test', 1, ?, 10, 40, 500, 3, 'peek')", args: [JSON.stringify(content)] });
});

test('sign, block the card, book, then take the money, and both are told', async () => {
  await approved(A);
  assert.equal((await post(A, 'pay')).body.error, 'closed', 'nothing to pay before signing');
  await pay(A);
  assert.deepEqual([sessions.cs_1.amount, sessions.cs_1.capture], [58000, 'manual']);
  const { body } = await post(A, 'check');
  assert.equal(body.request.status, 'confirmed');
  assert.deepEqual(log, ['book', 'capture'], 'the nights first, the money after');
  const r = reservations[0];
  assert.deepEqual([r.arrivalTime, r.departureTime], ['18:00', '10:00']);
  assert.deepEqual([r.apartmentId, r.arrivalDate, r.departureDate, r.price, r.adults, r.children], [77, day(40), day(43), 580, 2, 1]);
  assert.deepEqual(mails.map((m) => m.to[0]).sort(), ['claire@example.com', 'owner-a@example.com']);
  mails.sort((a) => (a.attachments ? -1 : 1));
  assert.ok(Buffer.from(mails[0].attachments[0].content, 'base64').toString('latin1').startsWith('%PDF-1.4'));
  assert.ok(!JSON.stringify(mails[0]).includes('secret street'));
  assert.deepEqual([...keys], ['sk_live']);
  // Coming back again changes nothing.
  await post(A, 'check'); await runPayments(); await runRequests();
  assert.deepEqual([log.length, mails.length], [2, 2]);
});

test('the contract names the full address and the pool safety, in both languages; nothing else gives the address', async () => {
  await approved(A);
  const rows = async () => Object.fromEntries((await (await get(A, '/contract')).json() as any).rows);
  let c = await rows();
  assert.match(c.Home, /^Villa Test, 1 secret street\. 4 bedrooms/);
  assert.equal(c.Pool, undefined);
  await db.execute({ sql: 'UPDATE booking_site SET content = ?', args: [JSON.stringify({ ...content, pool: 'alarm' })] });
  assert.match((await rows()).Pool, /^Safety: alarm,/);
  await db.execute("UPDATE booking_request SET lang = 'fr'");
  c = await rows();
  assert.match(c.Piscine, /^Sécurité : alarme,/);
  await db.execute("UPDATE booking_request SET status = 'pending'");
  assert.equal((await get(A, '/contract')).status, 404, 'not before the owner approves');
  for (const path of ['/api/site/villa-test', `/api/site/villa-test/requests/${tokenFor(A, 'guest')}`]) assert.ok(!(await (await app.request(path)).text()).includes('secret street'));
});

test('a home with its own web address is linked there, any other on the main one', () => {
  const r = { id: A, slug: 'villa-test', enabled: 1 };
  assert.equal(ownAddress('villa-test'), 'https://villa-test.example.com/');
  assert.equal(requestUrl(r, 'guest'), `https://villa-test.example.com/?request=${tokenFor(A, 'guest')}`);
  assert.equal(ownAddress('villa'), null);
  assert.match(requestUrl({ ...r, slug: 'villa' }, 'guest'), /^https:\/\/[^/]+\/site\/villa\?request=/);
});

test('a test pays with the test key and books nothing', async () => {
  await approved(A, 1);
  await pay(A);
  assert.equal((await post(A, 'check')).body.request.status, 'confirmed');
  assert.deepEqual(log, ['capture']);
  assert.deepEqual([...keys], ['sk_test']);
  await approved(B);
  await pay(B); // the same nights are still on sale
  assert.equal((await post(B, 'check')).body.request.status, 'confirmed');
});

test('dates sold meanwhile, or refused by Smoobu: the card is released', async () => {
  await approved(A);
  await pay(A);
  taken = [day(41)];
  assert.equal((await post(A, 'check')).body.request.status, 'gone');
  assert.deepEqual(log, ['release']);
  assert.match(mails.find((m) => m.to[0].startsWith('claire')).text, /Nothing was charged/);
  assert.ok(mails.some((m) => m.subject === 'Booking failed, Claire Martin'));
  taken = []; log = []; smoobu = 'refused';
  await approved(B);
  await pay(B);
  assert.equal((await post(B, 'check')).body.request.status, 'failed');
  assert.deepEqual(log, ['book', 'release']);
  assert.match(mails.at(-1).subject + mails.at(-2).subject, /Booking failed, Claire Martin/, 'the owner hears that Smoobu refused');
});

test('the money cannot be taken: the booking is cancelled and the owner told', async () => {
  await approved(A);
  await pay(A);
  capture = 'refused';
  assert.equal((await post(A, 'check')).body.request.status, 'failed');
  assert.deepEqual(log, ['book', 'capture', 'release', 'cancel']);
  assert.deepEqual(mails.map((m) => m.to[0]).sort(), ['claire@example.com', 'owner-a@example.com']);
});

test('an answer that got lost never books or charges twice', async () => {
  await approved(A);
  await pay(A);
  smoobu = 'lost';
  assert.equal((await post(A, 'check')).body.request.status, 'booking');
  await runPayments();
  assert.deepEqual(log, ['book'], 'another server may still be at work');
  await later(); capture = 'lost';
  await runPayments();
  assert.equal((await row(A)).status, 'booking');
  await later();
  await runPayments();
  assert.equal((await row(A)).status, 'confirmed');
  assert.deepEqual([reservations.length, log.filter((l) => l === 'book').length, log.includes('release'), log.includes('cancel')], [1, 1, false, false]);
});

test('a booking stuck for an hour is told to the owner once', async () => {
  await approved(A);
  await pay(A);
  capture = 'down';
  await post(A, 'check');
  await db.execute("UPDATE booking_request SET began_at = '2020-01-01T00:00:00.000Z'");
  for (let i = 0; i < 3; i++) { await runPayments(); await runRequests(); }
  assert.deepEqual(mails.map((m) => m.subject), ['Booking to check, Claire Martin']);
});

test('the owner cancels a stuck booking in Smoobu: the guest never pays', async () => {
  for (const taken of [false, true]) {
    log = []; await db.execute('DELETE FROM booking_request');
    await approved(A);
    await pay(A);
    capture = 'down';
    await post(A, 'check');
    reservations = []; capture = 'ok';
    if (taken) payments[(await row(A)).payment_id].status = 'succeeded'; // the answer was an error, the money was taken
    await later();
    await runPayments();
    assert.equal((await row(A)).status, 'failed');
    assert.deepEqual(log, ['book', 'capture', taken ? 'refund' : 'release']);
  }
});

test('Smoobu’s answer is lost and the owner cancels there: not booked again, not charged', async () => {
  await approved(A);
  await pay(A);
  smoobu = 'lost';
  await post(A, 'check');
  reservations[0].type = 'cancellation';
  await later();
  await runPayments();
  assert.equal((await row(A)).status, 'failed');
  assert.deepEqual(log, ['book', 'release']);
});

test('a test that stopped after the payment is still confirmed when the nights are sold', async () => {
  await approved(A, 1);
  await pay(A);
  capture = 'lost';
  await post(A, 'check');
  taken = [day(41)]; await later();
  await runPayments();
  assert.equal((await row(A)).status, 'confirmed');
});

test('an address that fails keeps no email from the owner, and nothing is lost', async () => {
  await approved(A);
  await pay(A);
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => (String(url).includes('resend') && String(init.body).includes('claire@') ? new Response('{}', { status: 500 }) : real(url, init))) as typeof fetch;
  await post(A, 'check');
  globalThis.fetch = real;
  assert.deepEqual(mails.map((m) => m.to[0]), ['owner-a@example.com']);
  assert.equal((await row(A)).mail_due, 'confirmed');
  await runRequests();
  assert.deepEqual(mails.map((m) => m.to[0]), ['owner-a@example.com', 'claire@example.com']);
});

test('real money only for the owners named in the settings', async () => {
  process.env.STRIPE_OWNERS = 'other';
  await approved(A);
  await sign(A);
  assert.equal((await post(A, 'pay')).status, 503);
  process.env.STRIPE_OWNERS = 'other, owner-a';
  assert.equal((await post(A, 'pay')).status, 200);
  assert.equal(await owesGuests(1), true, 'the home cannot be deleted meanwhile');
});

test('several servers at once settle a payment once', async () => {
  await approved(A);
  await pay(A);
  await Promise.all([post(A, 'check'), post(A, 'check'), runPayments(), runPayments()]);
  assert.deepEqual(log, ['book', 'capture']);
  assert.equal(mails.length, 2);
});

test('a guest who closed the page is booked by the next run; paid just too late too, unless the nights are promised', async () => {
  await approved(A);
  await pay(A);
  await db.execute("UPDATE booking_request SET pay_by = ?, status = 'lapsed'", [new Date(Date.now() - 60_000).toISOString()] as any);
  await approved(B);
  await runPayments();
  assert.equal((await row(A)).status, 'gone');
  assert.deepEqual(log, ['release']);
  await pay(B);
  await runPayments();
  assert.equal((await row(B)).status, 'confirmed');
});

test('two clicks on Pay open one page', async () => {
  await approved(A);
  await sign(A);
  const urls = (await Promise.all([post(A, 'pay'), post(A, 'pay')])).map((r) => r.body.url);
  assert.equal(urls[0], urls[1]);
  assert.equal(Object.values(sessions).filter((s) => s.status === 'open').length, 1);
  assert.equal((await post(A, 'pay')).body.url, urls[0]);
});

test('only the guest signs, and only the text they saw', async () => {
  await approved(A);
  const contract = await (await get(A, '/contract')).json() as any;
  assert.equal((await post(A, 'sign', contract, 'owner')).status, 404);
  assert.equal((await post(A, 'pay', {}, 'owner')).status, 404);
  assert.equal((await get(A, '/contract?pdf')).status, 404, 'nothing to download before signing');
  await db.execute({ sql: 'UPDATE booking_site SET content = ?', args: [JSON.stringify({ ...content, rules: [T('No pets')] })] });
  assert.equal((await post(A, 'sign', contract)).body.error, 'contract_changed');
  assert.equal((await sign(A)).body.request.signed, true);
  await db.execute({ sql: 'UPDATE booking_site SET content = ?', args: [JSON.stringify(content)] });
  assert.match(JSON.stringify(await (await get(A, '/contract')).json()), /No pets/, 'a signed contract does not change');
  assert.equal((await get(A, '/contract?pdf')).headers.get('content-type'), 'application/pdf');
});

test('full refund until one month before arrival', () => {
  assert.equal(freeUntil('2027-07-15', '2027-01-01'), '2027-06-15');
  assert.equal(freeUntil('2027-03-31', '2027-01-01'), '2027-02-28');
  assert.equal(freeUntil('2027-01-20', '2027-01-01'), null);
});
