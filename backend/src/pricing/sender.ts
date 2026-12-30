import crypto from 'crypto';
import db from '../db.js';
import { loadCredentials } from '../messaging/access.js';
import { refusal } from '../routes/bookings.js';
import { readNights, type Night } from '../routes/calendar.js';
import { smoobuFetch, type SmoobuCredentials } from '../smoobu-client.js';
import { limitsOf, seasonOf } from './engine.js';
import { findListing, listings } from './pricelabs.js';
import { buildShadow, HORIZON_NIGHTS, loadPriceLabsKey, loadShadow, savedSettings, ShadowError } from './shadow.js';

// Kozy's prices to Smoobu, which passes them on to every channel. Only free nights whose price or minimum stay changes.
// Per home: off, dry_run (the day's list is worked out and kept, nothing leaves) or live. A home becomes live only when
// its owner has approved the exact list on screen. After that the daily run sends by itself, except the nights it holds
// back for the owner: a jump of more than BIG_CHANGE, or a price someone changed since Kozy last sent one.

export type PushMode = 'off' | 'dry_run' | 'live';
export type Held = 'big_change' | 'changed_elsewhere';
/** Why nothing may be sent now. */
export type Blocker = 'no_range' | 'incomplete_prices' | 'pricelabs_pushing' | 'pricelabs_unknown';
export interface Change {
  date: string; old_price: number | null; new_price: number; old_min_stay: number | null; new_min_stay: number | null;
  reasons: string[]; held: Held | null;
}
/** `plan_id` stands for the exact list: approving it sends that list or nothing. */
export interface Plan { plan_id: string; free: number; blockers: Blocker[]; pricelabs_push: PriceLabsPush; changes: Change[] }
/** `right`: nights that already show Kozy's price. Noted once, so that a later change by hand is seen there too. */
type FullPlan = Plan & { right: Change[] };
/** none = no key saved, or PriceLabs does not know the home. */
export type PriceLabsPush = 'on' | 'off' | 'none' | 'unknown';
export interface Home { id: number; smoobu_apartment_id: number }
export interface SendResult { status: 'ok' | 'failed'; error: string | null; sent: number; held: number }

/** Beyond this share of the price shown, up or down, the owner looks first. */
export const BIG_CHANGE = 0.25;
const TIMEOUT_MS = 20_000;
const DAY = 86_400_000;

export async function pushMode(propertyId: number): Promise<PushMode> {
  const row = (await db.execute({ sql: 'SELECT mode FROM pricing_push WHERE property_id = ?', args: [propertyId] })).rows[0] as any;
  return row?.mode ?? 'off';
}

export const setMode = (propertyId: number, mode: PushMode) => db.execute({
  sql: `INSERT INTO pricing_push (property_id, mode) VALUES (?, ?)
        ON CONFLICT(property_id) DO UPDATE SET mode = excluded.mode, updated_at = datetime('now')`,
  args: [propertyId, mode],
});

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
  const [calendar, settings, push, logged] = await Promise.all([
    readCalendar(creds, apartment, today), savedSettings(id), priceLabsPush(userId, apartment),
    db.execute({
      sql: `SELECT id, stay_date, new_price, new_min_stay, result FROM pricing_send_log WHERE id IN (
              SELECT MAX(id) FROM pricing_send_log WHERE property_id = ? AND apartment = ? AND stay_date >= ?
                AND result IN ('sent', 'unconfirmed', 'right') GROUP BY stay_date)`,
      args: [id, apartment, today],
    }),
  ]);
  const last = new Map((logged.rows as any[]).map((r) => [String(r.stay_date), r]));
  const priced = new Map(shadow.nights.map((n) => [n.date, n]));
  const rails = settings.rails ?? shadow.rails;

  const arrived: number[] = [];
  const changes: Change[] = [];
  const right: Change[] = [];
  let free = 0;
  for (const n of calendar) {
    const kozy = priced.get(n.date);
    const before = last.get(n.date);
    const kept = before && shows(n, Number(before.new_price), before.new_min_stay === null ? null : Number(before.new_min_stay));
    if (kept && before.result === 'unconfirmed') arrived.push(Number(before.id));
    if (!n.available || !kozy) continue;
    free++;
    // The day's prices may be older than the limits, when Smoobu was silent as they were saved: the limits win.
    const { min, max } = limitsOf(n.date, rails, settings.seasons);
    const price = Math.min(max, Math.max(min, kozy.kozy));
    const minStay = seasonOf(n.date, settings.seasons)?.min_stay ?? settings.minStay;
    const change = { date: n.date, old_price: n.price, new_price: price, old_min_stay: n.min_stay, new_min_stay: minStay, reasons: kozy.reasons };
    if (shows(n, price, minStay)) {
      if (!before) right.push({ ...change, held: null });
      continue;
    }
    const held: Held | null = before && before.result !== 'unconfirmed' && !kept ? 'changed_elsewhere'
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
  const plan_id = crypto.createHash('sha256').update(JSON.stringify([id, apartment,
    changes.map((c) => [c.date, c.old_price, c.new_price, c.old_min_stay, c.new_min_stay])])).digest('hex').slice(0, 24);
  return { plan_id, free, blockers, pricelabs_push: push, changes, right };
}

