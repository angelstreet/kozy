import db from './db.js';
import { decryptApiKey } from './encryption.js';
import { parseSmoobuCredentials } from './smoobu-client.js';
import { applyReservations, fetchForSync, hasNoBooking } from './smoobu-sync.js';

/** user_settings key: when this account's bookings were last brought from Smoobu (ISO date). */
const LAST_SYNC = 'smoobu_last_sync';
/** The scheduler ticks every 10 minutes; under an hour, so the sixth tick is never just too early. */
const EVERY_MS = 55 * 60_000;
/** For all the accounts of one tick: the scheduler's call has to answer within the 60 s of the function. */
const TICK_MS = 30_000;
/** For all the pages of one account, so that a slow one leaves time for the next. */
const FETCH_MS = 20_000;

export async function lastSmoobuSync(userId: string): Promise<string | null> {
  const row = (await db.execute({ sql: 'SELECT value FROM user_settings WHERE user_id = ? AND key = ?', args: [userId, LAST_SYNC] })).rows[0] as any;
  return row?.value ?? null;
}

export async function markSmoobuSync(userId: string, now = new Date()) {
  await db.execute({
    sql: `INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, datetime('now'))
          ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [userId, LAST_SYNC, now.toISOString()],
  });
}

/** One account: the reservations are fetched once and shared by its homes. */
async function syncAccount(userId: string, encryptedKey: string, now: Date, withinMs: number) {
  const creds = parseSmoobuCredentials(decryptApiKey(encryptedKey));
  const homes = (await db.execute({
    sql: 'SELECT id, smoobu_apartment_id FROM property WHERE user_id = ? AND smoobu_apartment_id IS NOT NULL',
    args: [userId],
  })).rows as any[];
  // The whole history once per home and apartment: a home that never had a stay would ask for it every hour.
  const asked = new Set((await db.execute({ sql: "SELECT key FROM user_settings WHERE user_id = ? AND key LIKE 'smoobu_history_%'", args: [userId] })).rows.map((r: any) => String(r.key)));
  const historyKey = (h: any) => `smoobu_history_${h.id}_${h.smoobu_apartment_id}`;
  const fresh = [];
  for (const h of homes) if (!asked.has(historyKey(h)) && await hasNoBooking(Number(h.id))) fresh.push(h);
  const reservations = await fetchForSync(creds, fresh.length > 0, AbortSignal.timeout(withinMs));
  const properties = [];
  for (const h of homes) properties.push(await applyReservations(Number(h.id), reservations, Number(h.smoobu_apartment_id)));
  for (const h of fresh) {
    await db.execute({ sql: "INSERT OR IGNORE INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, datetime('now'))", args: [userId, historyKey(h), now.toISOString()] });
  }
  await markSmoobuSync(userId, now);
  return { userId, properties: properties.map(({ propertyId, created, updated }) => ({ propertyId, created, updated })) };
}

/**
 * Called on every scheduler tick: syncs each account with a home linked to Smoobu, about once an hour.
 * One account failing is reported and does not stop the others; it is tried again on the next tick.
 */
export async function syncSmoobuForAll(now = new Date()) {
  const users = (await db.execute(`SELECT DISTINCT p.user_id, u.smoobu_api_key_encrypted AS secret FROM property p
    JOIN user u ON u.id = p.user_id
    WHERE p.smoobu_apartment_id IS NOT NULL AND u.smoobu_api_key_encrypted IS NOT NULL`)).rows as any[];
  const results = [];
  const stopAt = Date.now() + TICK_MS;
  for (const u of users) {
    const left = stopAt - Date.now();
    if (left < 1000) break; // the others are still due: the next tick takes them
    const userId = String(u.user_id);
    try {
      const last = await lastSmoobuSync(userId);
      if (last && now.getTime() - Date.parse(last) < EVERY_MS) continue;
      results.push(await syncAccount(userId, String(u.secret), now, Math.min(FETCH_MS, left)));
    } catch (e: any) {
      console.error(`Smoobu sync failed for ${userId}:`, e.message);
      results.push({ userId, error: e.message });
    }
  }
  return results;
}
