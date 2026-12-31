/**
 * The few Stripe calls the booking sites need, without Stripe's package: the demo runs this backend in the browser.
 * A request made through a preview link always uses the test key, one from a site that is on always the live key.
 */
const API = 'https://api.stripe.com/v1';
const VERSION = '2026-12-16.endive'; // fixed, or a change of Stripe's could break payments; test a payment when moving it

export const stripeKey = (test: boolean): string | null => {
  const key = (test ? process.env.STRIPE_TEST_SECRET_KEY : process.env.STRIPE_SECRET_KEY) ?? '';
  return (test ? /^(sk|rk)_test_/ : /^(sk|rk)_live_/).test(key) ? key : null;
};

/**
 * May guests of this owner pay with real money? It all goes to the one Stripe account of this installation, so only the owners
 * named in STRIPE_OWNERS (user ids, with commas) get it. Others wait for their own accounts (step 7 of the plan).
 */
export const canBePaid = (userId: unknown) =>
  Boolean(stripeKey(false) && (process.env.STRIPE_OWNERS ?? '').split(',').map((x) => x.trim()).filter(Boolean).includes(String(userId)));

/** `status` 0: no answer, so nobody knows whether Stripe did it. */
export class StripeError extends Error {
  constructor(public status: number, public code: string, field = '') { super(`Stripe ${status} ${code} ${field}`.trim()); }
}

function encode(value: unknown, name = '', out = new URLSearchParams()): URLSearchParams {
  if (value !== null && typeof value === 'object') for (const [k, v] of Object.entries(value)) encode(v, name ? `${name}[${k}]` : k, out);
  else if (value !== undefined && value !== null) out.append(name, String(value));
  return out;
}

export async function stripe(test: boolean, method: 'GET' | 'POST', path: string, params: object = {}, once?: string): Promise<any> {
  const key = stripeKey(test);
  if (!key) throw new StripeError(0, 'no_key');
  const body = encode(params).toString();
  let res: Response, answer: any;
  try {
    res = await fetch(`${API}${path}${method === 'GET' && body ? `?${body}` : ''}`, {
      method, signal: AbortSignal.timeout(20_000), ...(method === 'POST' && { body }),
      headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': VERSION, 'Content-Type': 'application/x-www-form-urlencoded', ...(once && { 'Idempotency-Key': once }) },
    });
    answer = await res.json();
  } catch {
    throw new StripeError(0, 'no_answer');
  }
  if (!res.ok) throw new StripeError(res.status, String(answer?.error?.code ?? answer?.error?.type ?? 'unknown'), answer?.error?.param);
  return answer;
}
