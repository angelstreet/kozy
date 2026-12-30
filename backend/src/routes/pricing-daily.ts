import { Hono } from 'hono';
import db from '../db.js';
import { parisClock } from '../cleaning/engine.js';
import { hasCronSecret, homesToStore, storeHome, type DueHome } from './pricing.js';
import { homesToSend, sendHome } from './pricing-push.js';

// Kozy's own timer. Vercel calls /api/pricing/daily three times a day (`crons` in vercel.json): the first run does the work,
// the next two only take up the homes that failed. Nothing outside Kozy is needed for the prices to go out.
const app = new Hono();
const today = () => parisClock(new Date()).date;
const allowed = (header: string | undefined) => hasCronSecret(header?.replace(/^Bearer /, ''));

/** Homes worked on at the same time. */
const SIDE_BY_SIDE = 3;
/** The call lives 300 s (api/index.ts) and one home takes under 60 s per step: past this, the rest waits for the next run. */
const LAST_START_MS = 200_000;

/** Each home in turn, a few side by side. Homes left when time runs out are not in the answer. */
export async function inTurn<T>(homes: DueHome[], work: (home: DueHome) => Promise<T>, started: number, now = Date.now): Promise<T[]> {
  const waiting = [...homes];
  const done: T[] = [];
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => {
    while (waiting.length && now() - started < LAST_START_MS) done.push(await work(waiting.shift()!));
  }));
  return done;
}

app.get('/api/pricing/daily', async (c) => {
  if (!allowed(c.req.header('Authorization'))) return c.json({ error: 'Unauthorized' }, 401);
  const started = Date.now();
  const day = today();
  // The prices of the day first, then what goes to Smoobu from them.
  const stored = await inTurn(await homesToStore(day), (p) => storeHome(p, day), started);
  const sent = await inTurn(await homesToSend(day), (p) => sendHome(p, day), started);
  console.log('Daily prices', JSON.stringify({ day, stored, sent }));
  return c.json({ date: day, stored, sent });
});

// How the day went, for whoever watches from outside. Reads only. `status`: ok, failed, null (no run today), or new (switched on
// today, its first run is still to come).
app.get('/api/pricing/status', async (c) => {
  if (!allowed(c.req.header('Authorization'))) return c.json({ error: 'Unauthorized' }, 401);
  const day = today();
  const homes = (await db.execute(`SELECT p.id, s.mode, s.updated_at FROM property p JOIN pricing_push s ON s.property_id = p.id
    WHERE s.mode IN ('dry_run', 'live') AND p.smoobu_apartment_id IS NOT NULL AND p.user_id IS NOT NULL AND COALESCE(p.enabled, 1) = 1
    ORDER BY p.id`)).rows as any[];
  const runs = (await db.execute({
    sql: 'SELECT property_id, mode, started_by, status, error, sent, held FROM pricing_send_run WHERE day = ? ORDER BY id DESC', args: [day],
  })).rows as any[];
  return c.json({ date: day, homes: homes.map((h) => {
    const mine = runs.filter((r) => Number(r.property_id) === Number(h.id));
    // The timer's run in the home's mode; a good one wins, as in homesToSend. Without one, a list the owner sent today will do.
    const timed = mine.filter((r) => r.started_by === 'daily' && r.mode === h.mode);
    const run = timed.find((r) => r.status === 'ok') ?? timed[0];
    const byOwner = !run && mine.some((r) => r.mode === 'live' && r.status === 'ok');
    const switchedToday = parisClock(new Date(`${String(h.updated_at).replace(' ', 'T')}Z`)).date === day;
    return { property: Number(h.id), mode: h.mode, status: run?.status ?? (byOwner ? 'ok' : switchedToday ? 'new' : null), error: run?.error ?? null,
      sent: Number(run?.sent ?? 0), held: Number(run?.held ?? 0) };
  }) });
});

export default app;
