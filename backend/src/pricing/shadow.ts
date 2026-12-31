import db from '../db.js';
import { decryptApiKey } from '../encryption.js';
import { loadCredentials } from '../messaging/access.js';
import { readNights } from '../routes/calendar.js';
import { BOOKING_HISTORY_MS, fetchBookingHistory, type BookingHistory } from '../smoobu-sync.js';
import { ENGINE, YEAR_END_DAYS, learn, priceNights, railsFromLastYear, railsFromPrices, type CalendarNight, type CancelledStay, type Rails, type Reason, type Season, type Stay } from './engine.js';
import type { DateRule } from './dates.js';
import { readRules, type Rules } from './rules.js';
import { readStays, type Stays } from './stays.js';
import { versionOf } from './settings.js';
import { findListing, listingPrices, listings, marketPrices, PriceLabsError, type MarketNight, type PriceLabsNight } from './pricelabs.js';

// Shadow mode: Kozy's price for each of the next 365 nights, next to the price shown in Smoobu, PriceLabs'
// price and the market. Computed once a day per property and kept. Nothing is ever sent to Smoobu from here: sender.ts does that.

export const HORIZON_NIGHTS = 365;
const DAY = 86_400_000;

export type ShadowErrorCode = 'no_smoobu_key' | 'smoobu_refused' | 'smoobu_unreachable' | 'no_prices';
export class ShadowError extends Error {
  constructor(public code: ShadowErrorCode, public status: 409 | 502) { super(code); }
}

/**
 * connected = prices and market read; partial = prices read, market missing; stale = PriceLabs did not answer, the
 * figures are the ones read earlier the same day; missing = no key saved; not_listed = the key has no prices for this
 * property; refused = PriceLabs refuses the key; error = no answer and nothing read earlier.
 * The daily run tries again while the state is partial, stale or error.
 */
export type PriceLabsState = 'connected' | 'partial' | 'stale' | 'missing' | 'not_listed' | 'refused' | 'error';
export const RETRY_STATES: PriceLabsState[] = ['partial', 'stale', 'error'];
export type RailsSource = 'saved' | 'last_year' | 'pricelabs' | 'smoobu';

export interface ShadowNight {
  date: string; available: boolean;
  now: number | null; now_min_stay: number | null;
  kozy: number; kozy_raw: number; reasons: Reason[];
  /** Last year's price Kozy starts from, and what a guest paid that very night last year. The first is
   *  null when too little was sold around that night; both on snapshots older than 2026-12-30. */
  base: number | null; last_year: number | null;
  pricelabs: number | null; pricelabs_raw: number | null; pricelabs_min_stay: number | null; demand: string | null;
  market_p25: number | null; market_p50: number | null; market_p75: number | null; market_p90: number | null;
}
export interface Shadow {
  snapshot_date: string; rails: Rails; rails_source: RailsSource; pricelabs: PriceLabsState; history_nights: number;
  /** False when Smoobu did not give the booking days, now or earlier the same day: priced without the pace, and tried again by the daily run. */
  booking_days: boolean;
  cleaning_fee: number;
  /** The owner's minimum stay (null = not set, Smoobu's is left alone) and the parts of the year with their own limits. */
  min_stay: number | null;
  seasons: Season[];
  /** Which settings these prices were worked out with; null on a day stored before this was noted. */
  settings_version: string | null;
  nights: ShadowNight[];
}

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

export async function loadPriceLabsKey(userId: string): Promise<string | null> {
  const row = (await db.execute({ sql: 'SELECT pricelabs_api_key_encrypted FROM user WHERE id = ?', args: [userId] })).rows[0] as any;
  return row?.pricelabs_api_key_encrypted ? decryptApiKey(row.pricelabs_api_key_encrypted) : null;
}

export interface SavedSettings { rails: Rails | null; cleaningFee: number; minStay: number | null; seasons: Season[]; rules: Rules; dates: DateRule[]; stays: Stays }

