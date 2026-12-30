import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Session, digits, dueAlert } from './session.mjs';

function setup(meta) {
  const x = { opened: 0, cleared: 0, timers: [], now: 1_000_000 };
  const deps = {
    openSocket: async (_u, on) => { x.opened++; x.on = on; return { end: () => { x.ended = true; }, logout: async () => { x.loggedOut = true; if (x.logoutFails) throw new Error('closed'); } }; },
    clearKeys: async () => { x.cleared++; }, save: (_u, m) => { x.saved = m; }, now: () => x.now, log: () => {},
    later: (fn, ms) => x.timers.push({ fn, ms }),
  };
  return Object.assign(x, { s: new Session('u1', deps, meta) });
}

test('phone numbers', () => {
  assert.equal(digits('06 12 34 56 78'), '33612345678');
  assert.equal(digits('+33 6 12 34 56 78'), '33612345678');
  assert.equal(digits('0033612345678'), '33612345678');
  assert.equal(digits(''), null);
});

test('link: QR, restart after the scan, connected; a later cut reconnects and keeps the keys', async () => {
  const x = setup();
  await x.s.link();
  assert.equal(x.cleared, 1);
  x.on.qr('QR1');
  assert.deepEqual([x.s.report().state, x.s.report().qr], ['linking', 'QR1']);
  await x.on.close(515, true);
  assert.equal(x.timers[0].ms, 0);
  await x.timers.shift().fn();
  x.on.open('+33600000001');
  assert.deepEqual([x.s.state, x.s.phone, x.s.qr], ['connected', '+33600000001', null]);
  await x.on.close(428, true);
  assert.equal(x.s.state, 'down');
  await x.timers.shift().fn();
  x.on.open('+33600000001');
  assert.equal(x.s.state, 'connected');
  assert.equal(x.cleared, 1);
});

test('logged out: stops trying, clears the keys, alerts at once then daily, and says when it is back', async () => {
  const x = setup();
  await x.s.link();
  x.on.open('+33600000001');
  await x.on.close(401, true);
  assert.deepEqual([x.s.state, x.timers.length, x.cleared], ['logged_out', 0, 2]);
  assert.equal(dueAlert(x.s, x.now), 'logged_out');
  x.s.alertedAt = x.now;
  assert.equal(dueAlert(x.s, x.now + 3600_000), null);
  assert.equal(dueAlert(x.s, x.now + 24 * 3600_000), 'logged_out');
  await x.s.link();
  assert.equal(dueAlert(x.s, x.now), null); // the owner is scanning
});

test('a cut alerts only after 15 minutes, once, then "back"', async () => {
  const x = setup({ state: 'connected' });
  await x.s.open();
  await x.on.close(408, true);
  assert.equal(dueAlert(x.s, x.now + 60_000), null);
  assert.equal(dueAlert(x.s, x.now + 15 * 60_000), 'down');
  x.s.alertedAt = x.now + 15 * 60_000;
  await x.timers.shift().fn();
  x.on.open('+33600000001');
  assert.equal(dueAlert(x.s, x.now + 20 * 60_000), 'back');
});

test('QR never scanned: back to off, no alert; unlink ignores the old socket', async () => {
  const x = setup();
  await x.s.link();
  await x.on.close(408, false);
  assert.deepEqual([x.s.state, x.timers.length, dueAlert(x.s, x.now)], ['off', 0, null]);
  await x.s.link();
  x.on.open('+33600000001');
  const old = x.on;
  await x.s.unlink();
  assert.equal(x.loggedOut, true);
  await old.close(401, true);
  assert.equal(x.s.state, 'off');
});

test('a link lost after a cut was announced is announced too', async () => {
  const x = setup({ state: 'down', downSince: 1, alertedAt: 1_000_000 });
  await x.s.open();
  await x.on.close(401, true);
  assert.equal(dueAlert(x.s, x.now), 'logged_out');
});

test('opening and dropping again waits longer each time; a stable link starts over', async () => {
  const x = setup({ state: 'connected' });
  const cut = async (code, openFor) => {
    x.on.open('+33600000001'); x.now += openFor;
    await x.on.close(code, true);
    const { fn, ms } = x.timers.shift(); await fn(); return ms;
  };
  await x.s.open();
  assert.deepEqual([await cut(428, 1000), await cut(428, 1000), await cut(515, 1000)], [2000, 4000, 8000]);
  assert.equal(await cut(428, 10 * 60_000), 2000);
});

test('scanned but never connecting: gives up instead of "linking" for ever', async () => {
  const x = setup();
  await x.s.link();
  for (let i = 0; i < 5; i++) { await x.on.close(503, true); await x.timers.shift().fn(); }
  await x.on.close(503, true);
  assert.deepEqual([x.s.state, x.timers.length], ['off', 0]);
});

test('unlink closes the socket even when WhatsApp cannot be told', async () => {
  const x = setup({ state: 'down' });
  await x.s.open();
  x.logoutFails = true;
  await x.s.unlink();
  assert.deepEqual([x.ended, x.s.state], [true, 'off']);
});
