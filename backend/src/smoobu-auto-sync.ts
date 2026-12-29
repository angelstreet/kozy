import db from './db.js';
import { decryptApiKey } from './encryption.js';
import { parseSmoobuCredentials } from './smoobu-client.js';
import { applyReservations, fetchForSync, hasNoBooking } from './smoobu-sync.js';

/** user_settings key: when this account's bookings were last brought from Smoobu (ISO date). */
const LAST_SYNC = 'smoobu_last_sync';
/** The scheduler ticks every 10 minutes; under an hour, so the sixth tick is never just too early. */
const EVERY_MS = 55 * 60_000;
/** For all the pages of one account: the scheduler's call has to answer. */
const FETCH_MS = 30_000;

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
async function syncAccount(userId: string, encryptedKey: string, now: Date) {
  const creds = parseSmoobuCredentials(decryptApiKey(encryptedKey));
  const homes = (await db.execute({
    sql: 'SELECT id, smoobu_apartment_id FROM property WHERE user_id = ? AND smoobu_apartment_id IS NOT NULL',
    args: [userId],
  })).rows as any[];
  let allHistory = false;
  for (const h of homes) allHistory ||= await hasNoBooking(Number(h.id));
  const reservations = await fetchForSync(creds, allHistory, AbortSignal.timeout(FETCH_MS));
  const properties = [];
  for (const h of homes) properties.push(await applyReservations(Number(h.id), reservations, Number(h.smoobu_apartment_id)));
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
  for (const u of users) {
    const userId = String(u.user_id);
    try {
      const last = await lastSmoobuSync(userId);
      if (last && now.getTime() - Date.parse(last) < EVERY_MS) continue;
      results.push(await syncAccount(userId, String(u.secret), now));
    } catch (e: any) {
      console.error(`Smoobu sync failed for ${userId}:`, e.message);
      results.push({ userId, error: e.message });
    }
  }
  return results;
}
