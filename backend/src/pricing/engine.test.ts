import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillingFactor, learn, median, priceNights, publicHolidays, railsFromPrices, trimmedMean, usesOf, type CalendarNight, type Model, type Stay } from './engine.js';

// Every figure here is invented.
const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const plus = (d: string, n: number) => iso(Date.parse(d) + n * DAY);
const days = (from: string, count: number) => Array.from({ length: count }, (_, i) => plus(from, i));
const weekend = (d: string) => [5, 6].includes(new Date(d).getUTCDay());
const near = (a: number, b: number, by = 1e-9) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
/** One-night stays, booked `lead` days before (null = unknown). */
const nightly = (from: string, count: number, price: (date: string) => number | null, lead: number | null = 30): Stay[] =>
  days(from, count).flatMap((date) => {
    const p = price(date);
    return p === null ? [] : [{ checkin: date, checkout: plus(date, 1), price: p, bookedOn: lead === null ? null : plus(date, -lead) }];
  });
const rails = { base: 100, min: 50, max: 300 };
const open = (from: string, count: number): CalendarNight[] => days(from, count).map((date) => ({ date, available: true }));
const flat = (over: Partial<Model> = {}): Model => ({
  base: Array(12).fill(100), weekend: 1, filling: Array(12).fill(null), distance: { late: 0.15, early: 0.05 }, nights: 400, uses: new Map(), ...over,
});
const only = (index: number, value: number, rest: number | null) => Array.from({ length: 12 }, (_, m) => (m === index ? value : rest)) as any[];

test('a paid stay is spread over its nights; blocks and long lets hold their nights without a price', () => {
  const uses = usesOf([
    { checkin: '2026-03-02', checkout: '2026-03-05', price: 300, bookedOn: '2026-01-01' },
    { checkin: '2026-03-04', checkout: '2026-03-06', price: 0 },
    { checkin: '2026-04-01', checkout: '2026-04-02', price: null },
    { checkin: '2026-05-01', checkout: '2026-08-31', price: 9000 },
    { checkin: '2026-06-05', checkout: '2026-06-05', price: 80 },
  ]);
  assert.deepEqual(uses.get('2026-03-04'), { kind: 'sold', rate: 100, bookedOn: '2026-01-01' });
  assert.deepEqual([uses.get('2026-03-05'), uses.get('2026-04-01'), uses.get('2026-06-05')], [{ kind: 'held' }, { kind: 'held' }, { kind: 'held' }]);
  assert.equal(uses.size, 3 + 1 + 1 + 122);
});

test('averages that ignore odd amounts', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(trimmedMean([100, 100, 100, 100, 9000]), 100);
  assert.equal(trimmedMean([]), 0);
});

test('base: what each month sold for, and the weekend lift inside the month', () => {
  const model = learn({ today: '2026-01-01', stays: nightly('2025-01-01', 365, (d) => (['07', '08'].includes(d.slice(5, 7)) ? 200 : 100) * (weekend(d) ? 1.2 : 1)) });
  assert.equal(model.nights, 365);
  near(model.weekend, 1.2, 0.03);
  assert.ok(model.base![6] / model.base![1] > 1.9 && model.base![6] / model.base![1] < 2.1);
});

test('base: a free stay, a long let, one absurd amount and prices older than two years change nothing', () => {
  const usual = nightly('2025-01-01', 365, () => 100);
  const clean = learn({ today: '2026-01-01', stays: usual });
  const bent = learn({ today: '2026-01-01', stays: [
    ...nightly('2023-01-01', 300, () => 900), ...usual.filter((s) => !['2025-03-10', '2025-05'].some((p) => s.checkin.startsWith(p))),
    { checkin: '2025-03-10', checkout: '2025-03-11', price: 5000, bookedOn: '2025-02-01' },
    { checkin: '2025-05-01', checkout: '2025-06-01', price: 31, bookedOn: '2025-02-01' },
  ] });
  for (let m = 0; m < 12; m++) near(bent.base![m], clean.base![m], 0.5);
});

