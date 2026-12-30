import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feeWrong, gap, monthsOf, planSummary, railsErrors, readSeasons, seasonForm, settingsToSave, showsPriceLabs, summarise, type PricingNight } from './pricingView';

const night = (date: string, over: Partial<PricingNight> = {}): PricingNight => ({
  date, available: true, now: 100, now_min_stay: 2, kozy: 110, kozy_raw: 110, reasons: [],
  pricelabs: null, pricelabs_raw: null, pricelabs_min_stay: null, demand: null,
  market_p25: null, market_p50: null, market_p75: null, market_p90: null, ...over,
});

test('the summary counts free nights only, inside the window', () => {
  const nights = [
    night('2027-01-30', { kozy: 100, pricelabs: 90, market_p50: 80 }),
    night('2027-01-31', { available: false, kozy: 900, now: 900 }),
    night('2027-02-01', { kozy: 121, reasons: ['ceiling'] }),
    night('2027-02-02', { kozy: 500 }),
  ];
  assert.deepEqual(summarise(nights, 3), { nights: 2, now: 100, kozy: 111, pricelabs: 90, market: 80, ceiling: 1 });
  assert.deepEqual(summarise([], 90), { nights: 0, now: null, kozy: null, pricelabs: null, market: null, ceiling: 0 });
  assert.deepEqual(monthsOf(nights), ['2027-01', '2027-02']);
});

test('PriceLabs columns show whenever there are figures, fresh or from earlier today', () => {
  assert.deepEqual((['connected', 'partial', 'stale', 'missing', 'not_listed', 'refused', 'error'] as const).map(showsPriceLabs),
    [true, true, true, false, false, false, false]);
});

test('the gap is signed, and empty when there is nothing to say', () => {
  assert.deepEqual([gap(112, 100), gap(92, 100), gap(100, 100), gap(null, 100), gap(100, null)], ['+12', '−8', '', '', '']);
});

test('guard rails are whole prices in order', () => {
  assert.deepEqual(railsErrors({ base: '100', min: '80', max: '150' }), []);
  assert.deepEqual(railsErrors({ base: '', min: '8', max: '12.5' }), ['base', 'min', 'max']);
  assert.deepEqual(railsErrors({ base: '100', min: '120', max: '150' }), ['min']);
  assert.deepEqual(railsErrors({ base: '100', min: '80', max: '90' }), ['max']);
});

test('only what changed is saved, and a range outside the limits holds the fee back only once it is changed', () => {
  const save = (rails: [string, string, string], fee: string, saved = { base: 9, min: 6, max: 14 }) =>
    settingsToSave({ rails: { base: rails[0], min: rails[1], max: rails[2] }, fee }, { rails: saved, cleaning_fee: 20 });
  // 9 / 6 / 14 is under the lowest price allowed.
  assert.deepEqual(save(['9', '6', '14'], '35'), { wrongRails: [], wrongFee: false, send: { cleaning_fee: 35 } });
  assert.deepEqual(save(['9', '6', '15'], '35'), { wrongRails: ['base', 'min'], wrongFee: false, send: null });
  assert.deepEqual(save(['9', '', '14'], '35').send, null);
  assert.deepEqual(save(['9', '6', '14'], 'x'), { wrongRails: [], wrongFee: true, send: null });
  assert.deepEqual(save(['9', '6', '14'], '20').send, null);
  const fine = { base: 100, min: 80, max: 150 };
  assert.deepEqual(save(['110', '80', '150'], '20', fine).send, { base: 110, min: 80, max: 150 });
  assert.deepEqual(save(['110', '80', '150'], '0', fine).send, { base: 110, min: 80, max: 150, cleaning_fee: 0 });
});

test('the cleaning fee is whole euros, none allowed', () => {
  assert.deepEqual(['0', '25', ' 1000 ', '', '-5', '12.5', '1001', 'x'].map(feeWrong), [false, false, false, true, true, true, true, true]);
});

test('seasons as typed: empty is null, wrong is refused', () => {
  const row = { from: '07-01', to: '08-31', min_price: '300', max_price: '', min_stay: '5' };
  assert.deepEqual(readSeasons('3', [row]), { min_stay: 3, seasons: [{ from: '07-01', to: '08-31', min_price: 300, max_price: null, min_stay: 5 }] });
  assert.deepEqual(readSeasons('', []), { min_stay: null, seasons: [] });
  assert.deepEqual(seasonForm(readSeasons('', [row])!.seasons[0]), row);
  for (const bad of [readSeasons('0', []), readSeasons('2.5', []), readSeasons('', [{ ...row, max_price: '200' }]), readSeasons('', [{ ...row, min_price: '9' }])]) assert.equal(bad, null);
});

test('the list to send: averages over the nights that have a price', () => {
  const c = (old_price: number | null, new_price: number, held: any = null) => ({ date: '2027-01-01', old_price, new_price, old_min_stay: 2, new_min_stay: null, held });
  assert.deepEqual(planSummary([c(100, 90), c(80, 100, 'big_change'), c(null, 500)]), { nights: 3, held: 1, before: 90, after: 95 });
  assert.deepEqual(planSummary([]), { nights: 0, held: 0, before: null, after: null });
});
