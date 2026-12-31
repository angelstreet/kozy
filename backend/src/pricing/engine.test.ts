import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillingFactor, lastYearRate, learn, median, paceFactor, priceNights, publicHolidays, railsFromLastYear, railsFromPrices, trimmedMean, usesOf, type CalendarNight, type CancelledStay, type Model, type Stay } from './engine.js';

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
  base: Array(12).fill(100), weekend: 1, rates: new Map(), yearEnd: new Map(), paidWeekend: 1, filling: Array(12).fill(null), distance: { late: 0.15, early: 0.05 }, nights: 400, uses: new Map(), lost: new Map(), ...over,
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
  assert.deepEqual(uses.get('2026-03-04'), { kind: 'sold', rate: 100, bookedOn: '2026-01-01', stay: '2026-03-02', nights: 3 });
  assert.deepEqual([uses.get('2026-03-05'), uses.get('2026-04-01'), uses.get('2026-06-05')], [{ kind: 'held' }, { kind: 'held' }, { kind: 'held' }]);
  assert.equal(uses.size, 3 + 1 + 1 + 122);
});

test('the cleaning fee comes off each stay before it is spread; a stay that leaves nothing after it has no price', () => {
  const stay = (checkin: string, nights: number, price: number): Stay => ({ checkin, checkout: plus(checkin, nights), price });
  const uses = usesOf([stay('2026-03-02', 4, 460), stay('2026-04-02', 1, 60), stay('2026-04-10', 1, 45), stay('2026-04-20', 1, 61)], 60);
  assert.deepEqual(['2026-03-02', '2026-03-05', '2026-04-20'].map((d) => uses.get(d)), [[100, '2026-03-02'], [100, '2026-03-02'], [1, '2026-04-20']].map(([rate, stay]) => ({ kind: 'sold', rate, bookedOn: null, stay, nights: rate === 1 ? 1 : 4 })));
  assert.deepEqual(['2026-04-02', '2026-04-10'].map((d) => uses.get(d)), [{ kind: 'held' }, { kind: 'held' }]);
  // Three-night stays at 100 a night plus 60 of cleaning: the month is worth 100, not 120.
  const stays = Array.from({ length: 60 }, (_, i) => stay(plus('2025-03-01', i * 3), 3, 360));
  near(learn({ today: '2026-01-01', stays, cleaningFee: 60 }).base![3], 100, 1);
  near(learn({ today: '2026-01-01', stays }).base![3], 120, 1);
});

test('a stay of 30 nights is a stay, one of 31 a let; the same for the ones called off', () => {
  const kind = (nights: number) => usesOf([{ checkin: '2026-03-01', checkout: plus('2026-03-01', nights), price: 3000 }]).get('2026-03-01')!.kind;
  assert.deepEqual([kind(30), kind(31)], ['sold', 'held']);
  const lost = (nights: number, bookedOn: string) => learn({ today: '2026-01-01', stays: [],
    cancelled: [{ checkin: '2025-03-01', checkout: plus('2025-03-01', nights), bookedOn, cancelledOn: null }] }).lost.size;
  assert.deepEqual([lost(30, '2025-01-01'), lost(31, '2025-01-01')], [30, 0]);
  // Booked on the day of arrival counts, a day later it was only typed in.
  assert.deepEqual([lost(2, '2025-03-01'), lost(2, '2025-03-02')], [2, 0]);
});

test('two paid stays on one night: the last one booked counts, whatever the order of the lines', () => {
  const old: Stay = { checkin: '2026-03-02', checkout: '2026-03-06', price: 400, bookedOn: '2026-01-01' };
  const fresh: Stay = { checkin: '2026-03-04', checkout: '2026-03-08', price: 800, bookedOn: '2026-02-01' };
  const undated: Stay = { checkin: '2026-03-05', checkout: '2026-03-07', price: 20 };
  const block: Stay = { checkin: '2026-03-01', checkout: '2026-03-09', price: 0 };
  const lines = [old, fresh, undated, block];
  const rates = (stays: Stay[]) => days('2026-03-01', 8).map((d) => { const u = usesOf(stays).get(d)!; return u.kind === 'sold' ? u.rate : u.kind; });
  for (const order of [[0, 1, 2, 3], [3, 2, 1, 0], [1, 0, 3, 2], [2, 3, 0, 1]]) {
    assert.deepEqual(rates(order.map((i) => lines[i])), ['held', 100, 100, 200, 200, 200, 200, 'held']);
  }
});

test('a booking day after the arrival is the day it was typed in: unknown, not last-minute', () => {
  const late = nightly('2025-01-01', 364, () => 100, -3);
  assert.equal(usesOf(late).get('2025-02-01')!.kind === 'sold' && (usesOf(late).get('2025-02-01') as any).bookedOn, null);
  const model = learn({ today: '2026-01-01', stays: late });
  assert.deepEqual(model.distance, { late: 0.15, early: 0.05 });
  near(model.base![1], 100);
  // Booked on the day of arrival is a real last-minute booking.
  assert.equal((usesOf(nightly('2025-01-01', 1, () => 100, 0)).get('2025-01-01') as any).bookedOn, '2025-01-01');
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
  near(model.base![1], 100, 1);
  near(model.base![6], 200, 2);
  assert.ok(model.base![6] / model.base![1] > 1.9 && model.base![6] / model.base![1] < 2.1);
});

test('base: selling mostly weekends, or only weekends, does not make the month dear', () => {
  // True prices all along: 100 on weekdays, 130 on weekends.
  const price = (d: string) => (weekend(d) ? 130 : 100);
  const asked = (keep: (d: string, i: number) => boolean) => {
    const stays = nightly('2025-01-01', 364, price, null).filter((s, i) => keep(s.checkin, i));
    // Nights with no other effect: no holiday near, neither close nor far.
    const priced = priceNights({ today: '2026-02-01', calendar: open('2026-03-09', 7), model: { ...learn({ today: '2026-01-01', stays }), filling: Array(12).fill(null) }, rails });
    return [priced[0].raw, priced[4].raw];
  };
  assert.deepEqual(asked(() => true), [100, 130]);
  let weekday = 0;
  assert.deepEqual(asked((d) => weekend(d) || weekday++ % 4 === 0), [100, 130]);
  assert.deepEqual(asked((d) => !weekend(d)), [100, 110]);
  // Weekends only: they keep the price they sold for, weekdays get the usual difference (10 %).
  assert.deepEqual(asked(weekend), [118, 130]);
});

