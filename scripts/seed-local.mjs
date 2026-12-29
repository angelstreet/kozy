// Fills an empty local database with demo homes, bookings and cleanings. Needs `npm run dev` running.
// The seed route wipes every table first, so this refuses to run on a remote database or when there is data.
import fs from 'node:fs';

const envFile = new URL('../backend/.env', import.meta.url);
const text = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
const setting = (name) => process.env[name] || text.match(new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*["']?([^"'\\s#]+)`, 'm'))?.[1];
const api = `http://127.0.0.1:${setting('PORT') || 5002}/api`;

async function call(path, method = 'GET') {
  const res = await fetch(api + path, { method });
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}`);
  return res.json();
}

try {
  if (setting('TURSO_DATABASE_URL')) throw new Error('TURSO_DATABASE_URL is set, and demo data is for the local database only');
  if ((await call('/properties')).length > 0 || (await call('/cleaners')).length > 0) {
    throw new Error('the database already has homes or cleaners. To start over: stop the app, delete backend/db/, start it, seed again');
  }
  await call('/seed', 'POST');
  await call('/dev/seed', 'POST');
  console.log('Demo data added: open http://localhost:3002/kozy/');
} catch (e) {
  console.error(`Not seeded: ${e.cause?.code === 'ECONNREFUSED' ? 'the API is not running, start it with `npm run dev`' : e.message}`);
  process.exitCode = 1;
}
