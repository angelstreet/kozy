import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createServer, type ViteDevServer } from 'vite';

// The demo as the browser builds it (same Vite plugin), with every screen's calls made as the host and as the cleaner.
// It fails when the API starts using something the demo does not have: a Node module, a Smoobu call, a column.

let vite: ViteDevServer;
let get: (path: string) => Promise<any>;
let send: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;
let as: (role: 'owner' | 'cleaner', userId?: string) => void;
let session: () => any;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

before(async () => {
  const kept = new Map<string, string>();
  (globalThis as any).sessionStorage = {
    getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); },
  };
  console.log = () => {}; // the migrations are talkative
  vite = await createServer({ root: new URL('../..', import.meta.url).pathname, server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
  const server = await vite.ssrLoadModule('/src/demo/server.ts');
  const mode = await vite.ssrLoadModule('/src/demo/mode.ts');
  const wasm = readFileSync(createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm-browser.wasm'));
  await server.openDemoData(wasm);
  as = mode.setDemoSession;
  session = mode.demoSession;
  send = async (method, path, body) => {
    const res = await server.handle(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) });
    return { status: res.status, body: await res.text().then((t: string) => { try { return JSON.parse(t); } catch { return t; } }) };
  };
  get = async (path) => {
    const { status, body } = await send('GET', path);
    assert.equal(status, 200, `GET ${path}: ${JSON.stringify(body)}`);
    return body;
  };
});
after(() => vite?.close());

test('the host finds something on every screen', async () => {
  as('owner');
  assert.equal((await get('/me')).role, 'owner');
  const properties = await get('/properties');
  assert.equal(properties.length, 3);
  const bookings = await get('/bookings');
  assert.ok(bookings.length > 300, `${bookings.length} bookings`);
  assert.ok((await get(`/bookings/${bookings[0].id}`)).guest_name);
  assert.equal((await get('/cleaners')).length, 3);
  assert.ok((await get('/payments')).length > 20);
  const activity = await get('/cleaning/activity');
  assert.ok(activity.recent.length && activity.reports.length === 2 && activity.shopping.length === 2);
  assert.ok((await get('/cleaning/messages')).messages.every((m: any) => m.status === 'sent'));
  assert.equal((await get('/cleaning/credits')).cleaners.filter((c: any) => c.counter).length, 1);
  assert.ok((await get('/messaging/preview?days=7')) !== null);
  assert.equal((await get('/messaging/templates')).templates.length, 6);
  assert.ok((await get('/messaging/log')).log.length);
  const { conversations } = await get('/messaging/conversations');
  assert.ok(conversations.some((c: any) => c.needsReply) && conversations.some((c: any) => c.needsReply === false));
  for (const p of properties) {
    assert.equal((await get(`/properties/${p.id}/rates?from=${day(1)}&to=${day(8)}`)).nights.length, 7);
    const pricing = await get(`/properties/${p.id}/pricing`);
    assert.equal(pricing.nights.length, 365);
    assert.equal(pricing.pricelabs, 'connected');
    assert.ok(pricing.history_nights > 300);
    assert.ok((await get(`/checklist/${p.id}`)).steps.length);
  }
});

test('Kozy prices go live in the demo: a range, PriceLabs stopped, the list approved', async () => {
  as('owner');
  const push = () => get('/properties/3/pricing/push');
  const { rails } = await get('/properties/3/pricing');
  assert.deepEqual((await push()).plan.blockers, ['no_range', 'pricelabs_pushing']);
  assert.equal((await send('PUT', '/properties/3/pricing/settings', rails)).status, 200);
  assert.equal((await send('PUT', '/properties/3/pricing/pricelabs-push', { on: false })).status, 200);
  const { plan } = await push();
  assert.ok(plan.changes.length > 0 && !plan.blockers.length);
  const draft = (await send('POST', '/properties/3/pricing/preview', { rules: { late: 0, month: 0 } })).body;
  assert.ok(draft.nights.some((n: any) => n.next), 'the preview shows a changed rule');
  assert.equal((await send('POST', '/properties/3/pricing/push/send', { plan_id: plan.plan_id })).status, 200);
  const after = await push();
  assert.deepEqual([after.mode, after.plan.changes.length], ['live', 0]);
});

