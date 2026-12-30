import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kozy-assistant-test-'));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.CLERK_SECRET_KEY;
process.env.VERCEL = '1';
process.env.ENCRYPTION_KEY ??= '0'.repeat(64);

// No provider is ever called: every request lands here. Set before the SDK is loaded.
let calls: { method: string; url: URL; body: any; headers: Headers }[] = [];
let respond: (call: (typeof calls)[number], n: number) => Response;
globalThis.fetch = (async (url: any, init: any = {}) => {
  const call = { method: init.method || 'GET', url: new URL(String(url)), body: init.body ? JSON.parse(init.body) : null, headers: new Headers(init.headers) };
  calls.push(call);
  return respond(call, calls.length);
}) as typeof fetch;

const { default: app } = await import('../index.js');
const { default: db } = await import('../db.js');
const { runTool } = await import('../assistant/tools.js');
const { saveConfig } = await import('../assistant/config.js');
const { readHistory } = await import('./assistant.js');
const backStays = await import('../assistant/stays.js');
const frontStays = await import('../../../frontend/src/lib/stays.js');

const as = (user: string, method: string, url: string, body?: unknown) => app.request(url, {
  method, headers: { 'X-Local-User-Id': user, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
});
const ask = async (user: string, text = 'Hello') => {
  const res = await as(user, 'POST', '/api/assistant/chat', { messages: [{ role: 'user', text }], lang: 'en' });
  return { status: res.status, events: res.status === 200 ? (await res.text()).trim().split('\n').map((l) => JSON.parse(l)) : [] };
};
const tool = async (user: string, name: string, input: unknown) => {
  const r = await runTool(user, name, input);
  return { ...r, data: r.isError ? null : JSON.parse(r.content) };
};
const claudeAnswer = (content: any[], stop_reason: string) => Response.json({
  id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content, stop_reason, usage: { input_tokens: 1, output_tokens: 1 },
});
const KEY = 'sk-test-secret-key';

await app.request('/api/bookings'); // creates the tables

beforeEach(async () => {
  calls = [];
  respond = () => { throw new Error('unexpected request'); };
  for (const t of ['payment', 'cleaning_task', 'booking', 'pricing_settings', 'property', 'cleaner', 'user', 'user_settings']) await db.execute(`DELETE FROM ${t}`);
  await db.execute(`INSERT INTO property (id, name, user_id, smoobu_apartment_id, checkin_time, checkout_time, cleaning_mins, rate) VALUES
    (1, 'Studio', 'owner', 77, '16:00', '10:00', 120, 50), (2, 'Loft', 'other', 78, '16:00', '10:00', 120, 50), (3, 'Nobody', NULL, 79, '16:00', '10:00', 120, 50)`);
  await db.execute("INSERT INTO cleaner (id, name) VALUES (5, 'Maya')");
  await db.execute(`INSERT INTO booking (id, property_id, reference_id, checkin_date, checkout_date, guest_name, source, adults, phone, price, status) VALUES
    (10, 1, 'smoobu-500', '2027-01-04', '2027-01-08', 'Test Guest', 'airbnb', 2, '+33600000000', 400, NULL),
    (11, 1, 'smoobu-501', '2027-01-30', '2027-02-02', 'Second Guest', 'booking.com', 2, NULL, 300, NULL),
    (12, 1, 'smoobu-502', '2027-01-10', '2027-01-12', 'Gone', 'airbnb', 2, NULL, 999, 'cancelled'),
    (13, 1, 'smoobu-503', '2027-01-15', '2027-01-17', 'Owner', 'Direct booking', 1, NULL, 0, NULL),
    (20, 2, 'smoobu-600', '2027-01-04', '2027-01-08', 'Private Guest', 'airbnb', 2, NULL, 777, NULL)`);
  await db.execute("INSERT INTO cleaning_task (id, property_id, booking_id, date, status, assigned_to, rate) VALUES (1, 1, 10, '2027-01-08', 'pending', 5, 50), (2, 2, 20, '2027-01-08', 'pending', 5, 60)");
  await db.execute('INSERT INTO payment (cleaner_id, task_id, amount, paid) VALUES (5, 1, 50, 0), (5, 2, 60, 0)');
});

test('the key is checked, stored encrypted and never sent back', async () => {
  assert.deepEqual(await (await as('owner', 'GET', '/api/assistant/config')).json(), { config: null });
  respond = (c) => (c.url.pathname === '/v1/models' ? Response.json({ data: [], has_more: false }) : claudeAnswer([{ type: 'text', text: 'OK' }], 'end_turn'));
  const models = await (await as('owner', 'POST', '/api/assistant/models', { provider: 'anthropic', key: KEY })).json() as any;
  assert.equal(models.models[0].id, 'claude-opus-5-6');
  assert.equal((await db.execute('SELECT * FROM user_settings')).rows.length, 0);

  const saved = await as('owner', 'PUT', '/api/assistant/config', { provider: 'anthropic', key: KEY, model: 'claude-opus-5-6' });
  assert.deepEqual(await saved.json(), { config: { provider: 'anthropic', model: 'claude-opus-5-6' } });
  assert.ok(!(await (await as('owner', 'GET', '/api/assistant/config')).text()).includes(KEY));
  assert.ok(!String((await db.execute('SELECT value FROM user_settings')).rows[0].value).includes(KEY));
  assert.deepEqual(await (await as('other', 'GET', '/api/assistant/config')).json(), { config: null });
  // The saved key serves for a new model, but never for another provider.
  assert.equal((await as('owner', 'PUT', '/api/assistant/config', { provider: 'anthropic', model: 'claude-haiku-5-5' })).status, 200);
  assert.equal(calls.at(-1)!.headers.get('authorization'), `Bearer ${KEY}`);
  assert.equal((await as('owner', 'POST', '/api/assistant/models', { provider: 'openai' })).status, 400);
  await as('owner', 'DELETE', '/api/assistant/config');
  assert.equal((await ask('owner')).status, 409);
});

test('a refused key or model is not saved', async () => {
  respond = () => Response.json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, { status: 401 });
  let res = await as('owner', 'PUT', '/api/assistant/config', { provider: 'anthropic', key: KEY, model: 'claude-opus-5-6' });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'key_refused' });
  respond = () => Response.json([{ error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' } }], { status: 400 });
  res = await as('owner', 'POST', '/api/assistant/models', { provider: 'gemini', key: KEY });
  assert.deepEqual(await res.json(), { error: 'key_refused' });
  respond = () => Response.json({ error: { message: 'No tools here', code: 'unsupported' } }, { status: 400 });
  res = await as('owner', 'PUT', '/api/assistant/config', { provider: 'openai', key: KEY, model: 'gpt-x' });
  assert.deepEqual(await res.json(), { error: 'model_refused', detail: 'No tools here' });
  assert.equal((await db.execute('SELECT * FROM user_settings')).rows.length, 0);
});

test('a question runs the tools on the caller’s data and streams the answer', async () => {
  await saveConfig('owner', { provider: 'anthropic', model: 'claude-opus-5-6', key: KEY });
  const first = [
    { type: 'thinking', thinking: '', signature: 'sig' },
    { type: 'tool_use', id: 't1', name: 'get_results', input: { from: '2027-01-01', to: '2027-02-01' } },
    { type: 'tool_use', id: 't2', name: 'get_booking', input: { booking_id: 20 } },
  ];
  respond = (_c, n) => (n === 1 ? claudeAnswer(first, 'tool_use') : claudeAnswer([{ type: 'text', text: 'You earned 700 €.' }], 'end_turn'));
  const { events } = await ask('owner', 'How much in January?');
  assert.deepEqual(events, [{ type: 'tool', name: 'get_results' }, { type: 'tool', name: 'get_booking' }, { type: 'text', text: 'You earned 700 €.' }, { type: 'done' }]);
  const sent = calls[1].body.messages;
  assert.deepEqual(sent[1].content, first); // thinking goes back unchanged
  assert.equal(sent[2].content.length, 2); // both results in one message
  assert.equal(JSON.parse(sent[2].content[0].content).total.revenue, 700);
  assert.equal(sent[2].content[1].is_error, true); // someone else's booking
  assert.ok(!JSON.stringify(calls).includes('Private Guest'));
});

test('OpenAI: tool results go back with the reasoning, nothing is stored', async () => {
  await saveConfig('owner', { provider: 'openai', model: 'gpt-x', key: KEY });
  const output = [{ type: 'reasoning', id: 'r1', encrypted_content: 'abc' }, { type: 'function_call', call_id: 'c1', name: 'list_properties', arguments: '{}' }];
  respond = (_c, n) => Response.json(n === 1 ? { status: 'completed', output } : { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'One.' }] }] });
  assert.deepEqual((await ask('owner')).events.at(-2), { type: 'text', text: 'One.' });
  assert.equal(calls[1].url.href, 'https://api.openai.com/v1/responses');
  assert.equal(calls[1].body.store, false);
  assert.deepEqual(calls[1].body.input.slice(1, 3), output);
  assert.equal(JSON.parse(calls[1].body.input[3].output).length, 1);
});

