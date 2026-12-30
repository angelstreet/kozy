import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEvent, compare, draftOf, readEvents, settingsAfter, saveRequest, toHistory, type ChatEvent, type Item, type PriceProposal, type Proposal } from './chat.ts';

const stream = (...chunks: Uint8Array[]) => new ReadableStream<Uint8Array>({ start(c) { chunks.forEach((x) => c.enqueue(x)); c.close(); } });
const read = async (...chunks: Uint8Array[]) => { const seen: ChatEvent[] = []; await readEvents(stream(...chunks), (e) => seen.push(e)); return seen; };
const bytes = (s: string) => new TextEncoder().encode(s);
const proposal: Proposal = { kind: 'booking', id: 7, title: 'Ana · Studio', changes: [{ field: 'adults', before: 2, after: 3 }, { field: 'phone', before: null, after: '+33611111111' }] };

test('events survive being cut anywhere, even inside a character', async () => {
  const all = bytes('{"type":"tool","name":"get_results"}\n{"type":"text","text":"700 €"}\n{"type":"done"}\n');
  for (let cut = 1; cut < all.length; cut++) {
    assert.deepEqual(await read(all.slice(0, cut), all.slice(cut)), [{ type: 'tool', name: 'get_results' }, { type: 'text', text: '700 €' }, { type: 'done' }]);
  }
});

test('an answer without its last event ends with an error', async () => {
  assert.deepEqual((await read(bytes('{"type":"text","text":"Half"}\n'))).at(-1), { type: 'error', code: 'failed' });
});

test('the history tells the model what became of a proposal, without the phone number', () => {
  let items: Item[] = [{ role: 'user', text: 'Three adults' }, { role: 'assistant', text: '', proposals: [] }];
  items = applyEvent(applyEvent(items, { type: 'proposal', proposal }), { type: 'text', text: 'Please confirm.' });
  assert.equal(toHistory(items)[1].text, 'Please confirm.\n[Proposed change to booking 7: adults = 3, phone. not confirmed yet.]');
  (items[1] as any).proposals[0].state = 'done';
  assert.match(toHistory(items)[1].text, /confirmed and saved/);
  assert.equal(toHistory([{ role: 'assistant', text: '', proposals: [], error: { code: 'timeout' } }]).length, 0);
});

test('an old card does not write over a newer edit', () => {
  assert.equal(compare(proposal, { adults: 2, phone: null }), 'same');
  assert.equal(compare(proposal, { adults: 3, phone: '+33611111111' }), 'saved');
  assert.equal(compare(proposal, { adults: 4, phone: null }), 'changed');
});

test('a confirmed proposal uses the normal edit route', () => {
  assert.deepEqual(saveRequest(proposal), { path: '/bookings/7', method: 'PATCH', body: { adults: 3, phone: '+33611111111' } });
});

test('a change of prices is a draft for the Prices page, and the model reads what became of it', () => {
  const before = { base: 100, min: 80, max: 200, own_range: false, rules: { late: null, gap: 10 }, stays: { gaps: 0 }, dates: [], seasons: [] } as any;
  const prices: PriceProposal = { patch: { base: 100, min: 80, max: 200, rules: { late: 3 } }, before, version: 'v', stopped: [], prices: 4, average: 2, stays: 0 };
  // The limits were Kozy's own: named by the owner, they are kept, even when equal.
  assert.equal(draftOf(prices).own_range, true);
  assert.equal(draftOf({ ...prices, before: { ...before, own_range: true } }).own_range, undefined);
  assert.equal(draftOf({ ...prices, patch: { rules: { late: 3 } } }).own_range, undefined);
  assert.deepEqual(settingsAfter(prices).rules, { late: 3, gap: 10 });
  let items: Item[] = [{ role: 'user', text: 'Cut less' }, { role: 'assistant', text: '', proposals: [] }];
  items = applyEvent(items, { type: 'proposal', proposal: { kind: 'prices', id: 9, title: 'Flat', changes: [], prices } });
  items = applyEvent(items, { type: 'night', night: { id: 9, date: '2027-05-14' } });
  assert.deepEqual((items[1] as any).night, { id: 9, date: '2027-05-14' });
  (items[1] as any).proposals[0].state = 'outdated';
  assert.match(toHistory(items)[1].text, /prices of property 9: .*"late":3.* out of date, not saved/);
});
