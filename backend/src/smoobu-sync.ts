import { MAX_STAY } from './pricing/engine.js';
import db from './db.js';
import { smoobuFetch, type SmoobuCredentials } from './smoobu-client.js';

export interface SmoobuReservation {
  id: number;
  type: string; // "reservation" or "cancellation"
  arrival: string; // "2026-02-20"
  departure: string; // "2026-02-25"
  'guest-name': string;
  'firstname': string;
  'lastname': string;
  email: string;
  phone: string;
  adults: number;
  children: number;
  'check-in': string; // "16:00"
  'check-out': string; // "10:00"
  price: number;
  'price-paid': boolean;
  prepayment: number;
  'prepayment-paid': boolean;
  deposit: number;
  'deposit-paid': boolean;
  notice: string;
  language: string; // "en", "fr", etc.
  channel: {
    id: number;
    name: string; // "Airbnb", "Booking.com"
    channel_id?: number; // the kind of channel, the same in every account; `id` is then this account's own number
  };
  'reference-id': string; // Airbnb/Booking.com booking ID
  'created-at'?: string; // "2026-02-01 14:30", Paris local
  'modified-at'?: string; // same format; the docs also spell it modifiedAt
  modifiedAt?: string;
  'is-blocked-booking'?: boolean;
  apartment: {
    id: number;
    name: string;
  };
}

export interface SmoobuApiResponse {
  bookings: SmoobuReservation[];
  page_size: number;
  page: number;
  page_count: number;
  total: number;
}

export interface SmoobuApartment {
  id: number;
  name: string;
  type: string;
  capacity: number;
}

export interface SmoobuApartmentsResponse {
  apartments: SmoobuApartment[];
}

/**
 * Fetch all apartments from Smoobu API
 * Docs: https://docs.smoobu.com/#get-apartments
 */
export async function fetchSmoobuApartments(creds: SmoobuCredentials): Promise<SmoobuApartment[]> {
  const response = await smoobuFetch(creds, '/api/apartments');

  if (!response.ok) {
    throw new Error(`Smoobu API error: ${response.status} ${response.statusText}`);
  }

  const data: SmoobuApartmentsResponse = await response.json();
  return data.apartments || [];
}

interface FetchOptions { lookbackDays?: number; showCancellation?: boolean; signal?: AbortSignal }

/** How far back a sync of the booking table looks (SMOOBU_SYNC_LOOKBACK_DAYS, 90 by default). */
export function syncLookbackDays(): number {
  const days = Number(process.env.SMOOBU_SYNC_LOOKBACK_DAYS);
  return Number.isInteger(days) && days > 0 ? days : 90;
}

/**
 * The reservations a sync of the booking table needs, cancelled ones included: without them a stay called off
 * keeps counting. `allHistory` is for a home that has no booking yet.
 */
export const fetchForSync = (creds: SmoobuCredentials, allHistory: boolean, signal?: AbortSignal) =>
  fetchSmoobuBookings(creds, allHistory, { lookbackDays: syncLookbackDays(), showCancellation: true, signal });

export async function hasNoBooking(propertyId: number): Promise<boolean> {
  const res = await db.execute({ sql: 'SELECT COUNT(*) as c FROM booking WHERE property_id = ?', args: [propertyId] });
  return Number((res.rows[0] as any).c) === 0;
}

/**
 * Fetch all reservations from Smoobu API
 * Docs: https://docs.smoobu.com/#get-bookings-api
 */
export async function fetchSmoobuBookings(creds: SmoobuCredentials, fullSync = false,
  { lookbackDays = 30, showCancellation = false, signal }: FetchOptions = {}): Promise<SmoobuReservation[]> {
  let fromDate: string;
  let toDate: string;
  
  if (fullSync) {
    fromDate = '2020-01-01';
    toDate = '2030-12-31';
  } else {
    const from = new Date();
    from.setDate(from.getDate() - lookbackDays);
    fromDate = from.toISOString().split('T')[0];
    const to = new Date();
    to.setMonth(to.getMonth() + 12);
    toDate = to.toISOString().split('T')[0];
  }

  const allBookings: SmoobuReservation[] = [];
  let page = 1;
  let pageCount = 1;

  while (page <= pageCount) {
    const response = await smoobuFetch(
      creds,
      `/api/reservations?from=${fromDate}&to=${toDate}&pageSize=100&page=${page}${showCancellation ? '&showCancellation=true' : ''}`,
      { signal },
    );

    if (!response.ok) {
      throw new Error(`Smoobu API error: ${response.status} ${response.statusText}`);
    }

    const data: SmoobuApiResponse = await response.json();
    allBookings.push(...(data.bookings || []));
    pageCount = data.page_count || 1;
    page++;
  }

  return allBookings;
}

