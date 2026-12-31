import { Hono } from 'hono';
import crypto from 'crypto';
import db from '../db.js';
import { pushTo } from '../alerts/push.js';
import { parisClock } from '../cleaning/engine.js';
import type { SiteContent } from '../sites/content.js';
import { isDay, quote } from '../sites/price.js';
import { contractOf, contractPdf } from '../sites/contract.js';
import { nightsFree, payPage, settle } from '../sites/pay.js';
import { deadline, holding, readToken, requestById, requestPath, sendDue, statusOf } from '../sites/requests.js';
import { ownedProperty } from './calendar.js';
import { nightsFor, publicSite } from './sites.js';

// Requests to stay, from a home's booking website. Everything under /api/site/ is public; a request is opened by its secret link.
const app = new Hono<{ Variables: { userId: string } }>();

const MAX_WAITING = 20; // per home
const MAX_PER_GUEST = 3;

/** Tries per visitor and hour, on this server. Each one asks Smoobu for its prices. */
const MAX_TRIES = 10;
let tries = new Map<string, number>(), hour = 0;
function tooMany(visitor: string): boolean {
  const now = Math.floor(Date.now() / 3_600_000);
  if (now !== hour) { hour = now; tries = new Map(); }
  tries.set(visitor, (tries.get(visitor) ?? 0) + 1);
  return tries.get(visitor)! > MAX_TRIES;
}
export const forgetTries = () => tries.clear();

const line = (min: number, max: number) => (v: unknown) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const FIELDS: Record<string, (v: unknown) => boolean> = {
  first_name: line(1, 60), last_name: line(1, 60), address: line(5, 200),
  email: (v) => line(5, 120)(v) && /^[^\s@<>,;"]+@([^\s@<>,;".]+\.)+[^\s@<>,;".]{2,}$/.test((v as string).trim()),
  phone: (v) => typeof v === 'string' && /^[+0-9][0-9 ().-]{5,24}$/.test(v.trim()),
  message: (v) => v === undefined || (typeof v === 'string' && v.length <= 1000),
  lang: (v) => v === 'fr' || v === 'en',
  total: (v) => Number.isInteger(v),
};

app.post('/api/site/:slug/requests', async (c) => {
  const site = await publicSite(c);
  if (!site) return c.json({ error: 'not_found' }, 404);
  const body = await c.req.json().catch(() => null) as any;
  const content = JSON.parse(site.content) as SiteContent;
  const fields = Object.entries(FIELDS).filter(([k, ok]) => !ok(body?.[k])).map(([k]) => k);
  if (!Number.isInteger(body?.adults) || body.adults < 1 || body.adults > content.adults) fields.push('adults');
  if (!Number.isInteger(body?.children) || body.children < 0 || body.children > content.children) fields.push('children');
  if (!isDay(body?.from) || !isDay(body?.to)) fields.push('dates');
  if (fields.length) return c.json({ error: 'invalid', fields }, 400);
  const { from, to } = body;
  if (from <= parisClock(new Date()).date) return c.json({ error: 'dates' }, 409);

  // Vercel sets this header itself: a visitor cannot choose it.
  if (tooMany(c.req.header('x-real-ip') ?? '')) return c.json({ error: 'too_many' }, 429);

  const id = Number(site.property_id);
  const email = body.email.trim().toLowerCase();
  const now = new Date().toISOString();
  const refusal = async () => {
    const waiting = (await db.execute({ sql: "SELECT email, checkin, checkout FROM booking_request WHERE property_id = ? AND status = 'pending' AND answer_by > ?", args: [id, now] })).rows as any[];
    // The same request again, after a double click or a lost answer: it is already with the owner.
    if (waiting.some((w) => w.email === email && w.checkin === from && w.checkout === to)) return c.json({ ok: true }, 201);
    return waiting.length >= MAX_WAITING || waiting.filter((w) => w.email === email).length >= MAX_PER_GUEST ? c.json({ error: 'too_many' }, 429) : null;
  };
  const early = await refusal();
  if (early) return early;

  const nights = await nightsFor(site, true);
  if (!nights) return c.json({ error: 'unavailable' }, 503);
  const q = quote(nights, from, to, site);
  if ('error' in q) return c.json(q, 409);
  // The guest must have seen the price they ask for.
  if (q.total !== body.total) return c.json({ error: 'price_changed', rent: q.rent, cleaning: q.cleaning, total: q.total }, 409);

  const request = crypto.randomBytes(12).toString('hex');
  const text = (k: string) => String(body[k] ?? '').trim();
  // The limits once more, in the same statement: many requests sent at the same moment all pass the check above.
  const added = await db.execute({
    sql: `INSERT INTO booking_request (id, property_id, test, checkin, checkout, adults, children, first_name, last_name, email, phone, address, message, lang,
            rent, cleaning, total, deposit, created_at, answer_by, mail_due)
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'asked'
          FROM (SELECT COUNT(*) AS waiting, COALESCE(SUM(email = ?), 0) AS mine, COALESCE(SUM(email = ? AND checkin = ? AND checkout = ?), 0) AS same
            FROM booking_request WHERE property_id = ? AND status = 'pending' AND answer_by > ?)
          WHERE waiting < ? AND mine < ? AND same = 0`,
    args: [request, id, site.enabled ? 0 : 1, from, to, body.adults, body.children, text('first_name'), text('last_name'), email, text('phone'), text('address'),
      text('message'), body.lang, q.rent, q.cleaning, q.total, site.deposit, now, deadline(from), email, email, from, to, id, now, MAX_WAITING, MAX_PER_GUEST],
  });
  if (!added.rowsAffected) return (await refusal()) ?? c.json({ error: 'too_many' }, 429);
  await Promise.all([
    sendDue(request).catch((e) => console.error(`request email: ${e?.name}`)), // the next run tries again
    pushTo(String(site.user_id), (lang) => ({
      title: lang === 'fr' ? `Demande de réservation, ${content.name}` : `Booking request, ${content.name}`,
      body: `${text('first_name')} ${text('last_name')}, ${from} → ${to}`, page: 'website',
    })).catch((e) => console.error(`push failed: ${e?.name}`)),
  ]);
  return c.json({ ok: true }, 201);
});