/** What the owner saved: a price range (null when none, stored as 0), the cleaning fee included in each stay's total, minimum stay, seasons and rules. */
const SETTINGS = 'base_price, min_price, max_price, cleaning_fee, min_stay, seasons, rules, dates, stays';
export async function savedSettings(propertyId: number): Promise<SavedSettings> {
  return settingsOf((await db.execute({ sql: `SELECT ${SETTINGS} FROM pricing_settings WHERE property_id = ?`, args: [propertyId] })).rows[0]);
}

/** The settings about to be changed, with their revision and the latest change in the log, all of the same instant. */
export async function settingsToChange(propertyId: number): Promise<{ saved: SavedSettings; revision: number; lastChange: number | null }> {
  const row = (await db.execute({
    sql: `SELECT ${SETTINGS}, revision, (SELECT MAX(id) FROM pricing_change WHERE property_id = h.id) AS last_change
          FROM (SELECT ? AS id) h LEFT JOIN pricing_settings s ON s.property_id = h.id`, args: [propertyId],
  })).rows[0] as any;
  return { saved: settingsOf(row), revision: Number(row.revision ?? 0), lastChange: row.last_change === null ? null : Number(row.last_change) };
}

/**
 * The switch, the settings saved and those the owner approved, all read at the same instant: read one after the other, a
 * change saved in between would pass for approved. `approved` is null unless the home is live and its settings changed since.
 * `recalculated`: Kozy calculates in another way since the approval (ENGINE), so `approved` is given even with the same settings.
 * Dates gone by change nothing: saving the others drops them, and that alone is nothing to approve.
 */
export async function sendingState(propertyId: number, today: string): Promise<{ mode: 'off' | 'dry_run' | 'live'; settings: SavedSettings; approved: SavedSettings | null; recalculated: boolean }> {
  const row = (await db.execute({
    sql: `SELECT p.mode, p.approved, ${SETTINGS} FROM (SELECT ? AS id) h
          LEFT JOIN pricing_push p ON p.property_id = h.id LEFT JOIN pricing_settings s ON s.property_id = h.id`, args: [propertyId],
  })).rows[0] as any;
  const mode = row.mode ?? 'off';
  const settings = settingsOf(row);
  const approved = mode === 'live' ? (row.approved ? parseSettings(String(row.approved)) : settings) : null;
  // Approvals from before engines had a number carry none.
  const recalculated = mode === 'live' && (row.approved ? JSON.parse(String(row.approved)).engine : undefined) !== ENGINE;
  const ahead = (s: SavedSettings) => versionOf({ ...s, dates: s.dates.filter((d) => d.to >= today) });
  return { mode, settings, approved: approved && (recalculated || ahead(approved) !== ahead(settings)) ? approved : null, recalculated };
}

/** Settings as stored whole (approved, or in the log of changes). A part added to Kozy since then takes its usual value, as it does in the settings saved. */
export function parseSettings(stored: string): SavedSettings {
  const { rails, cleaningFee, minStay, seasons, rules, dates, stays } = JSON.parse(stored) as SavedSettings;
  return { rails, cleaningFee, minStay, seasons, rules: readRules(JSON.stringify(rules)), dates: dates ?? [], stays: readStays(JSON.stringify(stays)) };
}

function settingsOf(row: any): SavedSettings {
  return {
    rails: row && Number(row.base_price) > 0 ? { base: Number(row.base_price), min: Number(row.min_price), max: Number(row.max_price) } : null,
    cleaningFee: Number(row?.cleaning_fee ?? 0),
    minStay: row?.min_stay ? Number(row.min_stay) : null,
    seasons: row?.seasons ? JSON.parse(String(row.seasons)) : [],
    rules: readRules(row?.rules),
    dates: row?.dates ? JSON.parse(String(row.dates)) : [],
    stays: readStays(row?.stays),
  };
}

const whole = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : null);

