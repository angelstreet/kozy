import db from '../db.js';

/**
 * Cleaning tasks that follow Smoobu bookings, and the WhatsApp messages cleaners get.
 * - cleaning_task gains booking_ref (Smoobu reservation id, the stable key across syncs) and the
 *   time window: start_time on the check-out day, next guests' arrival day, time and count.
 * - property.cleaning_label / cleaning_show_guests: how the place is named in a cleaner's planning
 *   ("Haut", "Bas", "Villa") and whether the next guests' count is shown ("3(8)").
 * - cleaner.link_token: opens the cleaner's schedule page without a login.
 * - cleaner.owner_id: the owner (Clerk user) who added her; owner screens and APIs only show their own cleaners.
 * - cleaner.clerk_user_id: the Kozy account the cleaner created from her invite link (role 'cleaner').
 * - cleaner.credit_paid / credit_used / credit_as_of: prepaid packs ("9/12" in the planning). Used grows by 1
 *   per cleaning after credit_as_of, 2 on Sunday or a public holiday. NULL paid = paid per cleaning, no counter.
 * - cleaner_message: outbox. the WhatsApp sender (scripts/whatsapp) gets 'queued' rows, sends them and marks them
 *   sent / failed. dry_run rows are only shown to the owner. dedupe_key stops repeats.
 */