test('finished demo cleanings have their photos and steps', async () => {
  as('owner');
  const done = (await get('/cleaning/activity')).recent.filter((t: any) => t.status === 'done');
  assert.ok(done.length);
  for (const t of done) {
    const { progress, rooms } = await get(`/visit/tasks/${t.id}`);
    assert.ok(progress.photoSteps > 0);
    assert.equal(progress.photos, progress.photoSteps, `task ${t.id}`);
    assert.equal((await send('GET', `/visit/photos/${rooms.flatMap((r: any) => r.steps).find((s: any) => s.photoId).photoId}`)).status, 200);
  }
});

test('the cleaners screen can filter cleanings, reports and messages per cleaner', async () => {
  as('owner');
  const cleaners = await get('/cleaners');
  const maria = cleaners.find((c: any) => c.name === 'Maria');
  const karim = cleaners.find((c: any) => c.name === 'Karim');
  const julie = cleaners.find((c: any) => c.name === 'Julie');
  const all = await get('/cleaning/activity');
  const mariaOnly = await get(`/cleaning/activity?cleanerId=${maria.id}`);
  assert.ok(mariaOnly.recent.length > 0 && mariaOnly.recent.every((t: any) => t.cleaner === 'Maria'));
  assert.ok(all.recent.some((t: any) => t.cleaner === 'Karim'), 'other cleaners have cleanings');
  assert.ok(mariaOnly.reports.length > 0 && mariaOnly.reports.every((r: any) => r.cleaner === 'Maria'));
  assert.ok(mariaOnly.shopping.length === all.shopping.length, 'the shopping list is per property');
  const karimOnly = await get(`/cleaning/activity?cleanerId=${karim.id}`);
  assert.ok(karimOnly.recent.every((t: any) => t.cleaner === 'Karim') && karimOnly.reports.every((r: any) => r.cleaner === 'Karim'));
  assert.equal((await get(`/cleaning/activity?cleanerId=${julie.id}`)).reports.length, 0);
  const msgs = (await get('/cleaning/messages')).messages;
  const mariaMsgs = (await get(`/cleaning/messages?cleanerId=${maria.id}`)).messages;
  assert.ok(msgs.some((m: any) => m.cleaner_name === 'Karim'));
  assert.ok(mariaMsgs.length > 0 && mariaMsgs.every((m: any) => m.cleaner_name === 'Maria'));
  const upcoming = (await get('/cleaning/upcoming')).upcoming;
  const mariaUpcoming = (await get(`/cleaning/upcoming?cleanerId=${maria.id}`)).upcoming;
  const karimUpcoming = (await get(`/cleaning/upcoming?cleanerId=${karim.id}`)).upcoming;
  assert.ok(upcoming.some((u: any) => u.cleanerName === 'Karim'), 'Karim has an upcoming message');
  assert.ok(mariaUpcoming.length > 0 && mariaUpcoming.every((u: any) => u.cleanerName === 'Maria'));
  assert.ok(karimUpcoming.length > 0 && karimUpcoming.every((u: any) => u.cleanerName === 'Karim'));
  assert.equal((await get(`/cleaning/upcoming?cleanerId=${julie.id}`)).upcoming.length, 0);
});

