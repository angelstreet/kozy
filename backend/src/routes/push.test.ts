import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-push-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
process.env.MESSAGING_CRON_SECRET = 'cron-secret';
for (const k of ['RESEND_API_KEY', 'EMAIL_FROM', 'CLERK_SECRET_KEY', 'KOZY_APP_URL']) delete process.env[k];
const { default: db } = await import('../db.js');
const { migratePush } = await import('../migrations/add_push.js');
const { isPushService, transport } = await import('../alerts/push.js');
const { directory } = await import('../alerts/email.js');
const { default: push } = await import('./push.js');
const { default: whatsapp } = await import('./whatsapp.js');
const { Hono } = await import('hono');
await migratePush();
await migratePush(); // idempotent

const app = new Hono<{ Variables: { userId: string } }>();
app.use('/*', async (c, next) => { c.set('userId', c.req.header('X-User') ?? ''); await next(); });
app.route('', push);
app.route('', whatsapp);
const call = async (user: string, method: string, body?: unknown) => {
  const r = await app.request('/api/push', { method, headers: { 'X-User': user }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  return { status: r.status, body: await r.json() as any };
};
const alert = async (userId: string, kind = 'logged_out', secret = 'cron-secret') => {
  const r = await app.request('https://kozy.test/api/whatsapp/cron/alert', { method: 'POST', headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify({ userId, kind }) });
  return { status: r.status, body: await r.json() as any };
};
const device = (n: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } });
let sent: { to: string; note: any }[] = [];
let answer: () => void = () => {};
transport.send = (async (s: any, payload: string) => { answer(); sent.push({ to: s.endpoint.split('/').pop(), note: JSON.parse(payload) }); }) as any;

test('only the browser makers’ push services are accepted', async () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/x', 'https://db5p.notify.windows.com/x']) assert.equal(isPushService(ok), true, ok);
  for (const no of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.test/x', 'https://evilpush.apple.com.test/', 'https://fcm.googleapis.com:8443/x', 'https://u@fcm.googleapis.com/x', '', null]) assert.equal(isPushService(no), false, String(no));
  assert.equal((await call('u1', 'POST', { subscription: { ...device('a'), endpoint: 'https://127.0.0.1/' } })).status, 400);
});

test('the key pair is made once, and the private half is not readable in the database', async () => {
  const [a, b] = await Promise.all([call('u1', 'GET'), call('u2', 'GET')]);
  assert.equal(a.body.publicKey, b.body.publicKey);
  assert.equal(a.body.email, false);
  assert.match(String((await db.execute('SELECT private_key FROM push_key')).rows[0].private_key), /^[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/);
});

test('a pair that can no longer be read is replaced', async () => {
  const before = (await call('u1', 'GET')).body.publicKey;
  await db.execute("UPDATE push_key SET private_key = '00:00:00'");
  const after = await call('u1', 'GET');
  assert.equal(after.status, 200);
  assert.notEqual(after.body.publicKey, before);
  assert.equal((await call('u1', 'GET')).body.publicKey, after.body.publicKey);
});

test('alerts reach the owner’s own devices, in their language', async () => {
  await call('u1', 'POST', { subscription: device('phone'), lang: 'fr', hello: true });
  await call('u1', 'POST', { subscription: device('laptop'), lang: 'en' });
  await call('u2', 'POST', { subscription: device('other'), lang: 'en' });
  assert.deepEqual(sent.map((s) => [s.to, s.note.title]), [['phone', 'Notifications activées']]);
  sent = [];
  assert.equal((await alert('u1', 'logged_out', 'wrong')).status, 401);
  assert.equal((await alert('u1', 'constructor')).status, 400);
  assert.deepEqual((await alert('u1')).body, { push: 2, email: false });
  assert.deepEqual(sent.map((s) => [s.to, s.note.title]).sort(), [['laptop', 'WhatsApp is no longer linked'], ['phone', 'WhatsApp n’est plus lié']]);
  assert.deepEqual((await alert('nobody')).body, { push: 0, email: false });
});

test('a device can only be removed by its owner; one that is gone is forgotten', async () => {
  const count = async () => Number((await db.execute("SELECT COUNT(*) AS n FROM push_subscription WHERE user_id = 'u1'")).rows[0].n);
  await call('u2', 'DELETE', { endpoint: device('laptop').endpoint });
  assert.equal(await count(), 2);
  await call('u1', 'DELETE', { endpoint: device('laptop').endpoint });
  assert.equal(await count(), 1);
  answer = () => { throw Object.assign(new Error('gone'), { statusCode: 410 }); };
  assert.equal((await alert('u1')).body.push, 0);
  assert.equal(await count(), 0);
});

test('email goes to the sign-in address once it is set up', async () => {
  Object.assign(process.env, { RESEND_API_KEY: 'key', EMAIL_FROM: 'Kozy <a@kozy.test>', CLERK_SECRET_KEY: 'sk' });
  directory.addressOf = async (id) => (id === 'u1' ? 'owner@example.com' : null);
  const real = globalThis.fetch;
  let mail: any;
  globalThis.fetch = (async (_url: string, init: any) => { mail = JSON.parse(init.body); return new Response('{}'); }) as any;
  try {
    assert.deepEqual((await alert('u1')).body, { push: 0, email: true });
    assert.deepEqual([mail.to, mail.text.includes('https://kozy.test/more#whatsapp')], [['owner@example.com'], true]);
    assert.equal((await alert('u2', 'down')).body.email, false);
    globalThis.fetch = (async () => { throw new Error('network'); }) as any;
    assert.equal((await alert('u1')).body.email, false);
  } finally { globalThis.fetch = real; }
});
