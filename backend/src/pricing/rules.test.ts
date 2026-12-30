import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceNights, type CalendarNight, type Model } from './engine.js';
import { DEFAULT_RULES, isRule, readRules, type Rules } from './rules.js';

// Every figure here is invented.
const plus = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
const today = '2026-05-04'; // a Monday
const model = (over: Partial<Model> = {}): Model => ({ base: Array(12).fill(100), weekend: 1, rates: new Map(), paidWeekend: 1, filling: Array(12).fill(null),
  distance: { late: 0.15, early: 0.05 }, nights: 400, uses: new Map(), lost: new Map(), ...over });
const calendar = (taken: string[] = []): CalendarNight[] => Array.from({ length: 200 }, (_, i) => plus(today, i)).map((date) => ({ date, available: !taken.includes(date) }));
const priceOn = (date: string, rules: Partial<Rules>, m = model(), nights = calendar()) =>
  priceNights({ today, calendar: nights, model: m, rails: { base: 100, min: 10, max: 900 }, rules: { ...DEFAULT_RULES, ...rules } }).find((n) => n.date === date)!;

test('nothing stored gives the usual rules, and the usual rules are the ones Kozy always had', () => {
  for (const stored of [null, undefined, '', '{}', 'not json', 'null']) assert.deepEqual(readRules(stored), DEFAULT_RULES);
  assert.deepEqual(DEFAULT_RULES, { room: 20, month: 10, pace: 8, busy: 8, holiday: 10, weekend: 0, late: null, early: null, gap: 10 });
  const input = { today, calendar: calendar(['2026-06-01', '2026-06-03']), model: model(), rails: { base: 100, min: 10, max: 900 } };
  assert.deepEqual(priceNights({ ...input, rules: readRules(null) }), priceNights(input));
});

test('a damaged or out-of-range rule falls back to its default, the others stand', () => {
  assert.deepEqual(readRules('{"room":35,"holiday":15,"gap":2.5,"month":null,"late":0,"other":1}'), { ...DEFAULT_RULES, holiday: 15, late: 0 });
  assert.deepEqual([isRule('room', 21), isRule('weekend', -10), isRule('weekend', -11), isRule('late', null), isRule('room', null)], [false, true, false, true, false]);
});

test('each rule moves its own step, and 0 turns it off', () => {
  const holiday = '2026-07-14', plain = '2026-06-10', late = today, far = '2026-09-02', saturday = '2026-06-13';
  assert.deepEqual([priceOn(holiday, {}).price, priceOn(holiday, { holiday: 20 }).price, priceOn(holiday, { holiday: 0 }).price], [110, 120, 100]);
  assert.ok(!priceOn(holiday, { holiday: 0 }).reasons.includes('holiday'));
  assert.deepEqual([priceOn(late, {}).price, priceOn(late, { late: 7 }).price, priceOn(late, { late: 0 }).price], [85, 93, 100]);
  assert.deepEqual([priceOn(far, {}).price, priceOn(far, { early: 10 }).price, priceOn(far, { early: 0 }).price], [105, 110, 100]);
  assert.deepEqual([priceOn(saturday, { weekend: 12 }).price, priceOn(saturday, { weekend: -10 }).price, priceOn(plain, { weekend: 12 }).price], [112, 90, 100]);
  const full = model({ filling: Array(12).fill(1) });
  assert.deepEqual([priceOn(plain, {}, full).price, priceOn(plain, { month: 4 }, full).price, priceOn(plain, { month: 0 }, full).price], [110, 104, 100]);
  const gap = calendar(['2026-06-09', '2026-06-11']);
  assert.deepEqual([priceOn(plain, {}, model(), gap).price, priceOn(plain, { gap: 20 }, model(), gap).price, priceOn(plain, { gap: 0 }, model(), gap).price], [90, 80, 100]);
  const busy = calendar(Array.from({ length: 15 }, (_, i) => plus('2026-06-03', i)).filter((d) => !['2026-06-09', '2026-06-10', '2026-06-11'].includes(d)));
  assert.deepEqual([priceOn(plain, {}, model(), busy).price, priceOn(plain, { busy: 15 }, model(), busy).price, priceOn(plain, { busy: 0 }, model(), busy).price], [108, 115, 100]);
});

test('a smaller room holds all the steps together closer to last year', () => {
  const full = model({ filling: Array(12).fill(1) });
  assert.deepEqual([priceOn('2026-07-14', {}, full).price, priceOn('2026-07-14', { room: 10 }, full).price, priceOn('2026-07-14', { room: 0 }, full).price], [120, 110, 100]);
});
