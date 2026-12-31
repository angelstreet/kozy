import crypto from 'crypto';
import db from '../db.js';
import { loadCredentials } from '../messaging/access.js';
import { refusal } from '../routes/bookings.js';
import { readNights, type Night } from '../routes/calendar.js';
import { smoobuFetch, type SmoobuCredentials } from '../smoobu-client.js';
import { ENGINE, limitsOf } from './engine.js';
import { priceWith } from './preview.js';
import { versionOf } from './settings.js';
import { minStays } from './stays.js';
import { findListing, listings } from './pricelabs.js';
import { buildShadow, HORIZON_NIGHTS, loadPriceLabsKey, loadShadow, sendingState, ShadowError, storedInputs, type SavedSettings } from './shadow.js';

// Kozy's prices to Smoobu, which passes them on to every channel. Free nights, and those the owner closed, whose price or minimum stay changes.
// Per home: off, dry_run (the day's list is worked out and kept, nothing leaves) or live. A home becomes live only when
// its owner has approved the exact list on screen. After that the daily run sends by itself, except the nights it holds
// back for the owner: a jump of more than BIG_CHANGE, or a price someone changed since Kozy last sent one.
// A changed setting (a limit, a rule, a stay) sends nothing by itself either: the home remembers the settings its owner last
// approved a list under, and every night that comes out differently under the new ones waits. The others keep going.

export type PushMode = 'off' | 'dry_run' | 'live';
export type Held = 'big_change' | 'changed_elsewhere' | 'new_rules';
/** Why nothing may be sent now. */
export type Blocker = 'no_range' | 'incomplete_prices' | 'pricelabs_pushing' | 'pricelabs_unknown';
export interface Change {
  date: string; old_price: number | null; new_price: number; old_min_stay: number | null; new_min_stay: number | null;
  reasons: string[]; held: Held | null;
}
/**
 * `plan_id` stands for the exact list: approving it sends that list or nothing. `new_rules`: the settings changed since the owner
 * last approved a list, and the nights held for it go out together or not at all.
 */
export interface Plan { plan_id: string; new_rules: boolean; free: number; closed: number; blockers: Blocker[]; pricelabs_push: PriceLabsPush; changes: Change[] }
/** `right`: nights that already show Kozy's price. Noted once, so that a later change by hand is seen there too. */
type FullPlan = Plan & { right: Change[]; settings: SavedSettings };
/** none = no key saved, or PriceLabs does not know the home. */
export type PriceLabsPush = 'on' | 'off' | 'none' | 'unknown';
export interface Home { id: number; smoobu_apartment_id: number }
export interface SendResult { status: 'ok' | 'failed'; error: string | null; sent: number; held: number }

/** Beyond this share of the price shown, up or down, the owner looks first. */
export const BIG_CHANGE = 0.25;
/** One home gets 60 s, also in the daily run of all homes (routes/pricing-daily.ts). Nothing is sent after START_BY_MS, and the answer is written before END_BY_MS. */
const START_BY_MS = 32_000;
const END_BY_MS = 50_000;
const POST_TIMEOUT_MS = 12_000;
const DAY = 86_400_000;

export async function pushMode(propertyId: number): Promise<PushMode> {
  const row = (await db.execute({ sql: 'SELECT mode FROM pricing_push WHERE property_id = ?', args: [propertyId] })).rows[0] as any;
  return row?.mode ?? 'off';
}

/** Off or dry run. What was approved is forgotten: going live again takes a new approval. */
export const setMode = (propertyId: number, mode: 'off' | 'dry_run') => db.execute({
  sql: `INSERT INTO pricing_push (property_id, mode) VALUES (?, ?)
        ON CONFLICT(property_id) DO UPDATE SET mode = excluded.mode, approved = NULL, updated_at = datetime('now')`,
  args: [propertyId, mode],
});

/** Live, on the settings of the list just approved. `approved` null = the approval was not about the settings: they still wait. */
const setLive = (propertyId: number, approved: SavedSettings | null) => db.execute({
  sql: `INSERT INTO pricing_push (property_id, mode, approved) VALUES (?, 'live', ?)
        ON CONFLICT(property_id) DO UPDATE SET mode = 'live', approved = COALESCE(excluded.approved, approved), updated_at = datetime('now')`,
  args: [propertyId, approved && JSON.stringify({ ...approved, engine: ENGINE })],
});

