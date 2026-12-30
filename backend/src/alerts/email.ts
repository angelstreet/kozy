import { createClerkClient } from '@clerk/backend';

/** Email needs a Resend key and a sender address; without them it is simply off. */
export const emailOn = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM && process.env.CLERK_SECRET_KEY);

/** Replaced in the tests. The address the owner signs in with. */
export const directory = {
  async addressOf(userId: string): Promise<string | null> {
    const user = await createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY }).users.getUser(userId);
    return user.primaryEmailAddress?.emailAddress ?? null;
  },
};

/** True when the email service took it. Never throws: another channel may still work. */
export async function emailTo(userId: string, subject: string, text: string): Promise<boolean> {
  if (!emailOn()) return false;
  try {
    const late = new Promise<never>((_, no) => { setTimeout(() => no(new Error('Clerk did not answer')), 8_000).unref?.(); });
    const to = await Promise.race([directory.addressOf(userId), late]);
    if (!to) return false;
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, text }),
    });
    if (!r.ok) console.error(`email failed: ${r.status}`);
    return r.ok;
  } catch (e: any) {
    console.error(`email failed: ${e?.name}`);
    return false;
  }
}
