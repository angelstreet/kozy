import crypto from 'crypto';

/** The scheduler and the WhatsApp sender authenticate with MESSAGING_CRON_SECRET, not Clerk. */
export function hasCronSecret(provided: string | undefined): boolean {
  const secret = process.env.MESSAGING_CRON_SECRET;
  if (!secret || !provided) return false;
  const a = Buffer.from(provided), b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const bearer = (h: string | undefined) => h?.replace(/^Bearer /, '');