/** To run in the same batch as a change of settings, before it: a live home keeps `current` as the approved ones, unless it already has some. */
export const keepApproved = (propertyId: number, current: SavedSettings) => [
  { sql: "UPDATE pricing_push SET approved = ? WHERE property_id = ? AND mode = 'live' AND approved IS NULL", args: [JSON.stringify(current), propertyId] },
  // Prices stored before the settings had a version: made with other settings than the ones being saved, so never sent as they are.
  { sql: "UPDATE pricing_run SET settings_version = '' WHERE property_id = ? AND settings_version IS NULL", args: [propertyId] },
];

/** Does PriceLabs still send its own prices for this home? Two senders would overwrite each other all day. */
export async function priceLabsPush(userId: string, apartment: number): Promise<PriceLabsPush> {
  const key = await loadPriceLabsKey(userId);
  if (!key) return 'none';
  try {
    const listing = findListing(await listings(key), apartment);
    if (!listing) return 'none';
    return listing.push_enabled === false ? 'off' : listing.push_enabled === true ? 'on' : 'unknown';
  } catch (e) {
    console.error('PriceLabs sending state not read:', e);
    return 'unknown';
  }
}

async function readCalendar(creds: SmoobuCredentials, apartment: number, today: string): Promise<Night[]> {
  let nights;
  try {
    nights = await readNights(creds, apartment, today, new Date(Date.parse(today) + HORIZON_NIGHTS * DAY).toISOString().slice(0, 10));
  } catch (e) {
    console.error('Smoobu rates call failed:', e);
    throw new ShadowError('smoobu_unreachable', 502);
  }
  if (nights instanceof Response) throw new ShadowError('smoobu_refused', 502);
  return nights;
}

async function credentials(userId: string): Promise<SmoobuCredentials> {
  const creds = await loadCredentials(userId);
  if (!creds) throw new ShadowError('no_smoobu_key', 409);
  return creds;
}

const shows = (n: Night, price: number, minStay: number | null) => n.price === price && (minStay === null || n.min_stay === minStay);