test('the cleaner finishes a cleaning in two presses, with no steps or photos required, and the host sees it', async () => {
  as('cleaner');
  const planning = await get('/cleaner/planning');
  const task = planning.tasks.find((t: any) => t.date === planning.today && t.status !== 'done');
  assert.ok(task, 'no cleaning today');
  // Not started: finishing directly is rejected.
  assert.equal((await send('POST', `/visit/tasks/${task.id}/finish`, {})).status, 409);
  assert.equal((await send('POST', `/visit/tasks/${task.id}/start`)).status, 200);
  assert.equal((await send('POST', `/visit/tasks/${task.id}/finish`, {})).status, 200);
  const done = await get(`/visit/tasks/${task.id}`);
  assert.equal(done.task.status, 'done');
  assert.equal(done.progress.done, 0, 'no checklist step was ticked');
  assert.equal(done.progress.photos, 0, 'no photo was taken');

  // Photos stay optional: they can still be added and attached to a report.
  const propertyId = (await get('/visit/stock')).properties[0].id;
  const photo = await send('POST', '/visit/photos', { propertyId, taskId: task.id, data: `data:image/jpeg;base64,${Buffer.from('photo').toString('base64')}` });
  assert.equal(photo.status, 201, JSON.stringify(photo.body));
  assert.equal((await send('POST', '/visit/reports', { propertyId, taskId: task.id, type: 'damage', what: 'Chaise', photoId: photo.body.id })).status, 201);
  assert.equal((await send('PUT', `/visit/stock/${propertyId}`, { item: 'Éponges', level: 'out' })).status, 200);
  assert.equal((await send('GET', '/checklist/3')).status, 404, 'a cleaner cannot edit checklists');

  as('owner');
  const activity = await get('/cleaning/activity');
  assert.equal(activity.recent.find((t: any) => t.id === task.id).status, 'done');
  assert.ok(activity.reports.some((r: any) => r.what === 'Chaise'));
});

test('a booking, a block and a price made by the host hold, and the cleaner gets the new cleaning', async () => {
  as('owner');
  const nights = (await get(`/properties/1/rates?from=${day(20)}&to=${day(55)}`)).nights;
  const at = nights.findIndex((n: any, i: number) => n.available && nights[i + 1]?.available);
  assert.ok(at >= 0, 'no two free nights');
  const from = nights[at].date, to = nights[at + 2]?.date ?? day(55);
  const stay = { from, to, first_name: 'Test', last_name: 'Guest', adults: 2, children: 0, price: 300, phone: '', email: 'test@example.com', notice: '' };
  const added = await send('POST', '/properties/1/reservations', stay);
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.equal((await send('POST', '/properties/1/reservations', stay)).status, 409);
  const booking = (await get('/bookings')).find((b: any) => b.guest_name === 'Test Guest');
  assert.equal((await send('PATCH', `/bookings/${booking.id}`, { adults: 3 })).body.adults, 3);
  assert.equal((await get('/messaging/log')).log.filter((l: any) => l.guest_name === 'Test Guest').length, 1, 'thank-you message');

  const free = (await get(`/properties/2/rates?from=${day(20)}&to=${day(55)}`)).nights.find((n: any) => n.available).date;
  const next = new Date(Date.parse(free) + 86_400_000).toISOString().slice(0, 10);
  assert.equal((await send('POST', '/properties/2/rates', { from: free, to: next, price: 99 })).status, 200);
  assert.equal((await get(`/properties/2/rates?from=${free}&to=${next}`)).nights[0].price, 99);
  assert.equal((await send('POST', '/properties/2/blocks', { from: free, to: next })).status, 201);
  const block = (await get('/bookings')).find((b: any) => b.property_id === 2 && b.checkin_date === free);
  assert.equal((await send('DELETE', `/bookings/${block.id}/block`)).status, 200);
});

test('answering a guest reaches the pretend Smoobu only', async () => {
  as('owner');
  const waiting = (await get('/messaging/conversations?refresh=1')).conversations.find((c: any) => c.needsReply);
  const sent = await send('POST', `/messaging/conversations/${waiting.bookingId}/send`, { text: 'Bien sûr !', requestId: 'demo-test-request-1' });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal((await get(`/messaging/conversations/${waiting.bookingId}`)).messages.at(-1).text, 'Bien sûr !');
});

