import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// A throwaway SQLite file: db.ts reads the URL when first imported, so set it before the dynamic imports.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-migrate-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
const { default: db, initDB } = await import('../db.js');
const { migrateCleaning } = await import('./add_cleaning.js');
const { sendPlannings } = await import('../cleaning/engine.js');

await initDB();
await db.execute('ALTER TABLE property ADD COLUMN user_id TEXT');
await migrateCleaning();
await migrateCleaning(); // idempotent

const stamps = async () => (await db.execute(
  'SELECT id, planning_week_sent FROM cleaner ORDER BY id',
)).rows.map((r: any) => [Number(r.id), r.planning_week_sent]);

test("old cleaner_planning_week_sent is copied when the column is added, so Sunday 19:30 sends nothing", async () => {
  await db.execute("INSERT INTO property (id, name, user_id, cleaning_label) VALUES (1, 'Cave', 'u2', 'Cave'), (2, 'Grange', 'u9', 'Grange')");
  await db.execute(`INSERT INTO cleaner (id, name, phone, owner_id) VALUES
    (20, 'Nora', '+33600000020', 'u2'), (21, 'Ines', '+33600000021', 'u2'), (22, 'Olga', '+33600000022', 'u9')`);
  // Upcoming dates: without the copied week, Sunday 19:30 would send to Nora and Ines.
  await db.execute(`INSERT INTO cleaning_task (property_id, date, status, assigned_to) VALUES
    (1, '2026-12-02', 'pending', 20), (1, '2026-12-09', 'pending', 20), (1, '2026-12-16', 'pending', 20),
    (1, '2026-12-03', 'pending', 21), (1, '2026-12-10', 'pending', 21), (1, '2026-12-17', 'pending', 21),
    (2, '2026-12-04', 'pending', 22), (2, '2026-12-11', 'pending', 22), (2, '2026-12-18', 'pending', 22)`);
  await db.execute("INSERT INTO user_settings (user_id, key, value) VALUES ('u2', 'cleaner_planning_week_sent', '2026-11-29')");

  // The column was added at startup, before this key existed. Drop it so the migration adds it again.
  await db.execute('ALTER TABLE cleaner DROP COLUMN planning_week_sent');
  await migrateCleaning();

  assert.deepEqual(await stamps(), [[20, '2026-11-29'], [21, '2026-11-29'], [22, null]]);
  // 29 Nov 2026 19:30 Paris. The week was already sent under the old key.
  assert.equal(await sendPlannings('u2', new Date('2026-11-29T18:30:00Z'), 'dry_run', null), 0);
  assert.equal(Number((await db.execute(
    "SELECT COUNT(*) AS n FROM cleaner_message WHERE user_id = 'u2'",
  )).rows[0].n), 0);

  // A later run does not overwrite a week a cleaner already has, and does not restamp from the key.
  await db.execute("UPDATE cleaner SET planning_week_sent = '2026-12-06' WHERE id = 21");
  await db.execute("UPDATE user_settings SET value = '2099-01-01' WHERE user_id = 'u2' AND key = 'cleaner_planning_week_sent'");
  await migrateCleaning();
  assert.deepEqual(await stamps(), [[20, '2026-11-29'], [21, '2026-12-06'], [22, null]]);
});