test('base: a weekend lift above the 30 % limit does not leak into the weekday price', () => {
  // True prices all along: 100 on weekdays, 160 on weekends. From the month's price (no last year), weekends are priced
  // at the limit, weekdays at 100.
  const asked = (keep: (d: string, i: number) => boolean) => {
    const stays = nightly('2025-01-01', 364, (d) => (weekend(d) ? 160 : 100), null).filter((s, i) => keep(s.checkin, i));
    const model = learn({ today: '2026-01-01', stays });
    const priced = priceNights({ today: '2026-02-01', calendar: open('2026-03-09', 7), model: { ...model, rates: new Map(), filling: Array(12).fill(null) }, rails });
    return [model.weekend, priced[0].raw, priced[4].raw];
  };
  let weekday = 0;
  assert.deepEqual(asked(() => true), [1.3, 100, 130]);
  assert.deepEqual(asked((d) => weekend(d) || weekday++ % 4 === 0), [1.3, 100, 130]);
  // March sold weekends only, the other months both.
  assert.deepEqual(asked((d) => weekend(d) || d.slice(5, 7) !== '03'), [1.3, 100, 130]);
});

test('base: the weekend lift needs four weekend and four weekday nights in a month', () => {
  // March 2025: Fridays and Saturdays on 7, 8, 14, 15; weekdays from the 17th.
  const lift = (we: number, wd: number) => learn({ today: '2026-01-01', stays: [
    ...['2025-03-07', '2025-03-08', '2025-03-14', '2025-03-15'].slice(0, we).flatMap((d) => nightly(d, 1, () => 120, null)),
    ...nightly('2025-03-17', wd, () => 100, null)] }).weekend;
  near(lift(4, 4), 1.2);
  assert.deepEqual([lift(3, 4), lift(4, 3)], [1.1, 1.1]);
});

test('base: the weekend lift stays between 0 and 30 %, a month between half and 2.5 times the usual', () => {
  const lift = (we: number) => learn({ today: '2026-01-01', stays: nightly('2025-01-01', 364, (d) => (weekend(d) ? we : 100), null) }).weekend;
  assert.deepEqual([lift(200), lift(60)], [1.3, 1]);
  near(lift(125), 1.25, 0.01);
  const july = (p: number) => learn({ today: '2026-01-01', stays: nightly('2025-01-01', 364, (d) => (d.slice(5, 7) === '07' ? p : 100), null) }).base![6];
  near(july(1000), 250);
  near(july(10), 50);
  near(july(240), 240);
  near(july(55), 55);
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
  assert.equal(priceNights({ today: '2025-12-01', calendar: open('2026-02-10', 1), model: empty, rails: { ...rails, base: 144 } })[0].price, 140);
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
  const dear = learn({ today: '2026-01-01', stays: nightly('2025-01-01', 365, () => 100, 30)
    .map((s, i) => (i % 5 === 0 ? { ...s, price: 140, bookedOn: plus(s.checkin, -120) } : s)) });
  assert.equal(dear.distance.early, 0.05);
  assert.ok(far.distance.early > 0 && far.distance.early <= 0.05);
  assert.ok(far.base![1] < trimmedMean(Array.from({ length: 28 }, (_, i) => (i % 2 ? 100 : 105))));
});

test('distance: what counts as the last days and as far ahead, and how many nights it takes', () => {
  // March to May sold a month ahead at 100, but for the first `count` nights of April.
  const home = (count: number, price: number, lead: number) => learn({ today: '2026-01-01', stays: nightly('2025-03-01', 92, () => 100, 30)
    .map((s, i) => (i >= 31 && i < 31 + count ? { ...s, price, bookedOn: plus(s.checkin, -lead) } : s)) }).distance;
  // Seven days ahead is the last days, eight is not (the usual cut stays).
  assert.deepEqual([home(10, 50, 7).late, home(10, 50, 8).late], [0.2, 0.15]);
  assert.deepEqual([home(10, 50, 3).late, home(9, 50, 3).late], [0.2, 0.15]);
  // Ninety-one days ahead is far, ninety is not. Cheaper far ahead: no lift, and never a cut.
  assert.deepEqual([home(10, 50, 91).early, home(10, 50, 90).early], [0, 0.05]);
  assert.deepEqual([home(10, 50, 120).early, home(9, 50, 120).early], [0, 0.05]);
  // A month of nine nights has no usual price to compare with, one of ten has.
  const short = (nights: number) => learn({ today: '2026-01-01', stays: [3, 6, 9].flatMap((m) => nightly(`2025-0${m}-01`, nights, () => 100, 3)) }).distance.late;
  assert.deepEqual([short(10), short(9)], [0.05, 0.15]);
});

test('ten nights make a month: for its price and for its filling', () => {
  const june = (nights: number) => learn({ today: '2025-12-01', stays: [
    ...nightly('2025-05-01', 31, () => 100, null), ...nightly('2025-06-10', nights, () => 130, null), ...nightly('2025-07-01', 31, () => 200, null)] }).base![5];
  near(june(10), 130);
  near(june(9), 150, 1);
  const filling = (first: string) => learn({ today: '2025-12-01', stays: nightly(first, 1, () => 100) }).filling[5];
  assert.deepEqual([filling('2025-06-21'), filling('2025-06-22')], [1 / 10, null]);
});

test('filling: the last 365 nights, no more', () => {
  const { filling } = learn({ today: '2026-01-01', stays: nightly('2024-12-31', 2, () => 100) });
  assert.deepEqual([filling[0], filling[11]], [1 / 31, 0]);
});

