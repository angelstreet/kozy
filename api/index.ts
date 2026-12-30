import { handle } from 'hono/vercel';
import { initDB, migrate } from '../backend/src/db.js';
import app from '../backend/src/index.js';

let initialized = false;

const handler = async (req: Request) => {
  if (!initialized) {
    await initDB();
    await migrate();
    initialized = true;
  }
  return handle(app)(req);
};

// One pricing snapshot reads the rates in Smoobu (20 s at most), then side by side the booking days in Smoobu (15 s) and
// PriceLabs (24 s): 20 + max(15, 24) = 44 s at most. The daily run does every home in one call (routes/pricing-daily.ts).
export const maxDuration = 300;

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