test('base: a month with few nights takes its neighbours; with no history the usual price is used', () => {
  const stays = [...nightly('2025-05-01', 31, () => 100), ...nightly('2025-07-01', 31, () => 200), ...nightly('2025-06-10', 1, () => 999)];
  const { base } = learn({ today: '2025-12-01', stays });
  near(base![5], (base![4] + base![6]) / 2);
  const empty = learn({ today: '2025-12-01', stays: stays.slice(0, 5) });
  assert.equal(empty.base, null);
  assert.equal(priceNights({ today: '2025-12-01', calendar: open('2026-02-10', 1), model: empty, rails: { ...rails, base: 140 } })[0].price, 140);
});

test('distance: learnt from the home itself, bounded, and taken out of the base', () => {
  // Even days sold two days ahead, the others a month ahead.
  const home = (late: number) => learn({ today: '2026-01-01', stays: nightly('2025-01-01', 365, () => 100, 30)
    .map((s, i) => (i % 3 === 0 ? { ...s, price: late, bookedOn: plus(s.checkin, -2) } : s)) });
  assert.equal(home(100).distance.late, 0.05);
  assert.equal(home(50).distance.late, 0.2);
  // Without booking days: the usual cut, and the base left as paid.
  const unknown = learn({ today: '2026-01-01', stays: nightly('2025-01-01', 365, () => 100, null) });
  assert.deepEqual(unknown.distance, { late: 0.15, early: 0.05 });
  near(unknown.base![1], 100);
  // All of it sold far ahead: the base is the price before the far-ahead lift, so the lift is not counted twice.
  const far = learn({ today: '2026-01-01', stays: nightly('2025-01-01', 365, (d) => (Number(d.slice(8)) % 2 ? 105 : 100), 30)
    .map((s) => (s.price === 105 ? { ...s, bookedOn: plus(s.checkin, -120) } : s)) });
  assert.ok(far.distance.early > 0 && far.distance.early <= 0.05);
  assert.ok(far.base![1] < trimmedMean(Array.from({ length: 28 }, (_, i) => (i % 2 ? 100 : 105))));
});

test('filling: dearer after a full month, cheaper after an empty one, bounded, unchanged on target', () => {
  assert.deepEqual([null, 0.8, 0.85].map(fillingFactor), [1, 1, 1]);
  near(fillingFactor(1), 1.1);
  near(fillingFactor(0.925), 1.05);
  near(fillingFactor(0.5), 0.9);
  near(fillingFactor(0), 0.9);
  const model = flat({ filling: only(2, 1, 0.5) });
  const at = (date: string) => priceNights({ today: '2027-01-01', calendar: open(date, 1), model, rails })[0];
  assert.deepEqual([at('2027-03-16').price, at('2027-03-16').reasons], [110, ['full_month']]);
  assert.deepEqual([at('2027-02-16').price, at('2027-02-16').reasons], [90, ['quiet_month']]);
});

test('filling: blocks, long lets and the time before the first stay do not count as empty nights', () => {
  const stays: Stay[] = [
    ...nightly('2025-06-01', 15, () => 100), { checkin: '2025-06-16', checkout: '2025-07-01', price: 0 },
    { checkin: '2025-07-01', checkout: '2025-09-01', price: 4000 },
    ...nightly('2025-09-01', 12, () => 100),
  ];
  const { filling } = learn({ today: '2025-12-01', stays });
  assert.deepEqual([filling[4], filling[5], filling[6], filling[8], filling[9]], [null, 1, null, 12 / 30, 0]);
});

const paced = (soldNow: number, soldBefore: number, over: { lead?: number | null; extra?: Stay[]; first?: string } = {}) => {
  const today = '2027-01-04';
  // June: last year `soldBefore` nights in ten were booked before this day of the year, the others later.
  const before = nightly(over.first ?? '2026-03-01', over.first ? 60 : 200, () => 100, 5)
    .map((s, i) => (over.lead === null ? { ...s, bookedOn: null } : i % 10 < soldBefore ? { ...s, bookedOn: '2026-01-02' } : s));
  const now = nightly('2027-05-20', 50, () => 100, 5).filter((_, i) => i % 10 < soldNow).map((s) => ({ ...s, bookedOn: today }));
  const uses = usesOf([...before, ...now, ...(over.extra ?? [])]);
  const calendar = open('2027-06-15', 1);
  return priceNights({ today, calendar, model: flat({ uses, distance: { late: 0.15, early: 0 } }), rails })[0];
};