/**
 * The query for the reservations that arrive on one day. `from` as well: with the arrival dates alone, Smoobu leaves out
 * a stay that has already ended (measured 2026-12-29), so an ended stay could not be found again.
 */
export const arrivingOn = (day: string) => ({ from: day, arrivalFrom: day, arrivalTo: day, pageSize: '100' });

/** How a Smoobu reservation is named in our booking table. */
export const referenceOf = (r: Pick<SmoobuReservation, 'id' | 'reference-id'>) => r['reference-id'] || `smoobu-${r.id}`;

/** A reservation that was called off: it held its nights from the day it was made until about its last change. */
export interface CancelledStay { reference: string; checkin: string; checkout: string; bookedOn: string | null; cancelledOn: string | null }
/** A reservation that stands: dates and money only, never who the guest is. `blocked` = an owner block.
 *  `closed` = the owner's own doing, not a guest from a booking site: a block, or a direct booking typed in to keep the
 *  dates, without a price or over a month long. Missing on a reading kept by an older version. */
export interface LiveStay { reference: string; checkin: string; checkout: string; price: number | null; blocked: boolean; closed?: boolean; bookedOn: string | null }
/**
 * stays = every reservation that stands, future ones and owner blocks included; days = booking day by reference;
 * calledOff = every reference that no longer stands; cancelled = the guests' stays among them, without the owner blocks
 * that were lifted: those were never demand.
 */
export interface BookingHistory { stays: LiveStay[]; days: Map<string, string>; calledOff: string[]; cancelled: CancelledStay[] }

const MAX_PAGES = 30;
/** Smoobu's own "Direct booking" channel, the same number in every account. */
const DIRECT_CHANNEL = 13;
/** For all the pages together: the caller has to answer within a minute, with or without these dates. */
export const BOOKING_HISTORY_MS = 15_000;
const dayOf = (stamp: string | undefined) => (stamp && /^\d{4}-\d{2}-\d{2}/.test(stamp) ? stamp.slice(0, 10) : null);
/**
 * The reservations of an apartment whose stay touches a period, with the day each was made (YYYY-MM-DD), and the
 * cancelled ones. Cancelled ones are asked for explicitly: whether Smoobu sends them by default is not documented.
 * Read only.
 */
export async function fetchBookingHistory(creds: SmoobuCredentials, apartment: number, from: string, to: string,
  withinMs = BOOKING_HISTORY_MS): Promise<BookingHistory> {
  const signal = AbortSignal.timeout(withinMs);
  const days = new Map<string, string>();
  const calledOff = new Set<string>();
  const cancelled: CancelledStay[] = [];
  const live = new Map<string, LiveStay>();
  for (let page = 1, pages = 1; page <= pages; page++) {
    if (page > MAX_PAGES) throw new Error('Smoobu reservations: too many pages');
    // `from`/`to`, not `arrivalFrom`/`arrivalTo`: without `from`, Smoobu only answers with stays from today on.
    const query = new URLSearchParams({ from, to, apartmentId: String(apartment), showCancellation: 'true',
      pageSize: '100', page: String(page) });
    const res = await smoobuFetch(creds, `/api/reservations?${query}`, { signal });
    if (!res.ok) throw new Error(`Smoobu API error: ${res.status} ${res.statusText}`);
    const data: SmoobuApiResponse = await res.json();
    for (const r of data.bookings || []) {
      if (r.apartment?.id !== apartment) continue;
      const reference = referenceOf(r), bookedOn = dayOf(r['created-at']);
      if (r.type === 'cancellation') {
        calledOff.add(reference);
        if (!r['is-blocked-booking']) cancelled.push({ reference, checkin: r.arrival, checkout: r.departure, bookedOn, cancelledOn: dayOf(r['modified-at'] ?? r.modifiedAt) });
      } else {
        const blocked = r['is-blocked-booking'] === true, price = Number(r.price) || null;
        const typedIn = (r.channel?.channel_id ?? r.channel?.id) === DIRECT_CHANNEL && (price === null || (Date.parse(r.departure) - Date.parse(r.arrival)) / 86_400_000 > MAX_STAY);
        live.set(reference, { reference, checkin: r.arrival, checkout: r.departure, price, blocked, closed: blocked || typedIn, bookedOn });
        if (bookedOn) days.set(reference, bookedOn);
      }
    }
    pages = data.page_count || 1;
  }
  // The same reference cancelled and live: the stay was made again, it stands.
  return { stays: [...live.values()], days,
    calledOff: [...calledOff].filter((r) => !live.has(r)), cancelled: cancelled.filter((c) => !live.has(c.reference)) };
}

