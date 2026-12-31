import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Same set-up as pricing.test.ts. The fake Smoobu keeps the prices it is sent; the fake PriceLabs has a sending switch.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-push-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.VERCEL = '1';
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
process.env.MESSAGING_CRON_SECRET = 'cron-secret';
const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');
const { encryptApiKey } = await import('../encryption.js');
const { serializeSmoobuCredentials } = await import('../smoobu-client.js');
const { parisClock } = await import('../cleaning/engine.js');

const DAY = 86_400_000;
const today = parisClock(new Date()).date;
const plus = (n: number) => new Date(Date.parse(today) + n * DAY).toISOString().slice(0, 10);
type Shown = { price: number | null; min_length_of_stay: number | null; available: number };
let shown: Map<string, Shown>;
let writes: any[] = [];
let bookings: any[] = [];
let priceLabsWrites: any[] = [];
let onWrite: 'ok' | 'refused' | 'ignored' | 'down' = 'ok';
let priceLabs: { up: boolean; push: boolean } = { up: true, push: false };

globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input));
  const body = init.body ? JSON.parse(init.body) : null;
  if (url.hostname === 'api.pricelabs.co') {
    if (!priceLabs.up) return new Response('down', { status: 503 });
    if (url.pathname === '/v1/listings') {
      if (init.method === 'POST') { priceLabsWrites.push(body); priceLabs.push = body.listings[0].push_enabled === 'true'; }
      return Response.json({ listings: [{ id: '77', pms: 'smoobu', no_of_bedrooms: 1, min: 60, base: 80, max: 120, push_enabled: priceLabs.push }] });
    }
    if (url.pathname === '/v1/listing_prices') return Response.json([{ data: [{ date: today, price: 110, uncustomized_price: 130, min_stay: 2 }] }]);
    return Response.json({ data: {} });
  }
  if (url.pathname === '/api/rates' && init.method === 'POST') {
    writes.push(body);
    if (onWrite === 'down') throw new Error('no answer');
    if (onWrite === 'refused') return Response.json({ detail: 'Price is required' }, { status: 400 });
    if (onWrite === 'ok') {
      for (const op of body.operations) for (const d of op.dates) {
        const n = shown.get(d)!;
        n.price = op.daily_price;
        if (op.min_length_of_stay) n.min_length_of_stay = op.min_length_of_stay;
      }
    }
    return Response.json({ success: true });
  }
  if (url.pathname === '/api/rates') {
    const apartment = url.searchParams.get('apartments[]')!;
    return Response.json({ data: { [apartment]: Object.fromEntries(shown) } });
  }
  if (url.pathname === '/api/reservations') return Response.json({ page_count: 1, bookings });
  throw new Error(`unexpected call ${url}`);
}) as typeof fetch;