interface PriceLabsRead { state: PriceLabsState; theirs: Map<string, PriceLabsNight>; market: Map<string, MarketNight>; rails: Rails | null }

/** PriceLabs' prices, the market and its range. Never throws: trouble is told by the state. */
async function readPriceLabs(userId: string, apartment: number, today: string, until: string): Promise<PriceLabsRead> {
  const read: PriceLabsRead = { state: 'missing', theirs: new Map(), market: new Map(), rails: null };
  try {
    const key = await loadPriceLabsKey(userId);
    if (!key) return read;
    const listing = findListing(await listings(key), apartment);
    if (!listing) return { ...read, state: 'not_listed' };
    // The market is a bonus: without it the comparison with PriceLabs still stands.
    let marketRead = true;
    const [theirs, market] = await Promise.all([
      listingPrices(key, apartment, today, addDays(until, -1)),
      marketPrices(key, apartment, listing.no_of_bedrooms).catch((e) => {
        console.error('PriceLabs market call failed:', e);
        marketRead = false;
        return new Map<string, MarketNight>();
      }),
    ]);
    const [base, min, max] = [whole(listing.base), whole(listing.min), whole(listing.max)];
    const rails = base && min && max && min <= base && base <= max ? { base, min, max } : null;
    return { state: !theirs.size ? 'not_listed' : marketRead ? 'connected' : 'partial', theirs, market, rails };
  } catch (e) {
    console.error('PriceLabs call failed:', e);
    return { ...read, state: e instanceof PriceLabsError && (e.status === 401 || e.status === 403) ? 'refused' : 'error' };
  }
}

/**
 * The stays the prices are learnt from: the booking table and what Smoobu said. Future ones are read too: how far they are
 * ahead of last year's at the same distance is the pace.
 */
async function staysOf(propertyId: number, today: string, history: BookingHistory | null): Promise<{ stays: Stay[]; cancelled?: CancelledStay[]; closed: Set<string> }> {
  const from = addDays(today, -YEAR_END_DAYS), until = addDays(today, HORIZON_NIGHTS);
  const rows = (await db.execute({
    sql: `SELECT reference_id, checkin_date, checkout_date, price FROM booking
          WHERE property_id = ? AND (status IS NULL OR status != 'cancelled') AND checkout_date > ? AND checkin_date < ?
          ORDER BY checkin_date, checkout_date, id`,
    args: [propertyId, from, until],
  })).rows as any[];
  // Our table can miss a cancellation: what Smoobu calls cancelled is no stay, whatever the table says.
  const calledOff = new Set(history?.calledOff);
  // Smoobu's own line stands for its reference: the table can hold older dates or prices, and never says what is a block.
  const liveRefs = new Set((history?.stays ?? []).map((s) => s.reference));
  const ours = rows.filter((b) => !calledOff.has(String(b.reference_id)) && !liveRefs.has(String(b.reference_id)));
  // Only what Smoobu says the owner closed, and no other line holds: a night nobody can explain is taken for a guest's.
  const nightsOf = (lines: Array<{ checkin: string; checkout: string }>) => lines.flatMap((s) => {
    const nights: string[] = [];
    for (let d = s.checkin; d < s.checkout; d = addDays(d, 1)) nights.push(d);
    return nights;
  });
  const lines = history?.stays ?? [];
  const guests = new Set(nightsOf([...lines.filter((s) => !s.closed),
    ...ours.map((b) => ({ checkin: String(b.checkin_date).slice(0, 10), checkout: String(b.checkout_date).slice(0, 10) }))]));
  return {
    closed: new Set(nightsOf(lines.filter((s) => s.closed)).filter((d) => !guests.has(d))),
    cancelled: history?.cancelled,
    stays: [
      ...ours.map((b) => ({
        checkin: String(b.checkin_date).slice(0, 10), checkout: String(b.checkout_date).slice(0, 10),
        price: b.price === null ? null : Number(b.price), bookedOn: history?.days.get(String(b.reference_id)) ?? null,
      })),
      // Over the same period as the table. A line without a price holds its nights like a block.
      ...(history?.stays ?? []).filter((s) => s.checkout > from && s.checkin < until)
        .map((s) => ({ checkin: s.checkin, checkout: s.checkout, price: s.blocked ? null : s.price, bookedOn: s.bookedOn })),
    ],
  };
}

