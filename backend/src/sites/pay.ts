import db from '../db.js';
import { loadCredentials } from '../messaging/access.js';
import { smoobuFetch, type SmoobuCredentials } from '../smoobu-client.js';
import { nightsFor } from '../routes/sites.js';
import { APP_URL, holding, requestById, requestPath, sendDue } from './requests.js';
import { stripe, StripeError } from './stripe.js';

const DIRECT = 13; // Smoobu's channel id for a direct booking
const STUCK_MS = 3 * 60_000;
const HOUR = 3_600_000;
const RUN_MS = 60_000;

const call = (creds: SmoobuCredentials, path: string, method = 'GET', body?: unknown) =>
  smoobuFetch(creds, path, { method, body, signal: AbortSignal.timeout(20_000) });
/** In the note of the reservation, to find it again when Smoobu made it but its answer got lost. */
const mark = (id: string) => `Kozy ${id}`;

async function findReservation(creds: SmoobuCredentials, r: any): Promise<number | null> {
  const query = new URLSearchParams({ from: r.checkin, to: r.checkout, 'apartments[]': String(r.smoobu_apartment_id), pageSize: '100' });
  const res = await call(creds, `/api/reservations?${query}`);
  if (!res.ok) throw new Error(`Smoobu ${res.status}`);
  const found = ((await res.json()) as any)?.bookings?.find((b: any) => b.type !== 'cancellation' && String(b.notice ?? '').includes(mark(r.id)));
  return found ? Number(found.id) : null;
}

/** Are the nights of a request still free, asked from Smoobu now? Null: no answer. */
export async function nightsFree(r: any): Promise<boolean | null> {
  const site = (await db.execute({ sql: 'SELECT s.*, p.user_id, p.smoobu_apartment_id FROM booking_site s JOIN property p ON p.id = s.property_id WHERE s.property_id = ?', args: [r.property_id] })).rows[0];
  const nights = await nightsFor(site, true, r.id, !!r.test);
  if (!nights) return null;
  const stay = nights.filter((n) => n.date >= r.checkin && n.date < r.checkout);
  return stay.length === (Date.parse(r.checkout) - Date.parse(r.checkin)) / 86_400_000 && stay.every((n) => n.free);
}

/** Books the nights in Smoobu. Null when Smoobu refuses; throws when nobody knows, to look again later. */
async function reserve(creds: SmoobuCredentials, r: any): Promise<number | null> {
  const res = await call(creds, '/api/reservations', 'POST', {
    apartmentId: Number(r.smoobu_apartment_id), channelId: DIRECT, arrivalDate: r.checkin, departureDate: r.checkout,
    arrivalTime: r.checkin_time || '16:00', departureTime: r.checkout_time || '12:00',
    firstName: r.first_name, lastName: r.last_name, email: r.email, phone: r.phone, adults: r.adults, children: r.children, language: r.lang,
    price: r.total, priceStatus: 1, notice: [r.message, mark(r.id)].filter(Boolean).join('\n'),
  });
  if (res.status === 400 || res.status === 409 || res.status === 422) return null;
  const id = res.ok && Number(((await res.json()) as any)?.id);
  if (!id) throw new Error(`Smoobu ${res.status}`);
  return id;
}

const finish = (id: string, status: 'confirmed' | 'gone' | 'failed') => db.execute({
  sql: `UPDATE booking_request SET status = ?, mail_due = ?, paid_at = ? WHERE id = ? AND status = 'booking'`,
  args: [status, status, status === 'confirmed' ? new Date().toISOString() : null, id],
});

/** Frees the blocked amount. Already freed counts as done. */
async function release(r: any): Promise<void> {
  const payment = await stripe(!!r.test, 'GET', `/payment_intents/${r.payment_id}`);
  // Never undo a payment that went through: it needs a person.
  if (payment.status === 'succeeded') throw new Error('already paid');
  if (payment.status !== 'canceled') await stripe(!!r.test, 'POST', `/payment_intents/${r.payment_id}/cancel`);
}

/**
 * Card blocked: book the nights, then take the money. Each step can run again, so a stop halfway is picked up by the next run.
 */
async function complete(r: any): Promise<void> {
  const creds = r.test ? null : await loadCredentials(r.user_id);
  if (!r.test && !creds) throw new Error('no Smoobu key');
  if (!r.smoobu_id) {
    let reservation = creds && await findReservation(creds, r);
    if (!reservation) {
      const open = await nightsFree(r);
      if (open === null) throw new Error('Smoobu gives no dates');
      if (open && creds) reservation = await reserve(creds, r);
      // A test books nothing: the nights stay on sale.
      if (!open || (creds && !reservation)) { await release(r); await finish(r.id, 'gone'); return; }
    }
    if (reservation) await db.execute({ sql: 'UPDATE booking_request SET smoobu_id = ? WHERE id = ?', args: [reservation, r.id] });
    r.smoobu_id = reservation;
  }
  try {
    await stripe(!!r.test, 'POST', `/payment_intents/${r.payment_id}/capture`);
  } catch (e) {
    if (!(e instanceof StripeError) || ![400, 402, 404].includes(e.status)) throw e; // maybe taken: look again later
    const payment = await stripe(!!r.test, 'GET', `/payment_intents/${r.payment_id}`);
    if (payment.status !== 'succeeded') {
      if (creds && r.smoobu_id) {
        const gone = await call(creds, `/api/reservations/${r.smoobu_id}`, 'DELETE');
        if (!gone.ok && gone.status !== 404) throw new Error(`Smoobu ${gone.status}`);
      }
      await release(r);
      await finish(r.id, 'failed');
      return;
    }
  }
  await finish(r.id, 'confirmed');
}

