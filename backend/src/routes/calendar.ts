import { Hono } from 'hono';
import db from '../db.js';
import { parisClock } from '../cleaning/engine.js';
import { loadCredentials } from '../messaging/access.js';
import { BLOCK_NOTE } from '../cleaning/plan.js';
import { smoobuFetch, type SmoobuCredentials } from '../smoobu-client.js';
import { idFromReference, isCount, ownedBooking, refusal, VALID } from './bookings.js';

// What the owner does from the calendar: add a booking, block or free dates, read and change prices.
// Smoobu first, our copy only once Smoobu has accepted.
const app = new Hono<{ Variables: { userId: string } }>();

/** Smoobu's channel ids (docs.smoobu.com, Channels). */
const DIRECT = { id: 13, name: 'Direct booking' };
const BLOCKED = { id: 11, name: 'Blocked channel' };
const MAX_NIGHTS = 366;
const TIMEOUT_MS = 20_000;

export async function ownedProperty(userId: string, id: string): Promise<any | null> {
  if (!/^\d+$/.test(id)) return null;
  return (await db.execute({
    sql: `SELECT id, name, address, user_id, smoobu_apartment_id, checkin_time, checkout_time FROM property WHERE id = ? AND (? OR user_id = ?)`,
    args: [Number(id), userId === 'dev-user' ? 1 : 0, userId],
  })).rows[0] ?? null;
}

const DAY = 86_400_000;
const isDate = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
/** The last night of a stay that leaves on `to`. */
const lastNight = (to: string) => new Date(Date.parse(to) - DAY).toISOString().slice(0, 10);

/** `from` = first night, `to` = the morning of departure. Names the wrong fields. */
function badDates(from: unknown, to: unknown): string[] {
  const bad = [!isDate(from) && 'from', !isDate(to) && 'to'].filter(Boolean) as string[];
  if (bad.length) return bad;
  if ((from as string) < parisClock(new Date()).date) return ['from'];
  const nights = (Date.parse(to as string) - Date.parse(from as string)) / DAY;
  return nights < 1 || nights > MAX_NIGHTS ? ['to'] : [];
}

const call = (creds: SmoobuCredentials, path: string, method = 'GET', body?: unknown) =>
  smoobuFetch(creds, path, { method, body, signal: AbortSignal.timeout(TIMEOUT_MS) });

export interface Night { date: string; price: number | null; min_stay: number | null; available: boolean }

export async function readNights(creds: SmoobuCredentials, apartment: number, from: string, to: string): Promise<Night[] | Response> {
  const query = new URLSearchParams({ start_date: from, end_date: lastNight(to), 'apartments[]': String(apartment) });
  const res = await call(creds, `/api/rates?${query}`);
  if (!res.ok) return res;
  const days = ((await res.json()) as any)?.data?.[apartment] ?? {};
  return Object.entries<any>(days).filter(([date]) => date >= from && date < to).sort(([a], [b]) => a.localeCompare(b))
    .map(([date, d]) => ({ date, price: d.price ?? null, min_stay: d.min_length_of_stay ?? null, available: Number(d.available) > 0 }));
}

type Ready = { property: any; apartment: number; creds: SmoobuCredentials };

/** The user's own property, linked to Smoobu, with the key; or the answer to send back. */
async function ready(c: any): Promise<Ready | Response> {
  const property = await ownedProperty(c.get('userId'), c.req.param('id'));
  if (!property) return c.json({ error: 'not_found' }, 404);
  if (!property.smoobu_apartment_id) return c.json({ error: 'not_in_smoobu' }, 409);
  const creds = await loadCredentials(c.get('userId'));
  if (!creds) return c.json({ error: 'no_smoobu_key' }, 409);
  return { property, apartment: Number(property.smoobu_apartment_id), creds };
}

const unreachable = (c: any, e: unknown) => {
  console.error('Smoobu calendar call failed:', e);
  return c.json({ error: 'smoobu_unreachable' }, 502);
};
const readBody = async (c: any): Promise<Record<string, unknown> | null> => {
  const body = await c.req.json().catch(() => null);
  return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
};