test('Gemini and OpenRouter: a broken tool call is answered, not run', async () => {
  for (const provider of ['gemini', 'openrouter'] as const) {
    calls = [];
    await saveConfig('owner', { provider, model: 'some-model', key: KEY });
    const message = { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'find_bookings', arguments: '{"from":' }, extra_content: { google: { thought_signature: 's' } } }] };
    respond = (_c, n) => Response.json({ choices: [n === 1 ? { finish_reason: 'tool_calls', message } : { finish_reason: 'stop', message: { role: 'assistant', content: 'Sorry.' } }] });
    assert.deepEqual((await ask('owner')).events.at(-1), { type: 'done' });
    assert.deepEqual(calls[1].body.messages[2], message);
    assert.match(calls[1].body.messages[3].content, /JSON object/);
  }
});

test('a provider failure and an endless tool loop both end with a clear event', async () => {
  await saveConfig('owner', { provider: 'openrouter', model: 'some-model', key: KEY });
  respond = () => Response.json({ error: { message: 'Insufficient credits', code: 402 } }, { status: 402 });
  assert.deepEqual((await ask('owner')).events, [{ type: 'error', code: 'no_credit' }]);
  calls = [];
  respond = () => Response.json({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '', tool_calls: [{ id: 'c', function: { name: 'list_properties', arguments: '{}' } }] } }] });
  assert.deepEqual((await ask('owner')).events.at(-1), { type: 'error', code: 'failed' });
  assert.equal(calls.length, 8);
  assert.equal(calls[7].body.tool_choice, 'none');
});

