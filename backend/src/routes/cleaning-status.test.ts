import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// A throwaway SQLite file, no Clerk key (the X-Local-User-Id header is the account) and no listening server.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-cleaning-status-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
process.env.VERCEL = '1';
const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');

const call = (user: string, method: string, url: string, body?: unknown) => app.request(url, {
  method, headers: { 'X-Local-User-Id': user, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
});
const taskRow = async (id: number) => (await db.execute(
  `SELECT status, started_at AS startedAt, finished_at AS finishedAt FROM cleaning_task WHERE id = ${id}`,
)).rows[0] as any;
const detail = async (user: string, id: number) => {
  const res = await call(user, 'GET', `/api/visit/tasks/${id}`);
  return { status: res.status, body: res.status === 200 ? await res.json() as any : null };
};

test('existing tasks keep their status: pending/confirmed are not started, in_progress and done read back', async () => {
  await call('owner-a', 'GET', '/api/properties'); // first request also creates the tables
  await db.executeMultiple(`
    INSERT INTO property (id, name, user_id, enabled) VALUES (1, 'Flat A', 'owner-a', 1), (2, 'Flat B', 'owner-b', 1);
    INSERT INTO cleaner (id, name, owner_id, clerk_user_id) VALUES (1, 'Maria', 'owner-a', 'cleaner-a'), (2, 'Other', 'owner-b', 'cleaner-b');
    INSERT INTO property_cleaner (property_id, cleaner_id) VALUES (1, 1), (2, 2);
    INSERT INTO cleaning_task (id, property_id, date, status, assigned_to) VALUES
      (1, 1, '2026-12-01', 'pending', 1),
      (2, 1, '2026-12-02', 'confirmed', 1),
      (3, 1, '2026-12-03', 'in_progress', 1),
      (4, 1, '2026-12-04', 'done', 1),
      (5, 1, '2026-12-05', 'pending', 1);
  `);
  for (const [id, status] of [[1, 'pending'], [2, 'confirmed'], [3, 'in_progress'], [4, 'done']] as const) {
    const { status: code, body } = await detail('owner-a', id);
    assert.equal(code, 200);
    assert.equal(body.task.status, status, `task ${id}`);
  }
});

test('the cleaner starts a cleaning, and the new state survives a reload', async () => {
  const started = await call('cleaner-a', 'POST', '/api/visit/tasks/1/start');
  assert.equal(started.status, 200);
  const body = await started.json() as any;
  assert.equal(body.task.status, 'in_progress');
  assert.ok(body.task.startedAt, 'startedAt set');

  const reloaded = await detail('cleaner-a', 1);
  assert.equal(reloaded.body.task.status, 'in_progress');
  assert.equal(reloaded.body.task.startedAt, body.task.startedAt);

  // Starting again does not move the start time.
  const again = await call('cleaner-a', 'POST', '/api/visit/tasks/1/start');
  assert.equal(again.status, 200);
  assert.equal((await taskRow(1)).startedAt, body.task.startedAt);
});

test('the cleaner finishes a cleaning, and the new state survives a reload', async () => {
  const startedAt = (await taskRow(1)).startedAt;
  const finished = await call('cleaner-a', 'POST', '/api/visit/tasks/1/finish', { note: 'Camera broken' });
  assert.equal(finished.status, 200);
  const body = await finished.json() as any;
  assert.equal(body.task.status, 'done');
  assert.ok(body.task.finishedAt, 'finishedAt set');
  assert.equal(body.task.startedAt, startedAt);

  const reloaded = await detail('cleaner-a', 1);
  assert.equal(reloaded.body.task.status, 'done');
  assert.equal(reloaded.body.task.finishedAt, body.task.finishedAt);

  // A finished cleaning stays cleaned when someone presses start.
  assert.equal((await call('cleaner-a', 'POST', '/api/visit/tasks/1/start')).status, 200);
  assert.equal((await taskRow(1)).status, 'done');
  assert.equal((await taskRow(1)).finishedAt, body.task.finishedAt);
});

test('a confirmed cleaning starts, and the older status route records start and end times', async () => {
  const started = await call('owner-a', 'POST', '/api/visit/tasks/2/start');
  assert.equal(started.status, 200);
  assert.equal((await started.json() as any).task.status, 'in_progress');
  const startAt = (await taskRow(2)).startedAt;
  assert.ok(startAt);

  const patch = await call('owner-a', 'PATCH', '/api/tasks/5', { status: 'in_progress' });
  assert.equal(patch.status, 200);
  assert.ok((await taskRow(5)).startedAt);

  // Back to pending clears the timestamps.
  assert.equal((await call('owner-a', 'PATCH', '/api/tasks/5', { status: 'pending' })).status, 200);
  assert.deepEqual({ ...(await taskRow(5)) }, { status: 'pending', startedAt: null, finishedAt: null });
});

test('only the property owner or its assigned cleaner may start or finish a cleaning', async () => {
  // Another owner, and a cleaner assigned to another property.
  for (const user of ['owner-b', 'cleaner-b']) {
    for (const [task, url] of [[2, '/api/visit/tasks/2/start'], [2, '/api/visit/tasks/2/finish'], [3, '/api/visit/tasks/3/start']] as const) {
      assert.equal((await call(user, 'POST', url)).status, 404, `${user} ${url}`);
      assert.equal((await taskRow(task)).status, 'in_progress', `task ${task} unchanged`);
    }
  }
  // cleaner-a is not assigned to Flat B (property 2).
  await db.execute("INSERT INTO cleaning_task (id, property_id, date, status, assigned_to) VALUES (6, 2, '2026-12-06', 'pending', 2)");
  assert.equal((await call('cleaner-a', 'POST', '/api/visit/tasks/6/start')).status, 404);
  assert.equal((await taskRow(6)).status, 'pending');

  // The assigned cleaner of that property may start it.
  assert.equal((await call('cleaner-b', 'POST', '/api/visit/tasks/6/start')).status, 200);
  assert.equal((await taskRow(6)).status, 'in_progress');
});
