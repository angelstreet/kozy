import db from '../db.js';
import { decryptApiKey } from '../encryption.js';
import { loadCredentials } from '../messaging/access.js';
import { readNights } from '../routes/calendar.js';
import { nightsOf, priceNights, railsFromPrices, shapeOf, type Rails, type Reason } from './engine.js';
import { findListing, listingPrices, listings, marketPrices, type MarketNight, type PriceLabsNight } from './pricelabs.js';

// Shadow mode: Kozy's price for each of the next 365 nights, next to the price shown in Smoobu, PriceLabs'
// price and the market. Computed once a day per property and kept. Nothing is ever sent to Smoobu from here.

export const HORIZON_NIGHTS = 365;
const DAY = 86_400_000;
const HISTORY_YEARS = 3;

export type ShadowErrorCode = 'no_smoobu_key' | 'smoobu_refused' | 'smoobu_unreachable' | 'no_prices';
export class ShadowError extends Error {
  constructor(public code: ShadowErrorCode, public status: 409 | 502) { super(code); }
}

/** connected = prices read; missing = no key saved; not_listed = the key does not know this property; error = no answer. */
export type PriceLabsState = 'connected' | 'missing' | 'not_listed' | 'error';
export type RailsSource = 'saved' | 'pricelabs' | 'smoobu';

export interface ShadowNight {
  date: string; available: boolean;
  now: number | null; now_min_stay: number | null;
  kozy: number; kozy_raw: number; reasons: Reason[];
  pricelabs: number | null; pricelabs_raw: number | null; pricelabs_min_stay: number | null; demand: string | null;
  market_p25: number | null; market_p50: number | null; market_p75: number | null; market_p90: number | null;
}
export interface Shadow {
  snapshot_date: string; rails: Rails; rails_source: RailsSource; pricelabs: PriceLabsState; history_nights: number;
  nights: ShadowNight[];
}

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

export async function loadPriceLabsKey(userId: string): Promise<string | null> {
  const row = (await db.execute({ sql: 'SELECT pricelabs_api_key_encrypted FROM user WHERE id = ?', args: [userId] })).rows[0] as any;
  return row?.pricelabs_api_key_encrypted ? decryptApiKey(row.pricelabs_api_key_encrypted) : null;
}

export async function savedRails(propertyId: number): Promise<Rails | null> {
  const row = (await db.execute({ sql: 'SELECT base_price, min_price, max_price FROM pricing_settings WHERE property_id = ?', args: [propertyId] })).rows[0] as any;
  return row ? { base: Number(row.base_price), min: Number(row.min_price), max: Number(row.max_price) } : null;
}

const whole = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : null);

/** Reads Smoobu, the booking history and PriceLabs, computes Kozy's prices and stores the day's snapshot. */
export async function buildShadow(userId: string, property: { id: number; smoobu_apartment_id: number }, today: string): Promise<Shadow> {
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

  const past = (await db.execute({
    sql: `SELECT checkin_date, checkout_date, price FROM booking
          WHERE property_id = ? AND price > 0 AND (status IS NULL OR status != 'cancelled')
            AND checkin_date >= ? AND checkin_date < ?`,
    args: [propertyId, addDays(today, -365 * HISTORY_YEARS), today],
  })).rows as any[];
  const shape = shapeOf(nightsOf(past.map((b) => ({ checkin: String(b.checkin_date), checkout: String(b.checkout_date), price: Number(b.price) }))));

  let state: PriceLabsState = 'missing';
  let theirs = new Map<string, PriceLabsNight>();
  let market = new Map<string, MarketNight>();
  let theirRails: Rails | null = null;
  const key = await loadPriceLabsKey(userId);
  if (key) {
    try {
      const listing = findListing(await listings(key), apartment);
      if (!listing) state = 'not_listed';
      else {
        // The market is a bonus: without it the comparison with PriceLabs still stands.
        [theirs, market] = await Promise.all([
          listingPrices(key, apartment, today, addDays(until, -1)),
          marketPrices(key, apartment, listing.no_of_bedrooms).catch((e) => { console.error('PriceLabs market call failed:', e); return new Map<string, MarketNight>(); }),
        ]);
        state = 'connected';
        const [base, min, max] = [whole(listing.base), whole(listing.min), whole(listing.max)];
        if (base && min && max && min <= base && base <= max) theirRails = { base, min, max };
      }
    } catch (e) {
      console.error('PriceLabs call failed:', e);
      state = 'error';
    }
  }

  const saved = await savedRails(propertyId);
  const fromSmoobu = railsFromPrices(calendar.map((n) => n.price ?? 0));
  const rails = saved ?? theirRails ?? fromSmoobu;
  if (!rails) throw new ShadowError('no_prices', 409);
  const railsSource: RailsSource = saved ? 'saved' : theirRails ? 'pricelabs' : 'smoobu';

  const priced = priceNights({ today, calendar, shape, rails });
  const nights: ShadowNight[] = calendar.map((n, i) => {
    const pl = theirs.get(n.date);
    const mk = market.get(n.date);
    return {
      date: n.date, available: n.available, now: n.price, now_min_stay: n.min_stay,
      kozy: priced[i].price, kozy_raw: priced[i].raw, reasons: priced[i].reasons,
      pricelabs: pl?.price ?? null, pricelabs_raw: pl?.raw ?? null, pricelabs_min_stay: pl?.min_stay ?? null, demand: pl?.demand ?? null,
      market_p25: mk?.p25 ?? null, market_p50: mk?.p50 ?? null, market_p75: mk?.p75 ?? null, market_p90: mk?.p90 ?? null,
    };
  });

  const shadow: Shadow = { snapshot_date: today, rails, rails_source: railsSource, pricelabs: state, history_nights: shape.nights, nights };
  await store(propertyId, shadow);
  return shadow;
}

