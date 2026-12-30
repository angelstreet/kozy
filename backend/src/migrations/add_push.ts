import db from '../db.js';

/**
 * Notifications on the owner's devices. Safe to run on every startup.
 * - push_subscription: one row per browser that said yes. endpoint is the browser maker's address for it.
 * - push_key: this deployment's own key pair (one row), made on first use; private_key is encrypted.
 */
export async function migratePush() {
  await db.execute(`CREATE TABLE IF NOT EXISTS push_subscription (
    endpoint TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    lang TEXT NOT NULL DEFAULT 'fr',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  await db.execute('CREATE INDEX IF NOT EXISTS idx_push_subscription_user ON push_subscription(user_id)');
  await db.execute('CREATE TABLE IF NOT EXISTS push_key (id INTEGER PRIMARY KEY CHECK (id = 1), public_key TEXT NOT NULL, private_key TEXT NOT NULL)');
}
