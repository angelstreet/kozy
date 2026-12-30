import db from '../db.js';
import { parisClock } from './engine.js';

export interface OutboxMessage { id: number; userId: string; phone: string | null; body: string }

/**
 * Only the latest queued message goes to a cleaner, so a link that comes back after days does not send them all:
 * - a reminder says "tomorrow": only right until the day before the cleaning (last part of its dedupe_key) ends;
 * - a planning (full or daily change) is replaced by a newer full planning for the same cleaner. A change past the
 *   end of that planning (21 days) is in one of the next weekly plannings, long before its day;
 * - a reminder waiting with a full planning: the planning already shows tomorrow;
 * - an invite is replaced by a newer one.
 * Reports to the owner are separate events: all of them are sent.
 */
export async function expireQueued(now = new Date()): Promise<number> {
  const { date: today } = parisClock(now);
  const reminders = await db.execute({
    sql: `UPDATE cleaner_message SET status = 'expired'
          WHERE status = 'queued' AND kind = 'reminder' AND dedupe_key LIKE '%:j1:%' AND substr(dedupe_key, -10) <= ?`,
    args: [today],
  });
  const plannings = await db.execute(`UPDATE cleaner_message SET status = 'expired'
    WHERE status = 'queued' AND kind = 'planning' AND EXISTS (
      SELECT 1 FROM cleaner_message n WHERE n.user_id = cleaner_message.user_id AND n.cleaner_id = cleaner_message.cleaner_id
        AND n.kind = 'planning' AND n.status IN ('queued', 'sent') AND n.id > cleaner_message.id AND n.dedupe_key LIKE 'live:planning:%')`);
  const repeated = await db.execute(`UPDATE cleaner_message SET status = 'expired'
    WHERE status = 'queued' AND kind IN ('reminder', 'invite') AND EXISTS (
      SELECT 1 FROM cleaner_message n WHERE n.user_id = cleaner_message.user_id AND n.cleaner_id = cleaner_message.cleaner_id
        AND n.status = 'queued' AND ((cleaner_message.kind = 'reminder' AND n.dedupe_key LIKE 'live:planning:%')
          OR (cleaner_message.kind = 'invite' AND n.kind = 'invite' AND n.id > cleaner_message.id)))`);
  return Number(reminders.rowsAffected) + Number(plannings.rowsAffected) + Number(repeated.rowsAffected);
}

/** The next few messages to send for these owners: small batches, so a QR code on screen never waits long.
 * One redirected to the owner's test number is headed with the cleaner's name. */
export async function queuedFor(userIds: string[], now = new Date()): Promise<OutboxMessage[]> {
  if (!userIds.length) return [];
  await expireQueued(now);
  const rows = (await db.execute({
    sql: `SELECT m.id, m.user_id, m.phone, m.body, cl.name, cl.phone AS cleaner_phone FROM cleaner_message m
          LEFT JOIN cleaner cl ON cl.id = m.cleaner_id
          WHERE m.status = 'queued' AND m.user_id IN (${userIds.map(() => '?').join(',')}) ORDER BY m.id LIMIT 4`,
    args: userIds,
  })).rows as any[];
  return rows.map((r) => ({
    id: Number(r.id), userId: String(r.user_id), phone: r.phone ?? null,
    body: r.name && r.phone !== r.cleaner_phone ? `[${r.name}]\n${r.body}` : String(r.body),
  }));
}
