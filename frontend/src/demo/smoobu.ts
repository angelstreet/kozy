// Pretend Smoobu: the calls Kozy makes, answered from three extra tables of the demo database. Bookings, prices and
// messages changed in the demo are therefore read back exactly as they would be from the real one.
import type { Database, SqlValue } from 'sql.js';
import { addDays, daysBetween, parisTime } from './dates';
import { HOMES, nightPrice } from './homes';

export interface Reservation {
  id: number; type: string; arrival: string; departure: string; 'created-at': string;
  'guest-name': string; firstname: string; lastname: string; email: string; phone: string; adults: number; children: number;
  'check-in': string; 'check-out': string; price: number; 'price-paid': boolean; prepayment: number; 'prepayment-paid': boolean;
  deposit: number; 'deposit-paid': boolean; notice: string; language: string; 'reference-id': string; 'is-blocked-booking': boolean;
  channel: { id: number; name: string }; apartment: { id: number; name: string };
}

let db: Database;

export function connectSmoobu(database: Database) {
  db = database;
  db.exec(`
    CREATE TABLE IF NOT EXISTS demo_reservation (id INTEGER PRIMARY KEY, apartment INTEGER, arrival TEXT, departure TEXT, type TEXT, json TEXT);
    CREATE TABLE IF NOT EXISTS demo_rate (apartment INTEGER, date TEXT, price REAL, min_stay INTEGER, PRIMARY KEY (apartment, date));
    CREATE TABLE IF NOT EXISTS demo_message (id INTEGER PRIMARY KEY AUTOINCREMENT, reservation INTEGER, sender INTEGER, subject TEXT, body TEXT, created_at TEXT);
  `);
}

function rows(sql: string, args: SqlValue[] = []): Record<string, any>[] {
  const statement = db.prepare(sql, args);
  const out: Record<string, any>[] = [];
  while (statement.step()) out.push(statement.getAsObject());
  statement.free();
  return out;
}

const reservations = (where: string, args: SqlValue[] = []): Reservation[] =>
  rows(`SELECT json FROM demo_reservation WHERE ${where} ORDER BY arrival, id`, args).map((r) => JSON.parse(r.json));

export function saveReservation(r: Reservation) {
  db.run('INSERT OR REPLACE INTO demo_reservation (id, apartment, arrival, departure, type, json) VALUES (?, ?, ?, ?, ?, ?)',
    [r.id, r.apartment.id, r.arrival, r.departure, r.type, JSON.stringify(r)]);
}

const HOST = 2, GUEST = 1;
export function addMessage(reservation: number, from: 'guest' | 'host', body: string, at = parisTime(), subject = '') {
  db.run('INSERT INTO demo_message (reservation, sender, subject, body, created_at) VALUES (?, ?, ?, ?, ?)',
    [reservation, from === 'guest' ? GUEST : HOST, subject, body, at]);
}

const refuse = (status: number, detail: string) => Response.json({ status, title: 'Error', detail }, { status });

const taken = (apartment: number, from: string, to: string) =>
  reservations("apartment = ? AND type = 'reservation' AND arrival < ? AND departure > ?", [apartment, to, from]);

function page<T>(all: T[], number: number, size: number) {
  return { items: all.slice((number - 1) * size, number * size), count: Math.max(1, Math.ceil(all.length / size)) };
}

const CHANNELS: Record<number, string> = { 11: 'Blocked channel', 13: 'Direct booking' };

function list(q: URLSearchParams) {
  const where = ['departure >= ?', 'arrival <= ?'];
  const args: SqlValue[] = [q.get('from') || '0000', q.get('to') || '9999'];
  if (q.get('arrivalFrom')) { where.push('arrival >= ?'); args.push(q.get('arrivalFrom')); }
  if (q.get('arrivalTo')) { where.push('arrival <= ?'); args.push(q.get('arrivalTo')); }
  if (q.get('apartmentId')) { where.push('apartment = ?'); args.push(Number(q.get('apartmentId'))); }
  const all = reservations(where.join(' AND '), args);
  const number = Number(q.get('page')) || 1;
  const size = Number(q.get('page_size') || q.get('pageSize')) || 25;
  const { items, count } = page(all, number, size);
  return Response.json({ bookings: items, page: number, page_size: size, page_count: count, total: all.length });
}

function create(b: any) {
  const home = HOMES.find((h) => h.apartment === Number(b.apartmentId));
  if (!home) return refuse(400, 'Unknown apartment');
  if (taken(home.apartment, b.arrivalDate, b.departureDate).length) return refuse(400, 'The chosen dates are not available');
  const id = Number(rows('SELECT MAX(id) AS last FROM demo_reservation')[0].last) + 1;
  saveReservation({
    id, type: 'reservation', arrival: b.arrivalDate, departure: b.departureDate, 'created-at': parisTime().slice(0, 16),
    'guest-name': `${b.firstName || ''} ${b.lastName || ''}`.trim(), firstname: b.firstName || '', lastname: b.lastName || '',
    email: b.email || '', phone: b.phone || '', adults: Number(b.adults) || 0, children: Number(b.children) || 0,
    'check-in': b.arrivalTime || '16:00', 'check-out': b.departureTime || '11:00', price: Number(b.price) || 0, 'price-paid': false,
    prepayment: 0, 'prepayment-paid': false, deposit: 0, 'deposit-paid': false, notice: b.notice || '', language: 'fr', 'reference-id': '',
    'is-blocked-booking': b.channelId === 11, channel: { id: b.channelId, name: CHANNELS[b.channelId] || 'Direct booking' },
    apartment: { id: home.apartment, name: home.name },
  });
  return Response.json({ id }, { status: 201 });
}

