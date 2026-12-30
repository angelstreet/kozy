import { verifyToken } from '@clerk/backend';
import type { Context, Next } from 'hono';

const clerkSecretKey = process.env.CLERK_SECRET_KEY;

/**
 * The account a sign-in opens. CLERK_ACCOUNT_ALIASES lists second logins of one person as `from:to` Clerk user ids,
 * comma separated: signing in as `from` is signing in as `to`. Clerk keeps them apart when their emails differ.
 */
export function accountFor(userId: string, aliases = process.env.CLERK_ACCOUNT_ALIASES ?? ''): string {
  for (const pair of aliases.split(',')) {
    const [from, to] = pair.split(':').map((id) => id.trim());
    if (to && from === userId) return to;
  }
  return userId;
}

/**
 * Hono middleware that verifies Clerk session tokens.
 * Sets c.set('userId', ...) on success.
 * Skips auth if CLERK_SECRET_KEY is not set (dev mode).
 */
export async function clerkAuth(c: Context, next: Next) {
  // Dev mode: no Clerk key = skip auth
  if (!clerkSecretKey) {
    // Check for local dev user ID header
    const localUserId = c.req.header('X-Local-User-Id');
    if (localUserId) {
      c.set('userId', localUserId);
    } else {
      c.set('userId', 'dev-user');
    }
    return next();
  }

  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  const token = authHeader.slice(7);

  try {
    const payload = await verifyToken(token, { secretKey: clerkSecretKey });
    c.set('userId', accountFor(payload.sub));
    return next();
  } catch (e: any) {
    return c.json({ error: 'Invalid token' }, 401);
  }
}

/**
 * The signed-in user on a route that skips clerkAuth (e.g. the invite pages), or null when there is no valid
 * token. Dev mode (no Clerk key): X-Local-User-Id or 'dev-user'.
 */
export async function optionalUserId(c: Context): Promise<string | null> {
  if (!clerkSecretKey) return c.req.header('X-Local-User-Id') || 'dev-user';
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  try {
    return accountFor((await verifyToken(authHeader.slice(7), { secretKey: clerkSecretKey })).sub);
  } catch {
    return null;
  }
}