export async function migrateCleaning() {
  const taskCols = (await db.execute('PRAGMA table_info(cleaning_task)')).rows.map((c: any) => c.name ?? c[1]);
  const add = async (col: string, type: string) => {
    if (!taskCols.includes(col)) await db.execute(`ALTER TABLE cleaning_task ADD COLUMN ${col} ${type}`);
  };
  await add('booking_ref', 'TEXT');
  await add('start_time', 'TEXT');
  await add('next_arrival', 'TEXT');
  await add('next_checkin', 'TEXT');
  await add('next_guests', 'INTEGER');
  await add('started_at', 'TEXT');
  await add('finished_at', 'TEXT');
  await add('finish_note', 'TEXT');
  await db.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_cleaning_task_booking_ref ON cleaning_task(property_id, booking_ref)');

  const propCols = (await db.execute('PRAGMA table_info(property)')).rows.map((c: any) => c.name ?? c[1]);
  if (!propCols.includes('cleaning_label')) await db.execute('ALTER TABLE property ADD COLUMN cleaning_label TEXT');
  // How the evening reminder names the place: "en haut", "à la villa" (default: 'en ' + lowercased label).
  if (!propCols.includes('cleaning_place')) await db.execute('ALTER TABLE property ADD COLUMN cleaning_place TEXT');
  if (!propCols.includes('cleaning_show_guests')) await db.execute('ALTER TABLE property ADD COLUMN cleaning_show_guests INTEGER DEFAULT 0');

  const cleanerCols = (await db.execute('PRAGMA table_info(cleaner)')).rows.map((c: any) => c.name ?? c[1]);
  if (!cleanerCols.includes('link_token')) {
    await db.execute('ALTER TABLE cleaner ADD COLUMN link_token TEXT');
    await db.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_cleaner_link_token ON cleaner(link_token)');
  }
  if (!cleanerCols.includes('owner_id')) {
    await db.execute('ALTER TABLE cleaner ADD COLUMN owner_id TEXT');
    await db.execute(`UPDATE cleaner SET owner_id = (SELECT p.user_id FROM property_cleaner pc JOIN property p ON p.id = pc.property_id
      WHERE pc.cleaner_id = cleaner.id AND p.user_id IS NOT NULL LIMIT 1) WHERE owner_id IS NULL`);
  }
  if (!cleanerCols.includes('clerk_user_id')) {
    await db.execute('ALTER TABLE cleaner ADD COLUMN clerk_user_id TEXT');
    await db.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_cleaner_clerk_user ON cleaner(clerk_user_id)');
  }
  // planning_due: 'evening' (send at 19:00), 'now' (change for today or tomorrow), 'force' (owner: send now).
  if (!cleanerCols.includes('planning_due')) await db.execute('ALTER TABLE cleaner ADD COLUMN planning_due TEXT');
  // planning_week_sent: the Sunday this cleaner last got the weekly planning (replaces the per-owner
  // user_settings key 'cleaner_planning_week_sent', which one cleaner's send used up for all).
  // Copy that key onto each of the owner's cleaners when the column appears, so a deploy on Sunday
  // evening does not send the week again. Idempotent: a non-null week is left as it is, and a later
  // run does not enter here, so a cleaner added afterwards is not stamped with the old week.
  if (!cleanerCols.includes('planning_week_sent')) {
    await db.execute('ALTER TABLE cleaner ADD COLUMN planning_week_sent TEXT');
    await db.execute(`UPDATE cleaner SET planning_week_sent = (
        SELECT value FROM user_settings WHERE user_id = cleaner.owner_id AND key = 'cleaner_planning_week_sent'
      )
      WHERE planning_week_sent IS NULL AND owner_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM user_settings
          WHERE user_id = cleaner.owner_id AND key = 'cleaner_planning_week_sent' AND value IS NOT NULL
        )`);
  }
  // planning_daily_checked: the day the 08:00 daily planning pass last looked at this cleaner (sent or not).
  if (!cleanerCols.includes('planning_daily_checked')) await db.execute('ALTER TABLE cleaner ADD COLUMN planning_daily_checked TEXT');
  // The dates a cleaner was last told, per flat (PlanSnapshot JSON), written with every planning queued.
  // The daily pass compares the current plan with it and sends only what changed. mode: the cleaner_messages_mode
  // it was written under (a dry_run planning told her nothing).
  await db.execute(`
    CREATE TABLE IF NOT EXISTS cleaner_plan_sent (
      cleaner_id INTEGER PRIMARY KEY,
      sent_at TEXT NOT NULL,
      plan_json TEXT NOT NULL,
      mode TEXT
    )
  `);
  if (!cleanerCols.includes('credit_paid')) {
    await db.execute('ALTER TABLE cleaner ADD COLUMN credit_paid INTEGER');
    await db.execute('ALTER TABLE cleaner ADD COLUMN credit_used INTEGER');
    await db.execute('ALTER TABLE cleaner ADD COLUMN credit_as_of TEXT');
  }

  // The cleaning itself (cleaner app): checklist per property, ticked per task, photos, reports, stock.
  // Photos are resized JPEGs (~100 KB) kept in the DB as base64, served only to the owner or the property's cleaner.
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS checklist_step (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id INTEGER NOT NULL,
      room TEXT NOT NULL,
      label TEXT NOT NULL,
      needs_photo INTEGER NOT NULL DEFAULT 0,
      ref_photo_id INTEGER,
      position INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS task_step (
      task_id INTEGER NOT NULL,
      step_id INTEGER NOT NULL,
      done_at TEXT,
      photo_id INTEGER,
      PRIMARY KEY (task_id, step_id)
    );
    CREATE TABLE IF NOT EXISTS cleaning_photo (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id INTEGER NOT NULL,
      task_id INTEGER,
      mime TEXT NOT NULL,
      data TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cleaning_report (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id INTEGER NOT NULL,
      task_id INTEGER,
      cleaner_id INTEGER,
      type TEXT NOT NULL,
      what TEXT NOT NULL,
      note TEXT,
      photo_id INTEGER,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT DEFAULT (datetime('now')),
      resolved_at TEXT
    );
    CREATE TABLE IF NOT EXISTS stock_item (
      property_id INTEGER NOT NULL,
      item TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (property_id, item)
    );
    CREATE TABLE IF NOT EXISTS stock_level (
      property_id INTEGER NOT NULL,
      item TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'ok',
      cleaner_id INTEGER,
      updated_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (property_id, item)
    );
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS cleaner_message (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      cleaner_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      dedupe_key TEXT NOT NULL UNIQUE,
      phone TEXT,
      body TEXT NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      sent_at TEXT
    )
  `);
}