const req = async (method: string, url: string, body?: unknown, user = 'owner', headers: Record<string, string> = {}) => {
  const res = await app.request(url, {
    method, headers: { 'X-Local-User-Id': user, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as any };
};
const HOME = '/api/properties/1/pricing';
const cron = (query = '') => req('POST', `/api/pricing/push${query}`, undefined, 'nobody', { Authorization: 'Bearer cron-secret' });
const daily = async () => (await cron('?property=1')).body;
const log = async (where = '1=1') => (await db.execute(`SELECT * FROM pricing_send_log WHERE ${where} ORDER BY stay_date`)).rows as any[];
const saveRange = (min = 80, max = 120, more = {}) => req('PUT', `${HOME}/settings`, { base: 100, min, max, ...more });
/** Takes the home live on the list shown. */
const goLive = async () => {
  const { plan } = (await req('GET', `${HOME}/push`)).body;
  const answer = await req('POST', `${HOME}/push/send`, { plan_id: plan.plan_id });
  assert.equal(answer.body.status, 'ok', JSON.stringify(answer.body).slice(0, 300));
  writes = [];
  return plan;
};
/** Makes the price Kozy sent for a night 5 € too low, as a day later would: gives the right one. */
const drift = async (date: string) => {
  const night = shown.get(date)!, right = night.price!;
  night.price = right - 5;
  await db.execute({ sql: "UPDATE pricing_send_log SET new_price = ? WHERE stay_date = ? AND result IN ('sent', 'right')", args: [right - 5, date] });
  return right;
};
/** The daily run is done once a day: forget it to run it again. */
const nextRun = () => db.execute("DELETE FROM pricing_send_run WHERE started_by = 'daily'");

await app.request('/api/bookings'); // creates the tables

beforeEach(async () => {
  bookings = [];
  writes = [];
  priceLabsWrites = [];
  onWrite = 'ok';
  priceLabs = { up: true, push: false };
  shown = new Map(Array.from({ length: 365 }, (_, i) => [plus(i), { price: 100, min_length_of_stay: 2, available: 1 }]));
  for (const t of ['booking', 'property', 'user', 'pricing_settings', 'pricing_snapshot', 'pricing_run', 'pricelabs_rails', 'pricing_booking_history',
    'pricing_push', 'pricing_send_run', 'pricing_send_log']) await db.execute(`DELETE FROM ${t}`);
  const key = encryptApiKey(serializeSmoobuCredentials({ keyId: 'usr_test', secret: 'test-secret' }));
  await db.execute({ sql: 'INSERT INTO user (id, smoobu_api_key_encrypted, pricelabs_api_key_encrypted) VALUES (?, ?, ?)', args: ['owner', key, encryptApiKey('pl-key')] });
  await db.execute({ sql: 'INSERT INTO user (id, smoobu_api_key_encrypted) VALUES (?, ?)', args: ['other', key] });
  await db.execute("INSERT INTO property (id, name, user_id, smoobu_apartment_id) VALUES (1, 'Studio', 'owner', 77), (2, 'Loft', 'other', 78)");
});

test('another owner cannot see, switch, send or read the log; the daily run needs its secret', async () => {
  for (const [method, url, body] of [['GET', 'push'], ['PUT', 'push', { mode: 'dry_run' }], ['POST', 'push/send', { plan_id: 'x' }],
    ['GET', 'push/log'], ['PUT', 'pricelabs-push', { on: false }]] as const) {
    assert.equal((await req(method, `${HOME}/${url}`, body, 'other')).status, 404);
  }
  assert.equal((await req('POST', '/api/pricing/push')).status, 401);
  assert.equal(writes.length + priceLabsWrites.length, 0);
});

test('off by default; the switch alone never makes a home live', async () => {
  const { body } = await req('GET', `${HOME}/push`);
  assert.deepEqual([body.mode, body.last_run, body.plan.blockers], ['off', null, ['no_range']]);
  assert.deepEqual((await cron()).body.pending, []);
  assert.equal((await req('PUT', `${HOME}/push`, { mode: 'live' })).status, 400);
  assert.equal(writes.length, 0);
});

test('dry run: the list is kept, nothing leaves, and it runs once a day', async () => {
  await saveRange();
  await req('PUT', `${HOME}/push`, { mode: 'dry_run' });
  assert.deepEqual((await cron()).body.pending, [1]);
  assert.deepEqual([(await daily()).status, writes.length], ['ok', 0]);
  const rows = await log();
  assert.ok(rows.length > 0 && rows.every((r) => r.result === 'dry_run'));
  assert.deepEqual((await cron()).body.pending, []);
  assert.equal((await daily()).skipped, true);
  await nextRun();
  await daily();
  assert.equal((await log()).length, rows.length, 'only the latest list is kept');
  assert.deepEqual((await req('GET', `${HOME}/push/log`)).body.rows, []);
});

test('approving the list sends exactly it: every night no guest booked, closed ones too, within the range, then the home is live', async () => {
  const line = (from: number, to: number, price: number | null, channel: number, more = {}) => {
    for (let i = from; i < to; i++) Object.assign(shown.get(plus(i))!, { available: 0, price: 90 });
    return { id: from, type: 'reservation', arrival: plus(from), departure: plus(to), price, channel: { id: 2950000 + channel, channel_id: channel, name: '' }, apartment: { id: 77 }, ...more };
  };
  const AIRBNB = 5, DIRECT = 13;
  // Guests: a paid night, a stay of over a month, one whose price Smoobu does not know, one paid to the owner directly,
  // one only Kozy's table has. The last night is taken by nobody Kozy knows.
  bookings = [line(20, 21, 90, AIRBNB), line(100, 135, 3500, AIRBNB), line(22, 23, 0, AIRBNB), line(24, 25, 90, DIRECT),
    // The owner: a block, a direct booking without a price, and a whole summer typed in as one.
    line(30, 31, null, 11, { 'is-blocked-booking': true }), line(32, 33, 0, DIRECT), line(200, 240, 4000, DIRECT)];
  line(26, 28, null, 0);
  await db.execute({ sql: 'INSERT INTO booking (property_id, checkin_date, checkout_date, price) VALUES (1, ?, ?, NULL)', args: [plus(26), plus(27)] });
  await saveRange();
  const { plan } = (await req('GET', `${HOME}/push`)).body;
  const listed = (n: number) => plan.changes.some((c: any) => c.date === plus(n));
  assert.deepEqual([20, 100, 134, 22, 24, 26, 27].filter(listed), []);
  assert.deepEqual([30, 32, 200, 239].filter((n) => !listed(n)), []);
  assert.deepEqual([plan.free, plan.closed], [365 - 40 - 42, 42]);
  const sent = await req('POST', `${HOME}/push/send`, { plan_id: plan.plan_id });
  assert.deepEqual([sent.status, sent.body.status, sent.body.sent], [200, 'ok', plan.changes.length]);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].apartments, [77]);
  const out = writes[0].operations.flatMap((o: any) => o.dates.map((d: string) => [d, o.daily_price])).sort();
  assert.deepEqual(out, plan.changes.map((c: any) => [c.date, c.new_price]));
  assert.ok(out.every(([, p]: any) => p >= 80 && p <= 120));
  assert.ok(writes[0].operations.every((o: any) => !('min_length_of_stay' in o)), 'no minimum stay set in Kozy: Smoobu keeps its own');
  const rows = await log("result = 'sent'");
  assert.equal(rows.length, plan.changes.length);
  assert.deepEqual([rows[0].old_price, rows[0].new_price], [100, plan.changes[0].new_price]);
  const after = (await req('GET', `${HOME}/push`)).body;
  assert.deepEqual([after.mode, after.plan.changes], ['live', []]);
  assert.equal((await req('GET', `${HOME}/push/log`)).body.rows.length, Math.min(200, rows.length));
});

