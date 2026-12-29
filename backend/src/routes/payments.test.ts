import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// A throwaway SQLite file, no Clerk key (the X-Local-User-Id header is the account) and no listening server.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-payments-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
process.env.VERCEL = '1';
const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');

const call = (user: string, url: string, body?: unknown) => app.request(url, {
  method: body ? 'PATCH' : 'GET',
  headers: { 'X-Local-User-Id': user, 'Content-Type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
});
const ids = async (user: string) => ((await (await call(user, '/api/payments')).json()) as any[]).map((p) => p.id).sort();

test('payments are scoped to the account', async () => {
  assert.deepEqual(await ids('owner-a'), []); // first request also creates the tables
  await db.executeMultiple(`
    INSERT INTO property (id, name, user_id) VALUES (1, 'Flat A', 'owner-a'), (2, 'Flat B', 'owner-b');
    INSERT INTO cleaner (id, name, owner_id) VALUES (1, 'Cleaner A', 'owner-a'), (2, 'Cleaner B', 'owner-b');
    INSERT INTO cleaning_task (id, property_id, date, assigned_to) VALUES (1, 1, '2026-12-01', 1), (2, 2, '2026-12-02', 2), (3, 2, '2026-12-03', 1);
    INSERT INTO payment (id, cleaner_id, task_id, amount, paid) VALUES (1, 1, 1, 50, 0), (2, 2, 2, 60, 0), (3, 1, 3, 70, 0), (4, 1, NULL, 80, 0);
  `);

  // Payment 3: A's cleaner at B's property, so B's. Payment 4: no task, so the cleaner's owner.
  assert.deepEqual(await ids('owner-a'), [1, 4]);
  assert.deepEqual(await ids('owner-b'), [2, 3]);
  assert.deepEqual(await ids('owner-c'), []);

  const paid = async (id: number) => Number((await db.execute({ sql: 'SELECT paid FROM payment WHERE id = ?', args: [id] })).rows[0].paid);
  for (const user of ['owner-b', 'owner-c']) {
    const res = await call(user, '/api/payments/1', { paid: true });
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: 'Not found' });
  }
  assert.equal(await paid(1), 0);
  assert.equal((await call('owner-a', '/api/payments/999', { paid: true })).status, 404);

  const ok = await call('owner-a', '/api/payments/1', { paid: true });
  assert.equal(ok.status, 200);
  assert.equal(((await ok.json()) as any).paid, 1);
  assert.equal(await paid(1), 1);
});

test('deleting a cleaner or a home never touches the payments of another account', async () => {
  const send = (user: string, method: string, url: string, body?: unknown) => app.request(url, {
    method, headers: { 'X-Local-User-Id': user, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  const left = async () => (await db.execute('SELECT id FROM payment ORDER BY id')).rows.map((r) => Number(r.id));
  assert.equal((await send('owner-a', 'PATCH', '/api/payments/abc', { paid: true })).status, 404);

  // Cleaner 3 is A's, with a payment on a task of B's cleaner at B's home. Cleaner 4 only works at A's home.
  await db.executeMultiple(`
    INSERT INTO cleaner (id, name, owner_id) VALUES (3, 'Cleaner A2', 'owner-a'), (4, 'Cleaner A3', 'owner-a');
    INSERT INTO cleaning_task (id, property_id, date, assigned_to) VALUES (4, 1, '2026-12-04', 4);
    INSERT INTO payment (id, cleaner_id, task_id, amount, paid) VALUES (5, 3, 2, 90, 0), (6, 4, 4, 95, 0);
  `);
  assert.equal((await send('owner-a', 'DELETE', '/api/cleaners/3')).status, 409);
  assert.deepEqual(await left(), [1, 2, 3, 4, 5, 6]);
  assert.equal((await send('owner-a', 'DELETE', '/api/cleaners/4')).status, 200);
  assert.deepEqual(await left(), [1, 2, 3, 4, 5]);

  for (const [url, body] of [['/api/tasks', { property_id: 1, date: '2026-12-20', assigned_to: 2 }], ['/api/properties', { name: 'New', cleaner_id: 2 }]] as const) {
    assert.equal((await send('owner-a', 'POST', url, body)).status, 403);
  }
  assert.equal((await send('owner-a', 'POST', '/api/tasks', { property_id: 1, date: '2026-12-20', assigned_to: 1 })).status, 201);

  assert.equal((await send('owner-b', 'DELETE', '/api/properties/2')).status, 200);
  assert.deepEqual(await left(), [1, 4]);
});