/** Looks at the payment of a request and does what is left to do. Safe to call at any time, from several servers at once. */
async function advance(id: string): Promise<void> {
  let r = await requestById(id);
  if (!r?.session_id || !['approved', 'lapsed', 'booking'].includes(r.status)) return;
  const now = new Date();
  if (r.status !== 'booking') {
    const session = await stripe(!!r.test, 'GET', `/checkout/sessions/${r.session_id}`, { expand: ['payment_intent'] });
    const payment = session.payment_intent;
    if (session.status !== 'complete' || payment?.status !== 'requires_capture') return;
    // One server takes it, and only while no other guest holds the nights.
    const claimed = await db.execute({
      sql: `UPDATE booking_request SET status = 'booking', claimed_at = ?, began_at = ?, payment_id = ?, customer_id = ?, mail_due = NULL WHERE id = ? AND status IN ('approved', 'lapsed')
            AND NOT EXISTS (SELECT 1 FROM booking_request o WHERE o.property_id = booking_request.property_id AND o.id != booking_request.id AND o.test <= booking_request.test
              AND ${holding('o')} AND o.checkin < booking_request.checkout AND o.checkout > booking_request.checkin)`,
      args: [now.toISOString(), now.toISOString(), payment.id, session.customer ?? null, id],
    });
    if (!claimed.rowsAffected) {
      r = await requestById(id);
      if (r.status !== 'approved' && r.status !== 'lapsed') return; // another server has it
      // Paid too late, the nights went to someone else.
      await release({ ...r, payment_id: payment.id });
      await db.execute({ sql: "UPDATE booking_request SET status = 'gone', mail_due = 'gone', payment_id = ? WHERE id = ? AND status IN ('approved', 'lapsed')", args: [payment.id, id] });
      return;
    }
  } else {
    // Left halfway by a server that stopped. A recent one is still being worked on.
    const again = await db.execute({
      sql: "UPDATE booking_request SET claimed_at = ? WHERE id = ? AND status = 'booking' AND claimed_at < ?",
      args: [now.toISOString(), id, new Date(now.getTime() - STUCK_MS).toISOString()],
    });
    if (!again.rowsAffected) return;
  }
  await complete(await requestById(id));
}

export async function settle(id: string): Promise<void> {
  try {
    await advance(id);
  } finally {
    // The guest first, then the owner: each email names the next one.
    await sendDue(id);
    await sendDue(id);
  }
}

/** The page of Stripe where the guest pays. The card is only blocked there. Null when this payment is already made. */
export async function payPage(r: any, home: string): Promise<string | null> {
  const test = !!r.test;
  if (r.session_id) {
    const old = await stripe(test, 'GET', `/checkout/sessions/${r.session_id}`);
    if (old.status === 'open') return old.url;
    if (old.status === 'complete') return null;
  }
  const back = APP_URL + requestPath(r, 'guest');
  const session = await stripe(test, 'POST', '/checkout/sessions', {
    mode: 'payment', locale: r.lang, customer_email: r.email, customer_creation: 'always', allowed_payment_method_types: ['card'],
    line_items: [{ quantity: 1, price_data: { currency: 'eur', unit_amount: r.total * 100, product_data: { name: `${home}, ${r.checkin} → ${r.checkout}` } } }],
    // The deposit is blocked on the same card later, when the guest is not there.
    payment_intent_data: { capture_method: 'manual', setup_future_usage: 'off_session', receipt_email: r.email, metadata: { request: r.id } },
    ...(r.deposit && { custom_text: { submit: { message: r.lang === 'fr' ? `Caution : ${r.deposit} € bloqués sur cette carte la veille de l’arrivée, libérés le lendemain du départ.`
      : `Deposit: €${r.deposit} held on this card the day before arrival, released the day after departure.` } } }),
    // Stripe wants at least half an hour.
    expires_at: Math.floor(Math.max(Date.parse(r.pay_by), Date.now() + 31 * 60_000) / 1000),
    success_url: `${back}&paid=1`, cancel_url: back,
  });
  // Two clicks at once: only the first page counts, so that nobody pays on a page we do not know.
  const kept = await db.execute({ sql: 'UPDATE booking_request SET session_id = ? WHERE id = ? AND session_id IS ?', args: [session.id, r.id, r.session_id ?? null] });
  if (kept.rowsAffected) return session.url;
  await stripe(test, 'POST', `/checkout/sessions/${session.id}/expire`);
  return payPage(await requestById(r.id), home);
}

/** Every ten minutes: payments whose guest closed the page, or that a server left halfway. */
export async function runPayments(): Promise<void> {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const open = (await db.execute({
    sql: `SELECT id FROM booking_request WHERE session_id IS NOT NULL AND (status IN ('approved', 'booking') OR (status = 'lapsed' AND pay_by > ?)) ORDER BY claimed_at`,
    args: [ago(48 * HOUR)],
  })).rows;
  const stop = Date.now() + RUN_MS;
  for (const { id } of open) {
    if (Date.now() > stop) break;
    await settle(String(id)).catch((e) => console.error(`booking payment ${id}: ${e?.message}`));
  }
  await db.execute({ sql: "UPDATE booking_request SET mail_due = 'stuck', began_at = NULL WHERE status = 'booking' AND began_at < ?", args: [ago(HOUR)] });
}
