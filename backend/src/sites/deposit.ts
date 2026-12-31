import db from '../db.js';
import { loadCredentials } from '../messaging/access.js';
import { addDays, parisToUtc } from '../messaging/schedule.js';
import { stillBooked } from './pay.js';
import { APP_URL, requestById, requestPath, sendDue } from './requests.js';
import { stripe, StripeError } from './stripe.js';

const HOUR = 3_600_000;
const LEASE_MS = 4 * 60_000;
const RUN_MS = 45_000;
const RENEW_MS = 24 * HOUR; // a block is made again in its last day
const SETTLED_MS = 2 * 60_000; // by then Stripe has finished a call whose answer was lost
const FAILS = 6; // about an hour without an answer
const SHORTEST_MS = 4 * 24 * HOUR; // if Stripe does not say how long it holds

/** When each thing happens, in Paris time. */
export const moments = (r: { checkin: string; checkout: string }) => ({
  hold: parisToUtc(addDays(r.checkin, -1), '08:00').getTime(),
  arrival: parisToUtc(r.checkin, '08:00').getTime(),
  remind: parisToUtc(r.checkout, '18:00').getTime(),
  release: parisToUtc(addDays(r.checkout, 1), '18:00').getTime(),
});

/** Stripe said no, as opposed to no answer: then nobody knows, and it is asked again. */
const refusedBy = (e: unknown) => e instanceof StripeError && [400, 402, 404].includes(e.status);

