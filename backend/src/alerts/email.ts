import { createClerkClient } from '@clerk/backend';
import db from '../db.js';

/** Email needs a Resend key and a sender address; without them it is simply off. */
const senderOn = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
export const emailOn = () => Boolean(senderOn() && process.env.CLERK_SECRET_KEY);

export interface Mail { subject: string; text: string; html?: string; reply_to?: string; attachments?: { filename: string; content: string }[] }

/** Replaced in the tests. The address the owner signs in with. */
export const directory = {
  async addressOf(userId: string): Promise<string | null> {
    const user = await createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY }).users.getUser(userId);
    return user.primaryEmailAddress?.emailAddress ?? null;
  },
};

/** refused: this email will never be taken, such as a wrong address. failed: worth another try. */
export type Sent = 'sent' | 'refused' | 'failed';

/** To any address, such as a guest's. Never throws. `once`: the same name again within a day is not delivered twice. */
export async function sendEmail(to: string, mail: Mail, once?: string): Promise<Sent> {
  if (!senderOn()) return 'failed';
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json', ...(once && { 'Idempotency-Key': once }) },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], ...mail }),
    });
    if (!r.ok) console.error(`email failed: ${r.status}`);
    return r.ok ? 'sent' : r.status === 400 || r.status === 422 ? 'refused' : 'failed';
  } catch (e: any) {
    console.error(`email failed: ${e?.name}`);
    return 'failed';
  }
}

/** To an owner. Never throws: another channel may still work. */
export async function emailTo(userId: string, mail: Mail, once?: string): Promise<Sent> {
  if (!emailOn()) return 'failed';
  try {
    const late = new Promise<never>((_, no) => { setTimeout(() => no(new Error('Clerk did not answer')), 8_000).unref?.(); });
    const to = await Promise.race([directory.addressOf(userId), late]);
    return to ? await sendEmail(to, mail, once) : 'failed';
  } catch (e: any) {
    console.error(`email failed: ${e?.name}`);
    return 'failed';
  }
}

/** The language of the owner's last device with notifications; the only place the server knows it from. */
export async function ownerLanguage(userId: string): Promise<'fr' | 'en'> {
  const row = (await db.execute({ sql: 'SELECT lang FROM push_subscription WHERE user_id = ? ORDER BY created_at DESC LIMIT 1', args: [userId] })).rows[0];
  return row?.lang === 'fr' ? 'fr' : 'en';
}