test('filling: dearer after a full month, cheaper after an empty one, bounded, unchanged on target', () => {
  assert.deepEqual([null, 0.8, 0.85].map(fillingFactor), [1, 1, 1]);
  near(fillingFactor(1), 1.1);
  near(fillingFactor(0.925), 1.05);
  near(fillingFactor(0.79), 1 - 0.1 / 30);
  near(fillingFactor(0.86), 1 + 0.1 / 15);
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

test('the home is on the market from its first paid night, not from an owner block before it', () => {
  const block: Stay = { checkin: '2026-03-01', checkout: '2026-03-02', price: 0 };
  const guests = nightly('2026-06-10', 200, () => 100, 5);
  const today = '2027-01-04';
  const { filling } = learn({ today, stays: [block, ...guests] });
  assert.deepEqual(filling, learn({ today, stays: guests }).filling);
  assert.deepEqual([filling[2], filling[3], filling[4], filling[6]], [null, null, null, 1]);
  // Never a paid night: nothing was for sale yet, whatever is blocked.
  assert.deepEqual(learn({ today, stays: [block] }).filling, Array(12).fill(null));

  // The pace around 15 June: a year before, the home had only just opened. Nothing to compare with, block or not.
  const now = days('2027-05-20', 50).filter((_, i) => i % 3).map((d) => ({ checkin: d, checkout: plus(d, 1), price: 100, bookedOn: today }));
  const calendar = open('2027-05-20', 50).map((n) => ({ ...n, available: !now.some((s) => s.checkin === n.date) }));
  const at = (stays: Stay[]) => priceNights({ today, calendar, model: flat({ uses: usesOf(stays) }), rails }).find((n) => n.date === '2027-06-15')!;
  assert.ok(!at([block, ...guests, ...now]).reasons.includes('ahead'));
  // With guests since March there is.
  assert.ok(at([...nightly('2026-03-01', 300, () => 100, 5), ...now]).reasons.includes('ahead'));
});

const paced = (soldNow: number, soldBefore: number, over: { lead?: number | null; block?: Stay; first?: string } = {}) => {
  const today = '2027-01-04';
  // June: last year `soldBefore` nights in ten were booked before this day of the year, the others later.
  const before = nightly(over.first ?? '2026-03-01', over.first ? 60 : 200, () => 100, 5)
    .map((s, i) => (over.lead === null ? { ...s, bookedOn: null } : i % 10 < soldBefore ? { ...s, bookedOn: '2026-01-02' } : s));
  const now = nightly('2027-05-20', 50, () => 100, 5).filter((_, i) => i % 10 < soldNow).map((s) => ({ ...s, bookedOn: today }));
  const uses = usesOf([...before, ...now, ...(over.block ? [over.block] : [])]);
  const calendar = open('2027-05-20', 50).map((n) => ({ ...n, available: !uses.has(n.date) }));
  // Only the pace is looked at here, not the gaps nor the busy fortnights the same nights make.
  const reasons = ['ahead', 'behind'];
  const factor = paceFactor('2027-06-15', today, { uses, lost: new Map() }, [...uses.keys()].sort()[0], new Map(calendar.map((n) => [n.date, n.available])));
  return { price: Math.round(100 * factor), reasons: factor > 1 ? [reasons[0]] : factor < 1 ? [reasons[1]] : [] };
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
  assert.equal(paced(0, 9, { block: { checkin: '2027-05-25', checkout: '2027-07-10', price: 0 } }).price, 100);
});

/** The 31 nights around a date: `now` of them sold this year; last year `before` on the books that day, the rest sold later. */
const window31 = (now: number, before: number, over: { bookedOn?: string; unknown?: number; calendar?: (all: CalendarNight[]) => CalendarNight[]; cancelled?: CancelledStay[]; empty?: number; block?: Stay } = {}) => {
  const today = '2027-01-04', date = '2027-06-15';
  const thisYear = days(plus(date, -15), 31), lastYear = thisYear.map((d) => plus(d, -364));
  const stay = (d: string, bookedOn: string | null): Stay => ({ checkin: d, checkout: plus(d, 1), price: 100, bookedOn });
  const { uses, lost } = learn({ today, cancelled: over.cancelled, stays: [stay('2026-01-10', null), ...(over.block ? [over.block] : []), ...thisYear.slice(0, now).map((d) => stay(d, today)),
    ...lastYear.slice(0, 31 - (over.empty ?? 0)).map((d, i) => stay(d, i < before ? over.bookedOn ?? '2026-01-02' : i >= 31 - (over.unknown ?? 0) ? null : '2026-03-01'))] });
  const calendar = (over.calendar ?? ((all) => all))(thisYear.map((d) => ({ date: d, available: !uses.has(d) })));
  return paceFactor(date, today, { uses, lost }, '2026-01-10', new Map(calendar.map((n) => [n.date, n.available])));
};

test('pace: under five points of difference it is chance, beyond it half of the rest is passed on', () => {
  assert.equal(window31(11, 10), 1);
  assert.equal(window31(10, 11), 1);
  near(window31(12, 10), 1 + (2 / 31 - 0.05) / 2);
  near(window31(10, 12), 1 - (2 / 31 - 0.05) / 2);
});

test('pace: last year is read on the same weekday, 364 days before, that day included', () => {
  assert.equal(window31(10, 10, { bookedOn: '2026-01-05' }), 1); // 2027-01-04 minus 364 days
  near(window31(10, 10, { bookedOn: '2026-01-06' }), 1.08);
});

test('pace: up to one unknown booking day in ten is accepted', () => {
  near(window31(20, 0, { unknown: 3 }), 1.08);
  assert.equal(window31(20, 0, { unknown: 4 }), 1);
  assert.equal(window31(20, 0, { empty: 2, unknown: 5 }), 1); // 3 of the 29 sold: just over a tenth
});

test('pace: a night Smoobu shows free is not sold, whatever the booking table says', () => {
  near(window31(20, 0), 1.08);
  assert.equal(window31(20, 0, { calendar: (all) => all.map((n) => ({ ...n, available: true })) }), 1);
  // Closed with no paid stay behind it: neither sold nor for sale.
  assert.equal(window31(7, 10, { calendar: (all) => all.map((n, i) => ({ ...n, available: i >= 17 })) }), 1);
  assert.equal(window31(7, 10, { calendar: (all) => all.filter((_, i) => i < 7 || i >= 17) }), 1);
  assert.ok(window31(7, 10) < 1);
});

test('pace: nights past the ones read are left out on both sides, not counted as unsold', () => {
  // Same sales as last year in the 16 nights read; the 15 after them were all on the books last year.
  assert.equal(window31(16, 31, { calendar: (all) => all.slice(0, 16) }), 1);
  assert.equal(window31(16, 16, { calendar: (all) => all.slice(0, 16) }), 1);
  assert.ok(window31(16, 10, { calendar: (all) => all.slice(0, 9) }) === 1); // too few nights left
  assert.ok(window31(16, 31) < 1);
});

test('pace: stays called off later were still on the books that day last year', () => {
  // Ten nights are sold on both sides; last year ten more were on the books that day, and never sold in the end.
  const cancelled = (cancelledOn: string | null, bookedOn: string | null = '2026-01-02'): CancelledStay[] =>
    [{ checkin: plus('2027-06-15', -15 + 21 - 364), checkout: plus('2027-06-15', -15 + 31 - 364), bookedOn, cancelledOn }];
  const at = (c: CancelledStay[]) => window31(10, 10, { empty: 10, cancelled: c });
  assert.equal(at([]), 1);
  near(at(cancelled('2026-02-10')), 0.92);
  near(at(cancelled(null)), 0.92);
  assert.equal(at(cancelled('2026-01-05')), 1); // already called off that day
  assert.equal(at(cancelled('2026-02-10', '2026-01-20')), 1); // made after that day
  assert.equal(at(cancelled('2026-02-10', null)), 1);
  near(at(cancelled('2026-02-10', '2026-01-05')), 0.92); // made that very day
  assert.equal(at(cancelled('2026-02-10', '2026-01-06')), 1);
});

test('pace: ten nights at least on each side, this year and last', () => {
  // This year: the nights after the first `sold` are closed without a stay, so not for sale.
  const thisYear = (sold: number) => window31(sold, 0, { calendar: (all) => all.map((n) => ({ ...n, available: false })) });
  assert.deepEqual([thisYear(10), thisYear(9)], [1.08, 1]);
  // Last year: the last nights were held by the owner.
  const lastYear = (held: number) => window31(20, 0, { empty: held, block: { checkin: plus('2027-06-15', 16 - held - 364), checkout: plus('2027-06-15', 16 - 364), price: 0 } });
  assert.deepEqual([lastYear(21), lastYear(22)], [1.08, 1]);
});

test('pace: a slow pace does not cut the last two weeks a second time', () => {
  const uses = usesOf(nightly('2026-01-01', 200, () => 100, 5).map((s) => ({ ...s, bookedOn: '2025-12-01' })));
  const priced = priceNights({ today: '2027-02-01', calendar: open('2027-02-01', 30), model: flat({ uses }), rails });
  assert.deepEqual([priced[10].price, priced[10].reasons], [95, ['last_minute']]);
  assert.deepEqual([priced[20].price, priced[20].reasons], [92, ['behind']]);
  assert.deepEqual([priced[14].price, priced[14].reasons], [95, ['last_minute']]);
  assert.deepEqual([priced[15].price, priced[15].reasons], [92, ['behind']]);
});

test('French public holidays, moving ones included', () => {
  const h = publicHolidays(2027);
  for (const d of ['2027-01-01', '2027-03-29', '2027-05-06', '2027-05-17', '2027-07-14', '2027-12-25']) assert.ok(h.has(d), d);
  assert.equal(h.size, 11);
});

test('weekends cost more; with no history the week averages to the usual price', () => {
  const week = (over: Partial<Model>) => priceNights({ today: '2027-01-01', calendar: open('2027-03-08', 7), model: flat({ weekend: 1.2, ...over }), rails });
  assert.deepEqual(week({}).map((n) => n.price), [100, 100, 100, 100, 120, 120, 100]);
  const priced = week({ base: null });
  assert.ok(priced[4].price > priced[0].price);
  assert.deepEqual(priced[4].reasons, ['weekend']);
  near(priced.reduce((s, n) => s + n.raw, 0) / 7, 100, 1);
});

test('last-minute nights are cheaper, far-away nights a little dearer', () => {
  const priced = priceNights({ today: '2027-03-01', calendar: open('2027-03-01', 120), model: flat(), rails });
  const on = (date: string) => priced.find((n) => n.date === date)!;
  assert.deepEqual(['2027-03-02', '2027-03-06', '2027-03-12', '2027-04-10', '2027-06-10'].map((d) => on(d).price), [85, 90, 95, 100, 105]);
  // Each step on both sides: 2 and 3 days ahead, 7 and 8, 14 and 15, 90 and 91.
  assert.deepEqual([2, 3, 7, 8, 14, 15, 90, 91].map((d) => priced[d].price), [85, 90, 90, 95, 95, 100, 100, 105]);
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

test('gap: two nights at most; busy: seven nights in ten', () => {
  const reasons = (free: number[], count: number, look: number) => priceNights({ today: '2027-03-01', model: flat(), rails,
    calendar: open('2027-04-08', count).map((n, i) => ({ ...n, available: free.includes(i) })) })[look].reasons;
  assert.deepEqual(reasons([10, 11], 30, 10), ['gap']);
  assert.deepEqual(reasons([10, 11, 12], 30, 10), ['busy']);
  // Night 2 sees nights 0 to 9.
  assert.deepEqual(reasons([1, 2, 3], 30, 2), ['busy']);
  assert.deepEqual(reasons([1, 2, 3, 4], 30, 2), []);
  // Ten nights out of fifteen are not enough, eleven are.
  assert.deepEqual([reasons([10, 11, 12, 13, 14], 30, 10), reasons([10, 11, 12, 13], 30, 10)], [[], ['busy']]);
  // Under ten nights known it says nothing: night 1 sees nights 0 to 8, night 2 nights 0 to 9.
  assert.deepEqual([reasons([0, 1], 30, 1), reasons([0, 1, 2], 30, 2)], [[], ['busy']]);
});

test('a date missing from the calendar does not bring its neighbours together', () => {
  // Free nights 10 and 12, the 11th missing: neither is known to be caught between two stays.
  const calendar = open('2027-04-08', 30).map((n, i) => ({ ...n, available: i === 10 || i === 12 })).filter((_, i) => i !== 11);
  const priced = priceNights({ today: '2027-03-01', calendar, model: flat(), rails });
  assert.ok(![priced[10], priced[11]].some((n) => n.reasons.includes('gap')));
  // Nights a month apart are not one fortnight.
  const sparse = open('2027-04-08', 30).map((n, i) => ({ ...n, available: i === 7 })).filter((_, i) => i <= 7 || i > 20);
  assert.deepEqual(priceNights({ today: '2027-03-01', calendar: sparse, model: flat(), rails })[7].reasons, []);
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

test('month prices glide over seven nights on each side, no more', () => {
  const priced = priceNights({ today: '2027-05-20', calendar: open('2027-06-20', 25), model: flat({ base: only(6, 200, 100) }), rails });
  const on = (date: string) => priced.find((n) => n.date === date)!.raw;
  assert.deepEqual(['2027-06-23', '2027-06-24', '2027-06-30', '2027-07-01', '2027-07-07', '2027-07-08'].map(on), [100, 104, 146, 154, 196, 200]);
});

test('all the steps together stay within 20 % of the base, and the same input gives the same prices', () => {
  const uses = usesOf(nightly('2026-01-01', 300, () => 100, 5));
  const calendar = open('2027-02-01', 300).map((n, i) => ({ ...n, available: i % 7 === 0 }));
  for (const share of [0, 1]) {
    const input = { today: '2027-02-01', calendar, model: flat({ uses, filling: Array(12).fill(share), distance: { late: 0.2, early: 0.05 } }), rails };
    const priced = priceNights(input);
    assert.ok(priced.every((n) => n.raw >= 80 && n.raw <= 120));
    assert.deepEqual(priceNights(input), priced);
  }
  // 1.1 (full month) × 1.1 (holiday) × 1.05 (far ahead) × 1.08 (busy) would be 137.
  const high = priceNights({ today: '2027-01-04', calendar: open('2027-07-01', 28).map((n, i) => ({ ...n, available: i > 11 && i < 15 })),
    model: flat({ filling: Array(12).fill(1) }), rails })[13];
  assert.deepEqual([high.raw, high.reasons], [120, ['full_month', 'holiday', 'far_out', 'busy']]);
  // 0.9 (quiet month) × 0.8 (tomorrow) × 0.9 (short gap) would be 65.
  const low = priceNights({ today: '2027-03-15', calendar: open('2027-03-15', 3).map((n, i) => ({ ...n, available: i === 1 })),
    model: flat({ filling: Array(12).fill(0), distance: { late: 0.2, early: 0 } }), rails })[1];
  assert.deepEqual([low.raw, low.reasons], [80, ['quiet_month', 'last_minute', 'gap']]);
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

test('last year: a night starts from what the same week sold for, not from the month or older years', () => {
  // Two years ago 300; last year 100, and 200 from 10 June on.
  const stays = [...nightly('2025-01-01', 365, () => 300), ...nightly('2026-01-01', 364, (d) => (d >= '2026-06-10' && d < '2026-09-01' ? 200 : 100))];
  const model = learn({ today: '2026-12-31', stays });
  const at = (d: string) => priceNights({ today: '2026-12-31', calendar: open('2026-12-31', 365), model, rails: { base: 1, min: 1, max: 9999 } }).find((n) => n.date === d)!;
  near(at('2027-03-10').base, 100, 1);
  near(at('2027-05-28').base, 100, 1);
  near(at('2027-07-20').base, 200, 2);
  assert.equal(at('2027-07-20').last_year, 200);
});

test('last year: a token price is left out, an unsold fortnight looks further, an unsold season falls back on the month', () => {
  const sold = (keep: (d: string) => boolean, price: (d: string) => number = () => 100) => learn({ today: '2026-12-31', stays: nightly('2026-01-01', 364, (d) => (keep(d) ? price(d) : null)) });
  const token = sold(() => true, (d) => (d >= '2026-03-01' && d < '2026-03-25' ? 8 : 100));
  near(lastYearRate('2027-03-12', token)!.rate, 100, 3);
  const hole = sold((d) => d < '2026-05-01' || d > '2026-05-20');
  // Two of the few nights left are on a public holiday, whose 10 % is taken out.
  near(lastYearRate('2027-05-10', hole)!.rate, 100, 4);
  const season = sold((d) => d < '2026-05-01' || d > '2026-07-31');
  assert.equal(lastYearRate('2027-06-15', season), null);
  near(priceNights({ today: '2026-12-31', calendar: open('2027-06-15', 1), model: season, rails })[0].base, 100, 3);
});

test('last year: the range it gives holds nothing back beyond the 20 %, and needs half a year of sales', () => {
  const learnt = (count: number) => learn({ today: '2026-12-31', stays: nightly(plus('2026-12-31', -count), count, (d) => (['07', '08'].includes(d.slice(5, 7)) ? 300 : 100)) });
  const calendar = open('2026-12-31', 365);
  const model = learnt(364), range = railsFromLastYear(calendar, model)!;
  assert.ok(range.min <= 80 && range.max >= 358 && range.base >= range.min && range.base <= range.max);
  for (const n of priceNights({ today: '2026-12-31', calendar, model, rails: range })) {
    assert.equal(n.price, n.raw);
    assert.ok(n.price >= n.base * 0.8 - 0.5 && n.price <= n.base * 1.2 + 0.5, JSON.stringify(n));
  }
  assert.equal(railsFromLastYear(calendar, learnt(179)), null);
});

test('last year: weekends keep what they were paid, above the 30 % limit too', () => {
  const model = learn({ today: '2026-12-31', stays: nightly('2026-01-01', 364, (d) => (weekend(d) ? 180 : 100)) });
  const [thu, fri] = priceNights({ today: '2026-12-31', calendar: open('2027-03-11', 2), model, rails });
  near(thu.base, 100, 3);
  near(fri.base, 180, 4);
});

test('last year: a last-minute cut that is already in the price is not made twice', () => {
  // Everything was sold the day before at 80: tomorrow is 80 again, and a night two months ahead is worth more.
  const model = { ...learn({ today: '2026-12-31', stays: nightly('2026-01-01', 364, () => 80, 1) }), filling: Array(12).fill(null) };
  const [soon] = priceNights({ today: '2027-03-09', calendar: open('2027-03-10', 1), model, rails: { base: 1, min: 1, max: 999 } });
  const [later] = priceNights({ today: '2027-01-12', calendar: open('2027-03-10', 1), model, rails: { base: 1, min: 1, max: 999 } });
  near(soon.raw, 80, 3);
  assert.ok(later.raw > soon.raw && later.raw <= later.base * 1.2 + 0.5 && later.reasons.includes('in_time'), JSON.stringify(later));
});

test('last year: weekends start from weekends of the same weeks, not from the average weekend of the year', () => {
  // Weekends only cost more in June.
  const model = learn({ today: '2026-12-31', stays: nightly('2026-01-01', 364, (d) => (weekend(d) && d.slice(5, 7) === '06' ? 300 : 200)) });
  const base = (d: string) => priceNights({ today: '2026-12-31', calendar: open(d, 1), model, rails })[0].base;
  near(base('2027-06-18'), 300, 3);
  near(base('2027-06-16'), 200, 3);
  near(base('2027-10-15'), 200, 3);
});

test('last year: weekends that hardly sold in the season start from its weekdays, with the weekend lift of the home', () => {
  const june = (d: string) => d >= '2026-05-20' && d < '2026-07-20';
  const model = learn({ today: '2026-12-31', stays: nightly('2026-01-01', 364, (d) => (june(d) && weekend(d) ? null : (june(d) ? 200 : 100) * (weekend(d) ? 1.2 : 1))) });
  near(model.paidWeekend, 1.2, 0.02);
  near(lastYearRate('2027-06-18', model)!.rate, 240, 5);
  near(lastYearRate('2027-06-16', model)!.rate, 200, 3);
});

test('last year: one odd stay does not set the weekend price', () => {
  const near18June = (d: string) => d >= '2026-05-20' && d < '2026-07-20';
  // Of the weekends around, only these sold: three single nights (one of them odd), or one long cheap stay.
  const singles = (odd: number) => learn({ today: '2026-12-31', stays: nightly('2026-01-01', 364, (d) => {
    if (!near18June(d) || !weekend(d)) return weekend(d) ? 120 : 100;
    return d === '2026-06-12' ? odd : ['2026-06-19', '2026-06-20'].includes(d) ? 120 : null;
  }) });
  for (const odd of [400, 45]) near(lastYearRate('2027-06-18', singles(odd))!.rate, 120, 4);
  const long = { checkin: '2026-06-12', checkout: '2026-06-21', price: 450, bookedOn: null };
  const model = learn({ today: '2026-12-31', stays: [long, ...nightly('2026-01-01', 364, (d) =>
    ((d >= long.checkin && d < long.checkout) || (near18June(d) && weekend(d)) ? null : weekend(d) ? 130 : 100))] });
  assert.ok(lastYearRate('2027-06-18', model)!.rate > 100);
});

test('last year: "Weekend" is given only where the weekends of those weeks were dearer', () => {
  const says = (price: (d: string) => number, date: string) => {
    const model = learn({ today: '2026-12-31', stays: nightly('2026-01-01', 364, price) });
    return priceNights({ today: '2026-12-31', calendar: open(date, 1), model, rails })[0].reasons.includes('weekend');
  };
  const june = (d: string) => d.slice(5, 7) === '06';
  assert.equal(says((d) => (weekend(d) && june(d) ? 300 : 200), '2027-06-18'), true);
  assert.equal(says((d) => (weekend(d) && !june(d) ? 260 : 200), '2027-06-18'), false);
  assert.equal(says((d) => (weekend(d) && !june(d) ? 260 : 200), '2027-06-19'), false);
});

test('last year: a night that sold starts from exactly its price; a night that did not, from the nights around it', () => {
  const price = (d: string) => (d === '2026-08-14' ? null : d === '2026-08-13' ? 385 : d === '2026-08-15' ? 420 : weekend(d) ? 350 : 300);
  const model = learn({ today: '2026-12-31', stays: nightly('2026-01-01', 364, price) });
  const at = (d: string) => priceNights({ today: '2026-12-31', calendar: open(d, 1), model, rails: { base: 1, min: 1, max: 999 } })[0];
  assert.deepEqual([at('2027-08-12').base, at('2027-08-12').last_year], [385, 385]);
  assert.equal(at('2027-08-13').last_year, null);
  near(at('2027-08-13').base, 350, 12);
  // Sold on a public holiday: the holiday is in the price already, and is not added again.
  const assumption = at('2027-08-14');
  assert.equal(assumption.base, 420);
  assert.ok(!assumption.reasons.includes('holiday'));
});

test('last year: a quiet month and slow bookings far ahead do not go under a price that did sell', () => {
  // Every other night sold: a quiet month. Nothing is booked yet for this year.
  const model = learn({ today: '2026-12-31', stays: nightly('2026-01-01', 364, (d) => (Number(d.slice(8)) % 2 ? 200 : null), 300) });
  const priced = priceNights({ today: '2026-12-31', calendar: open('2026-12-31', 365), model, rails: { base: 1, min: 1, max: 999 } });
  const summer = priced.filter((n) => n.date >= '2027-06-01' && n.date < '2027-09-01');
  for (const n of summer.filter((n) => n.last_year !== null)) assert.ok(n.price >= n.last_year!, JSON.stringify(n));
  assert.ok(summer.every((n) => !n.reasons.includes('behind')));
  assert.ok(summer.some((n) => n.last_year === null && n.reasons.includes('quiet_month')));
  assert.ok(priced.some((n) => n.date < '2027-03-01' && n.reasons.includes('behind')));
});

test('last year: one cheap stay is not the starting price, nor one far dearer than its neighbours', () => {
  const base = (cheap: number) => {
    const model = learn({ today: '2026-12-31', stays: nightly('2026-01-01', 364, (d) => (d === '2026-09-09' ? cheap : 100)) });
    const [n] = priceNights({ today: '2026-12-31', calendar: open('2027-09-08', 1), model, rails: { base: 1, min: 1, max: 999 } });
    return [n.base, n.last_year];
  };
  assert.deepEqual([base(60), base(99), base(130), base(300)], [[100, 60], [100, 99], [130, 130], [150, 300]]);
});

test('last year: a cheap weekend stay starts from the weekends around it, an early booking then is not a cut now, half euros are kept', () => {
  const one = (stays: Stay[], today: string, date: string) =>
    priceNights({ today, calendar: open(date, 1), model: learn({ today: '2026-12-31', stays }), rails: { base: 1, min: 1, max: 999 } })[0];
  const cheap = one(nightly('2026-01-01', 364, (d) => (d === '2026-08-21' ? 150 : weekend(d) ? 260 : 200)), '2026-12-31', '2027-08-20');
  assert.ok(cheap.base > 230 && cheap.reasons.includes('weekend'), JSON.stringify(cheap));
  const early = one(nightly('2026-01-01', 364, () => 200, 120), '2027-05-01', '2027-06-16');
  assert.ok(early.price >= 200, JSON.stringify(early));
  const half = one(nightly('2026-01-01', 364, (d) => (d === '2026-08-29' ? 104.5 : 100)), '2026-12-31', '2027-08-28');
  assert.equal(half.base, half.last_year);
});

test('Christmas weeks kept by the owner last year start from the Christmases that sold, not from ordinary December', () => {
  const today = '2026-12-31';
  // December sells at 55. Christmas 2024 sold at 100; those of 2025 and 2026 were blocked.
  const ordinary = nightly('2024-11-01', 780, (d) => (d.slice(5) >= '12-20' || d.slice(5) <= '01-02' ? null : 55));
  const blocks = [{ checkin: '2025-12-20', checkout: '2026-01-03', price: 0 }, { checkin: '2026-12-20', checkout: '2027-01-03', price: 0 }];
  const priced = (extra: Stay[]) => {
    const nights = priceNights({ today, calendar: open(today, 365), model: learn({ today, stays: [...ordinary, ...blocks, ...extra] }), rails });
    return (d: string) => nights.find((n) => n.date === d)!;
  };
  const without = priced([]), sold = priced(nightly('2024-12-20', 14, () => 100));
  assert.equal(without('2027-12-28').from_year_end, false);
  near(without('2027-12-28').base, 55, 2);
  assert.equal(sold('2027-12-28').from_year_end, true);
  near(sold('2027-12-28').base, 100, 3);
  // Nothing else of the year moves.
  assert.deepEqual([sold('2027-12-19').price, sold('2027-06-15').price], [without('2027-12-19').price, without('2027-06-15').price]);
  // Two nights are no Christmas season.
  assert.equal(priced(nightly('2024-12-27', 2, () => 100))('2027-12-28').from_year_end, false);
  // A fourth winter back no longer counts.
  near(priced([...nightly('2023-12-20', 14, () => 50), ...nightly('2024-12-20', 14, () => 100)])('2027-12-28').base, 100, 3);
  // The same night sold last year for less does not pull it down; for more, it comes first.
  const dear = priced([...nightly('2024-12-20', 14, () => 100), ...nightly('2026-12-29', 1, () => 120)]);
  assert.deepEqual([dear('2027-12-28').base, dear('2027-12-28').from_year_end], [120, false]);
  const again = priced([...nightly('2024-12-20', 14, () => 100), ...nightly('2026-12-29', 1, () => 80)]);
  assert.deepEqual([again('2027-12-28').base > 90, again('2027-12-28').from_year_end], [true, true]);
});

test('a long stay sold at a long-stay price does not pull its nights down; a dear one still holds them up', () => {
  const today = '2026-12-31';
  // 24 April to 22 May sold at 80 a night, but for one stay from 1 to 9 May.
  const priced = (nights: number, price: number) => {
    const spring = nightly('2026-01-01', 364, (d) => (d >= '2026-05-01' && d < plus('2026-05-01', nights) ? null : 80));
    const stay = { checkin: '2026-05-01', checkout: plus('2026-05-01', nights), price: nights * price, bookedOn: '2026-03-01' };
    const out = priceNights({ today, calendar: open(today, 365), model: learn({ today, stays: [...spring, stay] }), rails });
    return (d: string) => out.find((n) => n.date === d)!;
  };
  // Holiday nights around it count without their holiday effect: a little under 80.
  const cheap = priced(8, 57);
  for (const d of days('2027-04-30', 8)) near(cheap(d).base, 78, 4);
  assert.equal(cheap('2027-05-03').last_year, 57);
  // The nights beside it do not feel it either.
  near(cheap('2027-05-10').base, 80, 3);
  // Nor does a short one, and a long one that paid more stays the start.
  near(priced(3, 57)('2027-05-01').base, 78, 4);
  near(priced(8, 120)('2027-05-03').base, 120, 1);
});

test('long stays: no price is borrowed from another season, and Christmas is not pulled down either', () => {
  const today = '2026-12-31';
  const at = (stays: Stay[], d: string) => priceNights({ today, calendar: open(today, 365), model: learn({ today, stays }), rails: { base: 100, min: 20, max: 400 } }).find((n) => n.date === d)!;
  // August sells at 200 by the night, then six weeks of long stays at 80.
  const autumn = [...nightly('2026-07-01', 61, () => 200), ...['2026-08-31', '2026-09-14', '2026-09-28'].map((d) => ({ checkin: d, checkout: plus(d, 14), price: 14 * 80, bookedOn: '2026-06-01' }))];
  near(at(autumn, '2027-09-20').base, 80, 3);
  // Christmas 2024 sold at 100 by the night; that of 2026 went to one long stay.
  const winters = (price: number) => [...nightly('2024-12-20', 14, () => 100), ...nightly('2026-01-10', 330, () => 60), { checkin: '2026-12-22', checkout: '2026-12-30', price: 8 * price, bookedOn: '2026-10-01' }];
  for (const price of [45, 57]) assert.ok(at(winters(price), '2027-12-26').base > 90, `${at(winters(price), '2027-12-26').base}`);
  near(at(winters(150), '2027-12-26').base, 150, 1);
  // Everything at 80: 30 April costs the same whether last year's was a long stay or not.
  const spring = (long: boolean) => long
    ? [...nightly('2026-01-01', 364, (d) => (d >= '2026-04-28' && d < '2026-05-06' ? null : 80)), { checkin: '2026-04-28', checkout: '2026-05-06', price: 640, bookedOn: '2026-03-01' }]
    : nightly('2026-01-01', 364, () => 80);
  assert.ok(at(spring(true), '2027-04-30').price >= at(spring(false), '2027-04-30').price - 1);
});

test('Ascension and Whitsun weekends start from the same weekend last year, on its other date', () => {
  // Ascension: 14 May 2026, 6 May 2027. Whit Monday: 25 May 2026, 17 May 2027.
  const feast = (d: string) => (d >= '2026-05-13' && d <= '2026-05-16') || (d >= '2026-05-22' && d <= '2026-05-25');
  const model = learn({ today: '2026-12-31', stays: nightly('2026-01-01', 364, (d) => (feast(d) ? 140 : 100)) });
  const out = priceNights({ today: '2026-12-31', calendar: open('2027-05-01', 31), model, rails: { base: 1, min: 1, max: 999 } });
  const on = (day: number) => out[day - 1];
  for (const day of [5, 6, 7, 8, 14, 15, 16, 17]) assert.ok(on(day).base >= 135, JSON.stringify(on(day)));
  for (const day of [3, 4, 10, 11]) assert.ok(on(day).base < 125, JSON.stringify(on(day)));
  // Paid on the holiday itself: it is in the price already.
  assert.ok(!on(6).reasons.includes('holiday'));
});

test('no night goes under the price Smoobu showed, beyond the 20 % too, until the last month', () => {
  const calendar = open('2027-03-01', 60);
  const price = (over: Partial<Parameters<typeof priceNights>[0]> = {}) => priceNights({ today: '2027-03-01', calendar, model: flat(), rails,
    shown: new Map(calendar.map((n) => [n.date, 200])), ...over });
  const all = price();
  // 14 days ahead nothing is held, 22 days half of the way, from 30 days on all of it.
  assert.deepEqual([14, 22, 30, 59].map((d) => all[d].price), [95, 150, 200, 200]);
  assert.ok(all[59].reasons.includes('shown') && !all[14].reasons.includes('shown'));
  for (const n of all) assert.equal(n.base + n.steps.reduce((s, [, e]) => s + e, 0), n.price);
  // A lower one changes nothing, the highest price still holds, and the owner's own dates win.
  assert.equal(price({ shown: new Map(calendar.map((n) => [n.date, 60])) })[59].price, 100);
  assert.equal(price({ rails: { ...rails, max: 150 } })[59].price, 150);
  assert.equal(price({ dates: [{ from: calendar[59].date, to: calendar[59].date, price: null, percent: -10 } as any] })[59].price, 90);
});

test('one stay alone in its weeks does not set their price, cheap or dear, short or several nights long', () => {
  const at = (from: string, to: string, stay: { checkin: string; nights: number; price: number }, date: string) => {
    const others = nightly('2026-01-01', 364, (d) => (d >= from && d < to ? null : 100));
    const model = learn({ today: '2026-12-31', stays: [...others, { checkin: stay.checkin, checkout: plus(stay.checkin, stay.nights), price: stay.nights * stay.price, bookedOn: null }] });
    return priceNights({ today: '2026-12-31', calendar: open(date, 1), model, rails: { base: 1, min: 1, max: 999 } })[0].base;
  };
  // Nothing else sold for weeks around: the month's price.
  near(at('2026-05-01', '2026-07-05', { checkin: '2026-06-02', nights: 2, price: 40 }, '2027-06-01'), 100, 5);
  near(at('2026-05-01', '2026-07-05', { checkin: '2026-06-02', nights: 2, price: 400 }, '2027-06-01'), 150, 8);
  // Five weekday nights of one guest: the weeks before and after count.
  near(at('2026-05-24', '2026-06-13', { checkin: '2026-05-31', nights: 5, price: 40 }, '2027-06-01'), 95, 8);
});

test('one cheap guest alone sets neither the Christmas weeks, nor an empty month, nor a new home', () => {
  const base = (stays: Stay[], date: string) => priceNights({ today: '2026-12-31', calendar: open(date, 1), model: learn({ today: '2026-12-31', stays }), rails: { base: 100, min: 1, max: 999 } })[0].base;
  const cheap = (checkin: string, nights: number): Stay => ({ checkin, checkout: plus(checkin, nights), price: nights * 40, bookedOn: null });
  const others = nightly('2025-01-02', 728, (d) => (d.slice(5) >= '12-20' || d.slice(5) <= '01-02' || d.slice(5, 7) === '06' ? null : 100));
  // It still weighs a little among the nights of mid-December.
  for (const date of ['2027-12-22', '2027-12-25', '2027-12-29']) near(base([...others, cheap('2026-12-22', 4)], date), 100, 10);
  near(base([...others, cheap('2026-06-10', 14)], '2027-06-20'), 100, 15);
  // A weekday, so a little under the usual price of the whole week, as for a home that never sold.
  near(base([cheap('2026-06-10', 2)], '2027-06-10'), base([], '2027-06-10'), 1);
});

test('a home with one long stay a month gives no range of its own, and keeps its prices once it has one', () => {
  const stays = Array.from({ length: 12 }, (_, m): Stay => { const checkin = `2026-${String(m + 1).padStart(2, '0')}-01`; return { checkin, checkout: plus(checkin, 20), price: 2000, bookedOn: null }; });
  const model = learn({ today: '2026-12-31', stays }), calendar = open('2027-01-01', 365);
  assert.equal(railsFromLastYear(calendar, model), null);
  for (const n of priceNights({ today: '2026-12-31', calendar, model, rails: { base: 100, min: 50, max: 300 } })) assert.ok(n.base >= 80 && n.base <= 150, `${n.date} ${n.base}`);
});
