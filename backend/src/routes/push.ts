import { Hono } from 'hono';
import db from '../db.js';
import { emailOn } from '../alerts/email.js';
import { isPushService, publicKey, pushTo } from '../alerts/push.js';

const router = new Hono<{ Variables: { userId: string } }>();

/** What the app needs to turn notifications on, and whether alerts also go by email. */
router.get('/api/push', async (c) => c.json({ publicKey: await publicKey(), email: emailOn() }));

/** This device says yes, or says it is still there. `hello` sends it a first notification. */
router.post('/api/push', async (c) => {
  const { subscription, lang, hello } = await c.req.json().catch(() => ({}));
  const { endpoint, keys } = subscription ?? {};
  const key = (k: unknown, min: number, max: number) => typeof k === 'string' && k.length >= min && k.length <= max && /^[\w-]+=*$/.test(k);
  if (!isPushService(endpoint) || !key(keys?.p256dh, 80, 100) || !key(keys?.auth, 16, 40)) return c.json({ error: 'Not a valid subscription' }, 400);
  const userId = c.get('userId');
  await db.execute({
    // Another account on the same browser takes the device over.
    sql: `INSERT INTO push_subscription (endpoint, user_id, p256dh, auth, lang) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, lang = excluded.lang`,
    args: [endpoint, userId, keys.p256dh, keys.auth, lang === 'en' ? 'en' : 'fr'],
  });
  if (!hello) return c.json({ ok: true });
  const taken = await pushTo(userId, (l) => (l === 'fr'
    ? { title: 'Notifications activées', body: 'Kozy vous préviendra ici si WhatsApp se délie.', page: 'more#whatsapp' }
    : { title: 'Notifications are on', body: 'Kozy will tell you here if WhatsApp loses its link.', page: 'more#whatsapp' }), endpoint);
  return taken ? c.json({ ok: true }) : c.json({ error: 'The notification could not be sent' }, 502);
});

router.delete('/api/push', async (c) => {
  const { endpoint } = await c.req.json().catch(() => ({}));
  await db.execute({ sql: 'DELETE FROM push_subscription WHERE endpoint = ? AND user_id = ?', args: [String(endpoint ?? ''), c.get('userId')] });
  return c.json({ ok: true });
});

export default router;
