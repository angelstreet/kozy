import { Hono } from 'hono';
import db from '../db.js';
import { bearer, hasCronSecret } from '../cron-auth.js';
import { queuedFor } from '../cleaning/outbox.js';
import { alertLink, isLinkAlert } from '../alerts/whatsapp.js';

type Variables = {
  userId: string;
};

const router = new Hono<{ Variables: Variables }>();

const SENDER = '_sender';
/** The sender calls every 15 s. Silent for this long: it is not running, whatever the last state says. */
export const SENDER_SILENT_MS = 3 * 60_000;
const REPORTED = ['off', 'linking', 'connected', 'down', 'logged_out'];
const QR = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

// --- The sender (scripts/whatsapp/sender.mjs): auth is skipped for this path in index.ts ---

/**
 * One call does it all: the sender reports its sessions, and gets the owners' requests and the messages of
 * every connected owner. A session with a request waiting is not overwritten by the older report.
 */
router.post('/api/whatsapp/cron/sync', async (c) => {
  if (!hasCronSecret(bearer(c.req.header('Authorization')))) return c.json({ error: 'Unauthorized' }, 401);
  const { sessions } = await c.req.json().catch(() => ({}));
  if (!Array.isArray(sessions)) return c.json({ error: 'sessions must be a list' }, 400);
  await db.execute({
    sql: `INSERT INTO whatsapp_link (user_id, seen_at) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET seen_at = excluded.seen_at`,
    args: [SENDER, Date.now()],
  });
  const connected: string[] = [];
  for (const s of sessions) {
    if (!s?.userId || s.userId === SENDER || !REPORTED.includes(s.state)) continue;
    const qr = s.state === 'linking' && typeof s.qr === 'string' && s.qr.length < 20_000 && QR.test(s.qr) ? s.qr : null;
    const phone = s.phone ? String(s.phone).slice(0, 20) : null;
    const error = s.error ? String(s.error).slice(0, 200) : null;
    const res = await db.execute({
      sql: `UPDATE whatsapp_link SET state = ?, phone = ?, qr = ?, error = ?
            WHERE user_id = ? AND command IS NULL`,
      args: [s.state, phone, qr, error, String(s.userId)],
    });
    if (s.state === 'connected' && Number(res.rowsAffected)) connected.push(String(s.userId));
  }
  // A link the sender does not know (its answer or its keys were lost) does not work, whatever the row says.
  const known = [SENDER, ...sessions.map((s) => String(s?.userId))];
  await db.execute({
    sql: `UPDATE whatsapp_link SET state = CASE state WHEN 'linking' THEN 'off' ELSE 'logged_out' END, qr = NULL, error = 'The WhatsApp service lost this link'
          WHERE command IS NULL AND state IN ('linking', 'connected', 'down') AND user_id NOT IN (${known.map(() => '?').join(',')})`,
    args: known,
  });
  const asked = (await db.execute('SELECT user_id, command FROM whatsapp_link WHERE command IS NOT NULL')).rows as any[];
  for (const a of asked) {
    await db.execute({ sql: 'UPDATE whatsapp_link SET command = NULL WHERE user_id = ? AND command = ?', args: [a.user_id, a.command] });
  }
  return c.json({
    commands: asked.map((a) => ({ userId: String(a.user_id), command: String(a.command) })),
    messages: await queuedFor(connected),
  });
});

/** The sender decides when an owner must be told; Kozy knows how to reach them. Both false: the sender uses its own way. */
router.post('/api/whatsapp/cron/alert', async (c) => {
  if (!hasCronSecret(bearer(c.req.header('Authorization')))) return c.json({ error: 'Unauthorized' }, 401);
  const { userId, kind } = await c.req.json().catch(() => ({}));
  if (typeof userId !== 'string' || !isLinkAlert(kind)) return c.json({ error: 'userId and kind are required' }, 400);
  return c.json(await alertLink(userId, kind, process.env.KOZY_APP_URL?.replace(/\/$/, '') || new URL(c.req.url).origin));
});

// --- The owner: their own link only ---

const isCleaner = async (userId: string) =>
  (await db.execute({ sql: 'SELECT 1 FROM cleaner WHERE clerk_user_id = ?', args: [userId] })).rows.length > 0;

router.use('/api/whatsapp/link', async (c, next) =>
  (await isCleaner(c.get('userId'))) ? c.json({ error: 'Owners only' }, 403) : next());

async function linkOf(userId: string) {
  const rows = (await db.execute({
    sql: 'SELECT user_id, state, phone, qr, error, seen_at FROM whatsapp_link WHERE user_id IN (?, ?)', args: [userId, SENDER],
  })).rows as any[];
  const own = rows.find((r) => r.user_id === userId);
  const seen = Number(rows.find((r) => r.user_id === SENDER)?.seen_at ?? 0);
  return {
    senderOnline: Date.now() - seen < SENDER_SILENT_MS,
    state: String(own?.state ?? 'off'), phone: own?.phone ?? null, qr: own?.qr ?? null, error: own?.error ?? null,
  };
}

async function request(userId: string, command: 'link' | 'unlink', state: string) {
  await db.execute({
    sql: `INSERT INTO whatsapp_link (user_id, state, command) VALUES (?, ?, ?)
          ON CONFLICT(user_id) DO UPDATE SET state = excluded.state, command = excluded.command, qr = NULL, error = NULL, phone = NULL`,
    args: [userId, state, command],
  });
}

router.get('/api/whatsapp/link', async (c) => {
  c.header('Cache-Control', 'no-store'); // the QR gives access to the owner's WhatsApp
  return c.json(await linkOf(c.get('userId')));
});

router.post('/api/whatsapp/link', async (c) => {
  const userId = c.get('userId');
  const now = await linkOf(userId);
  if (!now.senderOnline) return c.json({ error: 'The WhatsApp service is not running' }, 503);
  if (now.state !== 'connected') await request(userId, 'link', 'linking');
  return c.json(await linkOf(userId));
});

router.delete('/api/whatsapp/link', async (c) => {
  await request(c.get('userId'), 'unlink', 'off');
  return c.json(await linkOf(c.get('userId')));
});

export default router;
