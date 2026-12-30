import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// A throwaway SQLite file, no Clerk key (the X-Local-User-Id header is the account) and no listening server.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-finish-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
process.env.VERCEL = '1';
const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');

const call = (method: string, url: string, body?: unknown) => app.request(url, {
  method, headers: { 'X-Local-User-Id': 'owner-a', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
});
const status = async (id: number) => (await db.execute(`SELECT status, finish_note AS note FROM cleaning_task WHERE id = ${id}`)).rows[0] as any;
const photo = async (taskId: number) => ((await (await call('POST', '/api/visit/photos', { propertyId: 1, taskId, data: 'data:image/jpeg;base64,aGVsbG8=' })).json()) as any).id;
const photoSteps = async (taskId: number) => ((await (await call('GET', `/api/visit/tasks/${taskId}`)).json()) as any)
  .rooms.flatMap((r: any) => r.steps).filter((s: any) => s.needsPhoto);

test('a cleaning cannot be finished before it is started', async () => {
  await call('GET', '/api/properties'); // first request also creates the tables
  await db.executeMultiple(`
    INSERT INTO property (id, name, user_id, enabled) VALUES (1, 'Flat A', 'owner-a', 1);
    INSERT INTO cleaning_task (id, property_id, date, status) VALUES
      (1, 1, '2026-12-01', 'pending'), (2, 1, '2026-12-02', 'confirmed'), (3, 1, '2026-12-03', 'pending'),
      (4, 1, '2026-12-04', 'pending'), (5, 1, '2026-12-05', 'pending');
  `);
  for (const [id, initial] of [[1, 'pending'], [2, 'confirmed']] as const) {
    assert.equal((await call('POST', `/api/visit/tasks/${id}/finish`, {})).status, 409);
    assert.equal((await status(id)).status, initial);
    assert.equal((await call('PATCH', `/api/tasks/${id}`, { status: 'done' })).status, 409);
    assert.equal((await status(id)).status, initial);
  }
});

test('start then one finish press marks it cleaned, with no checklist steps, photos or note', async () => {
  assert.equal((await call('POST', '/api/visit/tasks/1/start')).status, 200);
  const res = await call('POST', '/api/visit/tasks/1/finish', {});
  assert.equal(res.status, 200);
  const body = await res.json() as any;
  assert.equal(body.task.status, 'done');
  assert.ok(body.task.finishedAt, 'finishedAt set');
  assert.equal(body.task.finishNote, null);
  assert.equal(body.progress.done, 0, 'no checklist step was ticked');
  assert.equal(body.progress.photos, 0, 'no photo was taken');
  assert.deepEqual({ ...(await status(1)) }, { status: 'done', note: null });
  // Pressing finish again leaves the finished cleaning as it is.
  assert.equal((await call('POST', '/api/visit/tasks/1/finish', { note: 'late' })).status, 200);
  assert.deepEqual({ ...(await status(1)) }, { status: 'done', note: null });
});

test('the legacy status route also needs a start, and a note stays optional', async () => {
  assert.equal((await call('PATCH', '/api/tasks/2', { status: 'in_progress' })).status, 200);
  assert.equal((await call('PATCH', '/api/tasks/2', { status: 'done' })).status, 200);
  assert.equal((await status(2)).status, 'done');

  assert.equal((await call('POST', '/api/visit/tasks/3/start')).status, 200);
  assert.equal((await call('POST', '/api/visit/tasks/3/finish', { note: ' Camera broken ' })).status, 200);
  assert.deepEqual({ ...(await status(3)) }, { status: 'done', note: 'Camera broken' });
});

test('photos are optional and still belong to their cleaning', async () => {
  await call('POST', '/api/visit/tasks/4/start');
  const [step] = await photoSteps(4);
  const own = await photo(4);
  assert.equal((await call('PUT', `/api/visit/tasks/4/steps/${step.id}`, { done: true, photoId: own })).status, 200);
  for (const photoId of [9999, await photo(5)]) {
    assert.equal((await call('PUT', `/api/visit/tasks/4/steps/${step.id}`, { done: true, photoId })).status, 400);
  }
  assert.equal((await photoSteps(4))[0].photoId, own);
  // Finishing without the other photo steps is allowed.
  assert.equal((await call('POST', '/api/visit/tasks/4/finish', {})).status, 200);
  assert.equal((await status(4)).status, 'done');
});
