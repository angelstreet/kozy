import db from '../db.js';

/**
 * booking_request: a guest asks to stay (docs/DIRECT-BOOKING-SITES.md). Times are ISO texts in UTC, amounts whole euros.
 * - status: pending -> approved | declined | expired (no answer in time); approved -> lapsed (not paid in time).
 * - the prices are those the guest saw and agreed to; test: asked through the preview link of a site that is off.
 * - mail_due: the email this change still has to send, empty once it is gone; mail_tried: the last try.
 */
export async function migrateBookingRequest() {
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS booking_request (
      id TEXT PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES property(id),
      status TEXT NOT NULL DEFAULT 'pending',
      test INTEGER NOT NULL DEFAULT 0,
      checkin TEXT NOT NULL,
      checkout TEXT NOT NULL,
      adults INTEGER NOT NULL,
      children INTEGER NOT NULL DEFAULT 0,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      address TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      lang TEXT NOT NULL,
      rent INTEGER NOT NULL,
      cleaning INTEGER NOT NULL,
      total INTEGER NOT NULL,
      deposit INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      answer_by TEXT NOT NULL,
      answered_at TEXT,
      pay_by TEXT,
      mail_due TEXT,
      mail_tried TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_booking_request_property ON booking_request(property_id, status);
  `);
}
