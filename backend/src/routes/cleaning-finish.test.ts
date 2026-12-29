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

test('a cleaning with required photos missing is not finished without a reason', async () => {
  await call('GET', '/api/properties'); // first request also creates the tables
  await db.executeMultiple(`
    INSERT INTO property (id, name, user_id, enabled) VALUES (1, 'Flat A', 'owner-a', 1);
    INSERT INTO cleaning_task (id, property_id, date, status) VALUES (1, 1, '2026-12-01', 'pending'), (2, 1, '2026-12-02', 'pending'), (3, 1, '2026-12-03', 'pending');
  `);

  // Straight to the API, on a cleaning nobody has opened: the checklist is still checked.
  for (const body of [{}, { note: '   ' }, undefined]) {
    const res = await call('POST', '/api/visit/tasks/1/finish', body);
    assert.equal(res.status, 400);
    const out = await res.json() as any;
    assert.match(out.error, /required photo/);
    assert.equal(out.missingPhotos.length, 5);
  }
  // The older status route follows the same rule.
  assert.equal((await call('PATCH', '/api/tasks/1', { status: 'done' })).status, 400);
  assert.equal((await status(1)).status, 'pending');

  assert.equal((await call('POST', '/api/visit/tasks/1/finish', { note: ' Camera broken ' })).status, 200);
  assert.deepEqual({ ...(await status(1)) }, { status: 'done', note: 'Camera broken' });
});

test('a cleaning with every required photo is finished without a note, unticked steps and all', async () => {
  const steps = await photoSteps(2);
  for (const [i, s] of steps.entries()) {
    assert.equal((await call('POST', '/api/visit/tasks/2/finish', {})).status, 400, `${i} of ${steps.length} photos`);
    assert.equal((await call('PUT', `/api/visit/tasks/2/steps/${s.id}`, { done: true, photoId: await photo(2) })).status, 200);
  }
  assert.equal((await call('POST', '/api/visit/tasks/2/finish', {})).status, 200);
  assert.equal((await status(2)).status, 'done');
});

test('a made-up photo, or one from another cleaning, does not count', async () => {
  const [step] = await photoSteps(3);
  for (const photoId of [9999, await photo(2)]) {
    assert.equal((await call('PUT', `/api/visit/tasks/3/steps/${step.id}`, { done: true, photoId })).status, 400);
  }
  assert.equal((await photoSteps(3))[0].photoId, null);
});