test('a list that is no longer the one shown is not sent', async () => {
  await saveRange();
  const { plan } = (await req('GET', `${HOME}/push`)).body;
  shown.get(plan.changes[0].date)!.available = 0;
  const answer = await req('POST', `${HOME}/push/send`, { plan_id: plan.plan_id });
  assert.deepEqual([answer.status, answer.body.error, writes.length], [409, 'plan_changed', 0]);
  assert.equal((await req('GET', `${HOME}/push`)).body.mode, 'off');
});

test('two senders never: PriceLabs sending, or not answering, blocks Kozy; so does a missing range', async () => {
  priceLabs.push = true;
  const blocked = async () => {
    const { plan } = (await req('GET', `${HOME}/push`)).body;
    const answer = await req('POST', `${HOME}/push/send`, { plan_id: plan.plan_id });
    assert.deepEqual([answer.status, answer.body.error], [409, 'blocked']);
    return plan.blockers;
  };
  assert.deepEqual(await blocked(), ['no_range', 'pricelabs_pushing']);
  await saveRange();
  assert.deepEqual(await blocked(), ['pricelabs_pushing']);
  priceLabs.up = false;
  assert.deepEqual(await blocked(), ['pricelabs_unknown']);
  priceLabs = { up: true, push: false };
  await goLive();

  // Turned on again behind Kozy's back: the daily run stops and says so.
  priceLabs.push = true;
  const run = await daily();
  assert.deepEqual([run.status, run.error, writes.length], ['failed', 'pricelabs_pushing', 0]);
  assert.deepEqual((await cron()).body.pending, [1], 'a failed run is tried again');
});

test('PriceLabs is switched off from Kozy, and on again only once Kozy has stopped', async () => {
  priceLabs.push = true;
  await saveRange();
  assert.deepEqual((await req('PUT', `${HOME}/pricelabs-push`, { on: false })).body, { ok: true, on: false });
  assert.deepEqual(priceLabsWrites, [{ listings: [{ id: '77', pms: 'smoobu', push_enabled: 'false' }] }]);
  await goLive();
  assert.equal((await req('PUT', `${HOME}/pricelabs-push`, { on: true })).body.error, 'kozy_live');
  await req('PUT', `${HOME}/push`, { mode: 'off' });
  assert.equal((await req('PUT', `${HOME}/pricelabs-push`, { on: true })).status, 200);
  assert.equal(priceLabs.push, true);
});

test('the daily run holds back a big jump and a price changed by someone else, sends the rest', async () => {
  await saveRange();
  await goLive();
  const [big, hand, normal] = [plus(40), plus(41), plus(42)];
  const kozy = new Map((await req('GET', HOME)).body.nights.map((n: any) => [n.date, n.kozy]));
  await db.execute({ sql: 'DELETE FROM pricing_send_log WHERE stay_date IN (?, ?)', args: [big, normal] });
  shown.get(big)!.price = 200;
  shown.get(normal)!.price = Number(kozy.get(normal)) + 3;
  // `hand` needs a price Kozy sent before.
  await db.execute({ sql: `INSERT INTO pricing_send_log (run_id, property_id, apartment, stay_date, new_price, result) VALUES (1, 1, 77, ?, ?, 'sent')`, args: [hand, kozy.get(hand) as number] });
  shown.get(hand)!.price = Number(kozy.get(hand)) + 5;

  const run = await daily();
  assert.deepEqual([run.status, run.sent, run.held], ['ok', 1, 2]);
  assert.deepEqual(writes[0].operations, [{ dates: [normal], daily_price: kozy.get(normal) }]);
  const { plan } = (await req('GET', `${HOME}/push`)).body;
  assert.deepEqual(plan.changes.map((c: any) => [c.date, c.held]), [[big, 'big_change'], [hand, 'changed_elsewhere']]);

  // The owner lets one go: only that one.
  const answer = await req('POST', `${HOME}/push/send`, { plan_id: plan.plan_id, dates: [big] });
  assert.deepEqual([answer.body.sent, answer.body.held], [1, 1]);
  assert.equal(shown.get(big)!.price, kozy.get(big));
  assert.equal(shown.get(hand)!.price, Number(kozy.get(hand)) + 5);
});

