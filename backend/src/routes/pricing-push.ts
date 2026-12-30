import { Hono } from 'hono';
import db from '../db.js';
import { parisClock } from '../cleaning/engine.js';
import { PriceLabsError, setPush } from '../pricing/pricelabs.js';
import { approvedPush, dailyPush, makePlan, priceLabsPush, pushMode, setMode } from '../pricing/sender.js';
import { loadPriceLabsKey, ShadowError } from '../pricing/shadow.js';
import { hasCronSecret, linkedProperty, type DueHome } from './pricing.js';

// Sending Kozy's prices to Smoobu: the owner's switch per home, the list to approve, the log, and the daily run.
const app = new Hono<{ Variables: { userId: string } }>();
/** What the page gets: not the nights that are already right. */
const visible = ({ right: _right, settings: _settings, ...plan }: Awaited<ReturnType<typeof makePlan>>) => plan;
const today = () => parisClock(new Date()).date;

const lastRun = async (id: number) => (await db.execute({
  sql: 'SELECT day, mode, started_by, status, error, detail, sent, held, created_at FROM pricing_send_run WHERE property_id = ? ORDER BY id DESC LIMIT 1', args: [id],
})).rows[0] ?? null;

// The switch, how the last run went, and the list that would go out now.
app.get('/api/properties/:id/pricing/push', async (c) => {
  const home = await linkedProperty(c);
  if (home instanceof Response) return home;
  const state = { mode: await pushMode(Number(home.id)), last_run: await lastRun(Number(home.id)) };
  try {
    return c.json({ ...state, plan: visible(await makePlan(c.get('userId'), home, today())) });
  } catch (e) {
    if (e instanceof ShadowError) return c.json({ ...state, plan: null, error: e.code });
    throw e;
  }
});

// Off, or dry run. Live has no short way: it takes the approval of a list, below.
app.put('/api/properties/:id/pricing/push', async (c) => {
  const home = await linkedProperty(c);
  if (home instanceof Response) return home;
  const mode = (await c.req.json().catch(() => null))?.mode;
  if (mode !== 'off' && mode !== 'dry_run') return c.json({ error: 'invalid', fields: ['mode'] }, 400);
  await setMode(Number(home.id), mode);
  return c.json({ ok: true, mode });
});

// The owner approves the list shown (`plan_id`), or some of its nights (`dates`): it goes to Smoobu, so to every channel.
app.post('/api/properties/:id/pricing/push/send', async (c) => {
  const home = await linkedProperty(c);
  if (home instanceof Response) return home;
  const body = await c.req.json().catch(() => null);
  const dates = body?.dates;
  if (typeof body?.plan_id !== 'string') return c.json({ error: 'invalid', fields: ['plan_id'] }, 400);
  if (dates !== undefined && !(Array.isArray(dates) && dates.every((d) => typeof d === 'string'))) return c.json({ error: 'invalid', fields: ['dates'] }, 400);
  try {
    const answer = await approvedPush(c.get('userId'), home, today(), body.plan_id, dates);
    if ('refused' in answer) return c.json({ error: answer.refused, plan: visible(answer.plan) }, 409);
    return c.json(answer, answer.status === 'ok' || answer.error === 'unconfirmed' ? 200 : 502);
  } catch (e) {
    if (e instanceof ShadowError) return c.json({ error: e.code }, e.status);
    throw e;
  }
});

// Every price that left Kozy for this home, newest first (and the latest nights held back or listed by a dry run).
app.get('/api/properties/:id/pricing/push/log', async (c) => {
  const home = await linkedProperty(c);
  if (home instanceof Response) return home;
  const before = Number(c.req.query('before')) || Number.MAX_SAFE_INTEGER;
  const rows = (await db.execute({
    sql: `SELECT id, stay_date, old_price, new_price, old_min_stay, new_min_stay, reasons, result, created_at FROM pricing_send_log
          WHERE property_id = ? AND id < ? AND result NOT IN ('dry_run', 'held', 'right') ORDER BY id DESC LIMIT 200`,
    args: [Number(home.id), before],
  })).rows;
  return c.json({ rows });
});

// PriceLabs' own sending for this home. It must stop before Kozy starts, and may only start again once Kozy has stopped.
app.put('/api/properties/:id/pricing/pricelabs-push', async (c) => {
  const home = await linkedProperty(c);
  if (home instanceof Response) return home;
  const on = (await c.req.json().catch(() => null))?.on;
  if (typeof on !== 'boolean') return c.json({ error: 'invalid', fields: ['on'] }, 400);
  if (on && await pushMode(Number(home.id)) === 'live') return c.json({ error: 'kozy_live' }, 409);
  const key = await loadPriceLabsKey(c.get('userId'));
  if (!key) return c.json({ error: 'no_pricelabs_key' }, 409);
  const apartment = Number(home.smoobu_apartment_id);
  if (await priceLabsPush(c.get('userId'), apartment) === 'none') return c.json({ error: 'not_listed' }, 409);
  try {
    return await setPush(key, apartment, on) ? c.json({ ok: true, on }) : c.json({ error: 'pricelabs_refused' }, 502);
  } catch (e) {
    console.error('PriceLabs switch failed:', e);
    return c.json({ error: e instanceof PriceLabsError && e.status < 500 ? 'pricelabs_refused' : 'pricelabs_unreachable' }, 502);
  }
});

/** The homes switched on that have had no good run today in their present mode. */
export async function homesToSend(day: string): Promise<DueHome[]> {
  return (await db.execute({
    sql: `SELECT p.id, p.user_id, p.smoobu_apartment_id FROM property p JOIN pricing_push s ON s.property_id = p.id
          WHERE s.mode IN ('dry_run', 'live') AND p.smoobu_apartment_id IS NOT NULL AND p.user_id IS NOT NULL AND COALESCE(p.enabled, 1) = 1
            AND NOT EXISTS (SELECT 1 FROM pricing_send_run r WHERE r.property_id = p.id AND r.day = ? AND r.mode = s.mode
              AND r.started_by = 'daily' AND r.status = 'ok')
          ORDER BY p.id`,
    args: [day],
  })).rows as any[];
}

/** The daily run of one home. Never throws: one home's trouble stays its own. */
export async function sendHome(p: DueHome, day: string) {
  try {
    return { property: Number(p.id), ...await dailyPush(String(p.user_id), { id: Number(p.id), smoobu_apartment_id: Number(p.smoobu_apartment_id) }, day) };
  } catch (e) {
    console.error('Price send failed:', e);
    return { property: Number(p.id), status: 'failed', error: 'failed' };
  }
}

// For a scheduler outside Kozy, same shape as /api/pricing/run (auth skipped in index.ts, secret checked here).
app.post('/api/pricing/push', async (c) => {
  if (!hasCronSecret(c.req.header('Authorization')?.replace(/^Bearer /, ''))) return c.json({ error: 'Unauthorized' }, 401);
  const day = today();
  const pending = await homesToSend(day);
  const wanted = c.req.query('property');
  if (wanted === undefined) return c.json({ date: day, pending: pending.map((p) => Number(p.id)) });
  const p = pending.find((x) => String(x.id) === wanted);
  if (!p) return c.json({ date: day, property: Number(wanted), status: 'ok', skipped: true });
  return c.json({ date: day, ...await sendHome(p, day) });
});

export default app;
