import db from '../db.js';

/**
 * What signing and paying adds to a booking request. More values of its status:
 * approved -> booking (card blocked, being booked) -> confirmed | gone (dates taken) | failed (card not charged): the last two cost nothing.
 * - contract: JSON of the text the guest signed. session_id, payment_id, customer_id: Stripe's names for this payment.
 * - smoobu_id: the reservation made for it, never for a test. claimed_at: when a server last began working on it.
 * - began_at: when the card was blocked, empty once the owner was told that the booking is stuck.
 * - owner_due, owner_tried: like mail_due and mail_tried, for the owner's own email after a payment.
 */
export async function migrateBookingPayment() {
  const has = new Set((await db.execute('PRAGMA table_info(booking_request)')).rows.map((r: any) => r.name));
  for (const column of ['contract', 'signed_at', 'session_id', 'payment_id', 'customer_id', 'smoobu_id INTEGER', 'claimed_at', 'began_at', 'paid_at', 'owner_due', 'owner_tried', 'mail_tried']) {
    const [name, type = 'TEXT'] = column.split(' ');
    if (has.has(name)) continue;
    try {
      await db.execute(`ALTER TABLE booking_request ADD COLUMN ${name} ${type}`);
    } catch (e: any) {
      if (!/duplicate column/i.test(String(e?.message))) throw e; // another instance starting at the same time added it
    }
  }
}