test('pace: more nights sold than on the same day last year is dearer, fewer is cheaper, both bounded', () => {
  assert.deepEqual([paced(3, 3).price, paced(3, 3).reasons], [100, []]);
  assert.deepEqual([paced(9, 1).price, paced(9, 1).reasons], [108, ['ahead']]);
  assert.deepEqual([paced(1, 9).price, paced(1, 9).reasons], [92, ['behind']]);
  const slightly = paced(4, 3).price;
  assert.ok(slightly > 100 && slightly < 108);
});

test('pace: says nothing without booking days, without last year, or when the period is a long let', () => {
  assert.equal(paced(9, 1, { lead: null }).price, 100);
  assert.equal(paced(9, 1, { first: '2026-06-10' }).price, 100);
  assert.equal(paced(0, 9, { extra: [{ checkin: '2027-05-25', checkout: '2027-07-10', price: 0 }] }).price, 100);
});

test('pace: a slow pace does not cut the last two weeks a second time', () => {
  const uses = usesOf(nightly('2026-01-01', 200, () => 100, 5).map((s) => ({ ...s, bookedOn: '2025-12-01' })));
  const priced = priceNights({ today: '2027-02-01', calendar: open('2027-02-01', 30), model: flat({ uses }), rails });
  assert.deepEqual([priced[10].price, priced[10].reasons], [95, ['last_minute']]);
  assert.deepEqual([priced[20].price, priced[20].reasons], [92, ['behind']]);
});

test('French public holidays, moving ones included', () => {
  const h = publicHolidays(2027);
  for (const d of ['2027-01-01', '2027-03-29', '2027-05-06', '2027-05-17', '2027-07-14', '2027-12-25']) assert.ok(h.has(d), d);
  assert.equal(h.size, 11);
});

test('weekends cost more and the week still averages to the month price', () => {
  const priced = priceNights({ today: '2027-01-01', calendar: open('2027-03-08', 7), model: flat({ weekend: 1.2 }), rails });
  assert.ok(priced[4].price > priced[0].price);
  assert.deepEqual(priced[4].reasons, ['weekend']);
  near(priced.reduce((s, n) => s + n.raw, 0) / 7, 100, 1);
});

test('last-minute nights are cheaper, far-away nights a little dearer', () => {
  const priced = priceNights({ today: '2027-03-01', calendar: open('2027-03-01', 120), model: flat(), rails });
  const on = (date: string) => priced.find((n) => n.date === date)!;
  assert.deepEqual(['2027-03-02', '2027-03-06', '2027-03-12', '2027-04-10', '2027-06-10'].map((d) => on(d).price), [85, 90, 95, 100, 105]);
  assert.deepEqual([on('2027-03-02').reasons, on('2027-06-10').reasons], [['last_minute'], ['far_out']]);
});

test('a holiday and the night before it cost more, and a holiday price does not raise the month', () => {
  const priced = priceNights({ today: '2027-06-01', calendar: open('2027-07-12', 4), model: flat(), rails });
  assert.deepEqual(priced.map((n) => n.price), [100, 110, 110, 100]);
  const holidays = new Set([...publicHolidays(2025)].flatMap((d) => [d, plus(d, -1)]));
  const { base } = learn({ today: '2026-01-01', stays: nightly('2025-01-01', 364, (d) => (holidays.has(d) ? 110 : 100)) });
  near(base![4], 100);
});