test('every tool stays inside the owner’s own properties', async () => {
  const range = { from: '2026-01-01', to: '2028-01-01' };
  assert.deepEqual((await tool('owner', 'list_properties', {})).data.map((p: any) => p.id), [1]);
  for (const name of ['find_bookings', 'get_results', 'list_cleanings', 'list_cleaner_payments']) {
    const { content } = await tool('owner', name, range);
    assert.ok(!/Private|Loft|777|Nobody/.test(content), name);
    if (name !== 'list_cleaner_payments') assert.equal((await tool('owner', name, { ...range, property_id: 2 })).isError, true, name);
  }
  for (const [name, input] of Object.entries({
    get_booking: { booking_id: 20 }, read_guest_messages: { booking_id: 20 }, get_prices: { ...range, property_id: 2 },
    propose_booking_change: { booking_id: 20, adults: 3 }, propose_property_change: { property_id: 2, cleaning_mins: 60 },
    propose_price_limits: { property_id: 2, base: 100, min: 50, max: 200 },
  })) {
    const r = await tool('owner', name, input);
    assert.equal(r.isError, true, name);
    assert.equal(r.proposal, undefined, name);
  }
  assert.equal(calls.length, 0);
});

test('results leave out cancelled stays and owner blocks; bookings never show a phone number', async () => {
  const { data } = await tool('owner', 'get_results', { from: '2027-01-01', to: '2027-02-01' });
  assert.deepEqual(data.total, { stays: 2, nights: 6, occupancy_percent: 19, revenue: 700, average_price_per_night: 100, cleaning_cost: 50 });
  const found = await tool('owner', 'find_bookings', { from: '2027-01-01', to: '2027-02-01' });
  assert.deepEqual(found.data.bookings.map((b: any) => b.id), [10, 13, 11]);
  assert.equal(found.data.bookings[1].owner_block, true);
  assert.ok(!(await tool('owner', 'get_booking', { booking_id: 10 })).content.includes('+336'));
  assert.equal((await tool('owner', 'get_results', { from: '2027-02-31', to: '2027-03-01' })).isError, true);
});

