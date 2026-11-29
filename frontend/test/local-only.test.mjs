// Resolves the real Vite config as `vite [preview] --host 0.0.0.0` would. Opens no port.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const configFile = fileURLToPath(new URL('../vite.config.ts', import.meta.url));

async function resolve(key, isPreview) {
  const before = process.env.CLERK_SECRET_KEY;
  if (key) process.env.CLERK_SECRET_KEY = key;
  else delete process.env.CLERK_SECRET_KEY;
  try {
    const cli = { host: '0.0.0.0' };
    return await resolveConfig(
      { root, configFile, logLevel: 'silent', [isPreview ? 'preview' : 'server']: cli },
      'serve', 'development', 'development', isPreview,
    );
  } finally {
    if (before === undefined) delete process.env.CLERK_SECRET_KEY;
    else process.env.CLERK_SECRET_KEY = before;
  }
}

test('without CLERK_SECRET_KEY, --host cannot open the dev server', async () => {
  assert.equal((await resolve(undefined, false)).server.host, '127.0.0.1');
});

test('without CLERK_SECRET_KEY, --host cannot open the preview server', async () => {
  assert.equal((await resolve(undefined, true)).preview.host, '127.0.0.1');
});

test('with CLERK_SECRET_KEY, --host applies', async () => {
  assert.equal((await resolve('fake', false)).server.host, '0.0.0.0');
});
