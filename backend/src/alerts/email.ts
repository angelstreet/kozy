import { createClerkClient } from '@clerk/backend';
import db from '../db.js';

/** Email needs a Resend key and a sender address; without them it is simply off. */
const senderOn = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
export const emailOn = () => Boolean(senderOn() && process.env.CLERK_SECRET_KEY);

export interface Mail { subject: string; text: string; html?: string }

/** Replaced in the tests. The address the owner signs in with. */
export const directory = {
  async addressOf(userId: string): Promise<string | null> {
    const user = await createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY }).users.getUser(userId);
    return user.primaryEmailAddress?.emailAddress ?? null;
  },
};

/** To any address, such as a guest's. True when the email service took it. Never throws. */
export async function sendEmail(to: string, mail: Mail): Promise<boolean> {
  if (!senderOn()) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], ...mail }),
    });
    if (!r.ok) console.error(`email failed: ${r.status}`);
    return r.ok;
  } catch (e: any) {
    console.error(`email failed: ${e?.name}`);
    return false;
  }
}

/** To an owner. True when the email service took it. Never throws: another channel may still work. */
export async function emailTo(userId: string, mail: Mail): Promise<boolean> {
  if (!emailOn()) return false;
  try {
    const late = new Promise<never>((_, no) => { setTimeout(() => no(new Error('Clerk did not answer')), 8_000).unref?.(); });
    const to = await Promise.race([directory.addressOf(userId), late]);
    return to ? await sendEmail(to, mail) : false;
  } catch (e: any) {
    console.error(`email failed: ${e?.name}`);
    return false;
  }
}

/** The language of the owner's last device with notifications; the only place the server knows it from. */
export async function ownerLanguage(userId: string): Promise<'fr' | 'en'> {
  const row = (await db.execute({ sql: 'SELECT lang FROM push_subscription WHERE user_id = ? ORDER BY created_at DESC LIMIT 1', args: [userId] })).rows[0];
  return row?.lang === 'fr' ? 'fr' : 'en';
}