/**
 * Helper: check if two dates are within 1 day of each other (handles timezone issues)
 */
function datesMatch(date1: string, date2: string): boolean {
  const d1 = new Date(date1);
  const d2 = new Date(date2);
  const diffMs = Math.abs(d1.getTime() - d2.getTime());
  const diffDays = diffMs / (1000 * 60 * 60 * 24);
  return diffDays <= 1;
}

/**
 * Match a booking from DB with Smoobu reservation by dates
 * Returns enriched booking data or null if no match
 * Uses fuzzy date matching (±1 day) to handle timezone/iCal parsing issues
 */
export function enrichBookingFromSmoobu(
  booking: any,
  smoobuReservations: SmoobuReservation[]
): Partial<SmoobuReservation> | null {
  // Match by arrival/departure dates (with 1-day tolerance for timezone issues)
  const match = smoobuReservations.find(
    (r) =>
      datesMatch(r.arrival, booking.checkin_date) && 
      datesMatch(r.departure, booking.checkout_date)
  );

  if (!match) return null;

  return {
    'guest-name': match['guest-name'] || undefined,
    email: match.email || undefined,
    phone: match.phone || undefined,
    adults: match.adults || 0,
    children: match.children || 0,
    'check-in': match['check-in'] || undefined,
    'check-out': match['check-out'] || undefined,
    price: match.price || 0,
    'price-paid': match['price-paid'] || false,
    prepayment: match.prepayment || 0,
    'prepayment-paid': match['prepayment-paid'] || false,
    deposit: match.deposit || 0,
    'deposit-paid': match['deposit-paid'] || false,
    notice: match.notice || undefined,
    language: match.language || undefined,
    channel: match.channel,
    'reference-id': match['reference-id'] || undefined,
    apartment: match.apartment,
  };
}

/**
 * Sync one home's bookings from Smoobu: UPSERT by reference_id, and mark the cancelled ones. Rows Smoobu no longer
 * sends (older than the lookback) stay untouched. A home with no booking yet gets the whole history.
 */
export async function syncSmoobuBookings(propertyId: number, creds: SmoobuCredentials, apartmentId?: number, fullSync = false) {
  const isFullSync = fullSync || await hasNoBooking(propertyId);
  const reservations = await fetchForSync(creds, isFullSync);
  return { ...await applyReservations(propertyId, reservations, apartmentId), mode: isFullSync ? 'full' : 'incremental' };
}

