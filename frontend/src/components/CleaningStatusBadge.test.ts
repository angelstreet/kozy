import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'node:test';
import CleaningStatusBadge from './CleaningStatusBadge';
import { cleaningState, cleaningStatusLabel } from '../lib/cleaningStatus';

test('every task status maps to one of the three badge states', () => {
  assert.equal(cleaningState('pending'), 'not_started');
  assert.equal(cleaningState('confirmed'), 'not_started');
  assert.equal(cleaningState('in_progress'), 'in_progress');
  assert.equal(cleaningState('done'), 'done');
  // Unknown or empty statuses default to the safe first state.
  assert.equal(cleaningState(''), 'not_started');
  assert.equal(cleaningState('something-else'), 'not_started');
});

test('the badge renders Not started, Cleaning in progress and Cleaned in both languages', () => {
  const cases = [
    ['pending', 'not_started', 'Not started', 'Pas commencé'],
    ['in_progress', 'in_progress', 'Cleaning in progress', 'Ménage en cours'],
    ['done', 'done', 'Cleaned', 'Nettoyé'],
  ] as const;
  for (const [status, state, en, fr] of cases) {
    const htmlEn = renderToStaticMarkup(createElement(CleaningStatusBadge, { status, lang: 'en' }));
    const htmlFr = renderToStaticMarkup(createElement(CleaningStatusBadge, { status, lang: 'fr' }));
    assert.ok(htmlEn.includes(`data-cleaning-status="${state}"`), htmlEn);
    assert.ok(htmlFr.includes(`data-cleaning-status="${state}"`), htmlFr);
    assert.ok(htmlEn.includes(en), htmlEn);
    assert.ok(htmlFr.includes(fr), htmlFr);
    assert.equal(cleaningStatusLabel(state, 'en'), en);
    assert.equal(cleaningStatusLabel(state, 'fr'), fr);
  }
});
