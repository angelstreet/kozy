import db from '../db.js';

/**
 * Kozy's own prices: computed and shown every day, and sent to Smoobu for the homes whose owner turned that on.
 * - pricing_settings: the owner's usual, lowest and highest price for a property (all 0 = none set, only the
 *   cleaning fee is), and the cleaning fee included in the total of each stay.
 * - pricing_snapshot: one row per property × day it was computed × night. Keeps, side by side, the price shown
 *   in Smoobu, Kozy's price, PriceLabs' price and the market around, so the comparison survives the end of the
 *   PriceLabs subscription.
 * - user.pricelabs_api_key_encrypted: the owner's PriceLabs key, encrypted like the Smoobu one.
 */
export async function migratePricing() {
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS pricing_settings (
      property_id INTEGER PRIMARY KEY,
      base_price INTEGER NOT NULL,
      min_price INTEGER NOT NULL,
      max_price INTEGER NOT NULL,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS pricing_snapshot (
      property_id INTEGER NOT NULL,
      snapshot_date TEXT NOT NULL,
      stay_date TEXT NOT NULL,
      available INTEGER NOT NULL,
      smoobu_price REAL,
      smoobu_min_stay INTEGER,
      kozy_price INTEGER NOT NULL,
      kozy_raw INTEGER NOT NULL,
      kozy_reasons TEXT NOT NULL DEFAULT '',
      pricelabs_price REAL,
      pricelabs_raw REAL,
      pricelabs_min_stay INTEGER,
      pricelabs_demand TEXT,
      market_p25 REAL,
      market_p50 REAL,
      market_p75 REAL,
      market_p90 REAL,
      PRIMARY KEY (property_id, snapshot_date, stay_date)
    );
    CREATE TABLE IF NOT EXISTS pricing_run (
      property_id INTEGER NOT NULL,
      snapshot_date TEXT NOT NULL,
      rails_source TEXT NOT NULL,
      base_price INTEGER NOT NULL,
      min_price INTEGER NOT NULL,
      max_price INTEGER NOT NULL,
      pricelabs TEXT NOT NULL,
      history_nights INTEGER NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (property_id, snapshot_date)
    );
  `);
  // PriceLabs' own lowest / usual / highest, as last read: kept so that a day when PriceLabs is silent prices the same way.
  await db.execute(`CREATE TABLE IF NOT EXISTS pricelabs_rails (
    property_id INTEGER PRIMARY KEY, base_price INTEGER NOT NULL, min_price INTEGER NOT NULL, max_price INTEGER NOT NULL)`);
  // The reservations last read from Smoobu (references, dates and prices, never the guest, as JSON), one row per property:
  // used again when a later read fails the same day.
  await db.execute(`CREATE TABLE IF NOT EXISTS pricing_booking_history (
    property_id INTEGER PRIMARY KEY, read_on TEXT NOT NULL, history TEXT NOT NULL)`);
  // Sending to Smoobu. pricing_push: off (no row) / dry_run / live per home. pricing_send_run: one row per attempt.
  // pricing_change: the settings before and after each change by the owner, whole, as JSON.
  // pricing_send_log: one row per night, what it was and what it became; rows of a real send are never deleted.
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS pricing_push (
      property_id INTEGER PRIMARY KEY, mode TEXT NOT NULL DEFAULT 'off', updated_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS pricing_send_run (
      id INTEGER PRIMARY KEY AUTOINCREMENT, property_id INTEGER NOT NULL, day TEXT NOT NULL, mode TEXT NOT NULL, started_by TEXT NOT NULL,
      status TEXT NOT NULL, error TEXT, detail TEXT, sent INTEGER NOT NULL DEFAULT 0, held INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS idx_pricing_send_run ON pricing_send_run (property_id, day);
    CREATE TABLE IF NOT EXISTS pricing_send_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, property_id INTEGER NOT NULL, apartment INTEGER NOT NULL,
      stay_date TEXT NOT NULL, old_price REAL, new_price INTEGER NOT NULL, old_min_stay INTEGER, new_min_stay INTEGER,
      reasons TEXT NOT NULL DEFAULT '', result TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS idx_pricing_send_log ON pricing_send_log (property_id, stay_date);
    CREATE TABLE IF NOT EXISTS pricing_change (
      id INTEGER PRIMARY KEY AUTOINCREMENT, property_id INTEGER NOT NULL, source TEXT NOT NULL, before TEXT NOT NULL, after TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS idx_pricing_change ON pricing_change (property_id, id);
  `);
  await addColumn('pricing_settings', 'min_stay', 'INTEGER');
  await addColumn('pricing_settings', 'seasons', 'TEXT');
  // How far each pricing step may go, as JSON (pricing/rules.ts). Empty = the usual rules.
  await addColumn('pricing_settings', 'rules', 'TEXT');
  // The owner's own dates (pricing/dates.ts) and the minimum stays by kind of night (pricing/stays.ts), as JSON. Empty = none.
  await addColumn('pricing_settings', 'dates', 'TEXT');
  await addColumn('pricing_settings', 'stays', 'TEXT');
  // Raised at each change of the settings: a change worked out from older ones is refused (writeSettings in pricing/log.ts).
  await addColumn('pricing_settings', 'revision', 'INTEGER NOT NULL DEFAULT 0');
  // The settings the owner last approved a list under, as JSON: a live home's prices follow these. Empty = the ones saved.
  await addColumn('pricing_push', 'approved', 'TEXT');
  // Which settings the day's prices were worked out with (versionOf in pricing/settings.ts).
  await addColumn('pricing_run', 'settings_version', 'TEXT');
  // Last year's price Kozy starts from, and what a guest paid that night last year: shown on the prices calendar.
  await addColumn('pricing_snapshot', 'base_price', 'INTEGER');
  await addColumn('pricing_snapshot', 'last_year_price', 'INTEGER');
  await addColumn('user', 'pricelabs_api_key_encrypted', 'TEXT');
  await addColumn('pricing_settings', 'cleaning_fee', 'INTEGER NOT NULL DEFAULT 0');
  // 0 = Smoobu did not give the booking days that time: the prices were computed without the pace, to be done again.
  await addColumn('pricing_run', 'booking_days', 'INTEGER NOT NULL DEFAULT 1');
}

async function addColumn(table: string, column: string, type: string) {
  const cols = (await db.execute(`PRAGMA table_info(${table})`)).rows.map((c: any) => c[1] || c.name);
  if (cols.includes(column)) return;
  // Two first starts at once: the second finds the column already there.
  await db.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`).catch((e) => {
    if (!/duplicate column/i.test(String(e?.message))) throw e;
  });
}
