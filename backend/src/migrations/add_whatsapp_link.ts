import db from '../db.js';

/**
 * whatsapp_link: one row per owner who links their own WhatsApp (QR code), kept up to date by the sender
 * (scripts/whatsapp/sender.mjs). The session keys stay on the sender's machine, never here.
 * - state: off | linking | connected | down (reconnecting by itself) | logged_out (scan again).
 * - command: what the owner just asked for ('link' | 'unlink'), handed to the sender on its next sync.
 * - qr: PNG data URL while linking, cleared as soon as the state changes.
 * The row '_sender' only holds the time the sender last called (seen_at, epoch ms).
 */
export async function migrateWhatsappLink() {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS whatsapp_link (
      user_id TEXT PRIMARY KEY,
      state TEXT NOT NULL DEFAULT 'off',
      command TEXT,
      phone TEXT,
      qr TEXT,
      error TEXT,
      seen_at INTEGER
    )
  `);
}
