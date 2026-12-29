import { test } from 'node:test';
import assert from 'node:assert/strict';
import { averageRate, bookedNights, guestStays, occupancyRate, periodCaption, isBlock, nightsInPeriod, revenueInPeriod, totalRevenue, ymd, type StayRecord } from './stays';

const stay = (checkin_date: string, checkout_date: string, price: number | null, more: Partial<StayRecord> = {}): StayRecord =>
  ({ property_id: 1, checkin_date, checkout_date, price, channel_name: 'Airbnb', guest_name: 'Test Guest', ...more });

const DEC = ['2026-12-01', '2027-01-01'] as const;
const JAN = ['2027-01-01', '2027-02-01'] as const;

test('revenue is the booking price, not nights times a rate', () => {
  assert.equal(totalRevenue([stay('2026-12-05', '2026-12-08', 420), stay('2026-12-10', '2026-12-11', 95.5)], ...DEC), 515.5);
});

test('a stay over two months counts once, in the month of the check-in', () => {
  const over = stay('2026-12-30', '2027-01-04', 500);
  assert.equal(revenueInPeriod(over, ...DEC), 500);
  assert.equal(revenueInPeriod(over, ...JAN), 0);
  assert.equal(nightsInPeriod(over, ...DEC), 2);
  assert.equal(nightsInPeriod(over, ...JAN), 3);
  assert.equal(revenueInPeriod(stay('2027-01-01', '2027-01-03', 200), ...DEC), 0);
});

test('month totals add up to the total of the longer period', () => {
  const stays = guestStays([stay('2026-12-05', '2026-12-08', 420), stay('2026-12-30', '2027-01-04', 500), stay('2027-01-10', '2027-01-12', 180)]);
  assert.equal(totalRevenue(stays, ...DEC) + totalRevenue(stays, ...JAN), totalRevenue(stays, DEC[0], JAN[1]));
});

test('owner blocks and cancelled bookings are left out; a paid direct booking stays', () => {
  const block = stay('2026-12-12', '2026-12-19', 0, { channel_name: 'Direct booking' });
  const direct = stay('2026-12-20', '2026-12-22', 210, { channel_name: 'Direct booking' });
  const cancelled = stay('2026-12-24', '2026-12-26', 300, { status: 'cancelled' });
  assert.equal(isBlock(block), true);
  assert.equal(isBlock(direct), false);
  assert.deepEqual(guestStays([block, direct, cancelled]), [direct]);
});

test('a calendar copy without a price gives way to the priced booking, whatever the order', () => {
  const priced = stay('2026-12-05', '2026-12-08', 420, { guest_name: null });
  const copy = stay('2026-12-05', '2026-12-08', null, { source: 'airbnb', channel_name: null });
  assert.deepEqual(guestStays([copy, priced]), [priced]);
  assert.deepEqual(guestStays([priced, copy]), [priced]);
});

test('two priced bookings on the same dates both count; without prices the one with a real name is kept', () => {
  const a = stay('2026-12-05', '2026-12-08', 420);
  const b = stay('2026-12-05', '2026-12-08', 390, { guest_name: 'Other Guest' });
  assert.equal(guestStays([a, b]).length, 2);
  const noise = stay('2026-12-05', '2026-12-08', null, { guest_name: 'Language: en' });
  const named = stay('2026-12-05', '2026-12-08', null);
  assert.deepEqual(guestStays([noise, named]), [named]);
  assert.equal(guestStays([a, { ...a, property_id: 2 }]).length, 2);
});

test('average rate uses full stays earned in the period and ignores unknown prices', () => {
  const stays = [stay('2026-11-28', '2026-12-03', 900), stay('2026-12-30', '2027-01-04', 500), stay('2026-12-10', '2026-12-12', null)];
  assert.equal(averageRate(stays, ...DEC), 100);
  assert.equal(averageRate([], ...DEC), 0);
});

test('ymd is the local date, also just after midnight', () => {
  assert.equal(ymd(new Date(2026, 11, 1, 0, 0)), '2026-12-01');
});

test('a booked night counts once per property', () => {
  const stays = [stay('2026-12-05', '2026-12-08', 100), stay('2026-12-07', '2026-12-09', 90), stay('2026-12-05', '2026-12-06', 80, { property_id: 2 })];
  assert.equal(bookedNights(stays, ...DEC), 5);
  assert.equal(occupancyRate(stays, 2, ...DEC), 8);
  assert.equal(occupancyRate(stays, 0, ...DEC), 0);
});

test('the period caption names the months covered, in the app language', () => {
  assert.equal(periodCaption(...DEC, 'en-GB'), 'December');
  assert.equal(periodCaption(...DEC, 'fr-FR'), 'décembre');
  assert.equal(periodCaption('2026-12-01', '2027-03-01', 'en-GB'), 'Dec 2026 – Feb 2027');
  assert.equal(periodCaption('2026-01-01', '2027-01-01', 'en-GB'), '2026');
});
