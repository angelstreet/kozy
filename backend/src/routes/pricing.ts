import { Hono } from 'hono';
import crypto from 'crypto';
import db from '../db.js';
import { parisClock } from '../cleaning/engine.js';
import { encryptApiKey } from '../encryption.js';
import { listings, PriceLabsError } from '../pricing/pricelabs.js';
import { buildShadow, forgetShadow, loadShadow, RETRY_STATES, ShadowError } from '../pricing/shadow.js';
import { ownedProperty } from './calendar.js';

// Kozy's own prices in shadow mode: read and compare only. No route here writes a price to Smoobu or PriceLabs.
const app = new Hono<{ Variables: { userId: string } }>();

const today = () => parisClock(new Date()).date;

async function linkedProperty(c: any): Promise<any | Response> {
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

// The owner's price range (base, min and max together) and the cleaning fee included in each stay's total, both or
// either: what is not sent stays as it was. Used by Kozy's own prices only.
app.put('/api/properties/:id/pricing/settings', async (c) => {
  const property = await linkedProperty(c);
  if (property instanceof Response) return property;
  const body = await c.req.json().catch(() => null);
  const { base, min, max, cleaning_fee: fee } = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const withRange = fee === undefined || [base, min, max].some((v) => v !== undefined);
  const fields: string[] = [];
  if (withRange) {
    fields.push(...[!isPrice(base) && 'base', !isPrice(min) && 'min', !isPrice(max) && 'max'].filter(Boolean) as string[]);
    if (!fields.length && (min as number) > (base as number)) fields.push('min');
    if (!fields.length && (max as number) < (base as number)) fields.push('max');
  }
  if (fee !== undefined && !isFee(fee)) fields.push('cleaning_fee');
  if (fields.length) return c.json({ error: 'invalid', fields }, 400);
  const id = Number(property.id);
  await db.batch([
    // A row without a range holds zeros: the starting values apply.
    { sql: 'INSERT OR IGNORE INTO pricing_settings (property_id, base_price, min_price, max_price) VALUES (?, 0, 0, 0)', args: [id] },
    ...(withRange ? [{ sql: "UPDATE pricing_settings SET base_price = ?, min_price = ?, max_price = ?, updated_at = datetime('now') WHERE property_id = ?",
      args: [base as number, min as number, max as number, id] }] : []),
    ...(fee !== undefined ? [{ sql: "UPDATE pricing_settings SET cleaning_fee = ?, updated_at = datetime('now') WHERE property_id = ?", args: [fee as number, id] }] : []),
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

// The range goes back to the starting values (PriceLabs' when connected, else from the prices shown in Smoobu).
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

function hasCronSecret(provided: string | undefined): boolean {
  const secret = process.env.MESSAGING_CRON_SECRET;
  if (!secret || !provided) return false;
  const a = Buffer.from(provided), b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Daily scheduler (auth skipped in index.ts, secret checked here). One property per call, so that a slow one cannot
// take the others down with it: without `property` the answer lists the properties still to store today (none stored
// yet, PriceLabs incomplete, or Smoobu's booking days missing), with `property` that one is stored.
app.post('/api/pricing/run', async (c) => {
  if (!hasCronSecret(c.req.header('Authorization')?.replace(/^Bearer /, ''))) return c.json({ error: 'Unauthorized' }, 401);
  const day = today();
  const pending = (await db.execute({
    sql: `SELECT p.id, p.user_id, p.smoobu_apartment_id FROM property p
          LEFT JOIN pricing_run r ON r.property_id = p.id AND r.snapshot_date = ?
          WHERE p.smoobu_apartment_id IS NOT NULL AND p.user_id IS NOT NULL AND COALESCE(p.enabled, 1) = 1
            AND (r.property_id IS NULL OR r.booking_days = 0 OR r.pricelabs IN (${RETRY_STATES.map(() => '?').join(', ')}))
          ORDER BY p.id`,
    args: [day, ...RETRY_STATES],
  })).rows as any[];
  const wanted = c.req.query('property');
  if (wanted === undefined) return c.json({ date: day, pending: pending.map((p) => Number(p.id)) });
  const p = pending.find((x) => String(x.id) === wanted);
  if (!p) return c.json({ date: day, property: Number(wanted), stored: false, error: 'not_pending' });
  try {
    const shadow = await buildShadow(String(p.user_id), { id: Number(p.id), smoobu_apartment_id: Number(p.smoobu_apartment_id) }, day);
    return c.json({ date: day, property: Number(p.id), stored: true, pricelabs: shadow.pricelabs });
  } catch (e) {
    if (!(e instanceof ShadowError)) console.error('Pricing run failed:', e);
    return c.json({ date: day, property: Number(p.id), stored: false, error: e instanceof ShadowError ? e.code : 'failed' });
  }
});

export default app;
