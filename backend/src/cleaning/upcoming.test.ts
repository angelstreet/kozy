import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// A throwaway SQLite file: db.ts reads the URL when first imported, so set it before the dynamic imports.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-upcoming-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
const { default: db, initDB } = await import('../db.js');
const { migrateCleaning } = await import('../migrations/add_cleaning.js');
const { upcomingMessages } = await import('./engine.js');

await initDB();
await db.execute('ALTER TABLE property ADD COLUMN user_id TEXT');
await migrateCleaning();

// Paris is UTC+1 in winter.
const paris = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+01:00`);

test('upcoming: off sends nothing; next reminders and Sunday planning in order, one line each', async () => {
  await db.execute("INSERT INTO user_settings (user_id, key, value) VALUES ('u0', 'cleaner_messages_mode', 'off')");
  await db.execute("INSERT INTO property (id, name, user_id, cleaning_label) VALUES (1, 'Haut', 'u0', 'Haut')");
  await db.execute("INSERT INTO cleaner (id, name, phone) VALUES (1, 'Ester', '+33600000001')");
  await db.execute("INSERT INTO cleaning_task (property_id, date, status, assigned_to) VALUES (1, '2026-12-03', 'pending', 1)");
  assert.deepEqual(await upcomingMessages('u0', paris('2026-12-02', '10:00')), []);

  // Wednesday 10:00: reminder tonight at 20:00 (cleaning Thursday), Saturday's reminder for Sunday, Sunday's planning.
  await db.execute("INSERT INTO property (id, name, user_id, cleaning_label) VALUES (2, 'Haut', 'u1', 'Haut')");
  await db.execute("INSERT INTO cleaner (id, name, phone) VALUES (2, 'Ester', '+33600000002')");
  await db.execute(`INSERT INTO cleaning_task (property_id, date, status, assigned_to) VALUES
    (2, '2026-12-03', 'pending', 2), (2, '2026-12-06', 'pending', 2)`);
  const up = await upcomingMessages('u1', paris('2026-12-02', '10:00'));
  assert.deepEqual(up, [
    { kind: 'reminder', cleanerName: 'Ester', sendAt: paris('2026-12-02', '20:00').toISOString(), body: 'Bonjour Ester,\nPetit rappel demain intervention en haut' },
    { kind: 'reminder', cleanerName: 'Ester', sendAt: paris('2026-12-05', '20:00').toISOString(), body: 'Bonjour Ester,\nPetit rappel demain intervention en haut' },
    { kind: 'planning', cleanerName: 'Ester', sendAt: paris('2026-12-06', '19:00').toISOString(), body: 'Bonjour,\nHaut : 6 déc' },
  ]);
});

test('upcoming: Sunday before 19:00 is the weekly planning; after 19:00 (unstamped) it is due now', async () => {
  await db.execute("INSERT INTO property (id, name, user_id, cleaning_label) VALUES (3, 'Haut', 'u2', 'Haut')");
  await db.execute("INSERT INTO cleaner (id, name, phone) VALUES (3, 'Christelle', '+33600000003')");
  await db.execute("INSERT INTO cleaning_task (property_id, date, status, assigned_to) VALUES (3, '2026-12-08', 'pending', 3)");

  const before = await upcomingMessages('u2', paris('2026-12-06', '10:00')); // Sunday 10:00
  assert.deepEqual(before[0], {
    kind: 'planning', cleanerName: 'Christelle', sendAt: paris('2026-12-06', '19:00').toISOString(), body: 'Bonjour,\nHaut : 8 déc',
  });

  const after = paris('2026-12-06', '19:30');
  const due = await upcomingMessages('u2', after);
  assert.deepEqual(due[0], { kind: 'planning', cleanerName: 'Christelle', sendAt: after.toISOString(), body: 'Bonjour,\nHaut : 8 déc' });
  assert.deepEqual(due.at(-1), {
    kind: 'reminder', cleanerName: 'Christelle', sendAt: paris('2026-12-07', '20:00').toISOString(), body: 'Bonjour Christelle,\nPetit rappel demain intervention en haut',
  });
});

test('upcoming: a reminder already recorded for that day is not shown again; after 20:00 it is due now', async () => {
  await db.execute("INSERT INTO property (id, name, user_id, cleaning_label) VALUES (4, 'Bas', 'u3', 'Bas')");
  await db.execute("INSERT INTO cleaner (id, name, phone) VALUES (4, 'Ester', '+33600000004')");
  await db.execute("INSERT INTO cleaning_task (property_id, date, status, assigned_to) VALUES (4, '2026-12-03', 'pending', 4)");

  const now = paris('2026-12-02', '20:30');
  const due = await upcomingMessages('u3', now);
  assert.deepEqual(due[0], { kind: 'reminder', cleanerName: 'Ester', sendAt: now.toISOString(), body: 'Bonjour Ester,\nPetit rappel demain intervention en bas' });

  await db.execute(
    `INSERT INTO cleaner_message (user_id, cleaner_id, kind, dedupe_key, body, status) VALUES ('u3', 4, 'reminder', 'dry_run:j1:4:2026-12-03', 'x', 'dry_run')`,
  );
  const again = await upcomingMessages('u3', now);
  assert.equal(again.some((m) => m.kind === 'reminder' && m.sendAt === now.toISOString()), false);
});

test('upcoming: a due planning, unless it would repeat the last one byte for byte', async () => {
  await db.execute("INSERT INTO property (id, name, user_id, cleaning_label) VALUES (5, 'Haut', 'u4', 'Haut')");
  await db.execute("INSERT INTO cleaner (id, name, phone, planning_due) VALUES (5, 'Ester', '+33600000005', 'now')");
  await db.execute("INSERT INTO cleaning_task (property_id, date, status, assigned_to) VALUES (5, '2026-12-04', 'pending', 5)");

  const now = paris('2026-12-02', '10:00');
  const up = await upcomingMessages('u4', now);
  assert.deepEqual(up[0], { kind: 'planning', cleanerName: 'Ester', sendAt: now.toISOString(), body: 'Bonjour,\nHaut : 4 déc' });

  await db.execute(
    `INSERT INTO cleaner_message (user_id, cleaner_id, kind, dedupe_key, body, status)
     VALUES ('u4', 5, 'planning', 'dry_run:planning:5:1', 'Bonjour,\nHaut : 4 déc', 'dry_run')`,
  );
  const again = await upcomingMessages('u4', now);
  assert.equal(again.some((m) => m.kind === 'planning' && m.sendAt === now.toISOString()), false);
});

test('upcoming: the 08:00 daily message shows only what changed since the last planning', async () => {
  await db.execute("INSERT INTO property (id, name, user_id, cleaning_label) VALUES (6, 'Haut', 'u5', 'Haut')");
  await db.execute("INSERT INTO cleaner (id, name, phone) VALUES (6, 'Ester', '+33600000006')");
  await db.execute("INSERT INTO cleaning_task (property_id, date, status, assigned_to) VALUES (6, '2026-12-04', 'pending', 6), (6, '2026-12-25', 'pending', 6)");
  await db.execute(
    `INSERT INTO cleaner_plan_sent (cleaner_id, sent_at, plan_json, mode)
     VALUES (6, ?, '[{"label":"Haut","dates":["2026-12-04"]}]', 'dry_run')`,
    [paris('2026-12-02', '10:00').toISOString()],
  );
  const up = await upcomingMessages('u5', paris('2026-12-02', '10:00'));
  const daily = up.find((m) => m.sendAt === paris('2026-12-03', '08:00').toISOString());
  assert.deepEqual(daily, {
    kind: 'planning', cleanerName: 'Ester', sendAt: paris('2026-12-03', '08:00').toISOString(), body: 'Bonjour,\nHaut : 25 déc ajouté',
  });
});
