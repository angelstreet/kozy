import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APP_VERSION, applyUpdate, checkForUpdate, getUpdate } from './appVersion';
import { versionLabel } from '../../app-version';

let reloads = 0;
const stub = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
const serve = (body: unknown, ok = true) => stub('fetch', async () => ({ ok, status: ok ? 200 : 500, json: async () => body }));
const settle = () => new Promise((resolve) => setTimeout(resolve));
stub('window', { location: { reload: () => { reloads += 1; } } });

function installingWorker() {
  const worker = Object.assign(new EventTarget(), { state: 'installing' });
  stub('navigator', { serviceWorker: { getRegistration: async () => ({ update: async () => {}, installing: worker, waiting: null }) } });
  return (state: string) => { worker.state = state; worker.dispatchEvent(new Event('statechange')); };
}

test('the version ends with the latest merged pull request', () => {
  assert.equal(versionLabel('0.1.0', ['Fix a typo', 'Merge pull request #102 from a/b', 'Merge pull request #103 from a/c', 'Calendar (#99)']), '0.1.103');
  assert.equal(versionLabel('0.1.0', ['feat(#827): notifications', '']), '0.1.0');
});

// One test: the state is the page's, and only a reload clears it.
test('an update is offered when another build is online, and loaded once it is installed', async () => {
  serve({}, false);
  await checkForUpdate();
  assert.equal(getUpdate().status, 'failed');

  serve(APP_VERSION);
  await checkForUpdate();
  assert.equal(getUpdate().status, 'current');

  serve({ id: 'newer', label: '0.1.104' });
  await checkForUpdate();
  assert.deepEqual(getUpdate(), { status: 'available', latest: '0.1.104' });

  serve({}, false);
  await checkForUpdate();
  assert.equal(getUpdate().status, 'available', 'a failed check keeps the update already found');

  let become = installingWorker();
  let done = applyUpdate();
  await settle();
  become('redundant');
  await done;
  assert.equal(getUpdate().status, 'failed');
  assert.equal(reloads, 0, 'no reload on the old files');

  become = installingWorker();
  done = applyUpdate();
  await settle();
  become('installed');
  await settle();
  assert.equal(reloads, 0, 'not active yet');
  become('activated');
  await done;
  assert.equal(reloads, 1);
});