test('changes are only proposed: nothing is written and Smoobu is not called', async () => {
  const booking = await tool('owner', 'propose_booking_change', { booking_id: 10, checkin_time: '18:00', adults: 2, phone: '+33611111111' });
  assert.deepEqual(booking.proposal!.changes, [{ field: 'checkin_time', before: null, after: '18:00' }, { field: 'phone', before: '+33600000000', after: '+33611111111' }]);
  assert.ok(!booking.content.includes('+336'));
  const property = await tool('owner', 'propose_property_change', { property_id: 1, checkin_time: '15:00' });
  assert.deepEqual(property.proposal!.changes, [{ field: 'checkin_time', before: '16:00', after: '15:00' }]);
  assert.equal((await tool('owner', 'propose_price_limits', { property_id: 1, base: 100, min: 60, max: 200 })).proposal!.changes.length, 3);
  for (const bad of [{ booking_id: 10, price: 1 }, { booking_id: 10, checkin_time: '25:00' }, { booking_id: 10, adults: 2 }]) {
    assert.equal((await tool('owner', 'propose_booking_change', bad)).isError, true);
  }
  assert.equal((await tool('owner', 'propose_price_limits', { property_id: 1, base: 50, min: 60, max: 200 })).isError, true);
  assert.equal((await db.execute('SELECT checkin_time FROM property WHERE id = 1')).rows[0].checkin_time, '16:00');
  assert.equal((await db.execute('SELECT * FROM pricing_settings')).rows.length, 0);
  assert.equal(calls.length, 0);
});

test('a property setting can be changed alone, by its owner, when valid', async () => {
  assert.equal((await as('owner', 'PATCH', '/api/properties/1', { checkin_time: '15:00' })).status, 200);
  const row = (await db.execute('SELECT * FROM property WHERE id = 1')).rows[0] as any;
  assert.deepEqual([row.checkin_time, row.checkout_time, row.cleaning_mins, row.name], ['15:00', '10:00', 120, 'Studio']);
  assert.equal((await as('owner', 'PATCH', '/api/properties/1', { cleaning_mins: 5 })).status, 400);
  assert.equal((await as('owner', 'PATCH', '/api/properties/2', { checkin_time: '15:00' })).status, 404);
});

test('the history is checked and cut', () => {
  assert.equal(readHistory([]), null);
  assert.equal(readHistory([{ role: 'system', text: 'x' }]), null);
  assert.equal(readHistory([{ role: 'assistant', text: 'x' }]), null);
  assert.equal(readHistory([{ role: 'user', text: 'x'.repeat(9000) }]), null);
  const long = Array.from({ length: 41 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `m${i}` }));
  const kept = readHistory(long)!;
  assert.equal(kept[0].role, 'user');
  assert.equal(kept.at(-1)!.text, 'm40');
  assert.ok(kept.length <= 30);
});