/**
 * The price Smoobu showed for each night before Kozy first changed it: Kozy does not go under it. Where Smoobu shows something
 * else than Kozy last sent, someone set it since then: that one counts.
 */
export async function shownBefore(propertyId: number, nights: Array<{ date: string; price: number | null }>): Promise<Map<string, number>> {
  const rows = (await db.execute({
    sql: `SELECT stay_date, old_price, new_price FROM pricing_send_log
          WHERE property_id = ? AND apartment = (SELECT smoobu_apartment_id FROM property WHERE id = ?) AND result IN ('sent', 'unconfirmed') AND stay_date >= ?
          ORDER BY id`,
    args: [propertyId, propertyId, nights[0]?.date ?? ''],
  })).rows as any[];
  // Per night: the price before Kozy, and every price Kozy may have left there since. A send that never arrived, or a morning's
  // price already replaced by a later send, is still one of them. Any other price was set by someone in between.
  const nightsSent = new Map<string, { before: number | null; ours: Set<number | null> }>();
  for (const r of rows) {
    const date = String(r.stay_date), old = numberOrNull(r.old_price);
    let sent = nightsSent.get(date);
    if (!sent?.ours.has(old)) nightsSent.set(date, sent = { before: old, ours: new Set([old]) });
    sent!.ours.add(Number(r.new_price));
  }
  return new Map(nights.flatMap(({ date, price }): Array<[string, number]> => {
    const sent = nightsSent.get(date), shown = sent?.ours.has(price) ? sent.before : price;
    return shown ? [[date, shown]] : [];
  }));
}

/** What the day's prices were worked out from, as kept: enough to price again with other settings, without a call to Smoobu. */
export async function storedInputs(propertyId: number, shadow: Shadow) {
  const calendar: CalendarNight[] = shadow.nights.map((n) => ({ date: n.date, available: n.available }));
  const stays = await staysOf(propertyId, shadow.snapshot_date, await historyEarlierToday(propertyId, shadow.snapshot_date));
  // Kozy's own range when last year gives none, as buildShadow picks it.
  const kept = ['connected', 'partial', 'stale', 'error'].includes(shadow.pricelabs)
    ? (await db.execute({ sql: 'SELECT base_price, min_price, max_price FROM pricelabs_rails WHERE property_id = ?', args: [propertyId] })).rows[0] as any : null;
  const starting = kept ? { base: Number(kept.base_price), min: Number(kept.min_price), max: Number(kept.max_price) } : railsFromPrices(shadow.nights.map((n) => n.now ?? 0));
  const shown = await shownBefore(propertyId, shadow.nights.map((n) => ({ date: n.date, price: n.now })));
  return { today: shadow.snapshot_date, calendar, stays, starting, shown };
}

/**
 * Reads Smoobu, the booking history and PriceLabs, computes Kozy's prices and stores the day's snapshot.
 * Time: the rates (20 s at most), then the booking days (15 s) and PriceLabs (24 s) side by side, under a minute in all.
 */