/** The day's prices against what Smoobu shows this minute. */
export async function makePlan(userId: string, home: Home, today: string): Promise<FullPlan> {
  const id = Number(home.id);
  const apartment = Number(home.smoobu_apartment_id);
  const creds = await credentials(userId);
  const shadow = await loadShadow(id, today) ?? await buildShadow(userId, home, today);
  const [calendar, { mode, settings, approved, recalculated }, push, logged] = await Promise.all([
    readCalendar(creds, apartment, today), sendingState(id, today), priceLabsPush(userId, apartment),
    db.execute({
      sql: `SELECT id, stay_date, old_price, old_min_stay, new_price, new_min_stay, result FROM pricing_send_log WHERE id IN (
              SELECT MAX(id) FROM pricing_send_log WHERE property_id = ? AND apartment = ? AND stay_date >= ?
                AND result IN ('sent', 'unconfirmed', 'right') GROUP BY stay_date)`,
      args: [id, apartment, today],
    }),
  ]);
  const last = new Map((logged.rows as any[]).map((r) => [String(r.stay_date), r]));
  const live = mode === 'live';
  // The day's prices count only if they were made with these very settings: one saved while Smoobu was silent, or during a
  // reading, leaves others there. Then, and when the owner has yet to approve the settings, they are worked out here.
  const stale = shadow.settings_version !== null && shadow.settings_version !== versionOf(settings);
  const inputs = await storedInputs(id, shadow);
  // A night a guest paid for keeps its price. One closed by the owner gets Kozy's: it is right the day it opens again.
  // Taken, and Kozy does not know by whom: most likely a new booking, so it is left alone too.
  const closedByOwner = inputs.stays.closed;
  const again = approved || stale ? priceWith(inputs, settings, shadow) : null;
  const rails = again?.rails ?? settings.rails ?? shadow.rails;
  const priced = new Map(again ? again.nights.map((n) => [n.date, n])
    : shadow.nights.map((n) => [n.date, { price: n.kozy, reasons: n.reasons }]));
  // Minimum stays follow the bookings of this minute: a gap may have opened or closed since the morning.
  const stay = minStays(calendar, today, settings), agreedStay = approved && minStays(calendar, today, approved);
  // Night by night, what the approved settings would give today.
  const agreed = approved && new Map(priceWith(inputs, approved, shadow).nights.map((n) => [n.date, n]));

  const arrived: number[] = [];
  const changes: Change[] = [];
  const right: Change[] = [];
  let free = 0, closed = 0;
  for (const n of calendar) {
    const kozy = priced.get(n.date);
    // Only a live home has prices of its own to protect: before that, another tool set them, and the owner sees the whole list.
    const before = live ? last.get(n.date) : undefined;
    const kept = before && shows(n, Number(before.new_price), before.new_min_stay === null ? null : Number(before.new_min_stay));
    if (kept && before.result === 'unconfirmed') arrived.push(Number(before.id));
    if (!kozy || (!n.available && !closedByOwner.has(n.date))) continue;
    if (n.available) free++; else closed++;
    // The day's prices may be older than the limits, when Smoobu was silent as they were saved: the limits win.
    const { min, max } = limitsOf(n.date, rails, settings.seasons);
    const price = Math.min(max, Math.max(min, kozy.price));
    const minStay = stay.get(n.date)!;
    const change = { date: n.date, old_price: n.price, new_price: price, old_min_stay: n.min_stay, new_min_stay: minStay, reasons: kozy.reasons };
    if (shows(n, price, minStay)) {
      if (!before) right.push({ ...change, held: null });
      continue;
    }
    // An unconfirmed price may never have arrived: then Smoobu still shows the one before it, and nobody touched it.
    const untouched = before?.result === 'unconfirmed' && n.price === before.old_price
      && (before.new_min_stay === null || n.min_stay === before.old_min_stay);
    const asAgreed = agreed?.get(n.date);
    const held: Held | null = before && !kept && !untouched ? 'changed_elsewhere'
      // Approved without a range of its own: what it gave then is not known any more, so every night waits.
      // Kozy itself calculates in another way since then: what was approved is not what would go out.
      : recalculated || (approved && !approved.rails) ? 'new_rules'
      : asAgreed && (asAgreed.price !== price || agreedStay!.get(n.date) !== minStay) ? 'new_rules'
      : n.price && Math.abs(price - n.price) / n.price > BIG_CHANGE ? 'big_change' : null;
    changes.push({ ...change, held });
  }
  // Smoobu was slow to show these last time; it shows them now.
  if (arrived.length) await db.batch(arrived.map((row) => ({ sql: "UPDATE pricing_send_log SET result = 'sent' WHERE id = ?", args: [row] })), 'write');

  const blockers: Blocker[] = [];
  // Without a range of the owner's own, the limits come from PriceLabs or from today's prices, and move with them.
  if (!settings.rails) blockers.push('no_range');
  if (!shadow.booking_days) blockers.push('incomplete_prices');
  if (push === 'on') blockers.push('pricelabs_pushing');
  if (push === 'unknown') blockers.push('pricelabs_unknown');
  const plan_id = crypto.createHash('sha256').update(JSON.stringify([id, apartment, versionOf(settings), approved && versionOf(approved),
    changes.map((c) => [c.date, c.old_price, c.new_price, c.old_min_stay, c.new_min_stay])])).digest('hex').slice(0, 24);
  return { plan_id, new_rules: approved !== null, free, closed, blockers, pricelabs_push: push, changes, right, settings };
}

type Outcome = 'sent' | 'unconfirmed' | 'refused' | 'held' | 'dry_run' | 'right';
type StartedBy = 'daily' | 'owner';

