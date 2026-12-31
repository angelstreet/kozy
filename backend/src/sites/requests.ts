import crypto from 'crypto';
import db from '../db.js';
import { emailTo, ownerLanguage, sendEmail, type Sent } from '../alerts/email.js';
import type { SiteContent } from './content.js';
import { contractPdf } from './contract.js';
import { requestMail, type MailKind } from './request-mail.js';

const HOUR = 3_600_000;
export const APP_URL = (process.env.KOZY_APP_URL || 'https://kozy-steel.vercel.app').replace(/\/$/, '');
/** Homes that have their own web address, such as villa-miami.mykozy.online. Each one is also set up in Vercel and at the domain's registrar. */
const HOSTS = (process.env.KOZY_SITE_HOSTS || '').split(',').map((h) => h.trim()).filter(Boolean);
export const ownAddress = (slug: string): string | null => {
  const host = HOSTS.find((h) => h.split('.')[0] === slug);
  return host ? `https://${host}/` : null;
};
const siteUrl = (slug: string) => ownAddress(slug) ?? `${APP_URL}/site/${slug}`;
const KEEP_DAYS = 30;
const RUN_MS = 30_000; // the same run also sends the guest messages

/** 24 hours to answer or to pay, but never past late morning (10:00 UTC) on the day of arrival. */
export const deadline = (checkin: string, now = Date.now()) => new Date(Math.min(now + 24 * HOUR, Date.parse(`${checkin}T10:00:00Z`))).toISOString();

export type Role = 'owner' | 'guest';
const sign = (id: string, role: Role) =>
  crypto.createHmac('sha256', String(process.env.ENCRYPTION_KEY)).update(`booking-request:${role}:${id}`).digest('hex').slice(0, 40);
/** The secret part of a request's link. The owner's and the guest's differ: a guest cannot approve their own request. */
export const tokenFor = (id: string, role: Role) => `${id}.${role}.${sign(id, role)}`;
export function readToken(token: string): { id: string; role: Role } | null {
  const [id, role, sent] = token.split('.');
  if (!/^[0-9a-f]{24}$/.test(id ?? '') || (role !== 'owner' && role !== 'guest') || !/^[0-9a-f]{40}$/.test(sent ?? '')) return null;
  return crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(sign(id, role))) ? { id, role } : null;
}

export const requestById = async (id: string) => (await db.execute({
  sql: `SELECT r.*, p.address AS home_address, p.user_id, p.smoobu_apartment_id, p.checkin_time, p.checkout_time, s.slug, s.enabled, s.preview_token, s.content FROM booking_request r
        JOIN property p ON p.id = r.property_id JOIN booking_site s ON s.property_id = r.property_id WHERE r.id = ?`,
  args: [id],
})).rows[0] as any;

/** The status as of now: a deadline counts at once, not when the next clean-up run gets to it. */
export function statusOf(r: any, now = new Date().toISOString()): string {
  if (r.status === 'pending' && r.answer_by <= now) return 'expired';
  return r.status === 'approved' && r.pay_by <= now ? 'lapsed' : r.status;
}

/** Money of a guest is under way, or their paid stay is still to come: the home cannot be deleted. */
export async function owesGuests(propertyId: number): Promise<boolean> {
  const ago = new Date(Date.now() - 48 * HOUR).toISOString();
  return (await db.execute({
    sql: `SELECT 1 FROM booking_request WHERE property_id = ? AND test = 0 AND (status = 'booking' OR (status IN ('approved', 'lapsed') AND session_id IS NOT NULL AND pay_by > ?)
          OR (status = 'confirmed' AND (checkout >= ? OR deposit_status IN ('held', 'keeping') OR deposit_old IS NOT NULL OR deposit_trying IS NOT NULL OR deposit_session IS NOT NULL
          OR (deposit_status = 'refused' AND deposit_id IS NOT NULL AND deposit_until > ?)))) LIMIT 1`, args: [propertyId, ago, new Date().toISOString().slice(0, 10), new Date().toISOString()],
  })).rows.length > 0;
}

/** Path of the page of a request, for the owner or the guest. */
export const requestPath = (r: any, role: Role) => `/site/${r.slug}${requestQuery(r, role)}`;
/** The same page with its full address, for emails and for the way back from Stripe. */
export const requestUrl = (r: any, role: Role) => siteUrl(r.slug) + requestQuery(r, role);
const requestQuery = (r: any, role: Role) =>
  `?request=${tokenFor(r.id, role)}${r.test && !r.enabled ? `&preview=${r.preview_token}` : ''}`;

/** SQL: this request keeps its nights: about to pay, being booked, or just booked while Smoobu's calendar catches up (a test books nothing). */
export const holding = (o: string) => {
  const now = Date.now(), iso = (t: number) => `'${new Date(t).toISOString()}'`;
  return `(${o}.status = 'booking' OR (${o}.status = 'approved' AND ${o}.pay_by > ${iso(now)}) OR (${o}.status = 'confirmed' AND ${o}.test = 0 AND ${o}.paid_at > ${iso(now - HOUR)}))`;
};

/** Nights promised to a guest who is about to pay. A test request never closes nights for real guests. */
export async function heldStays(propertyId: number, test: boolean, except = ''): Promise<{ checkin: string; checkout: string }[]> {
  return (await db.execute({
    sql: `SELECT checkin, checkout FROM booking_request r WHERE property_id = ? AND id != ? AND test <= ? AND ${holding('r')}`,
    args: [propertyId, except, test ? 1 : 0],
  })).rows as any[];
}