/** Write already fetched reservations to one home's bookings, all or nothing. */
export async function applyReservations(propertyId: number, reservations: SmoobuReservation[], apartmentId?: number) {
  // Cancellations first: a reference that is also live was made again, and the upsert below brings it back.
  const statements: { sql: string; args: any[] }[] = reservations.filter((r) => r.type === 'cancellation').map((r) => ({
    sql: `UPDATE booking SET status = 'cancelled' WHERE property_id = ? AND reference_id = ?`,
    args: [propertyId, referenceOf(r)],
  }));

  let live = reservations.filter((r) => r.type !== 'cancellation');
  if (apartmentId) {
    // Moved to another apartment in Smoobu: it no longer counts here. If this apartment has it too, the upsert below stands.
    for (const r of live) {
      if (!r.apartment?.id || r.apartment.id === Number(apartmentId)) continue;
      statements.push({ sql: `UPDATE booking SET status = 'cancelled' WHERE property_id = ? AND reference_id = ?`, args: [propertyId, referenceOf(r)] });
    }
    live = live.filter((r) => r.apartment?.id === Number(apartmentId));
  } else if (new Set(live.map((r) => r.apartment?.id)).size > 1) {
    live = []; // a home not linked to an apartment must not receive every apartment's stays
  }
  const byReference = new Map(live.map((r) => [referenceOf(r), r]));

  const existing = await db.execute({ sql: 'SELECT reference_id FROM booking WHERE property_id = ?', args: [propertyId] });
  const known = new Set(existing.rows.map((r: any) => String(r.reference_id)));
  let created = 0;
  let updated = 0;

  for (const [referenceId, reservation] of byReference) {
    const values = [
      reservation.arrival, reservation.departure,
      reservation['guest-name'] || null, reservation.email || null, reservation.phone || null,
      reservation.adults || null, reservation.children || null,
      reservation['check-in'] || null, reservation['check-out'] || null,
      reservation.price || null, reservation['price-paid'] ? 1 : 0,
      reservation.prepayment || null, reservation['prepayment-paid'] ? 1 : 0,
      reservation.deposit || null, reservation['deposit-paid'] ? 1 : 0,
      reservation.notice || null, reservation.language || null,
      reservation.channel?.name || null, reservation.apartment?.name || null,
      reservation.channel?.name?.toLowerCase() || 'smoobu',
    ];
    if (known.has(referenceId)) {
      statements.push({
        sql: `UPDATE booking SET checkin_date=?, checkout_date=?, guest_name=?,
          email=?, phone=?, adults=?, children=?, checkin_time=?, checkout_time=?,
          price=?, price_paid=?, prepayment=?, prepayment_paid=?, deposit=?, deposit_paid=?,
          notice=?, language=?, channel_name=?, apartment_name=?, source=?,
          status=CASE WHEN status = 'cancelled' THEN NULL ELSE status END
          WHERE property_id=? AND reference_id=?`,
        args: [...values, propertyId, referenceId],
      });
      updated++;
    } else {
      statements.push({
        sql: `INSERT INTO booking (
          checkin_date, checkout_date, guest_name,
          email, phone, adults, children, checkin_time, checkout_time,
          price, price_paid, prepayment, prepayment_paid, deposit, deposit_paid,
          notice, language, channel_name, apartment_name, source, property_id, reference_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [...values, propertyId, referenceId],
      });
      created++;
    }
  }
  if (statements.length) await db.batch(statements, 'write');

  return { source: 'smoobu', propertyId, smoobuReservations: byReference.size, created, updated };
}

/**
 * Sync all bookings for a property with Smoobu data (ENRICHMENT mode - legacy)
 * @param propertyId - Property ID in local DB
 * @param creds - Smoobu credentials
 * @param apartmentId - Optional Smoobu apartment ID to filter reservations
 */
export async function syncSmoobuData(propertyId: number, creds: SmoobuCredentials, apartmentId?: number) {
  // Fetch all Smoobu reservations
  let smoobuReservations = await fetchSmoobuBookings(creds);

  // Filter out cancellations
  smoobuReservations = smoobuReservations.filter(r => r.type !== 'cancellation');

  // Filter by apartment if specified
  if (apartmentId) {
    smoobuReservations = smoobuReservations.filter(r => r.apartment.id === apartmentId);
  }

  // Fetch all bookings for this property
  const bookingsResult = await db.execute({
    sql: 'SELECT * FROM booking WHERE property_id = ?',
    args: [propertyId],
  });

  const bookings = bookingsResult.rows as any[];
  let enrichedCount = 0;

  for (const booking of bookings) {
    const enrichedData = enrichBookingFromSmoobu(booking, smoobuReservations);

    if (enrichedData) {
      // Update booking with enriched data
      await db.execute({
        sql: `UPDATE booking SET
          guest_name = ?,
          email = ?,
          phone = ?,
          adults = ?,
          children = ?,
          checkin_time = ?,
          checkout_time = ?,
          price = ?,
          price_paid = ?,
          prepayment = ?,
          prepayment_paid = ?,
          deposit = ?,
          deposit_paid = ?,
          notice = ?,
          language = ?,
          channel_name = ?,
          reference_id = ?,
          apartment_name = ?
        WHERE id = ?`,
        args: [
          enrichedData['guest-name'] ?? null,
          enrichedData.email ?? null,
          enrichedData.phone ?? null,
          enrichedData.adults ?? null,
          enrichedData.children ?? null,
          enrichedData['check-in'] ?? null,
          enrichedData['check-out'] ?? null,
          enrichedData.price ?? null,
          enrichedData['price-paid'] ? 1 : 0,
          enrichedData.prepayment ?? null,
          enrichedData['prepayment-paid'] ? 1 : 0,
          enrichedData.deposit ?? null,
          enrichedData['deposit-paid'] ? 1 : 0,
          enrichedData.notice ?? null,
          enrichedData.language ?? null,
          enrichedData.channel?.name ?? null,
          enrichedData['reference-id'] ?? null,
          enrichedData.apartment?.name ?? null,
          booking.id,
        ],
      });

      enrichedCount++;
    }
  }

  return {
    propertyId,
    totalBookings: bookings.length,
    enrichedCount,
    smoobuReservationsFound: smoobuReservations.length,
  };
}