async function record(home: Home, day: string, mode: PushMode, startedBy: StartedBy, status: 'ok' | 'failed', error: string | null, detail: string | null,
  rows: Array<{ change: Change; result: Outcome }>): Promise<SendResult & { run: number }> {
  const id = Number(home.id);
  const sent = rows.filter((r) => r.result === 'sent').length;
  const held = rows.filter((r) => r.change.held && (r.result === 'held' || r.result === 'dry_run')).length;
  const run = (await db.execute({
    sql: 'INSERT INTO pricing_send_run (property_id, day, mode, started_by, status, error, detail, sent, held) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id',
    args: [id, day, mode, startedBy, status, error, detail, sent, held],
  })).rows[0] as any;
  const CHUNK = 80;
  const statements: { sql: string; args: any[] }[] = [
    // Nothing left Kozy for these: only the latest list is worth keeping.
    { sql: "DELETE FROM pricing_send_log WHERE property_id = ? AND result IN ('dry_run', 'held')", args: [id] },
  ];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    statements.push({
      sql: `INSERT INTO pricing_send_log (run_id, property_id, apartment, stay_date, old_price, new_price, old_min_stay, new_min_stay, reasons, result)
            VALUES ${part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      args: part.flatMap(({ change: c, result }) => [Number(run.id), id, Number(home.smoobu_apartment_id), c.date, c.old_price, c.new_price,
        c.old_min_stay, c.new_min_stay, c.reasons.join(','), result]),
    });
  }
  await db.batch(statements, 'write');
  return { status, error, sent, held, run: Number(run.id) };
}

type Sent = { error: string | null; detail: string | null; rows: Array<{ change: Change; result: Outcome }> };

/** One call for all the nights, then Smoobu's calendar is read again: only what it shows counts as sent. */
async function post(creds: SmoobuCredentials, apartment: number, today: string, changes: Change[], started: number, onAccepted: () => Promise<unknown>): Promise<Sent> {
  const same = new Map<string, Change[]>();
  for (const c of changes) {
    const k = `${c.new_price}|${c.new_min_stay ?? ''}`;
    same.set(k, [...(same.get(k) ?? []), c]);
  }
  const all = (result: Outcome) => changes.map((change) => ({ change, result }));
  try {
    const answer = await smoobuFetch(creds, '/api/rates', {
      method: 'POST', signal: AbortSignal.timeout(POST_TIMEOUT_MS),
      body: {
        apartments: [apartment],
        // Night by night, never as a range: no doubt about whether the last day is part of it.
        operations: [...same.values()].map((cs) => ({
          dates: cs.map((c) => c.date), daily_price: cs[0].new_price,
          ...(cs[0].new_min_stay !== null && { min_length_of_stay: cs[0].new_min_stay }),
        })),
      },
    });
    if (!answer.ok) return { error: 'smoobu_refused', detail: await refusal(answer), rows: all('refused') };
  } catch (e) {
    // It may have arrived all the same: the next run compares again.
    console.error('Smoobu price send failed:', e);
    return { error: 'smoobu_unreachable', detail: null, rows: all('unconfirmed') };
  }
  await onAccepted();
  let shown = new Map<string, Night>();
  const arrived = (c: Change) => { const n = shown.get(c.date); return Boolean(n && shows(n, c.new_price, c.new_min_stay)); };
  for (const wait of [0, 3000]) {
    if (wait) await new Promise((done) => setTimeout(done, wait));
    const left = started + END_BY_MS - Date.now();
    if (left <= 0) break;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const nights = await Promise.race([readCalendar(creds, apartment, today),
        new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('no time left')), left); })]);
      shown = new Map(nights.map((n) => [n.date, n]));
    } catch { /* told by the result: unconfirmed */ } finally { clearTimeout(timer); }
    if (changes.every(arrived)) break;
  }
  const rows = changes.map((change) => ({ change, result: (arrived(change) ? 'sent' : 'unconfirmed') as Outcome }));
  return { error: rows.some((r) => r.result === 'unconfirmed') ? 'unconfirmed' : null, detail: null, rows };
}

/** Written down first, as not confirmed: should the call be cut short, the log still says what may have left. Then sent, then corrected. */
async function sendLogged(home: Home, today: string, startedBy: StartedBy, creds: SmoobuCredentials, go: Change[],
  rest: Sent['rows'], started: number, onAccepted: () => Promise<unknown> = async () => {}): Promise<SendResult> {
  if (Date.now() - started > START_BY_MS) return record(home, today, 'live', startedBy, 'failed', 'too_slow', null, []);
  const { run, held } = await record(home, today, 'live', startedBy, 'failed', 'interrupted', null,
    [...go.map((change) => ({ change, result: 'unconfirmed' as Outcome })), ...rest]);
  const { error, detail, rows } = await post(creds, Number(home.smoobu_apartment_id), today, go, started, onAccepted);
  const status = error ? 'failed' : 'ok';
  const sent = rows.filter((r) => r.result === 'sent').length;
  const known = rows.filter((r) => r.result !== 'unconfirmed');
  await db.batch([
    { sql: 'UPDATE pricing_send_run SET status = ?, error = ?, detail = ?, sent = ? WHERE id = ?', args: [status, error, detail, sent, run] },
    // Smoobu refuses or accepts the call as a whole: all the known results are the same one.
    ...(known.length ? [{
      sql: `UPDATE pricing_send_log SET result = ? WHERE run_id = ? AND result = 'unconfirmed' AND stay_date IN (${known.map(() => '?').join(', ')})`,
      args: [known[0].result, run, ...known.map((k) => k.change.date)],
    }] : []),
  ], 'write');
  return { status, error, sent, held };
}

const rightRows = (plan: FullPlan) => plan.right.map((change) => ({ change, result: 'right' as Outcome }));

/** The daily run of one home, in the mode its owner chose. Every attempt leaves a row, a failed one too. */
export async function dailyPush(userId: string, home: Home, today: string): Promise<SendResult & { mode: PushMode }> {
  const started = Date.now();
  const mode = await pushMode(Number(home.id));
  if (mode === 'off') return { mode, status: 'ok', error: null, sent: 0, held: 0 };
  const done = async (...args: [status: 'ok' | 'failed', error: string | null, detail: string | null, rows: Array<{ change: Change; result: Outcome }>]) => {
    const { run: _run, ...result } = await record(home, today, mode, 'daily', ...args);
    return { mode, ...result };
  };
  let plan: FullPlan;
  try {
    plan = await makePlan(userId, home, today);
  } catch (e) {
    if (!(e instanceof ShadowError)) console.error('Price list not made:', e);
    return done('failed', e instanceof ShadowError ? e.code : 'failed', null, []);
  }
  if (mode === 'dry_run') return done('ok', null, null, plan.changes.map((change) => ({ change, result: 'dry_run' })));
  if (plan.blockers.length) return done('failed', plan.blockers[0], null, []);

  const held = [...plan.changes.filter((c) => c.held).map((change) => ({ change, result: 'held' as Outcome })), ...rightRows(plan)];
  const go = plan.changes.filter((c) => !c.held);
  if (!go.length) return done('ok', null, null, held);
  // The owner may have switched it off since the run began.
  if (await pushMode(Number(home.id)) !== 'live') return { mode: 'off', status: 'ok', error: null, sent: 0, held: 0 };
  return { mode, ...await sendLogged(home, today, 'daily', await credentials(userId), go, held, started) };
}

export type Approval = SendResult | { refused: 'plan_changed' | 'blocked' | 'nothing' | 'together'; plan: FullPlan };

/**
 * The owner has read the list and says yes: exactly that list goes out, or `only` those of its nights, held ones included.
 * If anything moved since it was shown (a price, a booking), nothing is sent and the new list comes back.
 * The home is live from the first send that Smoobu accepted, and its settings are approved with it. When they changed on a live
 * home, the nights held for that go all together or not at all (`only` empty: none left to send, the settings alone are approved).
 */
export async function approvedPush(userId: string, home: Home, today: string, planId: string, only?: string[]): Promise<Approval> {
  const started = Date.now();
  const plan = await makePlan(userId, home, today);
  if (plan.plan_id !== planId) return { refused: 'plan_changed', plan };
  if (plan.blockers.length) return { refused: 'blocked', plan };
  const go = only ? plan.changes.filter((c) => only.includes(c.date)) : plan.changes;
  // A home whose prices are already right goes live without a send.
  const waiting = plan.changes.filter((c) => c.held === 'new_rules');
  const taken = waiting.filter((c) => go.includes(c)).length;
  if (taken && taken < waiting.length) return { refused: 'together', plan };
  // With none waiting, only an empty choice approves the settings: other nights sent say nothing about them.
  const agrees = !plan.new_rules || (waiting.length ? taken === waiting.length : !go.length);
  if (!go.length && (plan.new_rules ? waiting.length : only || plan.changes.length)) return { refused: 'nothing', plan };
  const live = () => setLive(Number(home.id), agrees ? plan.settings : null);
  const rest = [...plan.changes.filter((c) => c.held && !go.includes(c)).map((change) => ({ change, result: 'held' as Outcome })), ...rightRows(plan)];
  if (go.length) return sendLogged(home, today, 'owner', await credentials(userId), go, rest, started, live);
  await live();
  const { run: _run, ...result } = await record(home, today, 'live', 'owner', 'ok', null, null, rest);
  return result;
}
