import { priceLabs } from './pricelabs';
import { smoobu } from './smoobu';

/** The whole outside world of the demo. Anything else is refused: a demo never sends a request out. */
export async function outsideFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const body = request.method === 'GET' ? null : await request.json().catch(() => null);
  if (url.hostname === 'login.smoobu.com') return smoobu(request.method, url, body);
  if (url.hostname === 'api.pricelabs.co') return priceLabs(url, body);
  throw new TypeError(`The demo does not reach ${url.hostname}`);
}