type Outcome = 'sent' | 'unconfirmed' | 'refused' | 'held' | 'dry_run' | 'right';
type StartedBy = 'daily' | 'owner';

async function record(home: Home, day: string, mode: PushMode, startedBy: StartedBy, status: 'ok' | 'failed', error: string | null, detail: string | null,
  rows: Array<{ change: Change; result: Outcome }>): Promise<SendResult> {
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
  return { status, error, sent, held };
}

/** One call for all the nights, then Smoobu's calendar is read again: only what it shows counts as sent. */
async function post(creds: SmoobuCredentials, apartment: number, today: string, changes: Change[]) {
  const same = new Map<string, Change[]>();
  for (const c of changes) {
    const k = `${c.new_price}|${c.new_min_stay ?? ''}`;
    same.set(k, [...(same.get(k) ?? []), c]);
  }
  const all = (result: Outcome) => changes.map((change) => ({ change, result }));
  try {
    const answer = await smoobuFetch(creds, '/api/rates', {
      method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS),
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
  let shown = new Map<string, Night>();
  const arrived = (c: Change) => { const n = shown.get(c.date); return Boolean(n && shows(n, c.new_price, c.new_min_stay)); };
  for (const wait of [0, 3000]) {
    if (wait) await new Promise((done) => setTimeout(done, wait));
    try {
      shown = new Map((await readCalendar(creds, apartment, today)).map((n) => [n.date, n]));
    } catch { /* told by the result: unconfirmed */ }
    if (changes.every(arrived)) break;
  }
  const rows = changes.map((change) => ({ change, result: (arrived(change) ? 'sent' : 'unconfirmed') as Outcome }));
  return { error: rows.some((r) => r.result === 'unconfirmed') ? 'unconfirmed' : null, detail: null, rows };
}

const rightRows = (plan: FullPlan) => plan.right.map((change) => ({ change, result: 'right' as Outcome }));

/** The daily run of one home, in the mode its owner chose. Every attempt leaves a row, a failed one too. */
export async function dailyPush(userId: string, home: Home, today: string): Promise<SendResult & { mode: PushMode }> {
  const mode = await pushMode(Number(home.id));
  if (mode === 'off') return { mode, status: 'ok', error: null, sent: 0, held: 0 };
  const done = async (...args: [status: 'ok' | 'failed', error: string | null, detail: string | null, rows: Array<{ change: Change; result: Outcome }>]) =>
    ({ mode, ...await record(home, today, mode, 'daily', ...args) });
  let plan: FullPlan;
  try {
    plan = await makePlan(userId, home, today);
  } catch (e) {
    if (!(e instanceof ShadowError)) throw e;
    return done('failed', e.code, null, []);
  }
  if (mode === 'dry_run') return done('ok', null, null, plan.changes.map((change) => ({ change, result: 'dry_run' })));
  if (plan.blockers.length) return done('failed', plan.blockers[0], null, []);

  const held = [...plan.changes.filter((c) => c.held).map((change) => ({ change, result: 'held' as Outcome })), ...rightRows(plan)];
  const go = plan.changes.filter((c) => !c.held);
  if (!go.length) return done('ok', null, null, held);
  // The owner may have switched it off since the run began.
  if (await pushMode(Number(home.id)) !== 'live') return { mode: 'off', status: 'ok', error: null, sent: 0, held: 0 };
  const { error, detail, rows } = await post(await credentials(userId), Number(home.smoobu_apartment_id), today, go);
  return done(error ? 'failed' : 'ok', error, detail, [...rows, ...held]);
}

export type Approval = SendResult | { refused: 'plan_changed' | 'blocked' | 'nothing'; plan: FullPlan };

/**
 * The owner has read the list and says yes: exactly that list goes out, or `only` those of its nights, held ones included.
 * If anything moved since it was shown (a price, a booking), nothing is sent and the new list comes back.
 * The home is live from the first send that Smoobu accepted.
 */
export async function approvedPush(userId: string, home: Home, today: string, planId: string, only?: string[]): Promise<Approval> {
  const plan = await makePlan(userId, home, today);
  if (plan.plan_id !== planId) return { refused: 'plan_changed', plan };
  if (plan.blockers.length) return { refused: 'blocked', plan };
  const go = only ? plan.changes.filter((c) => only.includes(c.date)) : plan.changes;
  // A home whose prices are already right goes live without a send.
  if (!go.length && (only || plan.changes.length)) return { refused: 'nothing', plan };
  const { error, detail, rows } = go.length ? await post(await credentials(userId), Number(home.smoobu_apartment_id), today, go)
    : { error: null, detail: null, rows: [] };
  const accepted = !error || error === 'unconfirmed';
  if (accepted) await setMode(Number(home.id), 'live');
  const left = plan.changes.filter((c) => c.held && !go.includes(c)).map((change) => ({ change, result: 'held' as Outcome }));
  return record(home, today, 'live', 'owner', error ? 'failed' : 'ok', error, detail, [...rows, ...left, ...(accepted ? rightRows(plan) : [])]);
}