test('an invited cleaner joins from her link and gets her own planning', async () => {
  as('owner');
  const { url } = (await send('POST', '/cleaning/invite/3')).body;
  const token = url.split('/').pop();
  assert.match(token, /^de30de30de30/);
  assert.equal((await get(`/invite/${token}`)).name, 'Julie');
  assert.equal((await send('POST', `/invite/${token}/accept`, {})).status, 200);
  assert.deepEqual(session(), { role: 'cleaner', userId: `demo-invite-${token}` });
  assert.equal((await get('/cleaner/planning')).name, 'Julie');
});

test('the assistant answers its suggested questions from the data, and prepares a change', async () => {
  as('owner');
  const chat = async (text: string, lang = 'en') => {
    const { status, body } = await send('POST', '/assistant/chat', { messages: [{ role: 'user', text }], lang });
    assert.equal(status, 200);
    return String(body).trim().split('\n').map((line) => JSON.parse(line));
  };
  const said = (events: any[]) => events.find((e) => e.type === 'text').text;
  const [arrivals, income, free, replies, french] = await Promise.all([
    chat('Who arrives this week?'), chat('How much did I earn this month?'), chat('Which nights are still free next month?'),
    chat('Which guests are waiting for a reply?'), chat('Qui arrive cette semaine ?', 'fr'),
  ]);
  assert.match(said(arrivals), /Arrivals[^]*Villa des Pins/);
  assert.match(said(income), /€\*\*, \d+ nights/);
  assert.match(said(free), /Studio du Port\*\*: \d+ nights/);
  assert.match(said(replies), /waiting for your reply/);
  assert.match(said(french), /Arrivées/);
  const change = (await chat('Set check-in to 17:00 at the Studio')).find((e) => e.type === 'proposal').proposal;
  assert.deepEqual(change.changes, [{ field: 'checkin_time', before: '16:00', after: '17:00' }]);
  // On prices: an explanation, changes to look at, and a limit that stops one.
  assert.match(said(await chat('Why this price on 14 May?')), /€\*\*: |not free/);
  const priced = await Promise.all(['Cut less at the last minute', 'Mets 150 € du 14 au 16 mai', 'Fill the short gaps between bookings', 'Rent it at 20 € in February', 'Double the prices in July'].map((q) => chat(q)));
  const [late, dates, gaps, low, twice] = priced.map((events) => events.find((e) => e.type === 'proposal').proposal.prices);
  assert.deepEqual([late.patch.rules, gaps.patch.stays, twice.stopped[0].limit, low.stopped[0].asked], [{ late: 3 }, { gaps: 2 }, 20, 20]);
  const may = dates.patch.dates.at(-1);
  assert.deepEqual([may.from.slice(5), may.to.slice(5), may.price], ['05-14', '05-16', 150]);
});

test('the demo has no way out', async () => {
  const { outsideFetch } = await vite.ssrLoadModule('/src/demo/outside.ts');
  await assert.rejects(outsideFetch('https://example.com/calendar.ics'), /does not reach/);
});

test('a real invite or planning link leaves the demo, a demo one opens it', async () => {
  const mode = await vite.ssrLoadModule('/src/demo/mode.ts');
  const g = globalThis as any;
  const open = (path: string) => {
    g.window = { location: { href: `http://demo.invalid${path}` }, addEventListener: () => {}, history: { replaceState: () => {} } };
    mode.enterFromAddress();
    return mode.isDemo();
  };
  try {
    as('owner');
    assert.equal(open('/calendar'), true);
    assert.equal(open('/invite/0123456789abcdef'), false);
    assert.equal(open('/calendar'), false);
    assert.equal(open(`/s/${mode.DEMO_TOKEN_PREFIX}00ff`), true);
    assert.equal(open('/s/0123456789abcdef'), false);
    assert.equal(open('/?demo=1'), true);
  } finally { delete g.window; }
});
