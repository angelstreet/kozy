import test from 'node:test';
import assert from 'node:assert/strict';
import { listenHost } from './listen-host.js';

test('no or empty Clerk key: this machine only, HOST ignored', () => {
  assert.equal(listenHost({}), '127.0.0.1');
  assert.equal(listenHost({ CLERK_SECRET_KEY: '', HOST: '0.0.0.0' }), '127.0.0.1');
});

test('Clerk key set: Node default, or HOST when given', () => {
  assert.equal(listenHost({ CLERK_SECRET_KEY: 'k' }), undefined);
  assert.equal(listenHost({ CLERK_SECRET_KEY: 'k', HOST: '10.0.0.1' }), '10.0.0.1');
});
