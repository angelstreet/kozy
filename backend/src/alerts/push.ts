import { generateVAPIDKeys, sendNotification } from 'web-push';
import db from '../db.js';
import { decryptApiKey, encryptApiKey } from '../encryption.js';

export interface Note { title: string; body: string; /** Page to open, without a leading slash. */ page: string }
export type Lang = 'fr' | 'en';

/** Replaced in the tests. */
export const transport = { send: sendNotification };

const CONTACT = 'https://github.com/angelstreet/kozy'; // the push services require an address for the app

/** Only the browser makers' own push services: the server calls this address, so it cannot be anything a client sends. */
export function isPushService(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false;
  let url: URL;
  try { url = new URL(endpoint); } catch { return false; }
  return url.protocol === 'https:' && !url.port && !url.username
    && (url.hostname === 'fcm.googleapis.com' || /\.(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(url.hostname));
}

async function keys(): Promise<{ publicKey: string; privateKey: string }> {
  const read = async () => (await db.execute('SELECT public_key, private_key FROM push_key WHERE id = 1')).rows[0] as any;
  const open = (r: any) => { try { return { publicKey: String(r.public_key), privateKey: decryptApiKey(String(r.private_key)) }; } catch { return null; } };
  let row = await read();
  if (row && !open(row)) { // ENCRYPTION_KEY changed: this pair is lost. Devices see the new one and can be turned on again.
    await db.execute({ sql: 'DELETE FROM push_key WHERE private_key = ?', args: [row.private_key] });
    row = await read();
  }
  if (!row) {
    const made = generateVAPIDKeys();
    // Two first calls at once: the first pair stays, and both read it.
    await db.execute({ sql: 'INSERT OR IGNORE INTO push_key (id, public_key, private_key) VALUES (1, ?, ?)', args: [made.publicKey, encryptApiKey(made.privateKey)] });
    row = await read();
  }
  const pair = open(row);
  if (!pair) throw new Error('The push key cannot be read');
  return pair;
}

export const publicKey = async () => (await keys()).publicKey;

/** Sends to every device of this user, or to one of them. Returns how many push services took it. */
export async function pushTo(userId: string, note: (lang: Lang) => Note, endpoint?: string): Promise<number> {
  const devices = (await db.execute({
    sql: `SELECT endpoint, p256dh, auth, lang FROM push_subscription WHERE user_id = ? ${endpoint ? 'AND endpoint = ?' : ''} ORDER BY created_at DESC LIMIT 20`,
    args: endpoint ? [userId, endpoint] : [userId],
  })).rows as any[];
  if (!devices.length) return 0;
  const vapidDetails = { subject: CONTACT, ...(await keys()) };
  const taken = await Promise.all(devices.map(async (d) => {
    try {
      await transport.send({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify(note(d.lang === 'en' ? 'en' : 'fr')),
        { vapidDetails, TTL: 24 * 3600, urgency: 'high', timeout: 10_000 });
      return 1;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) { // the device turned notifications off
        await db.execute({ sql: 'DELETE FROM push_subscription WHERE endpoint = ?', args: [d.endpoint] });
      } else {
        console.error(`push failed: ${e?.statusCode ?? e?.message}`);
      }
      return 0;
    }
  }));
  return taken.reduce((a: number, b) => a + b, 0);
}
