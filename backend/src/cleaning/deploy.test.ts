import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// A throwaway SQLite file: db.ts reads the URL when first imported, so set it before the dynamic imports.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-deploy-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
const { default: db, initDB } = await import('../db.js');
const { migrateCleaning } = await import('../migrations/add_cleaning.js');
const { dailyPlannings, sendPlannings } = await import('./engine.js');

await initDB();
await db.execute('ALTER TABLE property ADD COLUMN user_id TEXT');
await migrateCleaning();

// Paris is UTC+1 in winter.
const paris = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+01:00`);

test('no snapshot on a weekday is seeded silently; the next day a changed date sends the delta', async () => {
  await db.execute("INSERT INTO property (id, name, user_id, cleaning_label) VALUES (1, 'Studio', 'u-seed', 'Studio')");
  await db.execute("INSERT INTO cleaner (id, name, phone) VALUES (8, 'Maya', '+33600000008')");
  await db.execute(`INSERT INTO cleaning_task (property_id, date, status, assigned_to) VALUES
    (1, '2026-12-03', 'pending', 8), (1, '2026-12-10', 'pending', 8)`);
  const bodies = async () => (await db.execute(
    "SELECT body FROM cleaner_message WHERE cleaner_id = 8 AND kind = 'planning' ORDER BY id",
  )).rows.map((r: any) => String(r.body));

  // Monday 30 nov 2026, 08:10 Paris. No cleaner_plan_sent row: record the plan, send nothing.
  assert.equal(await dailyPlannings('u-seed', paris('2026-11-30', '08:10'), 'dry_run', null), 0);
  assert.deepEqual(await bodies(), []);
  const snap = (await db.execute('SELECT plan_json, mode FROM cleaner_plan_sent WHERE cleaner_id = 8')).rows[0] as any;
  assert.equal(snap.mode, 'dry_run');
  assert.deepEqual(JSON.parse(snap.plan_json), [{ label: 'Studio', dates: ['2026-12-03', '2026-12-10'] }]);

  await db.execute("INSERT INTO cleaning_task (property_id, date, status, assigned_to) VALUES (1, '2026-12-15', 'pending', 8)");
  assert.equal(await dailyPlannings('u-seed', paris('2026-12-01', '08:10'), 'dry_run', null), 1);
  assert.deepEqual(await bodies(), ['Bonjour,\nStudio : 15 déc ajouté']);
});

test('Sunday with no upcoming dates does not stamp the week; dates added later that Sunday send once', async () => {
  await db.execute("INSERT INTO property (id, name, user_id, cleaning_label) VALUES (2, 'Loft', 'u-empty', 'Loft')");
  await db.execute("INSERT INTO cleaner (id, name, phone, owner_id) VALUES (30, 'Lea', '+33600000030', 'u-empty')");
  // A past task puts her in the send set. Nothing from today on, so there is no planning to queue.
  await db.execute("INSERT INTO cleaning_task (property_id, date, status, assigned_to) VALUES (2, '2026-11-01', 'pending', 30)");
  const sent = async () => (await db.execute(
    "SELECT body FROM cleaner_message WHERE cleaner_id = 30 AND kind = 'planning' ORDER BY id",
  )).rows.map((r: any) => String(r.body));
  const stamp = async () => (await db.execute('SELECT planning_week_sent, planning_due FROM cleaner WHERE id = 30')).rows[0] as any;

  assert.equal(await sendPlannings('u-empty', paris('2026-11-29', '19:00'), 'dry_run', null), 0);
  assert.deepEqual(await sent(), []);
  assert.equal((await stamp()).planning_week_sent, null);
  assert.equal((await stamp()).planning_due, null);

  await db.execute(`INSERT INTO cleaning_task (property_id, date, status, assigned_to) VALUES
    (2, '2026-12-02', 'pending', 30), (2, '2026-12-09', 'pending', 30), (2, '2026-12-16', 'pending', 30)`);
  assert.equal(await sendPlannings('u-empty', paris('2026-11-29', '19:30'), 'dry_run', null), 1);
  assert.deepEqual(await sent(), ['Bonjour,\nLoft : 2, 9, 16 déc']);
  assert.equal((await stamp()).planning_week_sent, '2026-11-29');
  assert.equal(await sendPlannings('u-empty', paris('2026-11-29', '19:40'), 'dry_run', null), 0);
  assert.equal((await sent()).length, 1);
});
