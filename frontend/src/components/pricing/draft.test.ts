import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addPatch, changesOf, dateRuleOf, effectOf, gapsOf, isBig, isJump, isListSeen, limitsOf, soldShare, stepped, sumUp, undoOf, withOwnPrice, withoutStale, withRail, type Night, type Settings } from './draft';

// Every figure here is invented.
const saved: Settings = {
  base: 100, min: 80, max: 150, own_range: true, cleaning_fee: 30, min_stay: null,
  seasons: [{ from: '12-20', to: '01-05', min_price: 120, max_price: null, min_stay: 4 }],
  rules: { room: 20, month: 10, pace: 8, busy: 8, holiday: 10, weekend: 0, late: null, early: null, gap: 10 }, dates: [], stays: { weekend: null, gaps: 0, late: false },
};
const night = (date: string, over: Partial<Night> = {}, price = 100): Night => ({
  date, free: true, sold: false, shown_min_stay: 3, last_year: null, now: { price, min_stay: 3, base: price, from_last_year: true, from_year_end: false, steps: [] }, ...over,
});
const to = (price: number, min_stay = 3) => ({ price, min_stay, base: 100, from_last_year: true, from_year_end: false, steps: [] });

test('only what differs is saved; a value put back leaves nothing', () => {
  assert.equal(changesOf(saved, {}), null);
  assert.equal(changesOf(saved, { min: 80, rules: { busy: 8 }, stays: { late: false }, dates: [] }), null);
  assert.deepEqual(changesOf(saved, { min: 75 }), { base: 100, min: 75, max: 150 });
  const patch = addPatch(addPatch({ rules: { busy: 5 } }, { rules: { late: 0 }, stays: { gaps: 1 } }), { cleaning_fee: 40, min_stay: 2, stays: { gaps: 0 } });
  assert.deepEqual(changesOf(saved, patch), { cleaning_fee: 40, min_stay: 2, rules: { busy: 5, late: 0 } });
});

test('steps land on round values inside their limits, and the usual price stays in the range', () => {
  assert.deepEqual([stepped(82, 1, 5, 10, 150), stepped(82, -1, 5, 10, 150), stepped(80, -1, 5, 80, 150), stepped(-3, 1, 1, -10, 20)], [85, 80, 80, -2]);
  assert.deepEqual(withRail(saved, 'min', 110), { ...saved, min: 110, base: 110 });
  assert.deepEqual(withRail(saved, 'max', 60), { ...saved, max: 80, base: 80 });
});

test('the sum of a change: no booked night, prices and minimum stays apart', () => {
  const nights = [night('2027-03-01', { next: to(110) }), night('2027-03-02', { next: to(130) }), night('2027-03-03', { next: to(100, 2) }),
    night('2027-03-04', { free: false, sold: true, next: to(500) }), night('2027-03-05')];
  assert.deepEqual(sumUp(nights), { nights: 3, prices: 2, stays: 1, big: 1, average: 20 });
  assert.deepEqual(nights.map(isBig), [false, true, false, true, false]);
  assert.deepEqual([soldShare(nights, 5), soldShare(nights, 2), soldShare([], 7)], [20, 0, 0]);
});

test('what a rule does to the nights no guest booked', () => {
  const steps = (by: number) => ({ now: { ...to(100), steps: [['busy', by], ['room', -3]] as Night['now']['steps'] } });
  const nights = [night('2027-03-01', steps(8)), night('2027-03-02', steps(4)), night('2027-03-03', { ...steps(9), free: false, sold: true }), night('2027-03-04')];
  assert.deepEqual(effectOf(nights, ['busy']), { nights: 2, average: 6 });
  assert.deepEqual(effectOf(nights, ['holiday']), { nights: 0, average: 0 });
});

test('limits of a night follow its season, over New Year too', () => {
  assert.deepEqual(['2026-12-31', '2027-01-05', '2027-01-06'].map((d) => limitsOf(d, saved).min), [120, 120, 80]);
});

