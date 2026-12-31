import db from '../db.js';

/**
 * The deposit of a paid booking, an amount blocked on the guest's card around the stay.
 * - deposit_status: empty (not yet) -> held -> released | keeping -> kept. Also refused (by the card: the guest can use another),
 *   waived (the owner lets them in without), skipped (booking cancelled), lost (the block ended before a part was kept), ended.
 * - deposit_id: Stripe's name of the block, deposit_until: when it ends by itself, deposit_old: one it replaced, still to release.
 * - deposit_try: number of the last block asked for, deposit_trying: when, until its answer is known. deposit_fails: tries without an answer,
 *   deposit_told: the owner knows about them. deposit_session: the page where the guest uses another card.
 * - deposit_lease: a server is working on it. deposit_at: last change. deposit_reminded: the owner was told that it is about to be released.
 * - deposit_due, deposit_tried, deposit_owner_due, deposit_owner_tried: emails to send, like mail_due and mail_tried.
 */
export async function migrateBookingDeposit() {
  const has = new Set((await db.execute('PRAGMA table_info(booking_request)')).rows.map((r: any) => r.name));
  for (const column of ['deposit_status', 'deposit_id', 'deposit_until', 'deposit_old', 'deposit_try INTEGER NOT NULL DEFAULT 1', 'deposit_trying', 'deposit_fails INTEGER NOT NULL DEFAULT 0', 'deposit_told', 'deposit_session', 'deposit_lease', 'deposit_at',
    'deposit_reminded', 'deposit_kept INTEGER', 'deposit_reason', 'deposit_photos', 'deposit_due', 'deposit_tried', 'deposit_owner_due', 'deposit_owner_tried']) {
    const name = column.split(' ')[0];
    if (has.has(name)) continue;
    try {
      await db.execute(`ALTER TABLE booking_request ADD COLUMN ${column.includes(' ') ? column : `${column} TEXT`}`);
    } catch (e: any) {
      if (!/duplicate column/i.test(String(e?.message))) throw e; // another instance starting at the same time added it
    }
  }
}