test('a price changed by hand is held back on a night Kozy never had to send', async () => {
  await saveRange();
  const night = plus(60);
  shown.get(night)!.price = (await req('GET', HOME)).body.nights[60].kozy;
  await goLive();
  assert.equal((await log(`stay_date = '${night}'`))[0].result, 'right');
  shown.get(night)!.price! += 4;
  const run = await daily();
  assert.deepEqual([run.sent, run.held, writes.length], [0, 1, 0]);
});

test('seasons: their own lowest price and minimum stay, over New Year too; the minimum stay of the rest', async () => {
  const [from, to] = [plus(30).slice(5), plus(33).slice(5)];
  const season = { from, to, min_price: 150, max_price: 180, min_stay: 5 };
  assert.equal((await saveRange(80, 120, { min_stay: 3, seasons: [season] })).status, 200);
  const page = (await req('GET', HOME)).body;
  assert.deepEqual([page.min_stay, page.seasons], [3, [season]]);
  assert.ok(page.nights.slice(30, 34).every((n: any) => n.kozy === 150));
  assert.ok(page.nights[29].kozy <= 120 && page.nights[34].kozy <= 120);
  await goLive();
  assert.deepEqual([29, 30, 33, 34].map((i) => shown.get(plus(i))!.min_length_of_stay), [3, 5, 5, 3]);

  for (const bad of [{ from: '13-01', to: '01-02' }, { from: '02-30', to: '03-01' }, { ...season, min_price: 200 }, { ...season, min_stay: 0 }]) {
    assert.deepEqual((await req('PUT', `${HOME}/settings`, { seasons: [bad] })).body.fields, ['seasons']);
  }
  const { seasonOf, limitsOf } = await import('../pricing/engine.js');
  const newYear = [{ from: '12-22', to: '01-03', min_price: 300, max_price: null, min_stay: null }];
  assert.deepEqual(['2026-12-21', '2026-12-22', '2027-01-03', '2027-01-04'].map((d) => Boolean(seasonOf(d, newYear))), [false, true, true, false]);
  assert.deepEqual(limitsOf('2026-12-31', { min: 100, max: 250 }, newYear), { min: 300, max: 300 });
});

test('a refusal, silence, or prices that never show are told as failures and sent again', async () => {
  await saveRange();
  await goLive();
  const night = plus(50);
  await db.execute('DELETE FROM pricing_send_log');
  const kozy = shown.get(night)!.price!;
  shown.get(night)!.price = kozy + 4;
  const attempt = async (how: typeof onWrite) => { onWrite = how; const r = await daily(); return [r.status, r.error, r.sent]; };
  assert.deepEqual(await attempt('refused'), ['failed', 'smoobu_refused', 0]);
  assert.equal((await req('GET', `${HOME}/push`)).body.last_run.detail, 'Price is required');
  assert.deepEqual(await attempt('down'), ['failed', 'smoobu_unreachable', 0]);
  assert.deepEqual(await attempt('ignored'), ['failed', 'unconfirmed', 0]);
  assert.deepEqual(await attempt('ok'), ['ok', null, 1]);
  assert.deepEqual((await log("result <> 'right'")).map((r) => r.result), ['refused', 'unconfirmed', 'unconfirmed', 'sent']);

  // Shown later than expected: then it counts as sent, and is not sent twice.
  shown.get(night)!.price = kozy + 4;
  await db.execute('DELETE FROM pricing_send_log');
  await nextRun();
  await attempt('ignored');
  shown.get(night)!.price = kozy;
  assert.deepEqual(await attempt('ok'), ['ok', null, 0]);
  assert.equal((await log("result <> 'right'"))[0].result, 'sent');
});