// Price, minimum stay and availability of each night.
app.get('/api/properties/:id/rates', async (c) => {
  const r = await ready(c);
  if (r instanceof Response) return r;
  const { from, to } = c.req.query();
  const fields = badDates(from, to);
  if (fields.length) return c.json({ error: 'invalid', fields }, 400);
  try {
    const nights = await readNights(r.creds, r.apartment, from, to);
    return nights instanceof Response ? c.json({ error: 'smoobu_refused', detail: await refusal(nights) }, 502) : c.json({ nights });
  } catch (e) {
    return unreachable(c, e);
  }
});

// Change the price, and the minimum stay when given, of every night in the range. Goes to every channel.
app.post('/api/properties/:id/rates', async (c) => {
  const r = await ready(c);
  if (r instanceof Response) return r;
  const body = await readBody(c);
  const fields = badDates(body?.from, body?.to);
  const price = body?.price;
  const minStay = body?.min_stay;
  if (!Number.isInteger(price) || (price as number) < 10 || (price as number) > 10_000) fields.push('price');
  if (minStay !== undefined && !isCount(minStay, 1)) fields.push('min_stay');
  if (fields.length) return c.json({ error: 'invalid', fields }, 400);
  try {
    const answer = await call(r.creds, '/api/rates', 'POST', {
      apartments: [r.apartment],
      operations: [{
        dates: [`${body!.from}:${lastNight(body!.to as string)}`], daily_price: price,
        ...(minStay !== undefined && { min_length_of_stay: minStay }),
      }],
    });
    return answer.ok ? c.json({ ok: true }) : c.json({ error: 'smoobu_refused', detail: await refusal(answer) }, 502);
  } catch (e) {
    return unreachable(c, e);
  }
});

const isText = (v: unknown, min: number, max: number) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
const RESERVATION: Record<string, (v: unknown) => boolean> = {
  first_name: (v) => isText(v, 1, 80),
  last_name: (v) => isText(v, 1, 80),
  adults: VALID.adults,
  children: VALID.children,
  // A direct booking without a price is an owner block everywhere in Kozy, so a real one needs its price.
  price: (v) => typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 100_000,
  phone: VALID.phone,
  email: (v) => typeof v === 'string' && v.length <= 200 && (v.trim() === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())),
  notice: VALID.notice,
};
const OPTIONAL = ['children', 'phone', 'email', 'notice'];

