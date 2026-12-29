import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// A throwaway SQLite file, no Clerk key (the X-Local-User-Id header is the account) and no listening server.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-property-test-'));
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
const count = async (sql: string) => Number((await db.execute(sql)).rows[0].n);

test('a property is changed, synced and deleted by its owner only', async () => {
  await call('owner-a', 'GET', '/api/properties'); // first request also creates the tables
  await db.executeMultiple(`
    INSERT INTO property (id, name, user_id, enabled) VALUES (1, 'Flat A', 'owner-a', 1), (2, 'Flat B', 'owner-b', 1);
    INSERT INTO cleaner (id, name, owner_id) VALUES (1, 'Cleaner B', 'owner-b');
    INSERT INTO booking (id, property_id, checkin_date, checkout_date) VALUES (1, 1, '2026-12-01', '2026-12-03');
  `);

  for (const [method, url, body] of [
    ['PUT', '/api/properties/1', { name: 'Changed' }], ['PATCH', '/api/properties/1', { enabled: false }], ['DELETE', '/api/properties/1', undefined],
    ['POST', '/api/properties/1/sync', undefined], ['POST', '/api/properties/1/ical-sync', undefined], ['POST', '/api/properties/1/smoobu-sync', undefined],
  ] as const) assert.equal((await call('owner-b', method, url, body)).status, 404, `${method} ${url}`);
  assert.equal(await count("SELECT COUNT(*) n FROM property WHERE id = 1 AND name = 'Flat A' AND enabled = 1"), 1);
  assert.equal(await count('SELECT COUNT(*) n FROM booking WHERE property_id = 1'), 1);

  assert.equal((await call('owner-a', 'PATCH', '/api/properties/1', { enabled: false })).status, 200);
  assert.equal(await count('SELECT COUNT(*) n FROM property WHERE id = 1 AND enabled = 0'), 1);
  const put = await call('owner-a', 'PUT', '/api/properties/1', { name: 'Flat A2', address: '', checkout_time: '10:00', checkin_time: '16:00', cleaning_mins: 60, rate: 50, sunday_rate: 60, color: '#3B82F6' });
  assert.equal(put.status, 200);
});

test('cleaners are assigned to own properties only', async () => {
  assert.equal((await call('owner-b', 'POST', '/api/cleaners/1/assign', { property_id: 1, role: 'primary' })).status, 403);
  assert.equal((await call('owner-b', 'PUT', '/api/cleaners/1/assignments', { assignments: [{ property_id: 2 }, { property_id: 1 }] })).status, 403);
  assert.equal((await call('owner-b', 'POST', '/api/cleaners/invite', { name: 'X', email: 'x@example.com', property_assignments: [{ property_id: 1 }] })).status, 403);
  assert.equal(await count('SELECT COUNT(*) n FROM property_cleaner'), 0);
  assert.equal(await count("SELECT COUNT(*) n FROM cleaner WHERE name = 'X'"), 0);
  assert.equal((await call('owner-b', 'PUT', '/api/cleaners/1/assignments', { assignments: [{ property_id: 2 }] })).status, 200);
  assert.equal(await count('SELECT COUNT(*) n FROM property_cleaner WHERE property_id = 2'), 1);
});

test('the owner can delete the property', async () => {
  assert.equal((await call('owner-a', 'DELETE', '/api/properties/1')).status, 200);
  assert.equal(await count('SELECT COUNT(*) n FROM property WHERE id = 1'), 0);
});
