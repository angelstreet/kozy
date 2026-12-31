import crypto from 'crypto';
import db from '../db.js';
import { emailTo, ownerLanguage, sendEmail } from '../alerts/email.js';
import { pushTo } from '../alerts/push.js';
import { requestMail, type MailKind } from './request-mail.js';

const HOUR = 3_600_000;
const APP_URL = (process.env.KOZY_APP_URL || 'https://kozy-steel.vercel.app').replace(/\/$/, '');
const KEEP_DAYS = 30;

/** 24 hours to answer or to pay, but never past noon on the day of arrival. */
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
  sql: `SELECT r.*, p.user_id, p.smoobu_apartment_id, s.slug, s.enabled, s.preview_token, s.content FROM booking_request r
        JOIN property p ON p.id = r.property_id JOIN booking_site s ON s.property_id = r.property_id WHERE r.id = ?`,
  args: [id],
})).rows[0] as any;

/** The status as of now: a deadline counts at once, not when the next clean-up run gets to it. */
export function statusOf(r: any, now = new Date().toISOString()): string {
  if (r.status === 'pending' && r.answer_by <= now) return 'expired';
  return r.status === 'approved' && r.pay_by <= now ? 'lapsed' : r.status;
}

/** Path of the page of a request, for the owner or the guest. */
export const requestPath = (r: any, role: Role) =>
  `/site/${r.slug}?request=${tokenFor(r.id, role)}${r.test && !r.enabled ? `&preview=${r.preview_token}` : ''}`;

/** Nights promised to a guest who is about to pay. */
export async function heldStays(propertyId: number, except = ''): Promise<{ checkin: string; checkout: string }[]> {
  return (await db.execute({
    sql: "SELECT checkin, checkout FROM booking_request WHERE property_id = ? AND id != ? AND status = 'approved' AND pay_by > ?",
    args: [propertyId, except, new Date().toISOString()],
  })).rows as any[];
}

/** Sends the email a request still owes. Taken off first, so that two runs at once send it once; put back when it failed. */
export async function sendDue(id: string): Promise<boolean> {
  const r = await requestById(id);
  const kind = r?.mail_due as MailKind | null;
  if (!kind) return false;
  const claimed = await db.execute({ sql: 'UPDATE booking_request SET mail_due = NULL WHERE id = ? AND mail_due = ?', args: [id, kind] });
  if (!claimed.rowsAffected) return false;
  const home = JSON.parse(r.content).name as string;
  let sent = false;
  try {
    if (kind === 'asked') {
      const link = APP_URL + requestPath(r, 'owner');
      sent = await emailTo(r.user_id, requestMail(kind, r, home, link, await ownerLanguage(r.user_id)));
      await pushTo(r.user_id, (lang) => ({
        title: lang === 'fr' ? `Demande de réservation, ${home}` : `Booking request, ${home}`,
        body: `${r.first_name} ${r.last_name}, ${r.checkin} → ${r.checkout}`, page: 'website',
      })).catch((e) => console.error(`push failed: ${e?.name}`));
    } else {
      // After a refusal the guest goes back to the home page of the site, to look at other dates.
      const link = APP_URL + (kind === 'approved' ? requestPath(r, 'guest') : `/site/${r.slug}${r.test && !r.enabled ? `?preview=${r.preview_token}` : ''}`);
      sent = await sendEmail(r.email, requestMail(kind, r, home, link, r.lang));
    }
  } finally {
    if (!sent) await db.execute({ sql: 'UPDATE booking_request SET mail_due = ? WHERE id = ? AND mail_due IS NULL AND status = ?', args: [kind, id, r.status] });
  }
  return sent;
}

/** Every ten minutes: closes what ran out of time, sends the emails still due, forgets old refused guests. */
export async function runRequests(): Promise<{ closed: number; sent: number }> {
  const now = new Date().toISOString();
  const close = (from: string, to: string, by: string) =>
    db.execute({ sql: `UPDATE booking_request SET status = '${to}', mail_due = '${to}' WHERE status = '${from}' AND ${by} <= ?`, args: [now] });
  const closed = (await close('pending', 'expired', 'answer_by')).rowsAffected + (await close('approved', 'lapsed', 'pay_by')).rowsAffected;
  await db.execute({
    sql: "DELETE FROM booking_request WHERE status IN ('declined', 'expired', 'lapsed') AND created_at < ?",
    args: [new Date(Date.now() - KEEP_DAYS * 24 * HOUR).toISOString()],
  });
  // An email that failed for four days would only confuse whoever gets it.
  const due = (await db.execute({
    sql: 'SELECT id FROM booking_request WHERE mail_due IS NOT NULL AND created_at > ? ORDER BY created_at LIMIT 20',
    args: [new Date(Date.now() - 96 * HOUR).toISOString()],
  })).rows;
  let sent = 0;
  for (const { id } of due) if (await sendDue(String(id))) sent++;
  return { closed, sent };
}