test('a refused first send does not make the home live; another apartment switches it off', async () => {
  await saveRange();
  onWrite = 'refused';
  const { plan } = (await req('GET', `${HOME}/push`)).body;
  assert.equal((await req('POST', `${HOME}/push/send`, { plan_id: plan.plan_id })).status, 502);
  assert.equal((await req('GET', `${HOME}/push`)).body.mode, 'off');
  onWrite = 'ok';
  await goLive();
  await req('PUT', '/api/properties/1', { name: 'Studio', address: '', checkout_time: '10:00', checkin_time: '16:00', cleaning_mins: 60, rate: 50, sunday_rate: 60, color: '#3B82F6', smoobu_apartment_id: 79 });
  assert.equal((await req('GET', `${HOME}/push`)).body.mode, 'off');
});

test('a send that never arrived is tried again, but not over a price set by hand since', async () => {
  await saveRange();
  await goLive();
  const [lost, hand] = [plus(50), plus(51)];
  const kozy = shown.get(lost)!.price!;
  const kozyHand = shown.get(hand)!.price!;
  await db.execute({ sql: 'DELETE FROM pricing_send_log WHERE stay_date IN (?, ?)', args: [lost, hand] });
  shown.get(lost)!.price = kozy + 4;
  shown.get(hand)!.price = kozyHand + 4;
  onWrite = 'down';
  assert.equal((await daily()).error, 'smoobu_unreachable');
  onWrite = 'ok';
  shown.get(hand)!.price = kozyHand + 7;
  const run = await daily();
  assert.deepEqual([run.sent, run.held, shown.get(lost)!.price, shown.get(hand)!.price], [1, 1, kozy, kozyHand + 7]);
});

test('the nights are written down before they leave', async () => {
  await saveRange();
  let during: any[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any = {}) => {
    if (String(input).includes('/api/rates') && init.method === 'POST') during = await log();
    return real(input, init);
  }) as typeof fetch;
  try { await goLive(); } finally { globalThis.fetch = real; }
  assert.ok(during.length > 0 && during.every((r) => r.result === 'unconfirmed' || r.result === 'right'));
});

test('off, then live again: prices set in between by another tool are not taken for changes by hand', async () => {
  await saveRange();
  await goLive();
  await req('PUT', `${HOME}/push`, { mode: 'off' });
  shown.get(plus(50))!.price! += 4;
  const { plan } = (await req('GET', `${HOME}/push`)).body;
  assert.deepEqual(plan.changes.map((c: any) => [c.date, c.held]), [[plus(50), null]]);
});

const timer = (path = 'daily', secret = 'vercel-secret') => req('GET', `/api/pricing/${path}`, undefined, 'nobody', { Authorization: `Bearer ${secret}` });

test("Kozy's own timer: refused without its secret, does every home once, and says how the day went", async () => {
  delete process.env.CRON_SECRET;
  assert.equal((await timer('daily', 'undefined')).status, 401);
  assert.equal((await timer('daily', '')).status, 401);
  process.env.CRON_SECRET = 'vercel-secret';
  assert.equal((await timer('daily', 'wrong')).status, 401);
  assert.equal((await timer('status', 'wrong')).status, 401);
  await saveRange();
  await req('PUT', `${HOME}/push`, { mode: 'dry_run' });
  assert.equal((await timer('status')).body.homes[0].status, 'new', 'switched on today');
  const { default: db } = await import('../db.js');
  await db.execute("UPDATE pricing_push SET updated_at = datetime('now', '-3 days')");
  assert.deepEqual((await timer('status')).body.homes, [{ property: 1, mode: 'dry_run', status: null, error: null, sent: 0, held: 0 }]);
  const { body } = await timer();
  assert.deepEqual(body.stored.map((s: any) => [s.property, s.stored]), [[2, true]], 'home 1 was stored when its range was saved');
  assert.deepEqual(body.sent.map((s: any) => [s.property, s.mode, s.status]), [[1, 'dry_run', 'ok']]);
  assert.equal(writes.length, 0, 'a test home sends nothing');
  assert.equal((await timer('status', 'cron-secret')).body.homes[0].status, 'ok', 'the watcher uses the other secret');
  assert.deepEqual([(await timer()).body.stored, (await timer()).body.sent], [[], []], 'once a day');
});

test("Kozy's own timer: a live home sends by itself; a failed one is told and taken up again", async () => {
  await saveRange();
  await goLive();
  priceLabs.push = true;
  assert.equal((await timer()).body.sent[0].error, 'pricelabs_pushing');
  assert.deepEqual((await timer('status')).body.homes.map((h: any) => [h.mode, h.status, h.error]), [['live', 'failed', 'pricelabs_pushing']]);
  assert.equal(writes.length, 0);
  priceLabs.push = false;
  const right = await drift(plus(200));
  assert.equal((await timer()).body.sent[0].status, 'ok');
  assert.deepEqual(writes.map((w) => w.operations), [[{ dates: [plus(200)], daily_price: right }]]);
  assert.equal((await timer('status')).body.homes[0].status, 'ok');
});

