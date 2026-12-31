import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// The deposit around a paid stay, with a stand-in for Smoobu, Stripe and the email service.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-deposit-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.VERCEL = '1';
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
process.env.STRIPE_SECRET_KEY = 'sk_live_fake'; process.env.STRIPE_TEST_SECRET_KEY = 'sk_test_fake'; process.env.STRIPE_OWNERS = 'owner-a';
const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');
const { directory } = await import('../alerts/email.js');
const { owesGuests, tokenFor } = await import('../sites/requests.js');
const { moments, runDeposits } = await import('../sites/deposit.js');
const { plusDays } = await import('../sites/price.js');
const { runMessaging } = await import('../messaging/engine.js');
const { encryptApiKey } = await import('../encryption.js');
const { serializeSmoobuCredentials } = await import('../smoobu-client.js');

const HOUR = 3_600_000;
let mails: any[] = [], payments: Record<string, any> = {}, sessions: Record<string, any> = {}, byKey: Record<string, any> = {};
let card = 'ok', capture = 'ok', cancelled = false, days = 5, clock = 0;
const no = (status: number, code: string) => Response.json({ error: { code } }, { status });
const made = (id: string, amount: number) => ({ id, amount, status: 'requires_capture', customer: 'cus_1', payment_method: 'pm_1', latest_charge: { payment_method_details: { card: { capture_before: Math.floor((clock + days * 24 * HOUR) / 1000) } } } });
globalThis.fetch = (async (url: any, init: any = {}) => {
  const u = new URL(String(url)), method = init.method || 'GET', p = u.pathname, body = new URLSearchParams(typeof init.body === 'string' ? init.body : '');
  if (u.host === 'api.resend.com') { mails.push(JSON.parse(init.body)); return Response.json({ id: 'x' }); }
  if (p === '/v1/payment_intents' && method === 'GET') return Response.json({ data: Object.values(payments).filter((x: any) => x.metadata) });
  if (p === '/v1/payment_intents') {
    if (card === 'wrong') return no(400, 'parameter_unknown');
    if (card === 'refused') return no(402, 'authentication_required');
    if (card === 'down') return no(500, 'api_error');
    const key = init.headers['Idempotency-Key'];
    byKey[key] ??= made(`pi_${Object.keys(payments).length}`, Number(body.get('amount')));
    byKey[key].metadata = { deposit: body.get('metadata[deposit]'), try: body.get('metadata[try]') };
    payments[byKey[key].id] ??= byKey[key];
    if (card === 'lost') { card = 'ok'; throw new Error('timeout'); }
    return Response.json(byKey[key]);
  }
  if (p.startsWith('/v1/payment_intents/')) {
    const [, , , id, action] = p.split('/'), pay = payments[id];
    if (!action) return Response.json(pay);
    if (pay.status !== 'requires_capture') return no(400, 'payment_intent_unexpected_state');
    if (action === 'capture') {
      if (capture === 'down') return no(500, 'api_error');
      pay.taken = Number(body.get('amount_to_capture'));
    }
    pay.status = action === 'capture' ? 'succeeded' : 'canceled';
    return Response.json(pay);
  }
  if (p === '/v1/checkout/sessions') { const id = `cs_${Object.keys(sessions).length}`; return Response.json(sessions[id] = { id, status: 'open', url: `https://pay.example/${id}`, amount: Number(body.get('line_items[0][price_data][unit_amount]')), customer: body.get('customer') }); }
  if (p.startsWith('/v1/checkout/sessions/')) {
    const s = sessions[p.split('/')[4]];
    if (p.endsWith('/expire')) s.status = 'expired';
    return Response.json({ ...s, payment_intent: payments[s.payment] ?? null });
  }
  const stay = { id: 900, type: cancelled ? 'cancellation' : 'reservation', arrival: A_IN, departure: A_OUT, 'created-at': `${plusDays(A_IN, -20)} 10:00`, channel: { name: 'Direct booking' }, apartment: { id: 77 }, 'guest-name': 'Claire Martin', email: 'c@example.com', price: 580, language: 'en' };
  if (p === '/api/reservations/900') return Response.json(stay);
  if (p === '/api/reservations') return Response.json({ page_count: 1, bookings: [stay] });
  throw new Error(`unexpected ${method} ${u}`);
}) as typeof fetch;
directory.addressOf = async (id) => `${id}@example.com`;