export async function buildShadow(userId: string, property: { id: number; smoobu_apartment_id: number }, today: string,
  historyMs = BOOKING_HISTORY_MS): Promise<Shadow> {
  const propertyId = Number(property.id);
  const apartment = Number(property.smoobu_apartment_id);
  const creds = await loadCredentials(userId);
  if (!creds) throw new ShadowError('no_smoobu_key', 409);

  const until = addDays(today, HORIZON_NIGHTS);
  let calendar;
  try {
    calendar = await readNights(creds, apartment, today, until);
  } catch (e) {
    console.error('Smoobu rates call failed:', e);
    throw new ShadowError('smoobu_unreachable', 502);
  }
  if (calendar instanceof Response) throw new ShadowError('smoobu_refused', 502);
  if (!calendar.length) throw new ShadowError('no_prices', 409);

  const from = addDays(today, -YEAR_END_DAYS);
  // The booking table does not keep the day a stay was booked, and can miss stays, future ones above all: both are read
  // from Smoobu here. When that fails, what was read earlier the same day is used again: it is the reservations that are
  // kept, not the prices, so that a new range or fee still counts. With neither, the prices still come out from the
  // table, only without the pace and this home's own distance effect.
  const [read, priceLabs, settings] = await Promise.all([
    fetchBookingHistory(creds, apartment, addDays(from, -30), until, historyMs).catch((e): BookingHistory | null => {
      console.error('Smoobu booking days call failed:', e);
      return null;
    }),
    readPriceLabs(userId, apartment, today, until),
    savedSettings(propertyId),
  ]);
  const history = read ?? await historyEarlierToday(propertyId, today);
  const { rails: saved, cleaningFee, minStay, seasons, rules, dates } = settings;
  const model = learn({ today, cleaningFee, ...await staysOf(propertyId, today, history) });

  let { state, theirs, market, rails: theirRails } = priceLabs;
  // What was read from PriceLabs earlier the same day is never lost to a later failure: it is carried over.
  if (state === 'error' || state === 'partial') {
    const earlier = await earlierToday(propertyId, today);
    if (state === 'error') {
      // PriceLabs' range as last read, whatever the day: a silent PriceLabs must not move Kozy's prices.
      theirRails = earlier.rails;
      if (earlier.theirs.size) { theirs = earlier.theirs; state = 'stale'; }
    }
    if (!market.size) market = earlier.market;
  }

  const fromSmoobu = railsFromPrices(calendar.map((n) => n.price ?? 0));
  const fromLastYear = railsFromLastYear(calendar, model);
  const rails = saved ?? fromLastYear ?? theirRails ?? fromSmoobu;
  if (!rails) throw new ShadowError('no_prices', 409);
  const railsSource: RailsSource = saved ? 'saved' : fromLastYear ? 'last_year' : theirRails ? 'pricelabs' : 'smoobu';

  const priced = priceNights({ today, calendar, model, rails, seasons, rules, dates, shown: await shownBefore(propertyId, calendar) });
  const nights: ShadowNight[] = calendar.map((n, i) => {
    const pl = theirs.get(n.date);
    const mk = market.get(n.date);
    return {
      date: n.date, available: n.available, now: n.price, now_min_stay: n.min_stay,
      kozy: priced[i].price, kozy_raw: priced[i].raw, reasons: priced[i].reasons, base: priced[i].from_last_year ? priced[i].base : null, last_year: priced[i].last_year,
      pricelabs: pl?.price ?? null, pricelabs_raw: pl?.raw ?? null, pricelabs_min_stay: pl?.min_stay ?? null, demand: pl?.demand ?? null,
      market_p25: mk?.p25 ?? null, market_p50: mk?.p50 ?? null, market_p75: mk?.p75 ?? null, market_p90: mk?.p90 ?? null,
    };
  });

  const shadow: Shadow = { snapshot_date: today, rails, rails_source: railsSource, pricelabs: state, history_nights: model.nights,
    booking_days: history !== null, cleaning_fee: cleaningFee, min_stay: minStay, seasons, settings_version: versionOf(settings), nights };
  await store(propertyId, shadow, theirRails, read);
  return shadow;
}

const COLUMNS = ['property_id', 'snapshot_date', 'stay_date', 'available', 'smoobu_price', 'smoobu_min_stay', 'kozy_price', 'kozy_raw',
  'kozy_reasons', 'pricelabs_price', 'pricelabs_raw', 'pricelabs_min_stay', 'pricelabs_demand', 'market_p25', 'market_p50', 'market_p75', 'market_p90',
  'base_price', 'last_year_price'];
