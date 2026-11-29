import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listenHost } from '../src/listen-host.ts';

test('without CLERK_SECRET_KEY the API only listens on this machine', () => {
  assert.equal(listenHost({}), '127.0.0.1');
  assert.equal(listenHost({ CLERK_SECRET_KEY: '' }), '127.0.0.1');
});

test('without CLERK_SECRET_KEY, HOST cannot open it to the network', () => {
  for (const HOST of ['0.0.0.0', '::', '192.168.0.10']) {
    assert.equal(listenHost({ HOST }), '127.0.0.1');
  }
});

test('with CLERK_SECRET_KEY, HOST applies; the default is all interfaces', () => {
  assert.equal(listenHost({ CLERK_SECRET_KEY: 'fake' }), undefined);
  assert.equal(listenHost({ CLERK_SECRET_KEY: 'fake', HOST: '0.0.0.0' }), '0.0.0.0');
});
