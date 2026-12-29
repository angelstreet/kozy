import db from '../db.js';
import { decryptApiKey } from '../encryption.js';
import { parseSmoobuCredentials, smoobuFetch, type SmoobuCredentials } from '../smoobu-client.js';
import type { SmoobuReservation } from '../smoobu-sync.js';

export type MessagingErrorCode =
  | 'smoobu_not_connected' | 'smoobu_auth' | 'smoobu_rate_limit' | 'smoobu_unavailable'
  | 'booking_not_found' | 'booking_not_smoobu' | 'invalid_request' | 'empty_text' | 'text_too_long';

/** An error the owner can act on: `code` is stable, the frontend translates it. */
export class MessagingError extends Error {
  constructor(public code: MessagingErrorCode, public status: 400 | 404 | 409 | 429 | 502, message: string) {
    super(message);
  }
}

const TIMEOUT_MS = 15_000;

export async function loadCredentials(userId: string): Promise<SmoobuCredentials | null> {
  const row = (await db.execute({ sql: 'SELECT smoobu_api_key_encrypted FROM user WHERE id = ?', args: [userId] })).rows[0] as any;
  return row?.smoobu_api_key_encrypted ? parseSmoobuCredentials(decryptApiKey(row.smoobu_api_key_encrypted)) : null;
}

export async function requireCredentials(userId: string): Promise<SmoobuCredentials> {
  const creds = await loadCredentials(userId);
  if (!creds) throw new MessagingError('smoobu_not_connected', 409, 'Smoobu API key not configured');
  return creds;
}

/** GET from Smoobu as JSON; failures become a MessagingError. */
export async function smoobuGet<T>(creds: SmoobuCredentials, path: string): Promise<T> {
  let res: Response;
  try {
    res = await smoobuFetch(creds, path, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new MessagingError('smoobu_unavailable', 502, 'Smoobu did not answer');
  }
  if (res.status === 401 || res.status === 403) throw new MessagingError('smoobu_auth', 502, `Smoobu refused the API key (${res.status})`);
  if (res.status === 404) throw new MessagingError('booking_not_found', 404, 'Booking not found');
  if (res.status === 429) throw new MessagingError('smoobu_rate_limit', 429, 'Smoobu rate limit reached');
  if (!res.ok) throw new MessagingError('smoobu_unavailable', 502, `Smoobu error ${res.status}`);
  try {
    return await res.json() as T;
  } catch {
    throw new MessagingError('smoobu_unavailable', 502, 'Smoobu sent an unreadable answer');
  }
}

/** The owner's Kozy properties by Smoobu apartment id. */
export async function ownedApartments(userId: string): Promise<Map<number, string>> {
  const rows = (await db.execute({
    sql: 'SELECT name, smoobu_apartment_id FROM property WHERE user_id = ? AND smoobu_apartment_id IS NOT NULL',
    args: [userId],
  })).rows as any[];
  return new Map(rows.map((r) => [Number(r.smoobu_apartment_id), String(r.name)]));
}

/**
 * The Smoobu reservation, only if this owner owns it: read with the owner's own key, and its apartment must be
 * one of the owner's properties. Anything else is "not found", so ids of other owners reveal nothing.
 */
export async function ownedReservation(
  userId: string, creds: SmoobuCredentials, smoobuId: number,
): Promise<{ reservation: SmoobuReservation; propertyName: string }> {
  if (!Number.isSafeInteger(smoobuId) || smoobuId <= 0) throw new MessagingError('booking_not_found', 404, 'Booking not found');
  const apartments = await ownedApartments(userId);
  if (!apartments.size) throw new MessagingError('booking_not_found', 404, 'Booking not found');
  const reservation = await smoobuGet<SmoobuReservation>(creds, `/api/reservations/${smoobuId}`);
  const propertyName = apartments.get(Number(reservation.apartment?.id));
  if (propertyName === undefined || Number(reservation.id) !== smoobuId) {
    throw new MessagingError('booking_not_found', 404, 'Booking not found');
  }
  return { reservation, propertyName };
}

/**
 * Smoobu reservation id for a link or a guest picker: a Kozy booking id, a Smoobu id, or "smoobu-<id>".
 * Synced Airbnb and Booking.com rows only keep the channel's own reference, so those are looked up in Smoobu by
 * apartment and arrival date. Does not prove ownership of a Smoobu id: follow with ownedReservation().
 */
export async function resolveBookingId(userId: string, creds: SmoobuCredentials, ref: string): Promise<number> {
  const prefixed = /^smoobu-(\d+)$/.exec(ref);
  if (prefixed) return Number(prefixed[1]);
  if (!/^\d+$/.test(ref)) throw new MessagingError('booking_not_found', 404, 'Booking not found');

  const row = (await db.execute({
    sql: `SELECT b.reference_id, b.checkin_date, p.smoobu_apartment_id FROM booking b
          JOIN property p ON p.id = b.property_id WHERE b.id = ? AND p.user_id = ?`,
    args: [Number(ref), userId],
  })).rows[0] as any;
  if (!row) return Number(ref);
  const reference = row.reference_id ? String(row.reference_id) : '';
  const own = /^smoobu-(\d+)$/.exec(reference);
  if (own) return Number(own[1]);
  if (!reference || !row.smoobu_apartment_id) {
    throw new MessagingError('booking_not_smoobu', 409, 'This booking does not come from Smoobu');
  }
  const query = new URLSearchParams({
    apartmentId: String(row.smoobu_apartment_id), arrivalFrom: String(row.checkin_date), arrivalTo: String(row.checkin_date), pageSize: '100',
  });
  const { bookings } = await smoobuGet<{ bookings?: SmoobuReservation[] }>(creds, `/api/reservations?${query}`);
  const match = (bookings || []).find((b) => b['reference-id'] === reference);
  if (!match) throw new MessagingError('booking_not_found', 404, 'Booking not found');
  return Number(match.id);
}