const CHUNK = 100;

async function store(propertyId: number, s: Shadow, theirRails: Rails | null, history: BookingHistory | null) {
  const statements: { sql: string; args: any[] }[] = [
    { sql: 'DELETE FROM pricing_snapshot WHERE property_id = ? AND snapshot_date = ?', args: [propertyId, s.snapshot_date] },
  ];
  for (let i = 0; i < s.nights.length; i += CHUNK) {
    const rows = s.nights.slice(i, i + CHUNK);
    statements.push({
      sql: `INSERT INTO pricing_snapshot (${COLUMNS.join(', ')}) VALUES ${rows.map(() => `(${COLUMNS.map(() => '?').join(', ')})`).join(', ')}`,
      args: rows.flatMap((n) => [propertyId, s.snapshot_date, n.date, n.available ? 1 : 0, n.now, n.now_min_stay, n.kozy, n.kozy_raw,
        n.reasons.join(','), n.pricelabs, n.pricelabs_raw, n.pricelabs_min_stay, n.demand, n.market_p25, n.market_p50, n.market_p75, n.market_p90, n.base, n.last_year]),
    });
  }
  if (theirRails) {
    statements.push({
      sql: 'INSERT OR REPLACE INTO pricelabs_rails (property_id, base_price, min_price, max_price) VALUES (?, ?, ?, ?)',
      args: [propertyId, theirRails.base, theirRails.min, theirRails.max],
    });
  }
  if (history) {
    statements.push({
      sql: 'INSERT OR REPLACE INTO pricing_booking_history (property_id, read_on, history) VALUES (?, ?, ?)',
      args: [propertyId, s.snapshot_date, JSON.stringify({ ...history, days: [...history.days] })],
    });
  }
  statements.push({
    sql: `INSERT OR REPLACE INTO pricing_run (property_id, snapshot_date, rails_source, base_price, min_price, max_price, pricelabs, history_nights, booking_days, settings_version)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [propertyId, s.snapshot_date, s.rails_source, s.rails.base, s.rails.min, s.rails.max, s.pricelabs, s.history_nights, s.booking_days ? 1 : 0, s.settings_version],
  });
  await db.batch(statements, 'write');
}

async function historyEarlierToday(propertyId: number, day: string): Promise<BookingHistory | null> {
  const row = (await db.execute({ sql: 'SELECT history FROM pricing_booking_history WHERE property_id = ? AND read_on = ?', args: [propertyId, day] })).rows[0] as any;
  if (!row) return null;
  const kept = JSON.parse(String(row.history));
  // A row kept by an older version has no stays: nothing to add to the table.
  return { ...kept, stays: kept.stays ?? [], days: new Map(kept.days) };
}

const numberOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** The PriceLabs and market figures already stored for that day, and PriceLabs' lowest / usual / highest if they were used. */
async function earlierToday(propertyId: number, day: string) {
  const rows = (await db.execute({
    sql: `SELECT stay_date, pricelabs_price, pricelabs_raw, pricelabs_min_stay, pricelabs_demand, market_p25, market_p50, market_p75, market_p90
          FROM pricing_snapshot WHERE property_id = ? AND snapshot_date = ?`,
    args: [propertyId, day],
  })).rows as any[];
  const theirs = new Map<string, PriceLabsNight>();
  const market = new Map<string, MarketNight>();
  for (const r of rows) {
    if (r.pricelabs_price !== null || r.pricelabs_raw !== null) {
      theirs.set(String(r.stay_date), { price: numberOrNull(r.pricelabs_price), raw: numberOrNull(r.pricelabs_raw),
        min_stay: numberOrNull(r.pricelabs_min_stay), demand: r.pricelabs_demand ?? null });
    }
    if (r.market_p50 !== null) {
      market.set(String(r.stay_date), { p25: numberOrNull(r.market_p25), p50: numberOrNull(r.market_p50),
        p75: numberOrNull(r.market_p75), p90: numberOrNull(r.market_p90) });
    }
  }
  const kept = (await db.execute({ sql: 'SELECT * FROM pricelabs_rails WHERE property_id = ?', args: [propertyId] })).rows[0] as any;
  const rails: Rails | null = kept ? { base: Number(kept.base_price), min: Number(kept.min_price), max: Number(kept.max_price) } : null;
  return { theirs, market, rails };
}

/** The snapshot already stored for that day, if any. */
export async function loadShadow(propertyId: number, day: string): Promise<Shadow | null> {
  // In one step: a day being replaced must not give its version with the nights of another.
  const [runs, stored] = await db.batch([
    { sql: 'SELECT * FROM pricing_run WHERE property_id = ? AND snapshot_date = ?', args: [propertyId, day] },
    { sql: 'SELECT * FROM pricing_snapshot WHERE property_id = ? AND snapshot_date = ? ORDER BY stay_date', args: [propertyId, day] },
  ], 'read');
  const run = runs.rows[0] as any, rows = stored.rows as any[];
  if (!run) return null;
  const settings = await savedSettings(propertyId);
  return {
    snapshot_date: day,
    rails: { base: Number(run.base_price), min: Number(run.min_price), max: Number(run.max_price) },
    rails_source: run.rails_source, pricelabs: run.pricelabs, history_nights: Number(run.history_nights),
    booking_days: Number(run.booking_days) > 0, cleaning_fee: settings.cleaningFee,
    min_stay: settings.minStay, seasons: settings.seasons, settings_version: run.settings_version ?? null,
    nights: rows.map((r) => ({
      date: String(r.stay_date), available: Number(r.available) > 0,
      now: numberOrNull(r.smoobu_price), now_min_stay: numberOrNull(r.smoobu_min_stay),
      kozy: Number(r.kozy_price), kozy_raw: Number(r.kozy_raw), reasons: String(r.kozy_reasons || '').split(',').filter(Boolean) as Reason[],
      base: numberOrNull(r.base_price), last_year: numberOrNull(r.last_year_price),
      pricelabs: numberOrNull(r.pricelabs_price), pricelabs_raw: numberOrNull(r.pricelabs_raw),
      pricelabs_min_stay: numberOrNull(r.pricelabs_min_stay), demand: r.pricelabs_demand ?? null,
      market_p25: numberOrNull(r.market_p25), market_p50: numberOrNull(r.market_p50),
      market_p75: numberOrNull(r.market_p75), market_p90: numberOrNull(r.market_p90),
    })),
  };
}

/**
 * The next read computes the day again. The stored nights stay until the new ones replace them in one step, so a
 * failure in between loses nothing; `everything` also drops them (key removed, apartment changed).
 */
export async function forgetShadow(propertyIds: number[], day: string, everything = false) {
  for (const id of propertyIds) {
    await db.batch([
      { sql: 'DELETE FROM pricing_run WHERE property_id = ? AND snapshot_date = ?', args: [id, day] },
      ...(everything ? [
        { sql: 'DELETE FROM pricing_snapshot WHERE property_id = ? AND snapshot_date = ?', args: [id, day] },
        { sql: 'DELETE FROM pricelabs_rails WHERE property_id = ?', args: [id] },
        { sql: 'DELETE FROM pricing_booking_history WHERE property_id = ?', args: [id] },
      ] : []),
    ], 'write');
  }
}

/** A property that goes away takes its prices with it. */
export async function dropPricing(propertyId: number) {
  await db.batch(['pricing_snapshot', 'pricing_run', 'pricing_settings', 'pricelabs_rails', 'pricing_booking_history', 'pricing_push', 'pricing_send_run', 'pricing_send_log', 'pricing_change'].map((t) => (
    { sql: `DELETE FROM ${t} WHERE property_id = ?`, args: [propertyId] })), 'write');
}
