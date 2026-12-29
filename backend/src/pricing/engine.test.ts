import { test } from 'node:test';
import assert from 'node:assert/strict';
import { median, nightsOf, priceNights, publicHolidays, railsFromPrices, shapeOf, type CalendarNight, type HistoryNight } from './engine.js';

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const days = (from: string, count: number) => Array.from({ length: count }, (_, i) => iso(Date.parse(from) + i * DAY));
const weekend = (d: string) => [5, 6].includes(new Date(d).getUTCDay());
const flatShape = { months: Array(12).fill(1), weekend: 1, nights: 400 };
const rails = { base: 100, min: 50, max: 300 };
const open = (from: string, count: number): CalendarNight[] => days(from, count).map((date) => ({ date, available: true }));

test('a booking is spread over its nights; blocks, free stays and long lets are left out', () => {
  const nights = nightsOf([
    { checkin: '2026-03-02', checkout: '2026-03-05', price: 300 },
    { checkin: '2026-04-01', checkout: '2026-04-03', price: 0 },
    { checkin: '2026-05-01', checkout: '2026-08-31', price: 9000 },
    { checkin: '2026-06-05', checkout: '2026-06-05', price: 80 },
  ]);
  assert.deepEqual(nights, [{ date: '2026-03-02', rate: 100 }, { date: '2026-03-03', rate: 100 }, { date: '2026-03-04', rate: 100 }]);
});

test('the shape follows the season and the weekend of the history', () => {
  // A year at 100 on weekdays, 120 on Friday and Saturday, doubled in July and August.
  const history: HistoryNight[] = days('2025-01-01', 365).map((date) => {
    const summer = ['07', '08'].includes(date.slice(5, 7)) ? 2 : 1;
    return { date, rate: (weekend(date) ? 120 : 100) * summer };
  });
  const shape = shapeOf(history);
  assert.equal(shape.nights, 365);
  assert.equal(shape.months[0], 1);
  assert.equal(shape.months[6], 2);
  assert.equal(shape.months[7], 2);
  assert.ok(Math.abs(shape.weekend - 1.2) < 1e-9);
});

test('a month without enough nights borrows from its neighbours; too little history gives a flat shape', () => {
  const history: HistoryNight[] = [
    ...days('2025-05-01', 31).map((date) => ({ date, rate: 100 })),
    ...days('2025-07-01', 31).map((date) => ({ date, rate: 200 })),
    { date: '2025-06-10', rate: 999 },
  ];
  const shape = shapeOf(history);
  const [may, june, july] = [shape.months[4], shape.months[5], shape.months[6]];
  assert.ok(Math.abs(june - (may + july) / 2) < 1e-9);
  assert.deepEqual(shapeOf(history.slice(0, 5)), { months: Array(12).fill(1), weekend: 1, nights: 5 });
});

test('French public holidays, moving ones included', () => {
  const h = publicHolidays(2027);
  for (const d of ['2027-01-01', '2027-03-29', '2027-05-06', '2027-05-17', '2027-07-14', '2027-12-25']) assert.ok(h.has(d), d);
  assert.equal(h.size, 11);
});

test('weekends cost more and the week still averages to the usual price', () => {
  const priced = priceNights({ today: '2027-01-01', calendar: open('2027-03-01', 7), shape: { ...flatShape, weekend: 1.2 }, rails });
  const friday = priced.find((n) => n.date === '2027-03-05')!;
  const monday = priced.find((n) => n.date === '2027-03-01')!;
  assert.ok(friday.price > monday.price);
  assert.deepEqual(friday.reasons, ['weekend']);
  assert.ok(Math.abs(priced.reduce((s, n) => s + n.raw, 0) / 7 - 100) <= 1);
});

test('last-minute nights are cheaper, far-away nights a little dearer', () => {
  const priced = priceNights({ today: '2027-03-01', calendar: open('2027-03-01', 120), shape: flatShape, rails });
  const on = (date: string) => priced.find((n) => n.date === date)!;
  assert.equal(on('2027-03-02').price, 85);
  assert.equal(on('2027-03-06').price, 90);
  assert.equal(on('2027-03-12').price, 95);
  assert.equal(on('2027-04-10').price, 100);
  assert.equal(on('2027-06-10').price, 105);
  assert.deepEqual(on('2027-03-02').reasons, ['last_minute']);
  assert.deepEqual(on('2027-06-10').reasons, ['far_out']);
});

test('a holiday and the night before it cost more', () => {
  const priced = priceNights({ today: '2027-06-01', calendar: open('2027-07-12', 4), shape: flatShape, rails });
  assert.deepEqual(priced.map((n) => n.price), [100, 110, 110, 100]);
});

test('a short gap between two stays is cheaper, a free night in a busy fortnight is dearer', () => {
  const calendar = open('2027-04-05', 30);
  const taken = (from: number, to: number) => { for (let i = from; i <= to; i++) calendar[i].available = false; };
  taken(0, 9); taken(11, 20); taken(24, 28);
  const priced = priceNights({ today: '2027-03-01', calendar, shape: flatShape, rails });
  assert.deepEqual(priced[10].reasons, ['gap']);
  assert.equal(priced[10].price, 90);
  // Three free nights after a long run of stays: not a gap, but the fortnight around is mostly taken.
  assert.deepEqual(priced[21].reasons, ['busy']);
  assert.equal(priced[21].price, 108);
  // The free nights at the end of the calendar are not caught between two stays.
  assert.ok(!priced[29].reasons.includes('gap'));
});

test('the price stays between the lowest and the highest, and says so', () => {
  const shape = { ...flatShape, months: [0.4, ...Array(10).fill(1), 4] };
  const low = priceNights({ today: '2026-11-01', calendar: open('2027-01-12', 1), shape, rails })[0];
  const high = priceNights({ today: '2026-11-01', calendar: open('2026-12-08', 1), shape, rails })[0];
  assert.deepEqual([low.price, low.raw, low.reasons], [50, 40, ['floor']]);
  assert.deepEqual([high.price, high.raw, high.reasons], [300, 400, ['ceiling']]);
});

test('starting guard rails come from the prices shown today', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.deepEqual(railsFromPrices([80, 100, 120, 0]), { base: 100, min: 70, max: 160 });
  assert.equal(railsFromPrices([0, 0]), null);
});
