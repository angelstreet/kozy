import crypto from 'crypto';
import { Hono, type Context } from 'hono';
import db from '../db.js';
import {
  getSettings, loadPlaceholders, loadTemplates, previewMessages, replyToBooking, runMessaging, runMessagingForAll,
  savePlaceholder, saveSettings, type MessagingMode,
} from '../messaging/engine.js';
import { runDeposits } from '../sites/deposit.js';
import { runPayments } from '../sites/pay.js';
import { runRequests } from '../sites/requests.js';
import { MessagingError } from '../messaging/access.js';
import { getThread, listConversations, sendManualReply } from '../messaging/inbox.js';

type Variables = {
  userId: string;
};

const router = new Hono<{ Variables: Variables }>();

/** Scheduler and Smoobu webhook authenticate with MESSAGING_CRON_SECRET, not Clerk. */
function hasCronSecret(provided: string | undefined): boolean {
  const secret = process.env.MESSAGING_CRON_SECRET;
  if (!secret || !provided) return false;
  const a = Buffer.from(provided), b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// --- Public (secret) endpoints: auth is skipped for /api/messaging/run and /webhook in index.ts ---

router.post('/api/messaging/run', async (c) => {
  if (!hasCronSecret(c.req.header('Authorization')?.replace(/^Bearer /, ''))) return c.json({ error: 'Unauthorized' }, 401);
  // The scheduler's ten-minute tick also serves the requests of the booking websites; neither may stop the other.
  // The guest messages go first: a slow email service must not use up their time.
  const messages = await runMessagingForAll().then((results) => ({ results }), (error) => ({ error }));
  const requests = await runPayments().then(() => runDeposits()).then(runRequests).catch((e) => { console.error(`booking requests: ${e?.name}`); return null; });
  if ('error' in messages) throw messages.error;
  return c.json({ results: messages.results, requests });
});

// Smoobu webhook (newReservation, updateReservation, cancelReservation, newMessage, ...).
router.post('/api/messaging/webhook', async (c) => {
  if (!hasCronSecret(c.req.query('token'))) return c.json({ error: 'Unauthorized' }, 401);
  const event = await c.req.json().catch(() => ({}));
  // Runs are idempotent (sent messages are logged), so any booking event can trigger one.
  const results = event?.action === 'newMessage' ? [] : await runMessagingForAll();
  return c.json({ ok: true, action: event?.action ?? null, results });
});

// --- Owner endpoints (Clerk) ---

router.get('/api/messaging/settings', async (c) => c.json(await getSettings(c.get('userId'))));

router.put('/api/messaging/settings', async (c) => {
  const { mode, liveChannels } = await c.req.json();
  if (!['off', 'dry_run', 'live'].includes(mode)) return c.json({ error: 'mode must be off, dry_run or live' }, 400);
  await saveSettings(c.get('userId'), mode as MessagingMode, Array.isArray(liveChannels) ? liveChannels : []);
  return c.json(await getSettings(c.get('userId')));
});

router.get('/api/messaging/templates', async (c) => c.json({ templates: await loadTemplates(c.get('userId')) }));

// Create or replace a template by key.
router.put('/api/messaging/templates/:key', async (c) => {
  const userId = c.get('userId');
  const t = await c.req.json();
  if (!['booking', 'arrival', 'departure', 'manual'].includes(t.anchor) || !t.body_fr || !t.body_en || !t.name) {
    return c.json({ error: 'name, anchor (booking|arrival|departure|manual), body_fr and body_en are required' }, 400);
  }
  await db.execute({
    sql: `INSERT INTO message_template (user_id, key, name, anchor, offset_days, send_time, subject_fr, subject_en, body_fr, body_en, active, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
          ON CONFLICT(user_id, key) DO UPDATE SET name = excluded.name, anchor = excluded.anchor, offset_days = excluded.offset_days,
            send_time = excluded.send_time, subject_fr = excluded.subject_fr, subject_en = excluded.subject_en,
            body_fr = excluded.body_fr, body_en = excluded.body_en, active = excluded.active, updated_at = excluded.updated_at`,
    args: [userId, c.req.param('key'), t.name, t.anchor, Number(t.offset_days) || 0, t.send_time || null,
      t.subject_fr || null, t.subject_en || null, t.body_fr, t.body_en, t.active === false ? 0 : 1],
  });
  return c.json({ ok: true });
});

// Turn one template on or off. Body: { active: boolean }
router.patch('/api/messaging/templates/:key', async (c) => {
  const { active } = await c.req.json();
  if (typeof active !== 'boolean') return c.json({ error: 'active (boolean) required' }, 400);
  const res = await db.execute({
    sql: "UPDATE message_template SET active = ?, updated_at = datetime('now') WHERE user_id = ? AND key = ?",
    args: [active ? 1 : 0, c.get('userId'), c.req.param('key')],
  });
  if (!res.rowsAffected) return c.json({ error: 'No such template' }, 404);
  return c.json({ ok: true, key: c.req.param('key'), active });
});

// Placeholder keys per apartment (values stay server-side; they hold door codes).
router.get('/api/messaging/placeholders', async (c) => {
  const ph = await loadPlaceholders(c.get('userId'));
  return c.json({ placeholders: [...ph.entries()].map(([k, v]) => ({ apartment_lang: k, keys: Object.keys(v).sort() })) });
});

// Body: { values: [{ apartment_id, key, lang, value }] }
router.put('/api/messaging/placeholders', async (c) => {
  const { values } = await c.req.json();
  if (!Array.isArray(values)) return c.json({ error: 'values[] required' }, 400);
  for (const v of values) {
    if (!/^k_[a-z_]+$/.test(v.key) || !['fr', 'en'].includes(v.lang) || !v.apartment_id) {
      return c.json({ error: `bad placeholder ${JSON.stringify({ key: v.key, lang: v.lang })}` }, 400);
    }
    await savePlaceholder(c.get('userId'), Number(v.apartment_id), v.key, v.lang, String(v.value ?? ''));
  }
  return c.json({ ok: true, saved: values.length });
});

router.get('/api/messaging/preview', async (c) => {
  const days = Math.min(Number(c.req.query('days')) || 7, 60);
  return c.json(await previewMessages(c.get('userId'), days));
});

// Quick reply for one booking. Body: { key, send?: boolean } — without send: true it only renders.
router.post('/api/messaging/reply/:bookingId', async (c) => {
  const { key, send } = await c.req.json();
  if (!key) return c.json({ error: 'key required' }, 400);
  try {
    return c.json(await replyToBooking(c.get('userId'), c.req.param('bookingId'), String(key), send === true));
  } catch (e: any) {
    if (e instanceof MessagingError) return c.json({ error: e.message, code: e.code }, e.status);
    return c.json({ error: e.message }, 400);
  }
});

// --- Guest inbox. Every route checks that the booking belongs to the signed-in owner. ---

function inboxError(c: Context, e: unknown) {
  if (e instanceof MessagingError) return c.json({ error: e.message, code: e.code }, e.status);
  console.error('Guest inbox error:', e instanceof Error ? e.message : e);
  return c.json({ error: 'Unexpected error', code: 'internal' }, 500);
}

// Conversations, unanswered first. ?page=1&refresh=1
router.get('/api/messaging/conversations', async (c) => {
  try {
    const page = Math.max(1, Math.trunc(Number(c.req.query('page'))) || 1);
    return c.json(await listConversations(c.get('userId'), page, c.req.query('refresh') === '1'));
  } catch (e) { return inboxError(c, e); }
});

// One conversation. :booking is a Smoobu reservation id or a Kozy booking id.
router.get('/api/messaging/conversations/:booking', async (c) => {
  try {
    return c.json(await getThread(c.get('userId'), c.req.param('booking')));
  } catch (e) { return inboxError(c, e); }
});

// Send exactly this text to the guest, once per requestId. Body: { text, requestId, subject?, templateKey? }
// Independent of the automatic off / dry_run / live mode, like a quick reply with send: true.
router.post('/api/messaging/conversations/:booking/send', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    return c.json(await sendManualReply(c.get('userId'), c.req.param('booking'), body || {}));
  } catch (e) { return inboxError(c, e); }
});

// Run now for the signed-in owner (same rules as the scheduler).
router.post('/api/messaging/run-mine', async (c) => c.json(await runMessaging(c.get('userId'))));

router.get('/api/messaging/log', async (c) => {
  const rows = await db.execute({
    sql: `SELECT smoobu_booking_id, template_key, mode, status, channel, apartment_id, guest_name, lang, send_at, error, created_at, body
          FROM message_log WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    args: [c.get('userId'), Math.min(Number(c.req.query('limit')) || 50, 200)],
  });
  return c.json({ log: rows.rows });
});

export default router;