test('the watcher hears no false alarm: list approved after the test run, or a second run that fails', async () => {
  await saveRange();
  await req('PUT', `${HOME}/push`, { mode: 'dry_run' });
  assert.equal((await timer()).body.sent[0].status, 'ok');
  await goLive();
  assert.deepEqual((await timer('status')).body.homes.map((h: any) => [h.mode, h.status, h.held]), [['live', 'ok', 0]]);
  priceLabs.push = true;
  await timer();
  assert.equal((await timer('status')).body.homes[0].status, 'failed', "the timer's own failure is not hidden by the owner's list");
  priceLabs.push = false;
  await timer();
  const { default: db } = await import('../db.js');
  await db.execute(`INSERT INTO pricing_send_run (property_id, day, mode, started_by, status, error)
    SELECT property_id, day, mode, started_by, 'failed', 'smoobu_unreachable' FROM pricing_send_run WHERE status = 'ok' AND started_by = 'daily' AND mode = 'live'`);
  assert.equal((await timer('status')).body.homes[0].status, 'ok');
});

test('homes left when time runs out wait for the next run', async () => {
  const { inTurn } = await import('./pricing-daily.js');
  let clock = 0;
  const homes = Array.from({ length: 10 }, (_, i) => ({ id: i, user_id: 'owner', smoobu_apartment_id: i }));
  const seen = await inTurn(homes, async (h) => { clock += 60_000; return h.id; }, 0, () => clock);
  assert.ok(seen.length >= 4 && seen.length < 10);
  assert.equal(new Set(seen).size, seen.length);
});

const put = (body: unknown) => req('PUT', `${HOME}/settings`, body);
const planNow = async () => (await req('GET', `${HOME}/push`)).body.plan;
const send = (plan: any, dates?: string[]) => req('POST', `${HOME}/push/send`, { plan_id: plan.plan_id, ...(dates && { dates }) });
const dates = (changes: any[]) => changes.map((c) => c.date);
const sentDates = () => writes.flatMap((w) => w.operations.flatMap((o: any) => o.dates)).sort();

test('live home, Kozy calculates in another way: every change waits until the owner approves the list', async () => {
  await saveRange(60, 120);
  await goLive();
  const right = await drift(plus(40));
  await db.execute("UPDATE pricing_push SET approved = json_remove(approved, '$.engine')");
  assert.equal((await daily()).status, 'ok');
  assert.equal(writes.length, 0);
  const plan = await planNow();
  assert.deepEqual([plan.new_rules, plan.changes.map((c: any) => [c.date, c.new_price, c.held])], [true, [[plus(40), right, 'new_rules']]]);
  assert.equal((await send(plan)).body.status, 'ok');
  const after = await planNow();
  assert.deepEqual([after.new_rules, after.changes.length], [false, 0]);
});

test('live home, any setting changed: the nights it moves wait, day after day, until the owner approves that exact list', async () => {
  for (const change of [{ rules: { late: 0 } }, { base: 106, min: 104, max: 120 }, { base: 90, min: 80, max: 95 }, { min_stay: 4 }, { rules: { weekend: 10 } },
    { seasons: [{ from: '01-01', to: '12-31', min_price: 110 }] }]) {
    const name = JSON.stringify(change);
    await db.batch(['pricing_settings', 'pricing_push', 'pricing_send_run', 'pricing_send_log', 'pricing_snapshot', 'pricing_run'].map((t) => `DELETE FROM ${t}`), 'write');
    for (const n of shown.values()) Object.assign(n, { price: 100, min_length_of_stay: 2 });
    await saveRange(60, 120);
    await goLive();
    assert.equal((await put(change)).status, 200, name);
    const plan = await planNow();
    assert.deepEqual([plan.new_rules, plan.changes.length > 0, plan.changes.every((c: any) => c.held === 'new_rules')], [true, true, true], name);
    for (let i = 0; i < 3; i++) { await nextRun(); assert.equal((await daily()).status, 'ok'); }
    assert.equal(writes.length, 0, `${name}: nothing left`);
    const again = await planNow();
    assert.equal(again.plan_id, plan.plan_id, name);
    const answer = await send(again);
    assert.deepEqual([answer.status, answer.body.status], [200, 'ok'], name);
    assert.deepEqual(sentDates(), dates(plan.changes), `${name}: exactly the list`);
    writes = [];
    const after = await planNow();
    assert.deepEqual([after.new_rules, after.changes.length], [false, 0], name);
  }
});