test('a short gap between two stays is cheaper, a free night in a sold fortnight is dearer', () => {
  const calendar = open('2027-04-08', 30);
  const taken = (from: number, to: number) => { for (let i = from; i <= to; i++) calendar[i].available = false; };
  taken(0, 9); taken(11, 20); taken(24, 28);
  const priced = priceNights({ today: '2027-03-01', calendar, model: flat(), rails });
  assert.deepEqual([priced[10].price, priced[10].reasons], [90, ['gap']]);
  // Three free nights after a long run of stays: not a gap, but the fortnight around is mostly sold.
  assert.deepEqual([priced[21].price, priced[21].reasons], [108, ['busy']]);
  // The free nights at the end of the calendar are not caught between two stays.
  assert.ok(!priced[29].reasons.includes('gap'));
  // The same nights held by the owner are not demand.
  const uses = usesOf([{ checkin: '2027-04-01', checkout: '2027-05-07', price: 0 }]);
  assert.deepEqual(priceNights({ today: '2027-03-01', calendar, model: flat({ uses }), rails })[21].reasons, []);
});

test('a busy fortnight and a fast pace are counted once', () => {
  const now = nightly('2027-04-01', 40, () => 100).filter((s) => !['2027-04-19', '2027-04-20', '2027-04-21'].includes(s.checkin)).map((s) => ({ ...s, bookedOn: '2027-02-28' }));
  const uses = usesOf([...nightly('2026-03-01', 100, () => 100, 5), ...now]);
  const calendar = open('2027-04-01', 40).map((n) => ({ ...n, available: !uses.has(n.date) }));
  const night = priceNights({ today: '2027-03-01', calendar, model: flat({ uses }), rails }).find((n) => n.date === '2027-04-20')!;
  assert.deepEqual([night.price, night.reasons], [108, ['busy']]);
});

test('month prices glide into each other instead of jumping', () => {
  const priced = priceNights({ today: '2027-05-20', calendar: open('2027-06-10', 45), model: flat({ base: only(6, 200, 100) }), rails }).filter((n) => !n.reasons.length);
  assert.deepEqual([priced[0].price, priced.at(-1)!.price], [100, 200]);
  for (let i = 1; i < priced.length; i++) assert.ok(priced[i].price - priced[i - 1].price <= 10 && priced[i].price >= priced[i - 1].price);
});

test('all the steps together stay within 30 % of the base, and the same input gives the same prices', () => {
  const uses = usesOf(nightly('2026-01-01', 300, () => 100, 5));
  const calendar = open('2027-02-01', 300).map((n, i) => ({ ...n, available: i % 7 === 0 }));
  for (const share of [0, 1]) {
    const input = { today: '2027-02-01', calendar, model: flat({ uses, filling: Array(12).fill(share), distance: { late: 0.2, early: 0.05 } }), rails };
    const priced = priceNights(input);
    assert.ok(priced.every((n) => n.raw >= 70 && n.raw <= 130));
    assert.deepEqual(priceNights(input), priced);
  }
  // 0.9 (quiet month) × 0.8 (tomorrow) × 0.9 (short gap) would be 65.
  const low = priceNights({ today: '2027-03-15', calendar: open('2027-03-15', 3).map((n, i) => ({ ...n, available: i === 1 })),
    model: flat({ filling: Array(12).fill(0), distance: { late: 0.2, early: 0 } }), rails })[1];
  assert.deepEqual([low.raw, low.reasons], [70, ['quiet_month', 'last_minute', 'gap']]);
});

test('the price stays between the lowest and the highest, and says so', () => {
  const at = (month: number, value: number, date: string) =>
    priceNights({ today: date, calendar: open(plus(date, 40), 1), model: flat({ base: only(month, value, value) }), rails })[0];
  const low = at(0, 40, '2026-12-05'), high = at(0, 400, '2026-12-05');
  assert.deepEqual([low.price, low.raw, low.reasons], [50, 40, ['floor']]);
  assert.deepEqual([high.price, high.raw, high.reasons], [300, 400, ['ceiling']]);
});

test('starting guard rails come from the prices shown today', () => {
  assert.deepEqual(railsFromPrices([80, 100, 120, 0]), { base: 100, min: 70, max: 160 });
  assert.equal(railsFromPrices([0, 0]), null);
});