/** What the page of a request shows. The guest's contact details are for the owner only. */
const view = (r: any, role: string) => {
  const content = JSON.parse(r.content) as SiteContent;
  return {
    role, status: statusOf(r), test: !!r.test, home: content.name, photo: content.photos[0] ?? null, from: r.checkin, to: r.checkout, adults: r.adults, children: r.children,
    rent: r.rent, cleaning: r.cleaning, total: r.total, deposit: r.deposit, first_name: r.first_name, answer_by: r.answer_by, pay_by: r.pay_by,
    signed: !!r.signed_at, paying: !!r.session_id,
    ...(role === 'owner' && { last_name: r.last_name, email: r.email, phone: r.phone, message: r.message }),
    ...(role === 'guest' && r.signed_at && { last_name: r.last_name }),
  };
};

async function opened(c: any) {
  const key = readToken(c.req.param('token'));
  const request = key && await requestById(key.id);
  return request ? { request, role: key!.role } : null;
}

app.get('/api/site/:slug/requests/:token', async (c) => {
  const o = await opened(c);
  c.header('Cache-Control', 'no-store');
  return o ? c.json(view(o.request, o.role)) : c.json({ error: 'not_found' }, 404);
});

/** The owner's answer. A button on the page, never the link alone: mail programs open links by themselves. */
app.post('/api/site/:slug/requests/:token/answer', async (c) => {
  const o = await opened(c);
  if (!o || o.role !== 'owner') return c.json({ error: 'not_found' }, 404);
  const { approve } = await c.req.json().catch(() => ({})) as { approve?: unknown };
  if (typeof approve !== 'boolean') return c.json({ error: 'invalid' }, 400);
  const r = o.request;
  const now = new Date().toISOString();
  if (statusOf(r, now) !== 'pending') return c.json({ error: 'answered', request: view(r, 'owner') }, 409);
  if (approve) {
    const free = await nightsFree(r);
    if (free === null) return c.json({ error: 'unavailable' }, 503);
    if (!free) return c.json({ error: 'taken' }, 409);
  }
  const to = approve ? 'approved' : 'declined';
  // One statement decides: two answers at once, or two requests for the same nights, cannot both win.
  const done = await db.execute({
    sql: `UPDATE booking_request SET status = ?, mail_due = ?, mail_tried = NULL, answered_at = ?, pay_by = ? WHERE id = ? AND status = 'pending' AND answer_by > ?
          ${approve ? `AND NOT EXISTS (SELECT 1 FROM booking_request o WHERE o.property_id = booking_request.property_id AND o.id != booking_request.id
            AND o.test <= booking_request.test AND ${holding('o')} AND o.checkin < booking_request.checkout AND o.checkout > booking_request.checkin)` : ''}`,
    args: [to, to, now, approve ? deadline(r.checkin) : null, r.id, now],
  });
  if (!done.rowsAffected) {
    const latest = await requestById(r.id);
    return c.json(statusOf(latest) === 'pending' ? { error: 'taken' } : { error: 'answered', request: view(latest, 'owner') }, 409);
  }
  const emailed = await sendDue(r.id).catch(() => false);
  return c.json({ request: view(await requestById(r.id), 'owner'), emailed });
});