test('an own price replaces the one of that night only', () => {
  const stay = { from: '2027-03-01', to: '2027-03-05', price: null, percent: 10 };
  const one = withOwnPrice([stay], '2027-03-02', 140);
  assert.deepEqual([dateRuleOf('2027-03-02', one)?.price, dateRuleOf('2027-03-03', one)?.percent], [140, 10]);
  assert.deepEqual(withOwnPrice(withOwnPrice(one, '2027-03-02', 150), '2027-03-02', null), [stay]);
});

test('gaps are the free nights a booking closes', () => {
  const taken = { free: false, sold: true };
  const nights = [night('2027-03-01'), night('2027-03-02', taken), night('2027-03-03'), night('2027-03-04'), night('2027-03-05', taken), night('2027-03-06')];
  assert.deepEqual([...gapsOf(nights)], [['2027-03-01', 1], ['2027-03-03', 2], ['2027-03-04', 2]]);
});

test('a list is sent without a second look only when it is the one just read', () => {
  const seen = [night('2027-03-01', { next: to(110) }), night('2027-03-02', { next: to(100, 2) }), night('2027-03-03')];
  const w = (date: string, new_price: number, new_min_stay: number | null = 3, old_price: number | null = 100) => ({ date, old_price, new_price, new_min_stay });
  assert.ok(isListSeen(seen, [w('2027-03-01', 110), w('2027-03-02', 100, 2)]));
  // Booked since: it is simply not in the list any more.
  assert.ok(isListSeen(seen, [w('2027-03-01', 110)]));
  for (const other of [w('2027-03-01', 111), w('2027-03-02', 100, 1), w('2027-03-03', 100),
    // Saved before and never sent: guests still see 80, not the 100 that was read.
    w('2027-03-01', 110, 3, 80), w('2027-03-01', 110, 3, null)]) assert.ok(!isListSeen(seen, [other]), JSON.stringify(other));
});

test('a jump is told from the price guests see', () => {
  assert.deepEqual([[100, 125], [100, 126], [100, 74], [null, 90]].map(([old_price, new_price]) => isJump({ old_price, new_price: new_price! })), [false, true, true, false]);
});

test('dates saved elsewhere are never removed by an older draft', () => {
  const mine = { from: '2027-03-01', to: '2027-03-02', price: 140, percent: null }, theirs = { ...mine, from: '2027-04-01', to: '2027-04-02' };
  const patch = { dates: [mine], rules: { busy: 5 } };
  assert.deepEqual(withoutStale(patch, saved, { ...saved, dates: [theirs] }), { rules: { busy: 5 } });
  assert.equal(withoutStale(patch, saved, { ...saved, min: 75 }), patch);
});

test('undoing a change takes back only what it moved, and no date gone by', () => {
  const { base, min, max } = saved, day = (d: string) => ({ from: d, to: d, price: 90, percent: null });
  const after = { ...saved, own_range: true, min: 75, rules: { ...saved.rules, late: 0 }, dates: [day('2027-02-01')] };
  const was = { ...saved, own_range: true, dates: [day('2026-12-01'), day('2027-02-01')] };
  assert.deepEqual(undoOf(was, after, '2026-12-30'), { base, min, max, rules: { late: saved.rules.late } });
  const none = undoOf({ ...was, own_range: false, base: null, min: null, max: null }, { ...was, own_range: true }, '2026-12-30');
  assert.deepEqual(none, { own_range: false });
  assert.deepEqual(changesOf({ ...saved, own_range: true }, none), { base: null, min: null, max: null });
  assert.equal(changesOf({ ...saved, own_range: false }, none), null, 'already the starting range');
  // The other way round, a range equal to the starting one is still a range to keep.
  const kept = undoOf({ ...was, own_range: true }, { ...was, own_range: false, base: null, min: null, max: null }, '2026-12-30');
  assert.deepEqual(changesOf({ ...saved, own_range: false }, kept), { base, min, max });
  assert.equal(changesOf({ ...saved, own_range: false }, { base, min, max }), null, 'moved and put back by hand');
  assert.deepEqual(addPatch(none, { base: 80, min: 70, max: 90 }), { base: 80, min: 70, max: 90 }, 'a price set by hand is a range of its own again');
  assert.deepEqual(addPatch(none, { min_stay: 2 }), { own_range: false, min_stay: 2 });
});
