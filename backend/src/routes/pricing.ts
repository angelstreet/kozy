import { Hono } from 'hono';
import crypto from 'crypto';
import db from '../db.js';
import { parisClock } from '../cleaning/engine.js';
import { encryptApiKey } from '../encryption.js';
import type { Season } from '../pricing/engine.js';
import { listings, PriceLabsError } from '../pricing/pricelabs.js';
import { buildShadow, forgetShadow, loadShadow, RETRY_STATES, ShadowError } from '../pricing/shadow.js';
import { ownedProperty } from './calendar.js';

// Kozy's own prices: read, compare, and the owner's limits. No route here writes to Smoobu or PriceLabs (see pricing-push.ts).
const app = new Hono<{ Variables: { userId: string } }>();

const today = () => parisClock(new Date()).date;

export async function linkedProperty(c: any): Promise<any | Response> {
  const property = await ownedProperty(c.get('userId'), c.req.param('id'));
  if (!property) return c.json({ error: 'not_found' }, 404);
  if (!property.smoobu_apartment_id) return c.json({ error: 'not_in_smoobu' }, 409);
  return property;
}

// The next 365 nights: price shown today, Kozy's price, PriceLabs' price, the market. Computed once a day.
app.get('/api/properties/:id/pricing', async (c) => {
  const property = await linkedProperty(c);
  if (property instanceof Response) return property;
  const day = today();
  try {
    const stored = c.req.query('refresh') === '1' ? null : await loadShadow(Number(property.id), day);
    return c.json(stored ?? await buildShadow(c.get('userId'), property, day));
  } catch (e) {
    if (e instanceof ShadowError) return c.json({ error: e.code }, e.status);
    throw e;
  }
});

const isPrice = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 10 && (v as number) <= 10_000;

const isFee = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1000;

const isStay = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 60;
// 2024 is a leap year: 29 February is a day a season can start or end on.
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{2}-\d{2}$/.test(v)
  && !Number.isNaN(Date.parse(`2024-${v}`)) && new Date(`2024-${v}`).toISOString().slice(5, 10) === v;
/** The seasons as they are stored, or null when one is wrong. */
function readSeasons(v: unknown): Season[] | null {
  if (!Array.isArray(v) || v.length > 12) return null;
  const out: Season[] = [];
  for (const s of v) {
    const { from, to, min_price = null, max_price = null, min_stay = null } = (s && typeof s === 'object' ? s : {}) as Record<string, any>;
    if (!isDay(from) || !isDay(to) || (min_price !== null && !isPrice(min_price)) || (max_price !== null && !isPrice(max_price))
      || (min_stay !== null && !isStay(min_stay)) || (min_price !== null && max_price !== null && min_price > max_price)) return null;
    out.push({ from, to, min_price, max_price, min_stay });
  }
  return out;
}

// The owner's price range (base, min and max together) and the cleaning fee included in each stay's total, the
// minimum stay (null = none) and the seasons, any of them: what is not sent stays as it was. Used by Kozy's own prices only.
app.put('/api/properties/:id/pricing/settings', async (c) => {
  const property = await linkedProperty(c);
  if (property instanceof Response) return property;
  const body = await c.req.json().catch(() => null);
  const { base, min, max, cleaning_fee: fee, min_stay: minStay, seasons: given } = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const withRange = (fee === undefined && minStay === undefined && given === undefined) || [base, min, max].some((v) => v !== undefined);
  const fields: string[] = [];
  if (withRange) {
    fields.push(...[!isPrice(base) && 'base', !isPrice(min) && 'min', !isPrice(max) && 'max'].filter(Boolean) as string[]);
    if (!fields.length && (min as number) > (base as number)) fields.push('min');
    if (!fields.length && (max as number) < (base as number)) fields.push('max');
  }
  if (fee !== undefined && !isFee(fee)) fields.push('cleaning_fee');
  if (minStay !== undefined && minStay !== null && !isStay(minStay)) fields.push('min_stay');
  const seasons = given === undefined ? undefined : readSeasons(given);
  if (seasons === null) fields.push('seasons');
  if (fields.length) return c.json({ error: 'invalid', fields }, 400);
  const id = Number(property.id);
  await db.batch([
    // A row without a range holds zeros: the starting values apply.
    { sql: 'INSERT OR IGNORE INTO pricing_settings (property_id, base_price, min_price, max_price) VALUES (?, 0, 0, 0)', args: [id] },
    ...(withRange ? [{ sql: "UPDATE pricing_settings SET base_price = ?, min_price = ?, max_price = ?, updated_at = datetime('now') WHERE property_id = ?",
      args: [base as number, min as number, max as number, id] }] : []),
    ...(fee !== undefined ? [{ sql: "UPDATE pricing_settings SET cleaning_fee = ?, updated_at = datetime('now') WHERE property_id = ?", args: [fee as number, id] }] : []),
    ...(minStay !== undefined ? [{ sql: "UPDATE pricing_settings SET min_stay = ?, updated_at = datetime('now') WHERE property_id = ?", args: [minStay as number | null, id] }] : []),
    ...(seasons ? [{ sql: "UPDATE pricing_settings SET seasons = ?, updated_at = datetime('now') WHERE property_id = ?", args: [JSON.stringify(seasons), id] }] : []),
  ], 'write');
  return c.json({ ok: true, recalculated: await recalculate(c.get('userId'), property) });
});

/** New prices at once, replacing the day's in one step. False when Smoobu is silent: the day's prices stay as they were. */
async function recalculate(userId: string, property: any): Promise<boolean> {
  try {
    await buildShadow(userId, property, today());
    return true;
  } catch (e) {
    if (!(e instanceof ShadowError)) throw e;
    return false;
  }
}