/** What the guest signs. Their own copy once signed. */
const contractFor = (r: any) => (r.contract ? JSON.parse(r.contract) : contractOf(r, JSON.parse(r.content), r.lang, parisClock(new Date()).date));

app.get('/api/site/:slug/requests/:token/contract', async (c) => {
  const o = await opened(c);
  c.header('Cache-Control', 'no-store');
  if (!o || (!o.request.contract && statusOf(o.request) !== 'approved')) return c.json({ error: 'not_found' }, 404);
  if (c.req.query('pdf') === undefined) return c.json({ ...contractFor(o.request), name: `${o.request.first_name} ${o.request.last_name}` });
  if (!o.request.signed_at) return c.json({ error: 'not_found' }, 404);
  c.header('Content-Type', 'application/pdf');
  c.header('Content-Disposition', `attachment; filename="${o.request.lang === 'fr' ? 'contrat' : 'contract'}.pdf"`);
  return c.body(contractPdf(o.request) as any);
});

/** The guest signs the text they saw: when it changed since, they read it again first. */
app.post('/api/site/:slug/requests/:token/sign', async (c) => {
  const o = await opened(c);
  if (o?.role !== 'guest') return c.json({ error: 'not_found' }, 404);
  const contract = contractFor(o.request);
  const body = await c.req.json().catch(() => null) as any;
  if (JSON.stringify(body?.rows) !== JSON.stringify(contract.rows)) return c.json({ error: 'contract_changed' }, 409);
  const now = new Date().toISOString();
  await db.execute({
    sql: "UPDATE booking_request SET contract = ?, signed_at = ? WHERE id = ? AND signed_at IS NULL AND status = 'approved' AND pay_by > ?", args: [JSON.stringify(contract), now, o.request.id, now],
  });
  const latest = await requestById(o.request.id);
  return latest.signed_at ? c.json({ request: view(latest, 'guest') }) : c.json({ error: 'closed', request: view(latest, 'guest') }, 409);
});

/** The address of the payment page at Stripe, for a signed contract. */
app.post('/api/site/:slug/requests/:token/pay', async (c) => {
  const o = await opened(c);
  if (o?.role !== 'guest') return c.json({ error: 'not_found' }, 404);
  const r = o.request;
  if (!r.signed_at || statusOf(r) !== 'approved') return c.json({ error: 'closed', request: view(r, 'guest') }, 409);
  const free = r.session_id ? true : await nightsFree(r);
  if (free === null) return c.json({ error: 'unavailable' }, 503);
  if (!free) return c.json({ error: 'taken' }, 409);
  try {
    return c.json({ url: await payPage(r, JSON.parse(r.content).name) }); // null: paid already, the page checks it
  } catch (e: any) {
    console.error(`payment page: ${e?.message}`);
    return c.json({ error: 'payment_off' }, 503);
  }
});

/** The guest is back from Stripe. Stripe itself is asked whether it is paid: the visitor's word counts for nothing. */
app.post('/api/site/:slug/requests/:token/check', async (c) => {
  const o = await opened(c);
  if (o?.role !== 'guest') return c.json({ error: 'not_found' }, 404);
  await settle(o.request.id).catch((e) => console.error(`booking payment ${o.request.id}: ${e?.message}`)); // the next run goes on
  return c.json({ request: view(await requestById(o.request.id), 'guest') });
});

app.get('/api/properties/:id/site/requests', async (c) => {
  const property = await ownedProperty(c.get('userId'), c.req.param('id'));
  if (!property) return c.json({ error: 'not_found' }, 404);
  const rows = (await db.execute({
    sql: `SELECT r.*, s.slug, s.enabled, s.preview_token FROM booking_request r JOIN booking_site s ON s.property_id = r.property_id
          WHERE r.property_id = ? ORDER BY r.created_at DESC LIMIT 30`, args: [Number(property.id)],
  })).rows as any[];
  return c.json({ requests: rows.map((r) => ({
    id: r.id, status: statusOf(r), test: !!r.test, name: `${r.first_name} ${r.last_name}`, from: r.checkin, to: r.checkout, total: r.total, page: requestPath(r, 'owner'),
  })) });
});

export default app;