const COLUMNS = ['property_id', 'snapshot_date', 'stay_date', 'available', 'smoobu_price', 'smoobu_min_stay', 'kozy_price', 'kozy_raw',
  'kozy_reasons', 'pricelabs_price', 'pricelabs_raw', 'pricelabs_min_stay', 'pricelabs_demand', 'market_p25', 'market_p50', 'market_p75', 'market_p90'];
const CHUNK = 100;

async function store(propertyId: number, s: Shadow) {
  const statements: { sql: string; args: any[] }[] = [
    { sql: 'DELETE FROM pricing_snapshot WHERE property_id = ? AND snapshot_date = ?', args: [propertyId, s.snapshot_date] },
  ];
  for (let i = 0; i < s.nights.length; i += CHUNK) {
    const rows = s.nights.slice(i, i + CHUNK);
    statements.push({
      sql: `INSERT INTO pricing_snapshot (${COLUMNS.join(', ')}) VALUES ${rows.map(() => `(${COLUMNS.map(() => '?').join(', ')})`).join(', ')}`,
      args: rows.flatMap((n) => [propertyId, s.snapshot_date, n.date, n.available ? 1 : 0, n.now, n.now_min_stay, n.kozy, n.kozy_raw,
        n.reasons.join(','), n.pricelabs, n.pricelabs_raw, n.pricelabs_min_stay, n.demand, n.market_p25, n.market_p50, n.market_p75, n.market_p90]),
    });
  }
  statements.push({
    sql: `INSERT OR REPLACE INTO pricing_run (property_id, snapshot_date, rails_source, base_price, min_price, max_price, pricelabs, history_nights)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [propertyId, s.snapshot_date, s.rails_source, s.rails.base, s.rails.min, s.rails.max, s.pricelabs, s.history_nights],
  });
  await db.batch(statements, 'write');
}

const numberOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** The snapshot already stored for that day, if any. */
export async function loadShadow(propertyId: number, day: string): Promise<Shadow | null> {
  const run = (await db.execute({ sql: 'SELECT * FROM pricing_run WHERE property_id = ? AND snapshot_date = ?', args: [propertyId, day] })).rows[0] as any;
  if (!run) return null;
  const rows = (await db.execute({
    sql: 'SELECT * FROM pricing_snapshot WHERE property_id = ? AND snapshot_date = ? ORDER BY stay_date', args: [propertyId, day],
  })).rows as any[];
  return {
    snapshot_date: day,
    rails: { base: Number(run.base_price), min: Number(run.min_price), max: Number(run.max_price) },
    rails_source: run.rails_source, pricelabs: run.pricelabs, history_nights: Number(run.history_nights),
    nights: rows.map((r) => ({
      date: String(r.stay_date), available: Number(r.available) > 0,
      now: numberOrNull(r.smoobu_price), now_min_stay: numberOrNull(r.smoobu_min_stay),
      kozy: Number(r.kozy_price), kozy_raw: Number(r.kozy_raw), reasons: String(r.kozy_reasons || '').split(',').filter(Boolean) as Reason[],
      pricelabs: numberOrNull(r.pricelabs_price), pricelabs_raw: numberOrNull(r.pricelabs_raw),
      pricelabs_min_stay: numberOrNull(r.pricelabs_min_stay), demand: r.pricelabs_demand ?? null,
      market_p25: numberOrNull(r.market_p25), market_p50: numberOrNull(r.market_p50),
      market_p75: numberOrNull(r.market_p75), market_p90: numberOrNull(r.market_p90),
    })),
  };
}

/** Forget the day's snapshot so that the next read computes it again (after a change of key or of guard rails). */
export async function forgetShadow(propertyIds: number[], day: string) {
  for (const id of propertyIds) {
    await db.batch([
      { sql: 'DELETE FROM pricing_snapshot WHERE property_id = ? AND snapshot_date = ?', args: [id, day] },
      { sql: 'DELETE FROM pricing_run WHERE property_id = ? AND snapshot_date = ?', args: [id, day] },
    ], 'write');
  }
}