function change(r: Reservation, b: any) {
  const fields: [string, keyof Reservation][] = [['arrivalTime', 'check-in'], ['departureTime', 'check-out'], ['adults', 'adults'],
    ['children', 'children'], ['guestPhone', 'phone'], ['notice', 'notice']];
  const next: any = { ...r };
  for (const [from, to] of fields) if (b[from] !== undefined) next[to] = b[from];
  saveReservation(next);
  return Response.json({ id: r.id });
}

function readRates(q: URLSearchParams) {
  const from = q.get('start_date')!, to = q.get('end_date')!;
  const data: Record<string, Record<string, unknown>> = {};
  for (const apartment of q.getAll('apartments[]').map(Number)) {
    const home = HOMES.find((h) => h.apartment === apartment);
    if (!home) continue;
    const own = new Map(rows('SELECT * FROM demo_rate WHERE apartment = ? AND date BETWEEN ? AND ?', [apartment, from, to]).map((r) => [r.date, r]));
    const stays = taken(apartment, from, addDays(to, 1));
    data[apartment] = {};
    for (let i = 0; i <= daysBetween(from, to); i++) {
      const date = addDays(from, i);
      data[apartment][date] = {
        price: own.get(date)?.price ?? nightPrice(home, date),
        min_length_of_stay: own.get(date)?.min_stay ?? (home.bedrooms > 2 ? 3 : 2),
        available: stays.some((s) => s.arrival <= date && s.departure > date) ? 0 : 1,
      };
    }
  }
  return Response.json({ data });
}

function writeRates(b: any) {
  for (const apartment of b.apartments) {
    for (const op of b.operations) {
      for (const range of op.dates as string[]) {
        const [from, to = from] = range.split(':');
        for (let i = 0; i <= daysBetween(from, to); i++) {
          db.run(`INSERT INTO demo_rate (apartment, date, price, min_stay) VALUES (?, ?, ?, ?) ON CONFLICT (apartment, date) DO UPDATE SET
            price = COALESCE(excluded.price, price), min_stay = COALESCE(excluded.min_stay, min_stay)`,
          [apartment, addDays(from, i), op.daily_price ?? null, op.min_length_of_stay ?? null]);
        }
      }
    }
  }
  return Response.json({ success: true });
}

function threads(q: URLSearchParams) {
  const all = rows(`SELECT m.*, r.json FROM demo_message m JOIN demo_reservation r ON r.id = m.reservation
    WHERE m.id = (SELECT MAX(id) FROM demo_message WHERE reservation = m.reservation) ORDER BY m.created_at DESC`).map((m) => {
    const r: Reservation = JSON.parse(m.json);
    return { booking: { id: r.id, guest_name: r['guest-name'] }, apartment: r.apartment, latest_message: { id: m.id, text_content: m.body, created_at: m.created_at } };
  });
  const { items, count } = page(all, Number(q.get('page_number')) || 1, Number(q.get('page_size')) || 25);
  return Response.json({ page_count: count, threads: items });
}

export function smoobu(method: string, url: URL, body: any): Response {
  const path = url.pathname.replace(/^\/api\//, '');
  if (path === 'me') return Response.json({ id: 1, firstName: 'Demo', lastName: 'Host', email: 'host@example.com' });
  if (path === 'apartments') return Response.json({ apartments: HOMES.map((h) => ({ id: h.apartment, name: h.name, type: 'apartment', capacity: h.capacity })) });
  if (path === 'rates') return method === 'POST' ? writeRates(body) : readRates(url.searchParams);
  if (path === 'threads') return threads(url.searchParams);
  if (path === 'reservations') return method === 'POST' ? create(body) : list(url.searchParams);

  const [, id, rest] = path.match(/^reservations\/(\d+)(?:\/(.+))?$/) || [];
  const [found] = id ? reservations('id = ?', [Number(id)]) : [];
  if (!found) return refuse(404, 'Not found');
  if (rest === 'messages') {
    return Response.json({ page_count: 1, messages: rows('SELECT * FROM demo_message WHERE reservation = ? ORDER BY id', [found.id])
      .map((m) => ({ id: m.id, subject: m.subject, message: m.body, type: m.sender })) });
  }
  if (rest === 'messages/send-message-to-guest') {
    addMessage(found.id, 'host', body.messageBody, parisTime(), body.subject || '');
    return Response.json({ id: found.id }, { status: 201 });
  }
  if (method === 'PUT') return change(found, body);
  if (method === 'DELETE') {
    saveReservation({ ...found, type: 'cancellation' });
    return Response.json({ success: true });
  }
  return Response.json(found);
}
