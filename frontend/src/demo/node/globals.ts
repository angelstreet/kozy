// What the backend finds as `process`, `Buffer` and `fetch` when it runs in the browser for the demo. The Vite plugin
// (demo-backend.ts) adds this import to every backend file, so nothing is changed on the page's own globals and the
// backend has no way to reach the network: its fetch only knows the pretend Smoobu and PriceLabs.
import { Buffer } from 'buffer';
import { outsideFetch } from '../outside';

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
const origin = typeof location === 'undefined' ? 'http://demo.invalid' : location.origin;

export { Buffer, outsideFetch as fetch };

export const process = {
  env: {
    VERCEL: '1', // no server to start, and /api/seed and /api/reset stay closed
    ENCRYPTION_KEY: '0'.repeat(64), // protects nothing: the demo only holds made-up keys
    KOZY_APP_URL: `${origin}${base}`,
  } as Record<string, string | undefined>,
};