test('while a change waits, the nights it does not move keep going, at the approved price', async () => {
  await saveRange(60, 120);
  await goLive();
  await put({ rules: { late: 0 } });
  const waiting = new Set(dates((await planNow()).changes));
  assert.ok(waiting.has(plus(0)) && !waiting.has(plus(200)));
  // The daily run puts a far night right, and leaves the waiting nights alone.
  const right = await drift(plus(200));
  await nextRun();
  const run = await daily();
  assert.deepEqual([run.sent, run.held], [1, waiting.size]);
  assert.deepEqual(writes[0].operations, [{ dates: [plus(200)], daily_price: right }]);
});

test('the waiting nights go together or not at all; other held nights can go without them and approve nothing', async () => {
  await saveRange(60, 120);
  await goLive();
  await put({ rules: { late: 0 } });
  shown.get(plus(100))!.price = 77;
  const plan = await planNow();
  const waiting = dates(plan.changes.filter((c: any) => c.held === 'new_rules'));
  assert.deepEqual(plan.changes.find((c: any) => c.date === plus(100)).held, 'changed_elsewhere');
  assert.deepEqual([(await send(plan, waiting.slice(1))).body.error, (await send(plan, [])).body.error, writes.length], ['together', 'nothing', 0]);
  assert.equal((await send(plan, [plus(100)])).status, 200);
  assert.deepEqual(sentDates(), [plus(100)]);
  const left = await planNow();
  assert.deepEqual([left.new_rules, dates(left.changes)], [true, waiting]);
  writes = [];
  assert.equal((await send(left, waiting)).status, 200);
  assert.equal((await planNow()).new_rules, false);
});

test('a list opened before a setting changed is worth nothing after; put back as it was, nothing waits', async () => {
  await saveRange(60, 120);
  await goLive();
  shown.get(plus(100))!.price = 77;
  const old = await planNow();
  await put({ rules: { weekend: 5 } });
  assert.equal((await send(old)).body.error, 'plan_changed');
  await put({ rules: { weekend: 0 } });
  const back = await planNow();
  assert.deepEqual([back.new_rules, dates(back.changes)], [false, [plus(100)]]);
  assert.equal(writes.length, 0);
});

test('put back while Smoobu is silent: the prices of the setting given up never leave', async () => {
  await saveRange(60, 120);
  await goLive();
  const kozy = async () => (await db.execute('SELECT kozy_price FROM pricing_snapshot ORDER BY stay_date')).rows.map((r: any) => Number(r.kozy_price));
  const before = await kozy();
  await put({ rules: { weekend: 10 } });
  assert.notDeepEqual(await kozy(), before);
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response('down', { status: 500 })) as typeof fetch;
  assert.equal((await put({ rules: { weekend: 0 } })).body.recalculated, false);
  globalThis.fetch = real;
  assert.notDeepEqual(await kozy(), before, 'the day still holds the prices given up');
  await nextRun();
  assert.deepEqual([(await daily()).status, writes.length, (await planNow()).changes.length], ['ok', 0, 0]);
});

test('a change that moves nothing today can be approved alone; off forgets every approval', async () => {
  await saveRange(60, 120);
  await goLive();
  await put({ rules: { gap: 5 } });
  const plan = await planNow();
  assert.deepEqual([plan.new_rules, plan.changes.length], [true, 0]);
  assert.equal((await send(plan, [])).status, 200);
  assert.deepEqual([(await planNow()).new_rules, writes.length], [false, 0]);
  await put({ rules: { late: 0 } });
  await req('PUT', `${HOME}/push`, { mode: 'off' });
  assert.equal((await db.execute('SELECT approved FROM pricing_push')).rows[0].approved, null);
  assert.equal((await cron()).body.pending.length, 0);
});

test('a range saved on a live home that had none: every changed night waits', async () => {
  await saveRange(60, 120);
  await goLive();
  await db.execute('UPDATE pricing_settings SET base_price = 0, min_price = 0, max_price = 0');
  await put({ base: 90, min: 80, max: 95 });
  await nextRun();
  const plan = await planNow();
  assert.ok(plan.changes.length > 0 && plan.changes.every((c: any) => c.held === 'new_rules'));
  assert.deepEqual([(await daily()).sent, writes.length], [0, 0]);
});

test('a day stored before settings had a version, then a change approved: the next run does not undo it', async () => {
  await saveRange(60, 120);
  await goLive();
  await db.execute('UPDATE pricing_run SET settings_version = NULL');
  assert.equal((await planNow()).changes.length, 0);
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response('down', { status: 500 })) as typeof fetch;
  await put({ rules: { late: 0 } });
  globalThis.fetch = real;
  assert.equal((await send(await planNow())).status, 200);
  assert.ok(writes.length > 0);
  writes = [];
  await nextRun();
  assert.deepEqual([(await daily()).sent, writes.length], [0, 0]);
});

