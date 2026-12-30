import { Hono } from 'hono';
import crypto from 'crypto';
import db from '../db.js';
import { parisClock } from '../cleaning/engine.js';
import { encryptApiKey } from '../encryption.js';
import { listings, PriceLabsError } from '../pricing/pricelabs.js';
import { isSource, recentChanges, writeSettings } from '../pricing/log.js';
import { previewPrices } from '../pricing/preview.js';
import { keepApproved } from '../pricing/sender.js';
import { readChanges, versionOf, withChanges } from '../pricing/settings.js';
import { buildShadow, forgetShadow, loadShadow, RETRY_STATES, settingsToChange, ShadowError } from '../pricing/shadow.js';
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

// What the prices would be with other settings. Reads only: nothing is stored but the day's prices when they are not there yet,
// nothing is sent, and Smoobu is not called when they are.
app.post('/api/properties/:id/pricing/preview', async (c) => {
  const property = await linkedProperty(c);
  if (property instanceof Response) return property;
  const changes = readChanges(await c.req.json().catch(() => null));
  if ('fields' in changes) return c.json({ error: 'invalid', fields: changes.fields }, 400);
  try {
    return c.json(await previewPrices(c.get('userId'), property, today(), changes));
  } catch (e) {
    if (e instanceof ShadowError) return c.json({ error: e.code }, e.status);
    throw e;
  }
});

// The owner's price range (base, min and max together) and the cleaning fee included in each stay's total, the
// minimum stay (null = none) and the seasons, any of them: what is not sent stays as it was. Used by Kozy's own prices only.
app.put('/api/properties/:id/pricing/settings', async (c) => {
  const property = await linkedProperty(c);
  if (property instanceof Response) return property;
  const body = await c.req.json().catch(() => null);
  const changes = readChanges(body);
  if ('fields' in changes) return c.json({ error: 'invalid', fields: changes.fields }, 400);
  const expected = body?.version;
  if (expected !== undefined && typeof expected !== 'string') return c.json({ error: 'invalid', fields: ['version'] }, 400);
  const source: unknown = body?.source ?? 'page';
  if (!isSource(source)) return c.json({ error: 'invalid', fields: ['source'] }, 400);
  // An undo names the change it takes back: once it is no longer the latest, it would take back the ones after it too.
  const undoes: unknown = body?.undoes;
  if (source === 'undo' ? !Number.isInteger(undoes) : undoes !== undefined) return c.json({ error: 'invalid', fields: ['undoes'] }, 400);
  if (!Object.keys(changes).length) return c.json({ error: 'invalid', fields: ['base', 'min', 'max'] }, 400);
  const { rails, cleaningFee: fee, minStay, seasons, rules, dates, stays } = changes;
  const id = Number(property.id);
  const { saved, revision, lastChange } = await settingsToChange(id);
  if (undoes !== undefined && undoes !== lastChange) return c.json({ error: 'settings_changed' }, 409);
  // The page sends the settings its preview was made from: changed since, what the owner saw is not what they would get.
  if (expected !== undefined && expected !== versionOf(saved)) return c.json({ error: 'settings_changed' }, 409);
  const written = await writeSettings(id, revision, source, saved, withChanges(saved, changes), [
    // On a live home the nights this changes wait for the owner's yes (pricing/sender.ts).
    ...keepApproved(id, saved),
    ...(rails !== undefined ? [{ sql: "UPDATE pricing_settings SET base_price = ?, min_price = ?, max_price = ?, updated_at = datetime('now') WHERE property_id = ?",
      args: [rails?.base ?? 0, rails?.min ?? 0, rails?.max ?? 0, id] }] : []),
    ...(fee !== undefined ? [{ sql: "UPDATE pricing_settings SET cleaning_fee = ?, updated_at = datetime('now') WHERE property_id = ?", args: [fee, id] }] : []),
    ...(minStay !== undefined ? [{ sql: "UPDATE pricing_settings SET min_stay = ?, updated_at = datetime('now') WHERE property_id = ?", args: [minStay, id] }] : []),
    ...(seasons ? [{ sql: "UPDATE pricing_settings SET seasons = ?, updated_at = datetime('now') WHERE property_id = ?", args: [JSON.stringify(seasons), id] }] : []),
    ...(rules ? [{ sql: "UPDATE pricing_settings SET rules = ?, updated_at = datetime('now') WHERE property_id = ?", args: [JSON.stringify({ ...saved.rules, ...rules }), id] }] : []),
    ...(dates ? [{ sql: "UPDATE pricing_settings SET dates = ?, updated_at = datetime('now') WHERE property_id = ?", args: [JSON.stringify(dates), id] }] : []),
    ...(stays ? [{ sql: "UPDATE pricing_settings SET stays = ?, updated_at = datetime('now') WHERE property_id = ?", args: [JSON.stringify({ ...saved.stays, ...stays }), id] }] : []),
  ]);
  if (!written) return c.json({ error: 'settings_changed' }, 409);
  return c.json({ ok: true, recalculated: await recalculate(c.get('userId'), property) });
});

// The latest changes of the settings, each with what it was before and after. Undoing one is an ordinary save of the values before.
app.get('/api/properties/:id/pricing/changes', async (c) => {
  const property = await linkedProperty(c);
  if (property instanceof Response) return property;
  return c.json({ changes: await recentChanges(Number(property.id)) });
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
  const id = Number(property.id);
  const { saved, revision } = await settingsToChange(id);
  const written = await writeSettings(id, revision, 'page', saved, { ...saved, rails: null }, [...keepApproved(id, saved),
    { sql: "UPDATE pricing_settings SET base_price = 0, min_price = 0, max_price = 0, updated_at = datetime('now') WHERE property_id = ?", args: [id] }]);
  if (!written) return c.json({ error: 'settings_changed' }, 409);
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
