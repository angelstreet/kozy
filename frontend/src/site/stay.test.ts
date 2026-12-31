import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Night } from './api';
import { bill, canArrive, canLeave, pick, slugOf, type Nights } from './stay';
import { fromLines, move, slugFrom } from '../components/website';

const nights: Nights = new Map(Array.from({ length: 12 }, (_, i): [string, Night] => {
  const date = `2027-05-${String(i + 1).padStart(2, '0')}`;
  return [date, { date, price: 100 + i, min: 2, free: i !== 5 }];
})); // the 6th is taken

test('a stay never covers a taken night, but may end on it', () => {
  assert.equal(canArrive(nights, '2027-05-04'), true);
  assert.equal(canArrive(nights, '2027-05-05'), false, 'only one night before the taken one');
  assert.equal(canLeave(nights, '2027-05-03', '2027-05-06'), true);
  assert.equal(canLeave(nights, '2027-05-03', '2027-05-07'), false);
  assert.equal(canLeave(nights, '2027-05-03', '2027-05-04'), false, 'shorter than the minimum');
  assert.equal(canArrive(nights, '2027-05-12'), false, 'the nights after are unknown');
});

test('clicks: arrival, then departure; an impossible departure starts again', () => {
  const none = { from: null, to: null };
  const a = pick(nights, none, 'from', '2027-05-01')!;
  assert.deepEqual(a, { from: '2027-05-01', to: null });
  assert.deepEqual(pick(nights, a, 'to', '2027-05-04'), { from: '2027-05-01', to: '2027-05-04' });
  assert.deepEqual(pick(nights, a, 'to', '2027-05-08'), { from: '2027-05-08', to: null });
  assert.equal(pick(nights, none, 'from', '2027-05-06'), null);
  assert.deepEqual(bill(nights, { from: '2027-05-01', to: '2027-05-04' }, 40), { nights: 3, rent: 303, total: 343 });
});

test('the address names the home', () => {
  assert.equal(slugOf({ hostname: 'villa-miami.mykozy.online', pathname: '/' }), 'villa-miami');
  assert.equal(slugOf({ hostname: 'www.mykozy.online', pathname: '/site/t2-balcon' }), 't2-balcon');
  assert.equal(slugOf({ hostname: 'localhost', pathname: '/kozy/site/t2-balcon/' }), 't2-balcon');
  assert.equal(slugFrom('  Le Château d’Été n° 2 '), 'le-chateau-d-ete-n-2');
});

test('lists typed as lines keep both languages together', () => {
  assert.deepEqual(fromLines('Un\n\n Deux ', 'One\nTwo'), [{ fr: 'Un', en: 'One' }, { fr: 'Deux', en: 'Two' }]);
  assert.equal(fromLines('Un', 'One\nTwo'), null);
  assert.deepEqual(move(['a', 'b'], 1, -1), ['b', 'a']);
  assert.deepEqual(move(['a', 'b'], 1, 1), ['a', 'b']);
});
