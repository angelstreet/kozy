// The made-up guests: three years of past stays, the ones going on, and the next months.
import { addDays, daysBetween, parisTime } from './dates';
import { chance, HOMES, nightPrice, type Home } from './homes';
import type { Reservation } from './smoobu';

const GUESTS: [string, string, 'fr' | 'en'][] = [
  ['Camille', 'Moreau', 'fr'], ['Emma', 'Wilson', 'en'], ['Lucas', 'Garnier', 'fr'], ['Sophie', 'Lambert', 'fr'], ['James', 'Carter', 'en'],
  ['Nadia', 'Haddad', 'fr'], ['Tom', 'Baker', 'en'], ['Chloé', 'Fontaine', 'fr'], ['Marco', 'Rossi', 'en'], ['Inès', 'Roche', 'fr'],
  ['Hanna', 'Schmidt', 'en'], ['Paul', 'Mercier', 'fr'], ['Olivia', 'Brown', 'en'], ['Hugo', 'Perrin', 'fr'], ['Laura', 'Gomez', 'en'], ['Aïcha', 'Diallo', 'fr'],
];
const YEARS = 3;
const AHEAD_DAYS = 210;

export function makeStays(today: string): Reservation[] {
  const out: Omit<Reservation, 'id'>[] = [];
  HOMES.forEach((home, h) => {
    const roll = (what: string, date: string, max: number) => Math.floor(chance(what, home.apartment, date) * max);
    const length = (date: string) => 2 + roll('length', date, 4);
    const quiet = (date: string) => (['11', '01', '02'].includes(date.slice(5, 7)) ? 4 : 0);
    // Today, always something to try: the first home changes guests, the second one does tomorrow, the third is occupied.
    const start = addDays(today, [0, -2, -1][h]);
    let next = start;
    for (let first = true; next < addDays(today, AHEAD_DAYS); first = false) {
      const nights = first ? [4, 3, 4][h] : length(next);
      out.push(stay(home, next, addDays(next, nights), today));
      const wait = daysBetween(today, next) / 25; // the further away, the emptier
      next = addDays(next, nights + (first && h < 2 ? 0 : 1 + roll('gap', next, 3 + wait)));
    }
    let before = start;
    while (before > addDays(today, -365 * YEARS)) {
      const from = addDays(before, -length(before));
      out.push(stay(home, from, before, today));
      before = addDays(from, -roll('gap', from, 3 + quiet(from)));
    }
  });
  const all = out.sort((a, b) => a.arrival.localeCompare(b.arrival)).map((r, i) => ({ ...r, id: 700001 + i }));

  // One stay further out is a cancellation, and one is the owner's own.
  const later = all.filter((r) => r.arrival > addDays(today, 30));
  later[1].type = 'cancellation';
  Object.assign(later[3], {
    'guest-name': '', firstname: '', lastname: '', email: '', phone: '', adults: 0, children: 0, price: 0, notice: '',
    'reference-id': '', 'is-blocked-booking': true, channel: { id: 11, name: 'Blocked channel' },
  });
  return all;
}

function stay(home: Home, arrival: string, departure: string, today: string): Omit<Reservation, 'id'> {
  const roll = (what: string) => chance(what, home.apartment, arrival);
  const [firstname, lastname, language] = GUESTS[Math.floor(roll('guest') * GUESTS.length)];
  const pick = roll('channel');
  const channel = pick < 0.45 ? { id: 1, name: 'Airbnb' } : pick < 0.8 ? { id: 2, name: 'Booking.com' } : { id: 13, name: 'Direct booking' };
  const nights = daysBetween(arrival, departure);
  const yearsAgo = Math.max(0, daysBetween(arrival, today)) / 365;
  let price = home.cleaning;
  for (let i = 0; i < nights; i++) price += nightPrice(home, addDays(arrival, i));
  const adults = 1 + Math.floor(roll('adults') * Math.min(home.capacity, 5));
  const booked = addDays(arrival, -(3 + Math.floor(roll('lead') * 50)));
  return {
    type: 'reservation', arrival, departure,
    'created-at': `${booked < today ? booked : addDays(today, -1)} ${String(8 + Math.floor(roll('hour') * 12)).padStart(2, '0')}:20`,
    'guest-name': `${firstname} ${lastname}`, firstname, lastname,
    email: `${firstname}.${lastname}@example.com`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(),
    phone: `+336399800${String(10 + Math.floor(roll('phone') * 90))}`, // numbers kept for fiction in France
    adults, children: adults < home.capacity - 1 && roll('children') < 0.3 ? 1 : 0,
    'check-in': '16:00', 'check-out': '11:00', price: Math.round(price * 0.95 ** yearsAgo),
    'price-paid': arrival <= today || channel.id !== 13, prepayment: 0, 'prepayment-paid': false, deposit: 0, 'deposit-paid': false,
    notice: roll('notice') < 0.12 ? (language === 'fr' ? 'Arrivée tard le soir' : 'Late arrival') : '', language,
    'reference-id': channel.id === 1 ? `HM${Math.floor(roll('ref') * 36 ** 8).toString(36).toUpperCase().padStart(8, 'A')}`
      : channel.id === 2 ? String(4000000000 + Math.floor(roll('ref') * 900000000)) : '',
    'is-blocked-booking': false, channel, apartment: { id: home.apartment, name: home.name },
  };
}

export const daysAgo = (days: number, time: string) => `${addDays(parisTime().slice(0, 10), -days)} ${time}`;
