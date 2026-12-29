import { Hono } from 'hono';
import db from '../db.js';
import { loadCredentials } from '../messaging/access.js';
import { smoobuFetch, type SmoobuCredentials } from '../smoobu-client.js';
import { arrivingOn } from '../smoobu-sync.js';

const app = new Hono<{ Variables: { userId: string } }>();

/** The booking when it sits in one of the user's own properties, else null. */
export async function ownedBooking(userId: string, id: string): Promise<any | null> {
  if (!/^\d+$/.test(id)) return null;
  const row = (await db.execute({
    sql: `SELECT b.*, p.name AS property_name, p.color AS property_color, p.smoobu_apartment_id
          FROM booking b JOIN property p ON p.id = b.property_id
          WHERE b.id = ? AND (? OR p.user_id = ?)`,
    args: [Number(id), userId === 'dev-user' ? 1 : 0, userId],
  })).rows[0];
  return row ? { ...row } : null;
}

/** Reservation id for bookings stored as "smoobu-<id>"; others carry the Airbnb or Booking.com reference. */
export function idFromReference(reference: string): number | null {
  const m = /^smoobu-(\d+)$/.exec(reference);
  return m ? Number(m[1]) : null;
}

/** The cleaning after a booking, if there is one. */
export async function cleaningAfter(booking: any) {
  const smoobuId = idFromReference(booking.reference_id || '');
  // Tasks built from Smoobu carry its reservation id. When we only know the channel's reference, the cleaning is
  // the one on the check-out day: a property has a single check-out per day.
  return (await db.execute({
    sql: `SELECT ct.id, ct.date, ct.status, ct.start_time, cl.name AS cleaner_name
          FROM cleaning_task ct LEFT JOIN cleaner cl ON cl.id = ct.assigned_to
          WHERE ct.property_id = ? AND (ct.booking_id = ? OR ct.booking_ref = ?
            OR (? AND ct.booking_id IS NULL AND ct.date = ?))
          ORDER BY ct.booking_id = ? DESC, ct.id LIMIT 1`,
    args: [booking.property_id, booking.id, smoobuId === null ? null : String(smoobuId),
      smoobuId === null ? 1 : 0, booking.checkout_date, booking.id],
  })).rows[0] ?? null;
}

// One booking with every stored field and the cleaning after it, if there is one.
app.get('/api/bookings/:id', async (c) => {
  const booking = await ownedBooking(c.get('userId'), c.req.param('id'));
  if (!booking) return c.json({ error: 'not_found' }, 404);
  return c.json({ ...booking, cleaning: await cleaningAfter(booking) });
});

type Field = 'checkin_time' | 'checkout_time' | 'adults' | 'children' | 'phone' | 'notice';

/** Our column → field of "Update Booking" (docs.smoobu.com). Nothing else can be edited, dates and price included. */
const SMOOBU_FIELD: Record<Field, string> = {
  checkin_time: 'arrivalTime', checkout_time: 'departureTime', adults: 'adults', children: 'children',
  phone: 'guestPhone', notice: 'notice',
};

const isTime = (v: unknown) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
export const isCount = (v: unknown, min: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= 50;
export const VALID: Record<Field, (v: unknown) => boolean> = {
  checkin_time: isTime,
  checkout_time: isTime,
  adults: (v) => isCount(v, 1),
  children: (v) => isCount(v, 0),
  phone: (v) => typeof v === 'string' && v.length <= 30 && (v.trim() === '' || /^\+?[\d\s().\-/]{4,}$/.test(v.trim())),
  notice: (v) => typeof v === 'string' && v.length <= 2000,
};

/** Finds the reservation id behind an Airbnb or Booking.com reference. Null unless exactly one matches. */
async function findSmoobuId(creds: SmoobuCredentials, booking: any): Promise<number | null> {
  const query = new URLSearchParams(arrivingOn(String(booking.checkin_date).slice(0, 10)));
  if (booking.smoobu_apartment_id) query.set('apartmentId', String(booking.smoobu_apartment_id));
  const res = await smoobuFetch(creds, `/api/reservations?${query}`);
  if (!res.ok) throw new Error(`Smoobu reservations: ${res.status}`);
  const { bookings = [] } = await res.json() as { bookings?: any[] };
  const found = bookings.filter((r) => r['reference-id'] === booking.reference_id);
  return found.length === 1 ? Number(found[0].id) : null;
}

/** Smoobu's own words for a refusal, e.g. its validation messages. */
export async function refusal(res: Response): Promise<string> {
  const body = await res.json().catch(() => null) as any;
  const messages = Object.values(body?.validation_messages ?? {})
    .flatMap((m) => (m && typeof m === 'object' ? Object.values(m) : [m])).map(String);
  return (messages.join(' ') || body?.detail || `HTTP ${res.status}`).slice(0, 300);
}

// Edit a booking: Smoobu first, our copy only once Smoobu has accepted.
app.patch('/api/bookings/:id', async (c) => {
  const userId = c.get('userId');
  const booking = await ownedBooking(userId, c.req.param('id'));
  if (!booking) return c.json({ error: 'not_found' }, 404);

  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid', fields: [] }, 400);
  const invalid = Object.entries(body)
    .filter(([k, v]) => !Object.hasOwn(VALID, k) || !VALID[k as Field](v)).map(([k]) => k);
  if (invalid.length) return c.json({ error: 'invalid', fields: invalid }, 400);

  const changes = (Object.entries(body) as Array<[Field, string | number]>)
    .map(([k, v]): [Field, string | number] => [k, typeof v === 'string' ? v.trim() : v])
    .filter(([k, v]) => v !== (booking[k] ?? (k === 'children' ? 0 : '')));
  if (!changes.length) return c.json({ error: 'nothing_to_change' }, 400);

  if (!booking.reference_id) return c.json({ error: 'not_in_smoobu' }, 409);
  const creds = await loadCredentials(userId);
  if (!creds) return c.json({ error: 'no_smoobu_key' }, 409);

  let answer: Response;
  try {
    const smoobuId = idFromReference(booking.reference_id) ?? await findSmoobuId(creds, booking);
    if (!smoobuId) return c.json({ error: 'smoobu_not_found' }, 409);
    answer = await smoobuFetch(creds, `/api/reservations/${smoobuId}`, {
      method: 'PUT',
      body: Object.fromEntries(changes.map(([k, v]) => [SMOOBU_FIELD[k], v])),
    });
  } catch (e) {
    console.error('Smoobu booking update failed:', e);
    return c.json({ error: 'smoobu_unreachable' }, 502);
  }
  if (!answer.ok) return c.json({ error: 'smoobu_refused', detail: await refusal(answer) }, 502);

  await db.execute({
    sql: `UPDATE booking SET ${changes.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`,
    args: [...changes.map(([, v]) => (v === '' ? null : v)), booking.id],
  });
  return c.json(await ownedBooking(userId, String(booking.id)));
});

export default app;