// The range goes back to the starting values (last year's prices, else PriceLabs' when connected, else the prices shown in Smoobu).
// The cleaning fee is a fact about the home, not part of the range: it stays.
app.delete('/api/properties/:id/pricing/settings', async (c) => {
  const property = await linkedProperty(c);
  if (property instanceof Response) return property;
  await db.execute({ sql: "UPDATE pricing_settings SET base_price = 0, min_price = 0, max_price = 0, updated_at = datetime('now') WHERE property_id = ?",
    args: [Number(property.id)] });
  return c.json({ ok: true, recalculated: await recalculate(c.get('userId'), property) });
});

async function forgetAll(userId: string, everything = false) {
  const rows = (await db.execute({ sql: 'SELECT id FROM property WHERE user_id = ?', args: [userId] })).rows as any[];
  await forgetShadow(rows.map((r) => Number(r.id)), today(), everything);
}

// The key itself never comes back: only whether one is saved.
app.get('/api/settings/pricelabs-key-exists', async (c) => {
  const row = (await db.execute({ sql: 'SELECT pricelabs_api_key_encrypted FROM user WHERE id = ?', args: [c.get('userId')] })).rows[0] as any;
  return c.json({ exists: Boolean(row?.pricelabs_api_key_encrypted) });
});

app.post('/api/settings/pricelabs-key', async (c) => {
  const body = await c.req.json().catch(() => null);
  const key = typeof body?.key === 'string' ? body.key.trim() : '';
  if (!key || key.length > 200) return c.json({ error: 'key_required' }, 400);
  try {
    await listings(key);
  } catch (e) {
    // Only a refusal says the key is wrong; a time-out or a PriceLabs outage does not.
    if (e instanceof PriceLabsError && (e.status === 401 || e.status === 403)) return c.json({ error: 'key_refused' }, 400);
    return c.json({ error: 'pricelabs_unreachable' }, 502);
  }
  const encrypted = encryptApiKey(key);
  await db.execute({
    sql: `INSERT INTO user (id, pricelabs_api_key_encrypted, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET pricelabs_api_key_encrypted = excluded.pricelabs_api_key_encrypted, updated_at = excluded.updated_at`,
    args: [c.get('userId'), encrypted, new Date().toISOString()],
  });
  await forgetAll(c.get('userId'));
  return c.json({ ok: true });
});

app.delete('/api/settings/pricelabs-key', async (c) => {
  await db.execute({ sql: 'UPDATE user SET pricelabs_api_key_encrypted = NULL WHERE id = ?', args: [c.get('userId')] });
  await forgetAll(c.get('userId'), true);
  return c.json({ ok: true });
});

/** Vercel signs its scheduled calls with CRON_SECRET; any other scheduler uses MESSAGING_CRON_SECRET. */
export function hasCronSecret(provided: string | undefined): boolean {
  return [process.env.MESSAGING_CRON_SECRET, process.env.CRON_SECRET].some((secret) => {
    if (!secret || !provided) return false;
    const a = Buffer.from(provided), b = Buffer.from(secret);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
}

export interface DueHome { id: number; user_id: string; smoobu_apartment_id: number }

/** The homes still to store today: none stored yet, PriceLabs incomplete, or Smoobu's booking days missing. */
export async function homesToStore(day: string): Promise<DueHome[]> {
  return (await db.execute({
    sql: `SELECT p.id, p.user_id, p.smoobu_apartment_id FROM property p
          LEFT JOIN pricing_run r ON r.property_id = p.id AND r.snapshot_date = ?
          WHERE p.smoobu_apartment_id IS NOT NULL AND p.user_id IS NOT NULL AND COALESCE(p.enabled, 1) = 1
            AND (r.property_id IS NULL OR r.booking_days = 0 OR r.pricelabs IN (${RETRY_STATES.map(() => '?').join(', ')}))
          ORDER BY p.id`,
    args: [day, ...RETRY_STATES],
  })).rows as any[];
}

/** The day's prices of one home. Never throws: one home's trouble stays its own. */
export async function storeHome(p: DueHome, day: string) {
  try {
    const shadow = await buildShadow(String(p.user_id), { id: Number(p.id), smoobu_apartment_id: Number(p.smoobu_apartment_id) }, day);
    return { property: Number(p.id), stored: true, pricelabs: shadow.pricelabs };
  } catch (e) {
    if (!(e instanceof ShadowError)) console.error('Pricing run failed:', e);
    return { property: Number(p.id), stored: false, error: e instanceof ShadowError ? e.code : 'failed' };
  }
}

// For a scheduler outside Kozy (auth skipped in index.ts, secret checked here). One property per call, so that a slow one
// cannot take the others down with it: without `property` the answer lists the homes still to store, with it that one is stored.
app.post('/api/pricing/run', async (c) => {
  if (!hasCronSecret(c.req.header('Authorization')?.replace(/^Bearer /, ''))) return c.json({ error: 'Unauthorized' }, 401);
  const day = today();
  const pending = await homesToStore(day);
  const wanted = c.req.query('property');
  if (wanted === undefined) return c.json({ date: day, pending: pending.map((p) => Number(p.id)) });
  const p = pending.find((x) => String(x.id) === wanted);
  if (!p) return c.json({ date: day, property: Number(wanted), stored: false, error: 'not_pending' });
  return c.json({ date: day, ...await storeHome(p, day) });
});

export default app;