const set = (id: string, values: Record<string, unknown>) => db.execute({
  sql: `UPDATE booking_request SET ${Object.keys(values).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, args: [...Object.values(values), id] as any[],
});
/** A new state, and who to tell about it. */
const become = (id: string, status: string, guest: string | null, owner: string | null, more: Record<string, unknown> = {}) => set(id, {
  deposit_status: status, deposit_at: new Date().toISOString(), deposit_due: guest, deposit_tried: null, deposit_owner_due: owner, deposit_owner_tried: null, ...more,
});

/** One server at a time works on a deposit. False: another one has it. */
async function alone(id: string, work: (r: any) => Promise<void>): Promise<boolean> {
  const mine = new Date().toISOString();
  const got = await db.execute({
    sql: "UPDATE booking_request SET deposit_lease = ? WHERE id = ? AND status = 'confirmed' AND deposit > 0 AND (deposit_lease IS NULL OR deposit_lease < ?)",
    args: [mine, id, new Date(Date.now() - LEASE_MS).toISOString()],
  });
  if (!got.rowsAffected) return false;
  try {
    await work(await requestById(id));
  } finally {
    await db.execute({ sql: 'UPDATE booking_request SET deposit_lease = NULL WHERE id = ? AND deposit_lease = ?', args: [id, mine] });
  }
  return true;
}

const until = (payment: any) => {
  const end = Number(payment.latest_charge?.payment_method_details?.card?.capture_before);
  return new Date(end ? end * 1000 : Date.now() + SHORTEST_MS).toISOString();
};

/** Frees one block. One that ended by itself, or was used, stays as it is. */
async function free(r: any, payment: string): Promise<void> {
  const { status } = await stripe(!!r.test, 'GET', `/payment_intents/${payment}`);
  if (status !== 'canceled' && status !== 'succeeded') await stripe(!!r.test, 'POST', `/payment_intents/${payment}/cancel`);
}

/** The block of a try whose answer never came, if Stripe made it. Too soon to say: an error, and the next run looks again. */
async function lostBlock(r: any): Promise<any | null> {
  if (Date.now() - Date.parse(r.deposit_trying) < SETTLED_MS) throw new Error('last try may still be running');
  const made = await stripe(!!r.test, 'GET', '/payment_intents', { customer: r.customer_id, limit: 100, created: { gte: Math.floor(Date.parse(r.deposit_trying) / 1000) - 300 } });
  const mine = made.data.find((p: any) => p.metadata?.deposit === r.id && p.metadata?.try === String(r.deposit_try) && p.status !== 'canceled');
  return mine ? stripe(!!r.test, 'GET', `/payment_intents/${mine.id}`, { expand: ['latest_charge'] }) : null;
}

/** Before anything else than blocking: such a block is not wanted any more. */
async function forgetTry(r: any): Promise<void> {
  const payment = await lostBlock(r);
  if (payment) await free(r, payment.id);
  await set(r.id, { deposit_trying: null });
}

/** Blocks the amount on the card of the booking, without the guest. The new block comes before the old one goes. */
async function hold(r: any, now: number): Promise<void> {
  const renewing = r.deposit_status === 'held';
  try {
    let payment = r.deposit_trying ? await lostBlock(r) : null;
    if (!r.test) {
      const creds = await loadCredentials(r.user_id);
      if (!creds) throw new Error('no Smoobu key');
      if (r.smoobu_id && !await stillBooked(creds, r.smoobu_id)) {
        if (payment) await free(r, payment.id);
        if (r.deposit_id) await free(r, r.deposit_id);
        await become(r.id, 'skipped', null, null, { deposit_trying: null });
        return;
      }
    }
    if (payment && payment.status !== 'requires_capture') {
      await free(r, payment.id);
      payment = null;
    }
    if (!payment) {
      const card = await stripe(!!r.test, 'GET', `/payment_intents/${r.deposit_id ?? r.payment_id}`);
      // Written down first: if the answer is lost, the next run looks for this block before it makes another.
      const number = r.deposit_try + 1;
      await set(r.id, { deposit_try: number, deposit_trying: new Date().toISOString() });
      try {
        payment = await stripe(!!r.test, 'POST', '/payment_intents', {
          amount: r.deposit * 100, currency: 'eur', customer: card.customer, payment_method: card.payment_method, allowed_payment_method_types: ['card'],
          capture_method: 'manual', confirm: true, off_session: true, metadata: { deposit: r.id, try: number }, expand: ['latest_charge'],
        }, `${r.id}-deposit-${number}`);
      } catch (e) {
        if (!(e instanceof StripeError && e.status === 402)) throw e; // a fault of ours or of Stripe, not of the card
        console.error(`deposit ${r.id}: ${e.message}`);
      }
      if (payment?.status !== 'requires_capture') {
        if (payment) await free(r, payment.id);
        await become(r.id, 'refused', 'refused', 'unheld', { deposit_trying: null, deposit_fails: 0 });
        return;
      }
    }
    const held = { deposit_id: payment.id, deposit_until: until(payment), deposit_old: r.deposit_id ?? null, deposit_trying: null, deposit_fails: 0 };
    if (renewing) await set(r.id, held); // nothing new for anybody
    else await become(r.id, 'held', 'held', null, held);
  } catch (e) {
    // Not the card's fault: tried again every ten minutes. The owner is told once, on the day of arrival or if a renewal keeps failing.
    const fails = r.deposit_fails + 1;
    await set(r.id, { deposit_fails: fails });
    if (fails >= FAILS && !r.deposit_told && (renewing || now >= moments(r).arrival)) {
      await set(r.id, { deposit_told: new Date().toISOString(), deposit_at: new Date().toISOString(), deposit_owner_due: 'waiting', deposit_owner_tried: null });
    }
    throw e;
  }
  if (r.deposit_id) await dropOld({ ...r, deposit_old: r.deposit_id });
}

async function dropOld(r: any): Promise<void> {
  await free(r, r.deposit_old);
  await set(r.id, { deposit_old: null });
}

/** Did the guest block the amount with another card? */
async function readPage(r: any): Promise<void> {
  const page = await stripe(!!r.test, 'GET', `/checkout/sessions/${r.deposit_session}`, { expand: ['payment_intent.latest_charge'] });
  const wanted = r.deposit_status === 'refused';
  // The guest may have opened a newer page meanwhile: that one stays.
  const clear = () => db.execute({ sql: 'UPDATE booking_request SET deposit_session = NULL WHERE id = ? AND deposit_session = ?', args: [r.id, r.deposit_session] });
  if (page.status === 'open') {
    if (wanted) return;
    await stripe(!!r.test, 'POST', `/checkout/sessions/${r.deposit_session}/expire`);
  } else if (page.status === 'complete' && page.payment_intent?.status === 'requires_capture') {
    if (wanted) {
      // `alone` keeps other servers out, and a new page is only made once this one is over: see depositPage.
      await become(r.id, 'held', 'held', 'fixed', { deposit_id: page.payment_intent.id, deposit_until: until(page.payment_intent), deposit_old: r.deposit_id ?? null });
      await clear();
      return;
    }
    // The owner decided otherwise meanwhile. Not if it is the block in use: then only the note of the page was left.
    if (page.payment_intent.id !== r.deposit_id) await free(r, page.payment_intent.id);
  }
  await clear();
}

/** Takes the part the owner keeps; Stripe frees the rest. Can run again after a lost answer. */
async function take(r: any): Promise<void> {
  const read = () => stripe(!!r.test, 'GET', `/payment_intents/${r.deposit_id}`);
  let payment = await read();
  if (payment.status === 'requires_capture') {
    try {
      payment = await stripe(!!r.test, 'POST', `/payment_intents/${r.deposit_id}/capture`, { amount_to_capture: r.deposit_kept * 100 });
    } catch (e) {
      if (!refusedBy(e)) throw e;
      payment = await read();
    }
  }
  if (payment.status === 'succeeded') await become(r.id, 'kept', 'kept', null);
  else if (payment.status === 'canceled') await become(r.id, 'lost', 'released', 'lost', { deposit_kept: null, deposit_reason: null, deposit_photos: null });
  else throw new Error(`deposit is ${payment.status}`);
}

async function letGo(r: any, status = 'released'): Promise<void> {
  if (r.deposit_id) await free(r, r.deposit_id);
  await become(r.id, status, status === 'released' ? 'released' : null, null);
}

/** Is an amount blocked now? Also true when a renewal was refused and the block before it still runs. */
export const live = (r: any, now = Date.now()) => !!r.deposit_id && (r.deposit_status === 'held' || (r.deposit_status === 'refused' && Date.parse(r.deposit_until) > now));

/** What the clock asks for now. */
function next(r: any, now: number): 'take' | 'end' | 'release' | 'hold' | 'remind' | null {
  const at = moments(r), s = r.deposit_status;
  if (s === 'keeping') return 'take';
  if (s === null) return now >= at.remind ? 'end' : now >= at.hold ? 'hold' : null;
  if (s === 'waived' || (s === 'refused' && !live(r, now))) return now >= at.release ? 'end' : null;
  if (s !== 'held' && s !== 'refused') return null;
  if (now >= at.release) return 'release';
  const ends = Date.parse(r.deposit_until);
  if (s === 'held' && ends < at.release + HOUR && ends - now < RENEW_MS) return 'hold';
  return now >= at.remind && !r.deposit_reminded ? 'remind' : null;
}

/** Brings one deposit to where it should be now. */
export async function settleDeposit(id: string, now = Date.now()): Promise<void> {
  try {
    await alone(id, async (r) => {
      if (r.deposit_old) { await dropOld(r); r = await requestById(id); }
      if (r.deposit_session) { await readPage(r); r = await requestById(id); }
      if (r.deposit_old) { await dropOld(r); r = await requestById(id); }
      const step = next(r, now);
      if (r.deposit_trying && step !== 'hold') await forgetTry(r);
      if (step === 'take') await take(r);
      if (step === 'hold') await hold(r, now);
      if (step === 'release') await letGo(r);
      if (step === 'end') await letGo(r, 'ended');
      if (step === 'remind') await set(id, { deposit_reminded: new Date().toISOString(), deposit_at: new Date().toISOString(), deposit_owner_due: 'ending', deposit_owner_tried: null });
    });
  } finally {
    await sendDue(id);
  }
}

/** Every ten minutes. */
export async function runDeposits(now = Date.now()): Promise<void> {
  const soon = new Date(now + 48 * HOUR).toISOString().slice(0, 10);
  const open = (await db.execute({
    sql: `SELECT * FROM booking_request WHERE status = 'confirmed' AND deposit > 0 AND (deposit_old IS NOT NULL OR deposit_trying IS NOT NULL OR deposit_session IS NOT NULL OR deposit_status = 'keeping'
          OR ((deposit_status IS NULL OR deposit_status IN ('held', 'refused', 'waived')) AND checkin <= ?)) ORDER BY deposit_at`, args: [soon],
  })).rows as any[];
  const stop = Date.now() + RUN_MS;
  for (const r of open) {
    if (Date.now() > stop) break;
    if (!r.deposit_old && !r.deposit_session && !r.deposit_trying && !next(r, now)) continue;
    await settleDeposit(String(r.id), now).catch((e) => console.error(`deposit ${r.id}: ${e?.message}`));
  }
}

/** Can the owner still keep a part? From the day of arrival, while the block lasts. */
export const canKeep = (r: any, now = Date.now()) => r.status === 'confirmed' && live(r, now)
  && Date.parse(r.deposit_until) > now && now >= moments(r).arrival;
export const canRelease = (r: any, now = Date.now()) => r.status === 'confirmed' && live(r, now);
/** Let the guest in without a deposit. */
export const canWaive = (r: any, now = Date.now()) => r.status === 'confirmed' && r.deposit > 0 && (r.deposit_status === null || r.deposit_status === 'refused') && !live(r, now) && now < moments(r).remind;
/** The guest may block the amount with another card until the day they leave. */
export const canRetry = (r: any, now = Date.now()) => r.status === 'confirmed' && r.deposit_status === 'refused' && now < moments(r).remind;

export type Choice = { action: 'release' } | { action: 'waive' } | { action: 'keep'; amount: number; reason: string; photos: number[] };

/** The owner's decision. 'busy': another server is working on it; 'closed': too late for this. */
export async function decide(id: string, choice: Choice): Promise<'ok' | 'busy' | 'closed'> {
  let done = false, soon = false;
  try {
    const got = await alone(id, async (r) => {
      if (r.deposit_trying) {
        if (Date.now() - Date.parse(r.deposit_trying) < SETTLED_MS) { soon = true; return; }
        await forgetTry(r);
      }
      if (choice.action === 'release' && canRelease(r)) { await letGo(r); done = true; }
      if (choice.action === 'waive' && canWaive(r)) { await become(id, 'waived', null, null); done = true; }
      if (choice.action === 'keep' && canKeep(r)) {
        // Written down first: a lost answer is then finished by the next run.
        await set(id, { deposit_status: 'keeping', deposit_at: new Date().toISOString(), deposit_kept: choice.amount, deposit_reason: choice.reason, deposit_photos: JSON.stringify(choice.photos) });
        done = true;
        await take(await requestById(id));
      }
    });
    return !got || soon ? 'busy' : done ? 'ok' : 'closed';
  } finally {
    await sendDue(id).catch((e) => console.error(`request email: ${e?.name}`)); // the next run tries again
  }
}

/** Stripe's page where the guest blocks the amount with another card. */
export async function depositPage(r: any, home: string): Promise<string | null> {
  const test = !!r.test;
  if (r.deposit_session) {
    const old = await stripe(test, 'GET', `/checkout/sessions/${r.deposit_session}`);
    if (old.status === 'open') return old.url;
    if (old.status === 'complete') return null;
  }
  const back = APP_URL + requestPath(r, 'guest'), fr = r.lang === 'fr';
  const page = await stripe(test, 'POST', '/checkout/sessions', {
    mode: 'payment', locale: r.lang, customer: r.customer_id, allowed_payment_method_types: ['card'],
    line_items: [{ quantity: 1, price_data: { currency: 'eur', unit_amount: r.deposit * 100, product_data: { name: `${fr ? 'Caution' : 'Deposit'}, ${home}` } } }],
    payment_intent_data: { capture_method: 'manual', setup_future_usage: 'off_session', metadata: { deposit: r.id } },
    custom_text: { submit: { message: fr ? 'Ce montant est bloqué, pas débité. Il est libéré le lendemain du départ.' : 'This amount is held, not charged. It is released the day after departure.' } },
    success_url: `${back}&paid=1`, cancel_url: back,
  });
  const kept = await db.execute({
    sql: "UPDATE booking_request SET deposit_session = ? WHERE id = ? AND deposit_session IS ? AND deposit_status = 'refused'", args: [page.id, r.id, r.deposit_session ?? null],
  });
  if (kept.rowsAffected) return page.url;
  await stripe(test, 'POST', `/checkout/sessions/${page.id}/expire`); // two clicks at once: only the first page counts
  const latest = await requestById(r.id);
  return latest.deposit_status === 'refused' && latest.deposit_session ? depositPage(latest, home) : null;
}
