import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// A throwaway SQLite file, no Clerk key (the X-Local-User-Id header is the account) and no listening server.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-token-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
process.env.VERCEL = '1';
const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');

const as = (user: string, method: string, url: string) => app.request(url, { method, headers: { 'X-Local-User-Id': user } });
const tokenOf = async (user: string) => (await (await as(user, 'GET', '/api/settings/api-token')).json()).token as string;
const homes = async (token: string) => {
  const res = await app.request('/api/external/properties', { headers: { Authorization: `Bearer ${token}` } });
  return res.status === 200 ? JSON.stringify(await res.json()).match(/Flat [AB]/g) ?? [] : res.status;
};

test('an API token opens the homes of its own owner only', async () => {
  await as('owner-a', 'GET', '/api/properties'); // first request also creates the tables
  await db.executeMultiple(`
    INSERT INTO property (name, user_id, enabled) VALUES ('Flat A', 'owner-a', 1), ('Flat B', 'owner-b', 1), ('Flat nobody', NULL, 1);
    INSERT INTO api_token (token, name) VALUES ('old-shared-token', 'default');
  `);
  const [a, b, stranger] = [await tokenOf('owner-a'), await tokenOf('owner-b'), await tokenOf('stranger')];
  assert.equal(new Set([a, b, stranger, 'old-shared-token']).size, 4);
  assert.equal(await tokenOf('owner-a'), a, 'the token is stable');
  assert.deepEqual(await homes(a), ['Flat A']);
  assert.deepEqual(await homes(b), ['Flat B']);
  assert.deepEqual(await homes(stranger), []);
  assert.equal(await homes('old-shared-token'), 401);
});

test('regenerate and revoke leave the tokens of the other owners alone', async () => {
  const [a, b] = [await tokenOf('owner-a'), await tokenOf('owner-b')];
  const a2 = (await (await as('owner-a', 'POST', '/api/settings/api-token/regenerate')).json()).token;
  assert.equal(await homes(a), 401);
  assert.deepEqual(await homes(a2), ['Flat A']);
  await as('owner-a', 'POST', '/api/settings/api-token/revoke');
  assert.equal(await homes(a2), 401);
  assert.deepEqual(await homes(b), ['Flat B']);
});

test("a local 'dev-user' token opens nothing once Clerk is on", async () => {
  const token = await tokenOf('dev-user');
  assert.deepEqual(await homes(token), ['Flat A', 'Flat B']);
  process.env.CLERK_SECRET_KEY = 'sk_test_x';
  try {
    assert.equal(await homes(token), 401);
  } finally {
    delete process.env.CLERK_SECRET_KEY;
  }
});
