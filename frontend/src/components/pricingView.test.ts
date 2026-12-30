import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blanksBefore, monthsOf, planSummary, readSeasons, seasonForm } from './pricingView';

test('seasons as typed: empty is null, wrong is refused', () => {
  const row = { from: '07-01', to: '08-31', min_price: '300', max_price: '', min_stay: '5' };
  assert.deepEqual(readSeasons([row]), [{ from: '07-01', to: '08-31', min_price: 300, max_price: null, min_stay: 5 }]);
  assert.deepEqual(readSeasons([]), []);
  assert.deepEqual(seasonForm(readSeasons([row])![0]), row);
  for (const bad of [{ min_stay: '0' }, { min_stay: '2.5' }, { max_price: '200' }, { min_price: '9' }]) assert.equal(readSeasons([{ ...row, ...bad }]), null);
});

test('the list to send: averages over the nights that have a price', () => {
  const c = (old_price: number | null, new_price: number, held: any = null) => ({ date: '2027-01-01', old_price, new_price, old_min_stay: 2, new_min_stay: null, held });
  assert.deepEqual(planSummary([c(100, 90), c(80, 100, 'big_change'), c(null, 500)]), { nights: 3, held: 1, before: 90, after: 95 });
  assert.deepEqual(planSummary([]), { nights: 0, held: 0, before: null, after: null });
});

test('the calendar: weeks from Monday, months in order', () => {
  // 1 February 2027 is a Monday, 1 August 2027 a Sunday.
  assert.deepEqual([blanksBefore('2027-02-01'), blanksBefore('2027-08-01')], [0, 6]);
  assert.deepEqual(monthsOf([{ date: '2027-01-30' }, { date: '2027-01-31' }, { date: '2027-02-01' }]), ['2027-01', '2027-02']);
});