const FOR_OWNER = new Set<MailKind>(['asked', 'booked', 'unpaid', 'stuck', 'unheld', 'waiting', 'fixed', 'ending', 'lost']);
/** Emails about a booking the guest has: their button opens its page. */
const HAS_PAGE = new Set<MailKind>(['approved', 'confirmed', 'held', 'refused', 'released', 'kept']);
const LEASE_MS = 2 * 60_000;

/**
 * Sends one email a request still owes. It stays due until it is sent, so a server that stops halfway loses none; two runs at once
 * do not both take it, and the email service drops the same one sent twice within a day.
 */
async function sendOne(id: string, [due, tried]: readonly [string, string]): Promise<boolean> {
  const r = await requestById(id);
  const kind = r?.[due] as MailKind | null;
  if (!kind) return false;
  const now = Date.now(), before = new Date(now - LEASE_MS).toISOString();
  const claimed = await db.execute({
    sql: `UPDATE booking_request SET ${tried} = ? WHERE id = ? AND ${due} = ? AND (${tried} IS NULL OR ${tried} <= ?)`, args: [new Date(now).toISOString(), id, kind, before],
  });
  if (!claimed.rowsAffected) return false;
  const { name: home, contact } = JSON.parse(r.content) as SiteContent;
  const once = `${id}-${kind}`;
  let sent: Sent = 'failed';
  try {
    if (FOR_OWNER.has(kind)) {
      sent = await emailTo(r.user_id, requestMail(kind, r, home, requestUrl(r, 'owner'), await ownerLanguage(r.user_id)), once);
    } else {
      // After a refusal the guest goes back to the home page of the site, to look at other dates.
      const link = HAS_PAGE.has(kind) ? requestUrl(r, 'guest') : `${siteUrl(r.slug)}${r.test && !r.enabled ? `?preview=${r.preview_token}` : ''}`;
      sent = await sendEmail(r.email, {
        ...requestMail(kind, r, home, link, r.lang), ...(contact && { reply_to: contact }),
        ...(kind === 'confirmed' && { attachments: [{ filename: `${r.lang === 'fr' ? 'contrat' : 'contract'}.pdf`, content: Buffer.from(contractPdf(r)).toString('base64') }] }),
      }, once);
    }
  } finally {
    // Failed: due again at once, behind those never tried.
    await db.execute(sent === 'failed' ? { sql: `UPDATE booking_request SET ${tried} = ? WHERE id = ? AND ${due} = ?`, args: [before, id, kind] }
      : { sql: `UPDATE booking_request SET ${due} = NULL, ${tried} = NULL WHERE id = ? AND ${due} = ?`, args: [id, kind] });
  }
  return sent === 'sent';
}

const SLOTS = [['mail_due', 'mail_tried'], ['owner_due', 'owner_tried'], ['deposit_due', 'deposit_tried'], ['deposit_owner_due', 'deposit_owner_tried']] as const;

/** The emails a request still owes: to the guest and to the owner, about the booking and about its deposit. One that fails holds up no other. */
export async function sendDue(id: string): Promise<boolean> {
  const all = await Promise.allSettled(SLOTS.map((slot) => sendOne(id, slot)));
  for (const x of all) if (x.status === 'rejected') throw x.reason;
  return all.some((x) => x.status === 'fulfilled' && x.value);
}

/** Every ten minutes: closes what ran out of time, sends the emails still due, forgets old refused guests. */
export async function runRequests(): Promise<{ closed: number; sent: number }> {
  const now = new Date().toISOString();
  const close = (from: string, to: string, by: string) =>
    db.execute({ sql: `UPDATE booking_request SET status = '${to}', mail_due = '${to}', mail_tried = NULL WHERE status = '${from}' AND ${by} <= ?`, args: [now] });
  const closed = (await close('pending', 'expired', 'answer_by')).rowsAffected + (await close('approved', 'lapsed', 'pay_by')).rowsAffected;
  await db.execute({
    sql: "DELETE FROM booking_request WHERE status IN ('declined', 'expired', 'lapsed', 'gone', 'failed') AND created_at < ?",
    args: [new Date(Date.now() - KEEP_DAYS * 24 * HOUR).toISOString()],
  });
  // An email that failed for four days would only confuse whoever gets it. Those never tried go first: a few that keep failing hold up nobody.
  const due = (await db.execute({
    sql: `SELECT id FROM booking_request WHERE ((mail_due IS NOT NULL OR owner_due IS NOT NULL) AND COALESCE(claimed_at, created_at) > ?)
          OR ((deposit_due IS NOT NULL OR deposit_owner_due IS NOT NULL) AND deposit_at > ?) ORDER BY COALESCE(mail_tried, owner_tried, deposit_tried, deposit_owner_tried), created_at LIMIT 20`,
    args: Array(2).fill(new Date(Date.now() - 96 * HOUR).toISOString()),
  })).rows;
  let sent = 0;
  const stop = Date.now() + RUN_MS;
  for (const { id } of due) {
    if (Date.now() > stop) break;
    if (await sendDue(String(id)).catch((e) => { console.error(`request email: ${e?.name}`); return false; })) sent++;
  }
  return { closed, sent };
}
