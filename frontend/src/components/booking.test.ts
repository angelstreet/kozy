import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookingSource, getSourceLabel, isOwnerBlock, mondayIndex, normalizeSource } from './owner/bookingActivityUtils';
import { DASH, dateText, guestsText, languageText, moneyText, telHref, type BookingRecord } from './bookingFormat';
import { diffForm, toForm } from './bookingEdit';

const booking: BookingRecord = {
  id: 1, checkin_date: '2026-12-29', checkout_date: '2027-01-02', guest_name: 'Test Guest', property_name: 'Studio',
  checkin_time: '16:00', checkout_time: '11:00', adults: 5, children: null, phone: '+33 6 00 00 00 03', notice: null,
};

test('weekday labels: a Monday-first list matches the date', () => {
  const names = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  assert.equal(names[mondayIndex(new Date(2026, 11, 29))], 'Tu'); // 29 December 2026 is a Tuesday
  assert.equal(names[mondayIndex(new Date(2027, 0, 3))], 'Su');
  assert.equal(names[mondayIndex(new Date(2027, 0, 4))], 'Mo');
});

test('direct bookings, owner blocks and Booking.com are told apart', () => {
  assert.equal(normalizeSource('Direct booking'), 'direct');
  assert.equal(normalizeSource('booking.com'), 'booking');
  assert.equal(normalizeSource('Blocked channel'), 'blocked');
  assert.equal(bookingSource({ source: 'direct booking', price: 430 }), 'direct');
  assert.equal(bookingSource({ source: 'direct booking', price: 0 }), 'blocked');
  assert.equal(bookingSource({ source: 'direct booking', price: null }), 'blocked');
  assert.equal(bookingSource({ source: 'blocked channel', price: null }), 'blocked');
  assert.equal(isOwnerBlock({ source: 'airbnb', price: null }), false); // iCal rows have no price
  assert.deepEqual([getSourceLabel('blocked'), getSourceLabel('blocked', true)], ['Blocked', 'Bloqué']);
});

test('missing values show a dash, never an invented one', () => {
  assert.equal(guestsText({ adults: null, children: null }, false), DASH);
  assert.equal(guestsText({ adults: 5, children: 3 }, false), '5 adults, 3 children');
  assert.equal(guestsText({ adults: 1, children: 1 }, true), '1 adulte, 1 enfant');
  assert.equal(moneyText(null, false), DASH);
  assert.equal(moneyText(980, false), '€980');
  assert.equal(moneyText(980.5, false), '€980.50');
  assert.equal(languageText(null, false), DASH);
  assert.equal(languageText('fr', false), 'French');
  assert.equal(languageText('??', false), '??');
  assert.equal(dateText('2026-12-29', null, false).includes(':'), false);
  assert.match(dateText('2026-12-29', '16:00', false), /^Tue 29 Dec.*, 16:00$/);
  assert.equal(telHref(''), null);
  assert.equal(telHref('+33 6 00 00 00 03'), 'tel:+33600000003');
});

test('the edit form lists exactly what changes, old to new', () => {
  const form = toForm(booking);
  assert.deepEqual(diffForm(booking, form), { changes: [], invalid: [] });
  assert.deepEqual(diffForm(booking, { ...form, checkin_time: '18:00', adults: '4', children: '0', phone: '', notice: ' Cot ' }).changes, [
    { field: 'checkin_time', from: '16:00', to: '18:00', value: '18:00' },
    { field: 'adults', from: '5', to: '4', value: 4 },
    { field: 'phone', from: '+33 6 00 00 00 03', to: DASH, value: '' },
    { field: 'notice', from: DASH, to: 'Cot', value: 'Cot' },
  ]);
  assert.deepEqual(diffForm(booking, { ...form, checkout_time: '', adults: '0', phone: 'abc' }).invalid, ['checkout_time', 'adults', 'phone']);
});
