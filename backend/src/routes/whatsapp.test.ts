import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-whatsapp-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
process.env.MESSAGING_CRON_SECRET = 'cron-secret';
const { default: db, initDB } = await import('../db.js');
const { migrateCleaning } = await import('../migrations/add_cleaning.js');
const { migrateWhatsappLink } = await import('../migrations/add_whatsapp_link.js');
const { expireQueued } = await import('../cleaning/outbox.js');
const { default: routes } = await import('./whatsapp.js');
const { Hono } = await import('hono');

await initDB();
await db.execute('ALTER TABLE property ADD COLUMN user_id TEXT');
await migrateCleaning();
await migrateWhatsappLink();
await migrateWhatsappLink(); // idempotent
await db.execute(`INSERT INTO cleaner (id, name, phone, clerk_user_id) VALUES (1, 'Ester', '+33600000001', 'cleaner-1'), (2, 'Julie', '+33600000002', NULL)`);

const app = new Hono<{ Variables: { userId: string } }>();
app.use('/*', async (c, next) => { c.set('userId', c.req.header('X-User') ?? ''); await next(); });
app.route('', routes);
const as = async (user: string, method = 'GET') => {
  const r = await app.request('/api/whatsapp/link', { method, headers: { 'X-User': user } });
  return { status: r.status, body: await r.json() as any };
};
const sync = async (sessions: any[], secret = 'cron-secret') => {
  const r = await app.request('/api/whatsapp/cron/sync', {
    method: 'POST', headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify({ sessions }),
  });
  return { status: r.status, body: await r.json() as any };
};
const queue = (user: string, cleaner: number, kind: string, key: string, phone = '+33600000001') => db.execute({
  sql: "INSERT INTO cleaner_message (user_id, cleaner_id, kind, dedupe_key, phone, body, status) VALUES (?, ?, ?, ?, ?, ?, 'queued')",
  args: [user, cleaner, kind, key, phone, key],
});
const queued = async () => (await db.execute("SELECT dedupe_key FROM cleaner_message WHERE status = 'queued' ORDER BY id")).rows.map((r: any) => r.dedupe_key);
const QR = 'data:image/png;base64,AAAA';

test('link: needs a running sender, shows the QR to its owner only, then connects', async () => {
  assert.equal((await sync([], 'wrong')).status, 401);
  assert.equal((await as('u1', 'POST')).status, 503); // no sender yet
  await sync([]);
  assert.equal((await as('u1', 'POST')).body.state, 'linking');

  // An older report does not hide the request, which is handed over once.
  const first = await sync([{ userId: 'u1', state: 'logged_out' }]);
  assert.deepEqual(first.body.commands, [{ userId: 'u1', command: 'link' }]);
  assert.equal((await as('u1')).body.state, 'linking');
  assert.deepEqual((await sync([{ userId: 'u1', state: 'linking', qr: QR }])).body.commands, []);
  assert.equal((await as('u1')).body.qr, QR);
  assert.equal((await as('u2')).body.qr, null);
  assert.equal((await as('cleaner-1')).status, 403);
  assert.equal((await as('cleaner-1', 'POST')).status, 403);

  await sync([{ userId: 'u1', state: 'linking', qr: 'javascript:alert(1)' }]);
  assert.equal((await as('u1')).body.qr, null);
  await sync([{ userId: 'u1', state: 'connected', phone: '+33600000009', qr: QR }]);
  const on = (await as('u1')).body;
  assert.deepEqual([on.state, on.phone, on.qr, on.senderOnline], ['connected', '+33600000009', null, true]);
});

test('a silent sender shows as offline', async () => {
  await db.execute("UPDATE whatsapp_link SET seen_at = seen_at - 600000 WHERE user_id = '_sender'");
  assert.equal((await as('u1')).body.senderOnline, false);
});

test('messages go only through their own owner’s connected link', async () => {
  await queue('u1', 1, 'invite', 'u1-invite');
  await queue('u1', 1, 'report', 'u1-test-number', '+33699999999');
  await queue('u2', 2, 'invite', 'u2-invite');
  const connected = await sync([{ userId: 'u1', state: 'connected' }, { userId: 'u2', state: 'connected' }]);
  assert.deepEqual(connected.body.messages.map((m: any) => [m.userId, m.body]), [['u1', 'u1-invite'], ['u1', '[Ester]\nu1-test-number']]);
  assert.deepEqual((await sync([{ userId: 'u1', state: 'logged_out' }])).body.messages, []);
  await db.execute('DELETE FROM cleaner_message');
});

test('unlinking stops messages at once', async () => {
  await queue('u1', 1, 'invite', 'late');
  await as('u1', 'DELETE');
  const r = await sync([{ userId: 'u1', state: 'connected' }]);
  assert.deepEqual(r.body, { commands: [{ userId: 'u1', command: 'unlink' }], messages: [] });
  await db.execute('DELETE FROM cleaner_message');
});

test('expired: past reminders and replaced plannings only', async () => {
  await queue('u1', 1, 'planning', 'live:planning:1:1000');
  await queue('u1', 1, 'reminder', 'live:j1:1:2026-12-21');
  await queue('u1', 1, 'planning', 'live:daily:1:2026-12-22');
  await queue('u1', 2, 'planning', 'live:planning:2:1500'); // another cleaner: stays
  await queue('u1', 1, 'planning', 'live:planning:1:2000');
  await queue('u1', 1, 'planning', 'live:daily:1:2026-12-30'); // a change after the full planning: stays
  await queue('u1', 1, 'reminder', 'live:j1:1:2026-12-30');
  await queue('u1', 4, 'reminder', 'live:j1:4:2026-12-31'); // still "tomorrow"
  await queue('u1', 1, 'report', 'owner:report:1');
  assert.equal(await expireQueued(new Date('2026-12-30T11:00:00+01:00')), 4);
  assert.deepEqual(await queued(), ['live:planning:2:1500', 'live:planning:1:2000', 'live:daily:1:2026-12-30', 'live:j1:4:2026-12-31', 'owner:report:1']);
  assert.equal(await expireQueued(new Date('2026-12-30T11:00:00+01:00')), 0);
});

test('one message per cleaner: a waiting planning covers the reminder, the last invite replaces the others', async () => {
  await db.execute('DELETE FROM cleaner_message');
  await queue('u1', 1, 'planning', 'live:planning:1:3000');
  await queue('u1', 1, 'reminder', 'live:j1:1:2026-12-31');
  await queue('u1', 2, 'reminder', 'live:j1:2:2026-12-31'); // no planning waiting: stays
  await queue('u1', 3, 'invite', 'live:invite:3:1');
  await queue('u1', 3, 'invite', 'live:invite:3:2');
  await expireQueued(new Date('2026-12-30T21:00:00+01:00'));
  assert.deepEqual(await queued(), ['live:planning:1:3000', 'live:j1:2:2026-12-31', 'live:invite:3:2']);
  await db.execute('DELETE FROM cleaner_message');
});

test('a link the sender no longer knows stops showing as working', async () => {
  await sync([]);
  await as('u3', 'POST');
  assert.deepEqual((await sync([])).body.commands, [{ userId: 'u3', command: 'link' }]); // say this answer never arrives
  await sync([]);
  assert.equal((await as('u3')).body.state, 'off');
  await as('u3', 'POST'); await sync([]);
  await sync([{ userId: 'u3', state: 'connected' }]);
  await sync([]);
  assert.equal((await as('u3')).body.state, 'logged_out');
});