test('other nights sent while the moved ones are booked do not approve the new settings', async () => {
  await saveRange(60, 120);
  await goLive();
  await put({ rules: { late: 0 } });
  const waiting = dates((await planNow()).changes);
  for (const d of waiting) shown.get(d)!.available = 0;
  shown.get(plus(200))!.price = 77;
  const plan = await planNow();
  assert.deepEqual(dates(plan.changes), [plus(200)]);
  assert.equal((await send(plan)).status, 200);
  for (const d of waiting) shown.get(d)!.available = 1;
  writes = [];
  await nextRun();
  assert.deepEqual([(await daily()).sent, writes.length, (await planNow()).new_rules], [0, 0, true]);
});

test('live home: an own price or a shorter gap waits, goes out once approved, and the gap follows the bookings', async () => {
  await saveRange(60, 120);
  await put({ min_stay: 3 });
  await goLive();
  // Two free nights between two bookings: nothing is lowered until the owner allows it.
  for (const i of [100, 103]) shown.get(plus(i))!.available = 0;
  assert.equal((await planNow()).changes.length, 0);
  await put({ dates: [{ from: plus(200), to: plus(200), price: 119 }], stays: { gaps: 1 } });
  const plan = await planNow();
  assert.deepEqual(plan.changes.map((c: any) => [c.date, c.new_min_stay, c.held]), [[plus(101), 2, 'new_rules'], [plus(102), 2, 'new_rules'], [plus(200), 3, 'new_rules']]);
  assert.deepEqual([(await daily()).sent, writes.length], [0, 0]);
  assert.equal((await send(plan)).status, 200);
  assert.equal(shown.get(plus(200))!.price, 119);
  // One booking is cancelled: the nights are no gap any more, and get the usual minimum stay back.
  shown.get(plus(103))!.available = 1;
  writes = [];
  await nextRun();
  assert.equal((await daily()).status, 'ok');
  assert.deepEqual([shown.get(plus(101))!.min_length_of_stay, shown.get(plus(102))!.min_length_of_stay], [3, 3]);
});

test('live home: dates gone by, dropped at the next save, leave nothing to approve', async () => {
  await saveRange(60, 120);
  await goLive();
  const ahead = { from: plus(200), to: plus(200), price: 119 };
  await put({ dates: [ahead] });
  assert.equal((await send(await planNow())).status, 200);
  // As if one more date had been approved with it, now in the past.
  const old = { from: plus(-9), to: plus(-8), price: 90, percent: null };
  const { approved } = (await db.execute('SELECT approved FROM pricing_push')).rows[0] as any;
  const settings = JSON.parse(approved);
  await db.execute({ sql: 'UPDATE pricing_push SET approved = ?', args: [JSON.stringify({ ...settings, dates: [old, ...settings.dates] })] });
  await put({ dates: [ahead] });
  assert.deepEqual([(await planNow()).new_rules, (await planNow()).changes.length], [false, 0]);
  await put({ dates: [{ ...ahead, price: 118 }] });
  assert.equal((await planNow()).new_rules, true);
});

test('the price Smoobu showed before Kozy is the floor, not the one Kozy sent; a price set by hand since is', async () => {
  const { shownBefore } = await import('../pricing/shadow.js');
  const sent = (day: number, old: number, price: number, result = 'sent', property = 1, apartment = 77) => db.execute({
    sql: 'INSERT INTO pricing_send_log (run_id, property_id, apartment, stay_date, old_price, new_price, result) VALUES (1, ?, ?, ?, ?, ?, ?)', args: [property, apartment, plus(day), old, price, result] });
  await sent(40, 120, 90); await sent(40, 90, 73);   // two sends: 120 was there first
  await sent(41, 120, 73);                           // changed by hand to 85 since
  await sent(42, 120, 90); await sent(42, 110, 95);  // changed by hand to 110 between two sends
  await sent(43, 120, 73, 'held');                   // never left
  await sent(44, 120, 73, 'sent', 2, 78);            // another home
  await sent(46, 120, 100); await sent(46, 100, 90, 'unconfirmed');                         // the last one never arrived
  await sent(47, 120, 100); await sent(47, 100, 90, 'unconfirmed'); await sent(47, 100, 85); // nor the one before the last
  await sent(48, 120, 100); await sent(48, 100, 95);                                        // asked with the morning's price
  await sent(49, 100, 140); await sent(49, 140, 130);
  const now = [73, 85, 95, 100, 73, null, 100, 85, 100, 140];
  const floor = await shownBefore(1, now.map((price, i) => ({ date: plus(40 + i), price })));
  assert.deepEqual(now.map((_, i) => floor.get(plus(40 + i)) ?? null), [120, 85, 110, 100, 73, null, 120, 120, 120, 100]);
});
