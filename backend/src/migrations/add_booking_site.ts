import db from '../db.js';

/**
 * booking_site: the public booking website of one home (docs/DIRECT-BOOKING-SITES.md). Off until the owner turns it on.
 * - slug: first part of its address, unique over all owners.
 * - content: JSON, see sites/content.ts. discount: percent under the Smoobu price. Amounts are whole euros.
 * - preview_token: lets the owner look at a site that is still off.
 * booking_site_photo: its pictures, kept here so that they do not depend on Airbnb or on another service.
 */
export async function migrateBookingSite() {
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS booking_site (
      property_id INTEGER PRIMARY KEY REFERENCES property(id),
      slug TEXT NOT NULL UNIQUE,
      enabled INTEGER NOT NULL DEFAULT 0,
      content TEXT NOT NULL,
      discount INTEGER NOT NULL DEFAULT 10,
      cleaning_fee INTEGER NOT NULL DEFAULT 0,
      deposit INTEGER NOT NULL DEFAULT 0,
      min_nights INTEGER NOT NULL DEFAULT 1,
      preview_token TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS booking_site_photo (
      id TEXT PRIMARY KEY,
      property_id INTEGER NOT NULL REFERENCES property(id),
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_booking_site_photo_property ON booking_site_photo(property_id);
  `);
}
