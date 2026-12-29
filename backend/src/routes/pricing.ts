import { Hono } from 'hono';
import crypto from 'crypto';
import db from '../db.js';
import { parisClock } from '../cleaning/engine.js';
import { encryptApiKey } from '../encryption.js';
import { listings } from '../pricing/pricelabs.js';
import { buildShadow, forgetShadow, loadShadow, ShadowError } from '../pricing/shadow.js';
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

// The owner's usual, lowest and highest price. Used by Kozy's own prices only.
app.put('/api/properties/:id/pricing/settings', async (c) => {
  const property = await linkedProperty(c);
  if (property instanceof Response) return property;
  const body = await c.req.json().catch(() => null);
  const { base, min, max } = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const fields = [!isPrice(base) && 'base', !isPrice(min) && 'min', !isPrice(max) && 'max'].filter(Boolean) as string[];
  if (!fields.length && (min as number) > (base as number)) fields.push('min');
  if (!fields.length && (max as number) < (base as number)) fields.push('max');
  if (fields.length) return c.json({ error: 'invalid', fields }, 400);
  await db.execute({
    sql: `INSERT INTO pricing_settings (property_id, base_price, min_price, max_price, updated_at) VALUES (?, ?, ?, ?, datetime('now'))
          ON CONFLICT(property_id) DO UPDATE SET base_price = excluded.base_price, min_price = excluded.min_price,
            max_price = excluded.max_price, updated_at = excluded.updated_at`,
    args: [Number(property.id), base as number, min as number, max as number],
  });
  await forgetShadow([Number(property.id)], today());
  return c.json({ ok: true });
});

// Back to the starting values (PriceLabs' when connected, else from the prices shown in Smoobu).
app.delete('/api/properties/:id/pricing/settings', async (c) => {
  const property = await linkedProperty(c);
  if (property instanceof Response) return property;
  await db.execute({ sql: 'DELETE FROM pricing_settings WHERE property_id = ?', args: [Number(property.id)] });
  await forgetShadow([Number(property.id)], today());
  return c.json({ ok: true });
});

async function forgetAll(userId: string) {
  const rows = (await db.execute({ sql: 'SELECT id FROM property WHERE user_id = ?', args: [userId] })).rows as any[];
  await forgetShadow(rows.map((r) => Number(r.id)), today());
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
  } catch {
    return c.json({ error: 'key_refused' }, 400);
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
  await forgetAll(c.get('userId'));
  return c.json({ ok: true });
});

function hasCronSecret(provided: string | undefined): boolean {
  const secret = process.env.MESSAGING_CRON_SECRET;
  if (!secret || !provided) return false;
  const a = Buffer.from(provided), b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Properties computed per call, to stay inside one serverless request. The scheduler calls again from `next`. */
const PER_RUN = 2;

// Daily scheduler (auth skipped in index.ts, secret checked here): stores the day's snapshot of every linked property.
// `after` is the last property id of the previous call, so one that fails is not tried again and blocks nobody.
app.post('/api/pricing/run', async (c) => {
  if (!hasCronSecret(c.req.header('Authorization')?.replace(/^Bearer /, ''))) return c.json({ error: 'Unauthorized' }, 401);
  const day = today();
  const after = Number(c.req.query('after')) || 0;
  const pending = (await db.execute({
    sql: `SELECT p.id, p.user_id, p.smoobu_apartment_id FROM property p
          WHERE p.id > ? AND p.smoobu_apartment_id IS NOT NULL AND p.user_id IS NOT NULL AND COALESCE(p.enabled, 1) = 1
            AND NOT EXISTS (SELECT 1 FROM pricing_run r WHERE r.property_id = p.id AND r.snapshot_date = ?)
          ORDER BY p.id`,
    args: [after, day],
  })).rows as any[];
  const batch = pending.slice(0, PER_RUN);
  const built: number[] = [];
  const failed: { property: number; error: string }[] = [];
  for (const p of batch) {
    try {
      await buildShadow(String(p.user_id), { id: Number(p.id), smoobu_apartment_id: Number(p.smoobu_apartment_id) }, day);
      built.push(Number(p.id));
    } catch (e) {
      failed.push({ property: Number(p.id), error: e instanceof ShadowError ? e.code : 'failed' });
      if (!(e instanceof ShadowError)) console.error('Pricing run failed:', e);
    }
  }
  const next = pending.length > batch.length ? Number(batch[batch.length - 1].id) : null;
  return c.json({ date: day, built, failed, next });
});

export default app;
