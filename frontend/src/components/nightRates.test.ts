import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, defaultStay, isDate, localDate, minStayRange, priceRange, stayTotal, type Night } from './nightRates';

const night = (price: number | null, min_stay: number | null = 2): Night => ({ date: '2027-01-01', price, min_stay, available: true });

test('dates cross months and clock changes', () => {
  assert.equal(addDays('2027-02-28', 1), '2027-03-01');
  assert.equal(addDays('2027-03-27', 2), '2027-03-29');
  assert.equal(localDate(new Date(2027, 0, 5, 0, 30)), '2027-01-05');
  assert.deepEqual([isDate(''), isDate('2027-13-01'), isDate('2027-01-01')], [false, false, true]);
});

test('a total only when every night has a price', () => {
  assert.equal(stayTotal([night(90), night(110)]), 200);
  assert.equal(stayTotal([night(90), night(null)]), null);
  assert.equal(stayTotal([]), null);
});

test('ranges collapse when the nights are the same', () => {
  assert.equal(priceRange([night(90), night(90)], false), '€90');
  assert.equal(priceRange([night(110), night(90)], false), '€90 – €110');
  assert.deepEqual([minStayRange([night(1, 2), night(1, 3)]), minStayRange([night(1, 2)]), minStayRange([night(1, null)])], ['2 – 3', '2', '']);
});

/** Nights from 2027-01-01 (tonight): "x" is booked or blocked, "." is free. */
const calendar = (days: string, min_stay: number | null = 2): Night[] =>
  [...days].map((d, i) => ({ date: addDays('2027-01-01', i), price: 90, min_stay, available: d === '.' }));
const stayOn = (from: number, to: number) => ({ from: addDays('2027-01-01', from - 1), to: addDays('2027-01-01', to - 1) });

test('the default dates skip a booked tonight and gaps shorter than the minimum stay', () => {
  assert.deepEqual(defaultStay(calendar('.....'), '2027-01-01', false), stayOn(1, 3));
  assert.deepEqual(defaultStay(calendar('xx...'), '2027-01-01', false), stayOn(3, 5));
  assert.deepEqual(defaultStay(calendar('x.x...'), '2027-01-01', false), stayOn(4, 6));
  assert.deepEqual(defaultStay(calendar('x.x.x'), '2027-01-01', false), stayOn(2, 3));
  assert.deepEqual(defaultStay(calendar('x..', null), '2027-01-01', false), stayOn(2, 3));
  assert.equal(defaultStay(calendar('xxx'), '2027-01-01', false), null);
  assert.equal(defaultStay([], '2027-01-01', false), null);
});

test('a day clicked in the calendar is kept when free, else the next free one', () => {
  assert.deepEqual(defaultStay(calendar('...x...'), '2027-01-03', true), stayOn(3, 4));
  assert.deepEqual(defaultStay(calendar('..xx...'), '2027-01-03', true), stayOn(5, 7));
});