test('stay rules agree with the Today and Results pages', () => {
  const stay = (over: object) => ({ property_id: 1, checkin_date: '2027-01-30', checkout_date: '2027-02-03', source: 'airbnb', price: 100, guest_name: 'A', ...over });
  const list = [stay({}), stay({ price: null }), stay({ status: 'Canceled' }), stay({ source: 'Direct booking', price: 0 }), stay({ channel_name: 'Blocked channel', price: null }), stay({ property_id: 2, price: null, guest_name: 'Language: fr' }), stay({ property_id: 2, price: null, guest_name: 'Bo' })];
  assert.deepEqual(backStays.guestStays(list), frontStays.guestStays(list));
  for (const f of ['nightsInPeriod', 'revenueInPeriod'] as const) {
    for (const b of list) assert.equal(backStays[f](b, '2027-02-01', '2027-03-01'), frontStays[f](b, '2027-02-01', '2027-03-01'));
  }
  assert.equal(backStays.averageRate(list, '2027-01-01', '2027-02-01'), frontStays.averageRate(list, '2027-01-01', '2027-02-01'));
});

test('dates the owner blocked are not guest stays, and the cleaning is the one the app shows', async () => {
  await db.execute(`INSERT INTO booking (id, property_id, reference_id, checkin_date, checkout_date, channel_name, source) VALUES
    (14, 1, 'smoobu-504', '2027-03-01', '2027-03-11', 'Blocked channel', 'Blocked channel')`);
  const results = await tool('owner', 'get_results', { from: '2027-03-01', to: '2027-04-01' });
  assert.ok(!results.isError);
  assert.doesNotMatch(results.content, /"nights":10/);
  assert.equal((await tool('owner', 'find_bookings', { from: '2027-03-01', to: '2027-04-01' })).data.bookings[0].owner_block, true);
  await db.execute("INSERT INTO cleaning_task (id, property_id, booking_ref, date, status) VALUES (3, 1, '501', '2027-02-03', 'pending')");
  assert.equal((await tool('owner', 'get_booking', { booking_id: 11 })).data.cleaning.date, '2027-02-03');
});

test('a full quota per minute is not a lack of credit, and a refused account says why', async () => {
  const listed = async (body: object, status: number) => { respond = () => Response.json(body, { status }); return (await as('owner', 'POST', '/api/assistant/models', { provider: 'openai', key: KEY })).json(); };
  assert.deepEqual(await listed({ error: { message: 'You exceeded your current quota, please check your plan and billing details' } }, 429), { error: 'rate_limited' });
  assert.deepEqual(await listed({ error: { message: 'Quota', code: 'insufficient_quota' } }, 429), { error: 'no_credit' });
  assert.deepEqual(await listed({ error: { message: 'Your organization must be verified' } }, 403), { error: 'model_refused', detail: 'Your organization must be verified' });
});

test('the law is looked up in the copy, the same for every owner', async () => {
  const run = async (name: string, input: object) => { const r = await runTool('owner', name, input); return r.isError ? r : JSON.parse(r.content); };
  const found = await run('search_law', { topic: 'housing', query: 'meublé de tourisme déclaration' });
  assert.ok(found.guide.some((g: any) => g.read_first[0].text === 'code-tourisme'));
  // Every article the guide sends the assistant to must be in the copy and in force.
  const { TOPICS } = await import('../law/topics.js');
  for (const topic of TOPICS.filter((t) => t.country === 'fr' && t.domain !== 'accounting')) {
    for (const a of topic.articles) assert.equal((await run('get_law_article', { text: a.text, article: a.num })).in_force, true, `${topic.title}: ${a.text} ${a.num}`);
  }
  assert.equal((await run('search_law', { topic: 'accounting', query: 'bilan' })).isError, true);
  assert.equal((await run('get_law_article', { text: 'loi-89-462', article: '9999' })).isError, true);
});