/** Creates it in Smoobu, then stores it under the reference the next sync looks for. */
async function create(c: any, kind: 'booking' | 'block'): Promise<Response> {
  const r = await ready(c);
  if (r instanceof Response) return r;
  const body = await readBody(c);
  const fields = badDates(body?.from, body?.to);
  for (const [k, ok] of Object.entries(RESERVATION)) {
    const wanted = kind === 'booking' ? !OPTIONAL.includes(k) : false;
    if (body?.[k] === undefined ? wanted : !(kind === 'booking' || k === 'notice') || !ok(body[k])) fields.push(k);
  }
  if (fields.length) return c.json({ error: 'invalid', fields }, 400);

  const from = body!.from as string;
  const to = body!.to as string;
  const text = (k: string) => String(body![k] ?? '').trim();
  const { property, apartment, creds } = r;
  const times = { arrivalTime: property.checkin_time || '16:00', departureTime: property.checkout_time || '12:00' };
  const send = (channelId: number, notice = text('notice')) => call(creds, '/api/reservations', 'POST', {
    apartmentId: apartment, channelId, arrivalDate: from, departureDate: to, ...times,
    ...(kind === 'booking' && {
      firstName: text('first_name'), lastName: text('last_name'), adults: body!.adults, children: body!.children ?? 0,
      price: body!.price, priceStatus: 0,
      ...(text('phone') && { phone: text('phone') }), ...(text('email') && { email: text('email') }),
    }),
    ...(notice && { notice }),
  });

  let channel = kind === 'booking' ? DIRECT : BLOCKED;
  let smoobuId: number;
  try {
    const nights = await readNights(creds, apartment, from, to);
    if (nights instanceof Response) return c.json({ error: 'smoobu_refused', detail: await refusal(nights) }, 502);
    if (nights.length !== (Date.parse(to) - Date.parse(from)) / DAY) return unreachable(c, 'availability missing for some nights');
    if (nights.some((n) => !n.available)) return c.json({ error: 'dates_taken' }, 409);

    let answer = await send(channel.id);
    let why = answer.ok ? '' : await refusal(answer);
    // Not every account has the blocked channel. A direct booking without a price is then how Smoobu users block dates.
    if (kind === 'block' && answer.status >= 400 && answer.status < 500 && /channel/i.test(why)) {
      // The note tells the cleaning planner that nobody stays.
      channel = DIRECT;
      answer = await send(channel.id, [BLOCK_NOTE, text('notice')].filter(Boolean).join(': '));
      why = answer.ok ? '' : await refusal(answer);
    }
    // On a server error we cannot know whether Smoobu kept it: the owner has to look.
    if (answer.status >= 500) return unreachable(c, why);
    if (!answer.ok) return c.json({ error: 'smoobu_refused', detail: why }, 502);
    smoobuId = Number(((await answer.json()) as any)?.id);
    if (!smoobuId) return unreachable(c, 'no reservation id in the answer');
  } catch (e) {
    return unreachable(c, e);
  }

  try {
    await db.execute({
      sql: `INSERT OR IGNORE INTO booking (property_id, reference_id, checkin_date, checkout_date, guest_name, email, phone,
              adults, children, checkin_time, checkout_time, price, price_paid, notice, channel_name, apartment_name, source)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
      args: [property.id, `smoobu-${smoobuId}`, from, to, `${text('first_name')} ${text('last_name')}`.trim() || null,
        text('email') || null, text('phone') || null, (body!.adults as number) ?? null, (body!.children as number) || null,
        times.arrivalTime, times.departureTime, (body!.price as number) ?? null, text('notice') || null,
        channel.name, property.name, channel.name.toLowerCase()],
    });
  } catch (e) {
    console.error('Saved in Smoobu, not yet in Kozy (the next sync adds it):', e);
  }
  return c.json({ ok: true }, 201);
}

app.post('/api/properties/:id/reservations', (c) => create(c, 'booking'));
app.post('/api/properties/:id/blocks', (c) => create(c, 'block'));

// Free the dates of an owner block. Smoobu is asked first what it is: a guest's booking is never cancelled here.
app.delete('/api/bookings/:id/block', async (c) => {
  const booking = await ownedBooking(c.get('userId'), c.req.param('id'));
  if (!booking) return c.json({ error: 'not_found' }, 404);
  const smoobuId = idFromReference(booking.reference_id || '');
  if (!smoobuId) return c.json({ error: 'not_a_block' }, 409);
  const creds = await loadCredentials(c.get('userId'));
  if (!creds) return c.json({ error: 'no_smoobu_key' }, 409);
  try {
    const found = await call(creds, `/api/reservations/${smoobuId}`);
    if (!found.ok) return c.json({ error: 'smoobu_refused', detail: await refusal(found) }, 502);
    const live = (await found.json()) as any;
    const channel = String(live.channel?.name || '').toLowerCase();
    // "Blocked channel auto" is made by Smoobu itself from a linked apartment: it would come back.
    // A direct booking with a guest's name or email is someone's stay, even without a price.
    const isBlock = (channel.includes('blocked') && !channel.includes('auto'))
      || (channel.includes('direct') && !Number(live.price) && !String(live['guest-name'] || '').trim() && !live.email);
    if (!isBlock || Number(live.apartment?.id) !== Number(booking.smoobu_apartment_id)) return c.json({ error: 'not_a_block' }, 409);
    const answer = await call(creds, `/api/reservations/${smoobuId}`, 'DELETE');
    if (!answer.ok) return c.json({ error: 'smoobu_refused', detail: await refusal(answer) }, 502);
  } catch (e) {
    return unreachable(c, e);
  }
  await db.execute({ sql: "UPDATE booking SET status = 'cancelled' WHERE id = ?", args: [booking.id] });
  return c.json({ ok: true });
});

export default app;
