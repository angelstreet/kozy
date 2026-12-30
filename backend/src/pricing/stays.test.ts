import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDates } from './dates.js';
import { priceNights, seasonOf, type CalendarNight, type Model } from './engine.js';
import { DEFAULT_STAYS, minStays, readGivenStays, readStays } from './stays.js';

// Every figure here is invented. 2027-03-01 is a Monday.
const plus = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
const TODAY = '2027-03-01';
/** One character a night from today: '.' free, 'x' taken. */
const nights = (s: string): CalendarNight[] => [...s].map((c, i) => ({ date: plus(TODAY, i), available: c === '.' }));
const home = (over: object = {}, minStay: number | null = 3, seasons: any[] = []) => ({ minStay, seasons, stays: { ...DEFAULT_STAYS, ...over } });
const list = (s: string, h: ReturnType<typeof home>) => [...minStays(nights(s), TODAY, h).values()];

test('by default every night keeps the minimum stay of the home or of its season', () => {
  const seasons = [{ from: '03-04', to: '03-10', min_price: null, max_price: null, min_stay: 7 }, { from: '03-15', to: '03-20', min_price: 50, max_price: null, min_stay: null }];
  const calendar = nights('..xx.x....xx.................');
  for (const minStay of [null, 1, 4]) {
    const stays = minStays(calendar, TODAY, home({}, minStay, seasons));
    for (const { date } of calendar) assert.equal(stays.get(date), seasonOf(date, seasons)?.min_stay ?? minStay);
  }
});

test('weekends have their own; without one for the home, only weekends are set', () => {
  assert.deepEqual(list('.......', home({ weekend: 2 })), [3, 3, 3, 3, 2, 2, 3]);
  assert.deepEqual(list('.......', home({ weekend: 2 }, null)), [null, null, null, null, 2, 2, null]);
});

test('a gap shorter than the minimum stay is sold whole, from the length the owner allows', () => {
  // Free: 1 night until the first booking, then 2, then 4, then the open end.
  assert.deepEqual(list('.x..x....x..', home({ gaps: 1 })), [1, 3, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3]);
  assert.deepEqual(list('.x..x....x..', home({ gaps: 2 })), [3, 3, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3]);
  assert.deepEqual(list('.x..x', home({ gaps: 0 })), [3, 3, 3, 3, 3]);
  assert.deepEqual(list('.x..x', home({ gaps: 1 }, null)), [null, null, null, null, null]);
});

test('one night less over the next seven days, never under one; a season keeps its own', () => {
  assert.deepEqual(list('.........', home({ late: true })), [2, 2, 2, 2, 2, 2, 2, 3, 3]);
  assert.deepEqual(list('..', home({ late: true }, 1)), [1, 1]);
  // Two free nights between bookings, minimum three: the last minute alone does not open them.
  assert.deepEqual(list('x..x.....', home({ late: true })).slice(1, 3), [3, 3]);
  assert.deepEqual(list('x..x.....', home({ late: true, gaps: 1 })).slice(1, 3), [2, 2]);
  assert.deepEqual(list('x...x....', home({ late: true })).slice(1, 4), [2, 2, 2]);
  const july = [{ from: '03-01', to: '03-02', min_price: null, max_price: null, min_stay: 10 }];
  assert.deepEqual(list('..x', home({ late: true, gaps: 1 }, 3, july)), [10, 10, 2]);
});

test('stays given and stored: unknown or wrong values refused, unreadable ones ignored', () => {
  assert.deepEqual(readGivenStays({ weekend: null, gaps: 1, late: true }), { weekend: null, gaps: 1, late: true });
  for (const bad of [null, [], { weekend: 0 }, { gaps: -1 }, { gaps: 1.5 }, { late: 1 }, { other: 1 }, { constructor: 1 }]) assert.equal(readGivenStays(bad), null);
  for (const [stored, want] of [[null, DEFAULT_STAYS], ['{oops', DEFAULT_STAYS], ['null', DEFAULT_STAYS], ['{"gaps":2,"late":3}', { ...DEFAULT_STAYS, gaps: 2 }]] as const) assert.deepEqual(readStays(stored), want);
});

test('own dates: one price or percentage each, real dates, past ones dropped', () => {
  const ok = { from: '2027-03-10', to: '2027-03-12', price: 150, percent: null };
  assert.deepEqual(readDates([{ from: ok.from, to: ok.to, price: 150 }, { ...ok, to: '2027-02-28', from: '2027-02-01' }], TODAY), [ok]);
  for (const bad of [{ ...ok, percent: 5 }, { ...ok, price: null }, { ...ok, to: '2027-03-09' }, { ...ok, from: '2027-02-30' }, { ...ok, price: 9 }, { ...ok, price: 99.5 },
    { ...ok, price: null, percent: 21 }, { ...ok, price: null, percent: 0 }, null]) assert.equal(readDates([bad], TODAY), null, JSON.stringify(bad));
  assert.equal(readDates(Array(61).fill(ok), TODAY), null);
  assert.equal(readDates('x', TODAY), null);
});

test("an own price passes the room but not the limits; a percentage stays in the room; the last one added wins", () => {
  const model: Model = { base: Array(12).fill(100), weekend: 1, rates: new Map(), paidWeekend: 1, filling: Array(12).fill(null), distance: { late: 0, early: 0 }, nights: 400, uses: new Map(), lost: new Map() };
  const calendar = nights('.'.repeat(80)).slice(60, 70), day = (i: number) => calendar[i].date;
  const price = (dates: any[]) => priceNights({ today: TODAY, calendar, model, rails: { base: 100, min: 60, max: 200 }, dates });
  const own = (i: number, p: number | null, percent: number | null = null) => ({ from: day(i), to: day(i), price: p, percent });
  const plain = price([]), out = price([own(0, 170), own(1, 500), own(2, 20), own(3, null, 10), own(4, null, -20), { ...own(5, 150), to: day(6) }, own(6, null, 5)]);
  assert.deepEqual(plain, priceNights({ today: TODAY, calendar, model, rails: { base: 100, min: 60, max: 200 } }));
  assert.deepEqual(out.slice(0, 3).map((n) => [n.price, n.reasons]), [[170, ['own_price']], [200, ['own_price', 'ceiling']], [60, ['own_price', 'floor']]]);
  assert.ok(out[3].price > plain[3].price && out[3].price <= out[3].base * 1.2);
  assert.ok(out[4].price < plain[4].price && out[4].price >= out[4].base * 0.8);
  assert.ok(out[5].price === 150 && out[6].price !== 150 && out[6].reasons.includes('own_percent'));
  assert.deepEqual(out.slice(7), plain.slice(7));
  for (const n of out) assert.equal(n.base + n.steps.reduce((t, [, e]) => t + e, 0), n.price);
});