const T = (s: string) => ({ fr: s, en: s });
const content = { name: 'Villa Test', title: T('A'), town: 'Town', photos: [], rules: [], host: { name: 'Host' } };
const A = 'a'.repeat(24);
const A_IN = plusDays(new Date().toISOString().slice(0, 10), 0), A_OUT = plusDays(A_IN, 3);
const at = moments({ checkin: A_IN, checkout: A_OUT });
const row = async () => (await db.execute({ sql: 'SELECT * FROM booking_request WHERE id = ?', args: [A] })).rows[0] as any;
const run = async (now: number) => { clock = now; await runDeposits(now); return row(); };
const call = async (what: string, body?: object, role: 'owner' | 'guest' = 'owner') => {
  const res = await app.request(`/api/site/villa-test/requests/${tokenFor(A, role)}${what}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) as any };
};
const subjects = () => mails.map((m) => m.subject);
const PHOTO = `data:image/jpeg;base64,${Buffer.from('damage').toString('base64')}`;
const blocked = () => Object.values(payments).filter((x: any) => x.status === 'requires_capture');
/** The last call to Stripe was a while ago. */
const later = () => db.execute("UPDATE booking_request SET deposit_trying = '2020-01-01T00:00:00.000Z' WHERE deposit_trying IS NOT NULL");
/** `canKeep` looks at the real clock: today is the day of arrival, so it may be too early in the day. */
const arrived = () => db.execute({ sql: 'UPDATE booking_request SET checkin = ? WHERE id = ?', args: [plusDays(A_IN, -1), A] });

await app.request('/api/bookings'); // creates the tables
process.env.CLERK_SECRET_KEY = 'test'; process.env.RESEND_API_KEY = 'test'; process.env.EMAIL_FROM = 'Kozy <k@example.com>';
beforeEach(async () => {
  mails = []; sessions = {}; byKey = {}; card = 'ok'; capture = 'ok'; cancelled = false; days = 5; clock = Date.now();
  payments = { pi_first: { ...made('pi_first', 58000), status: 'succeeded' } };
  for (const t of ['message_log', 'message_template', 'message_settings', 'cleaning_photo', 'booking_request', 'booking_site', 'property', 'user']) await db.execute(`DELETE FROM ${t}`);
  await db.execute("INSERT INTO property (id, name, user_id, smoobu_apartment_id) VALUES (1, 'A', 'owner-a', 77), (2, 'B', 'owner-b', 78)");
  await db.execute({ sql: 'INSERT INTO user (id, smoobu_api_key_encrypted) VALUES (?, ?)', args: ['owner-a', encryptApiKey(serializeSmoobuCredentials({ keyId: 'k', secret: 's' } as any))] });
  await db.execute({ sql: "INSERT INTO booking_site (property_id, slug, enabled, content, discount, cleaning_fee, deposit, min_nights, preview_token) VALUES (1, 'villa-test', 1, ?, 10, 40, 500, 3, 'peek')", args: [JSON.stringify(content)] });
  await db.execute({
    sql: `INSERT INTO booking_request (id, property_id, status, test, checkin, checkout, adults, children, first_name, last_name, email, phone, address, message, lang, rent, cleaning, total, deposit, created_at, answer_by, payment_id, customer_id, smoobu_id, session_id, paid_at)
          VALUES (?, 1, 'confirmed', 0, ?, ?, 2, 1, 'Claire', 'Martin', 'c@example.com', '06', 'x', '', 'en', 540, 40, 580, 500, ?, ?, 'pi_first', 'cus_1', 900, 'cs_first', ?)`,
    args: [A, A_IN, A_OUT, ...Array(3).fill(new Date().toISOString())],
  });
});

test('blocked the day before arrival, the owner reminded, released the day after departure', async () => {
  assert.equal((await run(at.hold - HOUR)).deposit_status, null);
  const held = await run(at.hold);
  assert.equal(held.deposit_status, 'held');
  assert.equal(payments[held.deposit_id].amount, 50000);
  assert.deepEqual(subjects(), ['Your deposit is held · Villa Test']);
  days = 7; await run(at.hold + HOUR);
  assert.equal(Object.keys(payments).length, 2); // once
  await run(at.remind); await run(at.remind + HOUR);
  assert.equal(subjects().filter((s) => s.startsWith('Deposit released tomorrow')).length, 1);
  const end = await run(at.release);
  assert.equal(end.deposit_status, 'released');
  assert.ok(Object.values(payments).every((x: any) => x.status !== 'requires_capture'));
  assert.equal(subjects().at(-1), 'Your deposit is released · Villa Test');
});

test('a block that ends before the stay is made again first, without an email', async () => {
  days = 2;
  const first = await run(at.hold);
  const second = await run(at.hold + 25 * HOUR);
  assert.notEqual(second.deposit_id, first.deposit_id);
  assert.equal(payments[first.deposit_id].status, 'canceled');
  assert.equal(payments[second.deposit_id].status, 'requires_capture');
  assert.equal(second.deposit_old, null);
  assert.equal(mails.length, 1);
  // Refused this time: the old block stays, and both are told.
  card = 'refused';
  const third = await run(at.hold + 50 * HOUR);
  assert.equal(third.deposit_status, 'refused');
  assert.equal(third.deposit_id, second.deposit_id);
  assert.equal(payments[second.deposit_id].status, 'requires_capture');
  assert.equal(mails.length, 3);
});

test('an answer that got lost blocks the amount once', async () => {
  card = 'lost';
  assert.equal((await run(at.hold)).deposit_status, null);
  assert.equal((await run(at.hold + HOUR)).deposit_status, null); // Stripe may still be busy with it
  await later();
  assert.equal((await run(at.hold + HOUR)).deposit_status, 'held');
  assert.equal(blocked().length, 1); assert.equal(Object.keys(payments).length, 2);
});

test('a renewal whose answer got lost is freed with the rest', async () => {
  const first = await run(at.hold);
  card = 'lost'; await run(Date.parse(first.deposit_until) - 20 * HOUR);
  assert.equal(blocked().length, 2);
  assert.equal(await owesGuests(1), true);
  assert.equal((await call('/deposit', { action: 'release' })).body.error, 'busy');
  await later();
  assert.equal((await call('/deposit', { action: 'release' })).body.request.held.status, 'released');
  assert.equal(blocked().length, 0);
});

test('a renewal was refused: the block before it can still be kept, released and is announced', async () => {
  const first = await run(at.hold); await arrived();
  await db.execute("UPDATE booking_request SET deposit_status = 'refused'");
  const held = (await call('')).body.held;
  assert.deepEqual([held.keep, held.release, held.waive], [true, true, false]);
  await db.execute({ sql: 'UPDATE booking_request SET deposit_until = ?', args: [new Date(at.release + HOUR).toISOString()] });
  await run(at.remind);
  assert.ok(subjects().some((s) => s.startsWith('Deposit released tomorrow')));
  assert.equal((await run(at.release)).deposit_status, 'released');
  assert.equal(payments[first.deposit_id].status, 'canceled');
});

for (const fault of ['down', 'wrong']) test(`a fault (${fault}) is not a refused card: tried again, the owner told once on the day of arrival`, async () => {
  card = fault;
  for (let i = 0; i < 7; i++) { await run(at.hold); await later(); }
  assert.equal(mails.length, 0);
  for (let i = 0; i < 3; i++) { assert.equal((await run(at.arrival)).deposit_status, null); await later(); }
  assert.deepEqual(subjects(), ['Deposit not held yet, Claire Martin']);
  assert.equal((await call('')).body.held.waive, true);
  card = 'ok';
  assert.equal((await run(at.arrival + HOUR)).deposit_status, 'held');
  assert.equal(blocked().length, 1);
});

test('refused by the card: the guest uses another one', async () => {
  card = 'refused';
  assert.equal((await run(at.hold)).deposit_status, 'refused');
  assert.deepEqual(subjects().sort(), ['Deposit refused, Claire Martin', 'Your card refused the deposit · Villa Test']);
  assert.equal((await call('', undefined, 'guest')).body.held.retry, true);
  assert.equal((await call('/deposit/pay', {})).status, 404); // the owner
  const url = (await call('/deposit/pay', {}, 'guest')).body.url;
  assert.equal((await call('/deposit/pay', {}, 'guest')).body.url, url);
  const s = sessions[(await row()).deposit_session];
  assert.equal(s.amount, 50000); assert.equal(s.customer, 'cus_1');
  s.status = 'complete'; s.payment = 'pi_other'; payments.pi_other = made('pi_other', 50000);
  const back = await call('/check', {}, 'guest');
  assert.equal(back.body.request.held.status, 'held');
  assert.equal((await row()).deposit_id, 'pi_other');
  assert.ok(subjects().includes('Deposit held, Claire Martin'));
  // A server that stopped just before it forgot the page: the block stays.
  await db.execute({ sql: 'UPDATE booking_request SET deposit_session = ?', args: [s.id] });
  assert.equal((await run(at.hold + HOUR)).deposit_session, null);
  assert.equal(payments.pi_other.status, 'requires_capture');
});

test('the owner lets the guest in without: a card blocked meanwhile is freed', async () => {
  card = 'refused'; await run(at.hold);
  await call('/deposit/pay', {}, 'guest');
  const s = sessions[(await row()).deposit_session];
  assert.equal((await call('/deposit', { action: 'waive' })).body.request.held.status, 'waived');
  s.status = 'complete'; s.payment = 'pi_other'; payments.pi_other = made('pi_other', 50000);
  const r = await run(at.hold + HOUR);
  assert.equal(r.deposit_status, 'waived');
  assert.equal(payments.pi_other.status, 'canceled');
  assert.equal((await call('/deposit/pay', {}, 'guest')).status, 409);
});

test('the owner keeps a part, with a reason and photos the guest can see', async () => {
  await run(at.hold); await arrived();
  const photo = (await call('/photos', { photo: PHOTO })).body.id;
  const foreign = Number((await db.execute("INSERT INTO cleaning_photo (property_id, mime, data) VALUES (2, 'image/jpeg', 'eA==')")).lastInsertRowid);
  const keep = { action: 'keep', amount: 120, reason: 'Broken lamp', photos: [photo] };
  for (const bad of [{ ...keep, amount: 501 }, { ...keep, amount: 0 }, { ...keep, amount: 1.5 }, { ...keep, reason: ' ' }, { ...keep, photos: [] }, { ...keep, photos: [foreign] }]) assert.equal((await call('/deposit', bad)).status, 400);
  assert.equal((await call('/deposit', keep, 'guest')).status, 404);
  assert.equal((await call(`/photos/${photo}`, undefined, 'guest')).status, 404); // not sent yet
  assert.equal((await call(`/photos/${foreign}`)).status, 404);
  assert.equal((await call('/deposit', keep)).body.request.held.status, 'kept');
  assert.equal(payments[(await row()).deposit_id].taken, 12000);
  assert.equal((await call('/deposit', keep)).status, 409);
  assert.equal((await call(`/photos/${photo}`, undefined, 'guest')).status, 200);
  const mail = mails.find((m) => m.subject.startsWith('Part of your deposit'));
  assert.match(mail.text, /Kept: €120\nReleased: €380\nReason: Broken lamp/);
  await run(at.release);
  assert.equal((await row()).deposit_status, 'kept');
});

test('no answer while keeping a part: finished by the next run; a block that ended is told', async () => {
  await run(at.hold); await arrived();
  const photo = (await call('/photos', { photo: PHOTO })).body.id;
  capture = 'down';
  assert.equal((await call('/deposit', { action: 'keep', amount: 50, reason: 'Stain', photos: [photo] })).body.request.held.status, 'keeping');
  assert.equal(await owesGuests(1), true);
  capture = 'ok';
  assert.equal((await run(at.release)).deposit_status, 'kept');
  await db.execute("UPDATE booking_request SET deposit_status = 'keeping'");
  payments[(await row()).deposit_id].status = 'canceled';
  assert.equal((await run(at.release)).deposit_status, 'lost');
  assert.ok(subjects().includes('Deposit not kept, Claire Martin'));
});

test('a booking cancelled in Smoobu blocks nothing', async () => {
  cancelled = true;
  assert.equal((await run(at.hold)).deposit_status, 'skipped');
  assert.equal(Object.keys(payments).length, 1); assert.equal(mails.length, 0);
});

test('several servers at once block once', async () => {
  clock = at.hold;
  await Promise.all([1, 2, 3].map(() => runDeposits(at.hold)));
  assert.equal(Object.keys(payments).length, 2); assert.equal(mails.length, 1);
});

test('the door code waits for the deposit, then goes out even if late', async () => {
  await db.execute("INSERT INTO message_settings (user_id, mode, live_channels) VALUES ('owner-a', 'dry_run', '[]')");
  const add = (key: string, anchor: string, body: string) => db.execute({ sql: `INSERT INTO message_template (user_id, key, name, anchor, offset_days, send_time, body_fr, body_en, active) VALUES ('owner-a', ?, ?, ?, 0, '08:00', ?, ?, 1)`, args: [key, key, anchor, body, body] });
  await add('checkin', 'arrival', 'Code'); await add('bye', 'departure', 'Bye');
  const due = async (now: number) => (await runMessaging('owner-a', new Date(now))).due;
  assert.equal(await due(at.arrival + HOUR), 0);
  card = 'refused'; await run(at.hold);
  assert.equal(await due(at.arrival + HOUR), 0);
  await db.execute("UPDATE booking_request SET deposit_status = 'held'");
  assert.equal(await due(at.arrival - HOUR), 0);
  assert.equal(await due(at.arrival + 11 * HOUR), 1);
  // Paid, and Smoobu's answer not read yet.
  await db.execute("UPDATE booking_request SET status = 'booking', smoobu_id = NULL");
  assert.equal(await due(at.arrival + HOUR), 0);
  await db.execute('DELETE FROM booking_request'); // a guest of another channel: as before
  assert.equal(await due(at.arrival + HOUR), 1);
  assert.equal(await due(at.arrival + 11 * HOUR), 0);
});
