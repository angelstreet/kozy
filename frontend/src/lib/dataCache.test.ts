import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

// Like the browser's: stored names are its own keys.
class FakeStorage {
  getItem(k: string) { return (this as any)[k] ?? null; }
  setItem(k: string, v: string) { (this as any)[k] = String(v); }
  removeItem(k: string) { delete (this as any)[k]; }
}
const device = new FakeStorage();
Object.defineProperty(globalThis, 'localStorage', { value: device, configurable: true });
const { cachedData, forgetData, isOutdated, loadData, ME, setDataOwner } = await import('./dataCache');

const answer = (data: unknown, status = 200) => async () => new Response(JSON.stringify(data), { status });
const kept = () => Object.keys(device).filter((k) => k.startsWith('kozy_data:'));
beforeEach(() => { setDataOwner(null); setDataOwner('ann'); });

test('the last answer is known at once, also after the page is opened again', async () => {
  assert.equal(cachedData('/bookings'), undefined);
  await loadData('/bookings', answer([1]));
  assert.deepEqual(cachedData('/bookings'), [1]);
  const saved = JSON.parse(device.getItem('kozy_data:ann:/bookings'));
  assert.deepEqual(saved.data, [1]);
  device.setItem('kozy_data:ann:/payments', JSON.stringify({ data: [2], at: Date.now() }));
  assert.deepEqual(cachedData('/payments'), [2]);
  device.setItem('kozy_data:ann:/cleaners', JSON.stringify({ data: [3], at: Date.now() - 8 * 86400000 }));
  assert.equal(cachedData('/cleaners'), undefined, 'too old');
});

test('asked three times together, loaded once', async () => {
  let calls = 0;
  const request = async () => { calls++; return new Response('[1]'); };
  await Promise.all([1, 2, 3].map(() => loadData('/bookings', request)));
  assert.equal(calls, 1);
});

test('an answer from before a save is neither kept nor given to who asks after it', async () => {
  let reply!: (r: Response) => void;
  const old = loadData('/bookings', () => new Promise((done) => { reply = done; }));
  forgetData();
  assert.deepEqual(await loadData('/bookings', answer(['new'])), ['new']);
  reply(new Response('["old"]'));
  await old;
  assert.deepEqual(cachedData('/bookings'), ['new']);
});

test('a save forgets the data but not who is signed in', async () => {
  await loadData(ME, answer({ role: 'owner' }));
  await loadData('/bookings', answer([1]));
  forgetData();
  assert.equal(cachedData('/bookings'), undefined);
  assert.deepEqual(cachedData(ME), { role: 'owner' });
  forgetData({ me: true });
  assert.equal(cachedData(ME), undefined);
  assert.deepEqual(kept(), []);
});

test('another account never sees it, and signing out empties the device', async () => {
  device.setItem('kozy_lang', 'fr');
  await loadData('/bookings', answer(['ann']));
  let reply!: (r: Response) => void;
  const late = loadData('/payments', () => new Promise((done) => { reply = done; }));
  setDataOwner('bob');
  reply(new Response('["ann"]'));
  await late;
  assert.equal(cachedData('/bookings'), undefined);
  assert.equal(cachedData('/payments'), undefined);
  assert.deepEqual(kept(), []);
  await loadData('/bookings', answer(['bob']));
  setDataOwner(null);
  assert.deepEqual(kept(), []);
  assert.equal(device.getItem('kozy_lang'), 'fr');
});

test('an error is not kept and leaves the last answer', async () => {
  await loadData('/bookings', answer([1]));
  await assert.rejects(loadData('/bookings', answer({ error: 'x' }, 500)));
  assert.deepEqual(cachedData('/bookings'), [1]);
  assert.equal(isOutdated(), true, 'the page says so');
  await loadData('/bookings', answer([2]));
  assert.equal(isOutdated(), false);
  await assert.rejects(loadData('/payments', answer({}, 500)));
  assert.equal(isOutdated(), false, 'nothing old on screen');
});

test('answers that are too old leave the device when the app opens', () => {
  setDataOwner(null);
  device.setItem('kozy_data:ann:/bookings', JSON.stringify({ data: [1], at: Date.now() - 8 * 86400000 }));
  device.setItem('kozy_data:ann:/payments', JSON.stringify({ data: [2], at: Date.now() }));
  setDataOwner('ann');
  assert.deepEqual(kept(), ['kozy_data:ann:/payments']);
});

test('a full or forbidden storage does not break loading', async () => {
  const set = device.setItem;
  FakeStorage.prototype.setItem = () => { throw new Error('QuotaExceeded'); };
  try {
    assert.deepEqual(await loadData('/bookings', answer([1])), [1]);
    assert.deepEqual(cachedData('/bookings'), [1]);
  } finally { FakeStorage.prototype.setItem = set; }
});
