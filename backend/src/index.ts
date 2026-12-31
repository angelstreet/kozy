import { Hono } from 'hono';
import { cors } from 'hono/cors';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import db, { initDB, seed, migrate, seedTestData, clearAll } from './db.js';
import { seedCleanerTestData } from './seed.js';
import { fetchAndParseIcal, syncPropertyIcal } from './ical-sync.js';
import { syncSmoobuData, syncSmoobuBookings } from './smoobu-sync.js';
import { syncProperty } from './unified-sync.js';
import { lastSmoobuSync, markSmoobuSync } from './smoobu-auto-sync.js';
import { clerkAuth, optionalUserId } from './clerk-middleware.js';
import integrationRoutes from './routes/integration.js';
import messagingRoutes from './routes/messaging.js';
import cleaningRoutes from './routes/cleaning.js';
import whatsappRoutes from './routes/whatsapp.js';
import pushRoutes from './routes/push.js';
import { taskStatus } from './cleaning/visit.js';
import bookingRoutes from './routes/bookings.js';
import calendarRoutes from './routes/calendar.js';
import siteRoutes from './routes/sites.js';
import siteRequestRoutes from './routes/site-requests.js';
import pricingRoutes from './routes/pricing.js';
import pricingPushRoutes from './routes/pricing-push.js';
import pricingDailyRoutes from './routes/pricing-daily.js';
import assistantRoutes from './routes/assistant.js';
import { PROPERTY_FIELDS } from './assistant/tools.js';

type Variables = {
  userId: string;
};

const app = new Hono<{ Variables: Variables }>();
app.use('/*', cors());

// Seed/reset wipe tables: local development only, never on Vercel or in production.
const isProd = Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production';
app.use('/api/*', async (c, next) => {
  const path = c.req.path;
  if (isProd && (path.startsWith('/api/dev/') || path === '/api/seed' || path === '/api/reset')) {
    return c.json({ error: 'Not available in production' }, 403);
  }
  // Skip auth for external API (has own token), invite routes, seed/reset, and health
  if (path.startsWith('/api/external/') || path.startsWith('/api/invite/') ||
      path.startsWith('/api/dev/') ||
      path === '/api/seed' || path === '/api/reset' || path === '/api/dev/seed' ||
      path === '/api/messaging/run' || path === '/api/messaging/webhook' || path === '/api/pricing/run' || path === '/api/pricing/push' ||
      path === '/api/pricing/daily' || path === '/api/pricing/status' ||
      path.startsWith('/api/cleaning/cron/') || path === '/api/whatsapp/cron/sync' || path === '/api/whatsapp/cron/alert' || path.startsWith('/api/s/') || path.startsWith('/api/site/')) {
    return next();
  }
  return clerkAuth(c, next);
});

// Init DB on first request (lazy init for serverless)
// Requests that arrive together share one run; a run that failed is tried again by the next request.
let dbReady: Promise<void> | null = null;
app.use('/*', async (c, next) => {
  dbReady ??= (async () => { await initDB(); await migrate(); await seed(); })();
  try {
    await dbReady;
  } catch (e) {
    dbReady = null;
    throw e;
  }
  await next();
});

app.route('', integrationRoutes);
app.route('', messagingRoutes);
app.route('', cleaningRoutes);
app.route('', whatsappRoutes);
app.route('', pushRoutes);
app.route('', bookingRoutes);
app.route('', calendarRoutes);
app.route('', siteRoutes);
app.route('', siteRequestRoutes);
app.route('', pricingRoutes);
app.route('', pricingPushRoutes);
app.route('', pricingDailyRoutes);
app.route('', assistantRoutes);

// Properties (filtered by userId)
app.get('/api/properties', async (c) => {
  const userId = c.get('userId');
  const result = userId && userId !== 'dev-user'
    ? await db.execute({ sql: 'SELECT * FROM property WHERE user_id = ? OR user_id IS NULL', args: [userId] })
    : await db.execute('SELECT * FROM property');
  return c.json(result.rows);
});

app.post('/api/properties', async (c) => {
  const body = await c.req.json();
  const { name, address, checkout_time, checkin_time, cleaning_mins, rate, sunday_rate, color, ical_airbnb, ical_booking, cleaner_id, purchase_price, travaux, monthly_charges, monthly_revenue, credit_mensuel, smoobu_apartment_id } = body;

  if (!name) return c.json({ error: 'Name is required' }, 400);

  const userId = c.get('userId');
  const { ownsCleaner } = await import('./cleaning/engine.js');
  if (cleaner_id && !(await ownsCleaner(userId, Number(cleaner_id)))) return c.json({ error: 'Not your cleaner' }, 403);
  const result = await db.execute({
    sql: `INSERT INTO property (name, address, checkout_time, checkin_time, cleaning_mins, rate, sunday_rate, color, ical_airbnb, ical_booking, user_id, purchase_price, travaux, monthly_charges, monthly_revenue, credit_mensuel, smoobu_apartment_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [name, address ?? null, checkout_time || '10:00', checkin_time || '16:00', cleaning_mins || 120, rate || 50, sunday_rate || 70, color || '#3B82F6', ical_airbnb || null, ical_booking || null, userId || null, purchase_price ?? null, travaux ?? 0, monthly_charges ?? 0, monthly_revenue ?? 0, credit_mensuel ?? 0, smoobu_apartment_id ?? null],
  });

  const propertyId = Number(result.lastInsertRowid);

  if (cleaner_id) {
    await db.execute({ sql: 'INSERT INTO property_cleaner (property_id, cleaner_id, role) VALUES (?, ?, ?)', args: [propertyId, cleaner_id, 'primary'] });
  }

  const prop = await db.execute({ sql: 'SELECT * FROM property WHERE id = ?', args: [propertyId] });
  return c.json(prop.rows[0], 201);
});

async function ownsProperty(userId: string, propertyId: number): Promise<boolean> {
  if (!Number.isInteger(propertyId) || propertyId <= 0) return false;
  if (userId === 'dev-user') return true;
  return (await db.execute({ sql: 'SELECT 1 FROM property WHERE id = ? AND user_id = ?', args: [propertyId, userId] })).rows.length > 0;
}

// Every /api/properties/:id route (edit, delete, toggle, sync, sub-resources) is for the property's owner only.
const propertyOwnerOnly = async (c: any, next: any) => (
  (await ownsProperty(c.get('userId'), Number(c.req.param('id')))) ? next() : c.json({ error: 'Not found' }, 404));
app.use('/api/properties/:id', propertyOwnerOnly);
app.use('/api/properties/:id/*', propertyOwnerOnly);

/** Owners assign cleaners to their own properties only. */
async function ownsAll(userId: string, assignments: unknown): Promise<boolean> {
  if (!Array.isArray(assignments)) return true;
  for (const a of assignments) if (!(await ownsProperty(userId, Number(a?.property_id)))) return false;
  return true;
}

// iCal test
app.post('/api/properties/:id/ical-test', async (c) => {
  const body = await c.req.json();
  const { url } = body;
  if (!url) return c.json({ valid: false, error: 'No URL provided' }, 400);

  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const text = await resp.text();
    const valid = text.includes('BEGIN:VCALENDAR');
    return c.json({ valid, status: resp.status });
  } catch (e: any) {
    return c.json({ valid: false, error: e.message });
  }
});

// Who is signed in: a cleaner (account linked from her invite) or an owner. The app opens the matching view.
app.get('/api/me', async (c) => {
  const userId = c.get('userId');
  const cl = (await db.execute({ sql: 'SELECT id, name FROM cleaner WHERE clerk_user_id = ?', args: [userId] })).rows[0] as any;
  return c.json(cl ? { role: 'cleaner', cleanerId: Number(cl.id), name: cl.name } : { role: 'owner' });
});

// Cleaner view: her cleanings from a week ago to 30 days ahead, and her pack counter.
app.get('/api/cleaner/planning', async (c) => {
  const userId = c.get('userId');
  const cl = (await db.execute({ sql: 'SELECT id, name FROM cleaner WHERE clerk_user_id = ?', args: [userId] })).rows[0] as any;
  if (!cl) return c.json({ error: 'Not a cleaner account' }, 403);
  const { parisClock, cleanerCredit } = await import('./cleaning/engine.js');
  const today = parisClock(new Date()).date;
  const shift = (d: number) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
  const owners = (await db.execute({
    sql: 'SELECT DISTINCT p.user_id FROM cleaning_task ct JOIN property p ON p.id = ct.property_id WHERE ct.assigned_to = ?', args: [cl.id],
  })).rows as any[];
  const counters = (await Promise.all(owners.map((o) => cleanerCredit(String(o.user_id), Number(cl.id), today)))).filter(Boolean);
  const tasks = (await db.execute({
    sql: `SELECT ct.id, ct.date, ct.status, p.name AS property, COALESCE(p.cleaning_label, p.name) AS label, p.address,
            COALESCE(ct.start_time, p.checkout_time, '12:00') AS start,
            ct.next_arrival AS nextArrival, ct.next_checkin AS nextCheckIn, ct.next_guests AS nextGuests
          FROM cleaning_task ct JOIN property p ON p.id = ct.property_id
          WHERE ct.assigned_to = ? AND ct.date BETWEEN ? AND ? ORDER BY ct.date, start`,
    args: [cl.id, shift(-7), shift(30)],
  })).rows;
  return c.json({ name: cl.name, today, counter: counters[0] ?? null, tasks });
});

// Cleaners
// Owners only see and change their own cleaners (cleaner.owner_id).
app.use('/api/cleaners/:id/*', async (c, next) => {
  const { ownsCleaner } = await import('./cleaning/engine.js');
  return /^\d+$/.test(c.req.param('id')) && !(await ownsCleaner(c.get('userId'), Number(c.req.param('id')))) ? c.json({ error: 'Not found' }, 404) : next();
});
app.use('/api/cleaners/:id', async (c, next) => {
  const { ownsCleaner } = await import('./cleaning/engine.js');
  return /^\d+$/.test(c.req.param('id')) && !(await ownsCleaner(c.get('userId'), Number(c.req.param('id')))) ? c.json({ error: 'Not found' }, 404) : next();
});

app.get('/api/cleaners', async (c) => {
  const userId = c.get('userId');
  const result = await db.execute({
    sql: `SELECT c.id, c.name, c.email, c.phone, c.status, c.language, c.invite_token, c.invite_method, c.invite_sent_at,
            c.invite_accepted_at, c.clerk_user_id IS NOT NULL AS has_account, COUNT(pc.property_id) as property_count
          FROM cleaner c
          LEFT JOIN property_cleaner pc ON pc.cleaner_id = c.id
          WHERE ? OR c.owner_id = ?
          GROUP BY c.id
          ORDER BY c.name`,
    args: [userId === 'dev-user' ? 1 : 0, userId],
  });
  return c.json(result.rows);
});

app.post('/api/cleaners', async (c) => {
  const body = await c.req.json();
  const { name, email, phone } = body;
  if (!name || !email) return c.json({ error: 'Name and email required' }, 400);

  const result = await db.execute({ sql: 'INSERT INTO cleaner (name, email, phone, status, owner_id) VALUES (?, ?, ?, ?, ?)', args: [name, email, phone || null, 'active', c.get('userId')] });
  const cleaner = await db.execute({ sql: 'SELECT * FROM cleaner WHERE id = ?', args: [Number(result.lastInsertRowid)] });
  return c.json(cleaner.rows[0], 201);
});

app.post('/api/cleaners/invite', async (c) => {
  const body = await c.req.json();
  const { name, email, phone, invite_method, language, property_assignments } = body;

  if (!name) return c.json({ error: 'Name is required' }, 400);
  if (invite_method === 'email' && !email) return c.json({ error: 'Email required for email invite' }, 400);
  if (invite_method === 'whatsapp' && !phone) return c.json({ error: 'Phone required for WhatsApp invite' }, 400);

  if (!(await ownsAll(c.get('userId'), property_assignments))) return c.json({ error: 'Not your property' }, 403);

  const invite_token = crypto.randomBytes(16).toString('hex');

  const result = await db.execute({
    sql: 'INSERT INTO cleaner (name, email, phone, status, invite_token, invite_method, invite_sent_at, language, owner_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    args: [name, email || null, phone || null, 'invited', invite_token, invite_method || 'email', new Date().toISOString(), language || 'fr', c.get('userId')],
  });

  const cleanerId = Number(result.lastInsertRowid);

  if (property_assignments && Array.isArray(property_assignments)) {
    for (const { property_id, role } of property_assignments) {
      await db.execute({ sql: 'INSERT OR REPLACE INTO property_cleaner (property_id, cleaner_id, role) VALUES (?, ?, ?)', args: [property_id, cleanerId, role || 'primary'] });
    }
  }

  const cleaner = await db.execute({ sql: 'SELECT * FROM cleaner WHERE id = ?', args: [cleanerId] });
  return c.json(cleaner.rows[0], 201);
});

// Accept invite
app.get('/api/invite/:token', async (c) => {
  const token = c.req.param('token');
  const result = await db.execute({
    sql: `SELECT c.*, GROUP_CONCAT(p.name) as property_names FROM cleaner c LEFT JOIN property_cleaner pc ON pc.cleaner_id = c.id LEFT JOIN property p ON p.id = pc.property_id WHERE c.invite_token = ? GROUP BY c.id`,
    args: [token],
  });
  const cleaner = result.rows[0] as any;
  if (!cleaner) return c.json({ error: 'Invalid or expired invite' }, 404);
  return c.json({ name: cleaner.name, status: cleaner.status, properties: cleaner.property_names?.split(',') || [], language: cleaner.language });
});

app.post('/api/invite/:token/accept', async (c) => {
  const token = c.req.param('token');
  const result = await db.execute({ sql: 'SELECT * FROM cleaner WHERE invite_token = ?', args: [token] });
  const cleaner = result.rows[0] as any;
  if (!cleaner) return c.json({ error: 'Invalid or expired invite' }, 404);
  // The invite ties the signed-in Kozy account to this cleaner: from then on the app opens her cleaner view.
  const userId = await optionalUserId(c);
  if (!userId) return c.json({ error: 'Sign in first' }, 401);
  if (cleaner.clerk_user_id && cleaner.clerk_user_id !== userId) return c.json({ error: 'Invite already used by another account' }, 409);
  const owns = await db.execute({ sql: 'SELECT 1 FROM property WHERE user_id = ? LIMIT 1', args: [userId] });
  if (owns.rows.length) return c.json({ error: 'This account is an owner account' }, 409);

  const body = await c.req.json().catch(() => ({}));
  const { phone, email } = body;
  await db.execute({
    sql: `UPDATE cleaner SET status = 'active', invite_accepted_at = COALESCE(invite_accepted_at, ?), clerk_user_id = ?,
          phone = COALESCE(?, phone), email = COALESCE(?, email) WHERE id = ?`,
    args: [new Date().toISOString(), userId, phone || null, email || null, cleaner.id],
  });
  return c.json({ ok: true, name: cleaner.name });
});

// Resend invite
app.post('/api/cleaners/:id/resend-invite', async (c) => {
  const id = Number(c.req.param('id'));
  const result = await db.execute({ sql: 'SELECT * FROM cleaner WHERE id = ?', args: [id] });
  const cleaner = result.rows[0] as any;
  if (!cleaner) return c.json({ error: 'Not found' }, 404);
  if (!cleaner.invite_token) return c.json({ error: 'No invite token' }, 400);

  await db.execute({ sql: 'UPDATE cleaner SET invite_sent_at = ? WHERE id = ?', args: [new Date().toISOString(), id] });
  return c.json({ ok: true, invite_token: cleaner.invite_token, invite_method: cleaner.invite_method });
});

app.get('/api/cleaners/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const result = await db.execute({ sql: 'SELECT * FROM cleaner WHERE id = ?', args: [id] });
  const cleaner = result.rows[0];
  if (!cleaner) return c.json({ error: 'Not found' }, 404);
  const assignments = await db.execute({
    sql: 'SELECT pc.*, p.name as property_name FROM property_cleaner pc JOIN property p ON p.id = pc.property_id WHERE pc.cleaner_id = ?',
    args: [id],
  });
  return c.json({ ...(cleaner as any), assignments: assignments.rows });
});

app.post('/api/cleaners/:id/assign', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json();
  const { property_id, role } = body;
  if (!property_id || !role) return c.json({ error: 'property_id and role required' }, 400);
  if (!(await ownsProperty(c.get('userId'), Number(property_id)))) return c.json({ error: 'Not your property' }, 403);

  await db.execute({ sql: 'INSERT OR REPLACE INTO property_cleaner (property_id, cleaner_id, role) VALUES (?, ?, ?)', args: [property_id, id, role] });
  return c.json({ ok: true });
});

app.put('/api/cleaners/:id/assignments', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json();
  const { assignments } = body; // [{property_id, role}]
  if (!(await ownsAll(c.get('userId'), assignments))) return c.json({ error: 'Not your property' }, 403);
  await db.execute({ sql: 'DELETE FROM property_cleaner WHERE cleaner_id = ?', args: [id] });
  if (Array.isArray(assignments)) {
    for (const { property_id, role } of assignments) {
      await db.execute({ sql: 'INSERT INTO property_cleaner (property_id, cleaner_id, role) VALUES (?, ?, ?)', args: [property_id, id, role || 'primary'] });
    }
  }
  return c.json({ ok: true });
});

app.put('/api/cleaners/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json();
  const { name, email, phone } = body;
  if (!name) return c.json({ error: 'Name is required' }, 400);
  await db.execute({ sql: 'UPDATE cleaner SET name = ?, email = ?, phone = ? WHERE id = ?', args: [name, email || null, phone || null, id] });
  const result = await db.execute({ sql: 'SELECT * FROM cleaner WHERE id = ?', args: [id] });
  return c.json(result.rows[0]);
});

app.delete('/api/cleaners/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const userId = c.get('userId');
  // Tasks and payments at another account's home belong to that account: they are never deleted from here.
  const elsewhere = await db.execute({
    sql: `SELECT 1 FROM cleaning_task ct JOIN property pr ON pr.id = ct.property_id LEFT JOIN payment p ON p.task_id = ct.id
          WHERE (ct.assigned_to = ? OR p.cleaner_id = ?) AND NOT ? AND pr.user_id IS NOT ? LIMIT 1`,
    args: [id, id, userId === 'dev-user' ? 1 : 0, userId],
  });
  if (elsewhere.rows.length) return c.json({ error: 'This cleaner has work at a home of another account' }, 409);
  await db.execute({ sql: 'DELETE FROM property_cleaner WHERE cleaner_id = ?', args: [id] });
  // Payments first: they refer to the tasks.
  await db.execute({ sql: 'DELETE FROM payment WHERE cleaner_id = ? OR task_id IN (SELECT id FROM cleaning_task WHERE assigned_to = ?)', args: [id, id] });
  await db.execute({ sql: 'DELETE FROM cleaning_task WHERE assigned_to = ?', args: [id] });
  await db.execute({ sql: 'DELETE FROM cleaner WHERE id = ?', args: [id] });
  return c.json({ ok: true });
});

// Property update & delete
/** The home gets another Smoobu apartment: the old one's prices go, and Kozy sends none to the new one before the owner says so. */
async function forgetApartment(id: number) {
  const { forgetShadow } = await import('./pricing/shadow.js');
  const { parisClock } = await import('./cleaning/engine.js');
  await db.execute({ sql: 'DELETE FROM pricing_push WHERE property_id = ?', args: [id] });
  await forgetShadow([id], parisClock(new Date()).date, true);
}

app.put('/api/properties/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json();
  const { name, address, checkout_time, checkin_time, cleaning_mins, rate, sunday_rate, color, ical_airbnb, ical_booking, purchase_price, travaux, monthly_charges, monthly_revenue, credit_mensuel, smoobu_apartment_id } = body;
  // Another Smoobu apartment: the prices stored for the old one no longer describe this property.
  const before = (await db.execute({ sql: 'SELECT smoobu_apartment_id FROM property WHERE id = ?', args: [id] })).rows[0] as any;
  if (before && String(before.smoobu_apartment_id ?? '') !== String(smoobu_apartment_id ?? '')) {
    await forgetApartment(id);
  }
  await db.execute({
    sql: `UPDATE property SET name=?, address=?, checkout_time=?, checkin_time=?, cleaning_mins=?, rate=?, sunday_rate=?, color=?, ical_airbnb=?, ical_booking=?, purchase_price=?, travaux=?, monthly_charges=?, monthly_revenue=?, credit_mensuel=?, smoobu_apartment_id=? WHERE id=?`,
    args: [name, address, checkout_time, checkin_time, cleaning_mins, rate, sunday_rate, color, ical_airbnb || null, ical_booking || null, purchase_price ?? null, travaux ?? 0, monthly_charges ?? 0, monthly_revenue ?? 0, credit_mensuel ?? 0, smoobu_apartment_id ?? null, id],
  });
  const prop = await db.execute({ sql: 'SELECT * FROM property WHERE id = ?', args: [id] });
  if (prop.rows.length === 0) return c.json({ error: 'Not found' }, 404);
  return c.json(prop.rows[0]);
});

app.patch('/api/properties/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json();
  // A few settings can be changed one by one, unlike PUT which replaces them all.
  const settings = Object.keys(PROPERTY_FIELDS).filter((k) => body[k] !== undefined);
  const invalid = settings.filter((k) => !PROPERTY_FIELDS[k](body[k]));
  if (invalid.length) return c.json({ error: 'invalid', fields: invalid }, 400);
  if (settings.length) {
    await db.execute({ sql: `UPDATE property SET ${settings.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, args: [...settings.map((k) => body[k]), id] });
  }
  if (body.enabled !== undefined) {
    await db.execute({ sql: 'UPDATE property SET enabled = ? WHERE id = ?', args: [body.enabled ? 1 : 0, id] });
  }
  const prop = await db.execute({ sql: 'SELECT * FROM property WHERE id = ?', args: [id] });
  if (prop.rows.length === 0) return c.json({ error: 'Not found' }, 404);
  return c.json(prop.rows[0]);
});

app.delete('/api/properties/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const { owesGuests } = await import('./sites/requests.js');
  if (await owesGuests(id)) return c.json({ error: 'guest_paid' }, 409);
  await db.execute({ sql: 'DELETE FROM property_cleaner WHERE property_id = ?', args: [id] });
  await db.execute({ sql: 'DELETE FROM shopping_request WHERE property_id = ?', args: [id] });
  await db.execute({ sql: 'DELETE FROM payment WHERE task_id IN (SELECT id FROM cleaning_task WHERE property_id = ?)', args: [id] });
  await db.execute({ sql: 'DELETE FROM cleaning_task WHERE property_id = ?', args: [id] });
  await db.execute({ sql: 'DELETE FROM booking WHERE property_id = ?', args: [id] });
  const { dropPricing } = await import('./pricing/shadow.js');
  await dropPricing(id);
  await db.execute({ sql: 'DELETE FROM booking_request WHERE property_id = ?', args: [id] });
  await db.execute({ sql: 'DELETE FROM booking_site_photo WHERE property_id = ?', args: [id] });
  await db.execute({ sql: 'DELETE FROM booking_site WHERE property_id = ?', args: [id] });
  await db.execute({ sql: 'DELETE FROM property WHERE id = ?', args: [id] });
  return c.json({ ok: true });
});

// Tasks: an owner sees the tasks of their properties, a cleaner only her own (see /api/cleaner/planning).
app.get('/api/tasks', async (c) => {
  const userId = c.get('userId');
  const all = userId === 'dev-user';
  const result = await db.execute({
    sql: `SELECT ct.*, p.name as property_name, cl.name as cleaner_name
          FROM cleaning_task ct
          JOIN property p ON p.id = ct.property_id
          LEFT JOIN cleaner cl ON cl.id = ct.assigned_to
          WHERE ? OR p.user_id = ? OR ct.assigned_to = (SELECT id FROM cleaner WHERE clerk_user_id = ?)`,
    args: [all ? 1 : 0, userId, userId],
  });
  return c.json(result.rows);
});

app.post('/api/tasks', async (c) => {
  const body = await c.req.json();
  const { property_id, booking_id, date, status, assigned_to, rate } = body;
  if (!property_id || !date) return c.json({ error: 'property_id and date required' }, 400);
  if (!(await ownsProperty(c.get('userId'), Number(property_id)))) return c.json({ error: 'Not your property' }, 403);
  const { ownsCleaner } = await import('./cleaning/engine.js');
  if (assigned_to && !(await ownsCleaner(c.get('userId'), Number(assigned_to)))) return c.json({ error: 'Not your cleaner' }, 403);
  const result = await db.execute({
    sql: 'INSERT INTO cleaning_task (property_id, booking_id, date, status, assigned_to, rate) VALUES (?, ?, ?, ?, ?, ?)',
    args: [property_id, booking_id || null, date, status || 'pending', assigned_to || null, rate || null],
  });
  const task = await db.execute({ sql: 'SELECT * FROM cleaning_task WHERE id = ?', args: [Number(result.lastInsertRowid)] });
  return c.json(task.rows[0], 201);
});

// Status change by the property's owner or the cleaner the task is assigned to.
app.patch('/api/tasks/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const userId = c.get('userId');
  const { status } = await c.req.json();
  if (!['pending', 'confirmed', 'in_progress', 'done'].includes(status)) return c.json({ error: 'invalid status' }, 400);
  const allowed = await db.execute({
    sql: `SELECT ct.id FROM cleaning_task ct JOIN property p ON p.id = ct.property_id
          WHERE ct.id = ? AND (? OR p.user_id = ? OR ct.assigned_to = (SELECT id FROM cleaner WHERE clerk_user_id = ?))`,
    args: [id, userId === 'dev-user' ? 1 : 0, userId, userId],
  });
  if (!allowed.rows.length) return c.json({ error: 'Not found' }, 404);
  // Like /api/visit/tasks/:id/finish: a cleaning cannot be finished before it is started.
  if (status === 'done') {
    const current = await taskStatus(id);
    if (current !== 'in_progress' && current !== 'done') {
      return c.json({ error: 'Start the cleaning before finishing it.' }, 409);
    }
  }
  const now = new Date().toISOString();
  if (status === 'in_progress') {
    await db.execute({ sql: 'UPDATE cleaning_task SET status = ?, started_at = COALESCE(started_at, ?) WHERE id = ?', args: [status, now, id] });
  } else if (status === 'done') {
    await db.execute({ sql: 'UPDATE cleaning_task SET status = ?, started_at = COALESCE(started_at, ?), finished_at = COALESCE(finished_at, ?) WHERE id = ?', args: [status, now, now, id] });
  } else if (status === 'pending') {
    await db.execute({ sql: "UPDATE cleaning_task SET status = ?, started_at = NULL, finished_at = NULL WHERE id = ?", args: [status, id] });
  } else {
    await db.execute({ sql: 'UPDATE cleaning_task SET status = ? WHERE id = ?', args: [status, id] });
  }
  const task = await db.execute({ sql: 'SELECT * FROM cleaning_task WHERE id = ?', args: [id] });
  return c.json(task.rows[0]);
});

// Payments: scoped to the account that owns the cleaned property (or the cleaner, when a payment has no task).
app.get('/api/payments', async (c) => {
  const userId = c.get('userId');
  const result = await db.execute({
    sql: `SELECT p.*, cl.name as cleaner_name, ct.date as task_date, ct.property_id, pr.name as property_name
          FROM payment p
          LEFT JOIN cleaner cl ON cl.id = p.cleaner_id
          LEFT JOIN cleaning_task ct ON ct.id = p.task_id
          LEFT JOIN property pr ON pr.id = ct.property_id
          WHERE ? OR COALESCE(pr.user_id, cl.owner_id) = ?`,
    args: [userId === 'dev-user' ? 1 : 0, userId],
  });
  return c.json(result.rows);
});

app.patch('/api/payments/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ error: 'Not found' }, 404);
  const userId = c.get('userId');
  const body = await c.req.json();
  const own = await db.execute({
    sql: `SELECT p.id FROM payment p
          LEFT JOIN cleaner cl ON cl.id = p.cleaner_id
          LEFT JOIN cleaning_task ct ON ct.id = p.task_id
          LEFT JOIN property pr ON pr.id = ct.property_id
          WHERE p.id = ? AND (? OR COALESCE(pr.user_id, cl.owner_id) = ?)`,
    args: [id, userId === 'dev-user' ? 1 : 0, userId],
  });
  if (!own.rows.length) return c.json({ error: 'Not found' }, 404);
  const paid = body.paid ? 1 : 0;
  const paid_at = paid ? new Date().toISOString() : null;
  await db.execute({ sql: 'UPDATE payment SET paid = ?, paid_at = ? WHERE id = ?', args: [paid, paid_at, id] });
  const payment = await db.execute({ sql: 'SELECT * FROM payment WHERE id = ?', args: [id] });
  return c.json(payment.rows[0]);
});

// Shopping: the owner sees requests for their properties, a cleaner her own; she can only ask for her properties.
app.get('/api/shopping', async (c) => {
  const userId = c.get('userId');
  const result = await db.execute({
    sql: `SELECT sr.*, p.name as property_name, cl.name as cleaner_name
          FROM shopping_request sr
          JOIN property p ON p.id = sr.property_id
          LEFT JOIN cleaner cl ON cl.id = sr.cleaner_id
          WHERE ? OR p.user_id = ? OR sr.cleaner_id = (SELECT id FROM cleaner WHERE clerk_user_id = ?)`,
    args: [userId === 'dev-user' ? 1 : 0, userId, userId],
  });
  return c.json(result.rows);
});

app.post('/api/shopping', async (c) => {
  const userId = c.get('userId');
  const { property_id, items } = await c.req.json();
  if (!property_id || !items) return c.json({ error: 'property_id and items required' }, 400);
  const me = (await db.execute({ sql: 'SELECT id FROM cleaner WHERE clerk_user_id = ?', args: [userId] })).rows[0] as any;
  const mine = me
    ? (await db.execute({ sql: 'SELECT 1 FROM property_cleaner WHERE cleaner_id = ? AND property_id = ?', args: [me.id, property_id] })).rows.length > 0
    : await ownsProperty(userId, Number(property_id));
  if (!mine) return c.json({ error: 'Not your property' }, 403);
  const result = await db.execute({ sql: 'INSERT INTO shopping_request (property_id, cleaner_id, items) VALUES (?, ?, ?)', args: [property_id, me?.id ?? null, items] });
  const sr = await db.execute({ sql: 'SELECT * FROM shopping_request WHERE id = ?', args: [Number(result.lastInsertRowid)] });
  return c.json(sr.rows[0], 201);
});

app.patch('/api/shopping/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const { status } = await c.req.json();
  const own = await db.execute({
    sql: 'SELECT sr.id FROM shopping_request sr JOIN property p ON p.id = sr.property_id WHERE sr.id = ? AND (? OR p.user_id = ?)',
    args: [id, c.get('userId') === 'dev-user' ? 1 : 0, c.get('userId')],
  });
  if (!own.rows.length) return c.json({ error: 'Not found' }, 404);
  await db.execute({ sql: 'UPDATE shopping_request SET status = ? WHERE id = ?', args: [status, id] });
  const sr = await db.execute({ sql: 'SELECT * FROM shopping_request WHERE id = ?', args: [id] });
  return c.json(sr.rows[0]);
});

// Bookings
app.get('/api/bookings', async (c) => {
  const userId = c.get('userId');
  const result = userId && userId !== 'dev-user'
    ? await db.execute({
        sql: `
          SELECT b.*, p.name as property_name, p.color as property_color
          FROM booking b
          LEFT JOIN property p ON p.id = b.property_id
          WHERE (b.status IS NULL OR b.status != 'cancelled')
            AND (p.user_id = ? OR p.user_id IS NULL)
        `,
        args: [userId],
      })
    : await db.execute(`
        SELECT b.*, p.name as property_name, p.color as property_color
        FROM booking b
        LEFT JOIN property p ON p.id = b.property_id
        WHERE (b.status IS NULL OR b.status != 'cancelled')
      `);
  return c.json(result.rows);
});

// iCal preview
app.post('/api/ical-preview', async (c) => {
  const { url } = await c.req.json();
  if (!url) return c.json({ error: 'URL required' }, 400);
  try {
    const bookings = await fetchAndParseIcal(url);
    return c.json({ valid: true, count: bookings.length, bookings });
  } catch (e: any) {
    return c.json({ valid: false, error: e.message }, 400);
  }
});

// Sync for a single property (unified: Smoobu primary, iCal fallback)
app.post('/api/properties/:id/sync', async (c) => {
  const id = Number(c.req.param('id'));
  const userId = c.get('userId');
  try {
    const result = await syncProperty(id, userId);
    return c.json(result);
  } catch (e: any) {
    return c.json({ error: e.message }, 400);
  }
});

// Legacy iCal sync endpoint (kept for backward compatibility)
app.post('/api/properties/:id/ical-sync', async (c) => {
  const id = Number(c.req.param('id'));
  const userId = c.get('userId');
  try {
    const result = await syncProperty(id, userId);
    return c.json(result);
  } catch (e: any) {
    return c.json({ error: e.message }, 400);
  }
});

// Sync all properties (unified: Smoobu primary, iCal fallback)
app.post('/api/sync-all', async (c) => {
  const userId = c.get('userId');
  const properties = userId && userId !== 'dev-user'
    ? await db.execute({ sql: 'SELECT id FROM property WHERE user_id = ? OR user_id IS NULL', args: [userId] })
    : await db.execute('SELECT id FROM property');
  
  const results = [];
  for (const p of properties.rows as any[]) {
    try {
      const result = await syncProperty(p.id, userId);
      results.push(result);
    } catch (e: any) {
      results.push({ propertyId: p.id, error: e.message });
    }
  }
  return c.json({ synced: results.length, results });
});

// Legacy iCal sync all endpoint (kept for backward compatibility)
app.post('/api/ical-sync-all', async (c) => {
  const userId = c.get('userId');
  const properties = userId && userId !== 'dev-user'
    ? await db.execute({ sql: 'SELECT id FROM property WHERE user_id = ? OR user_id IS NULL', args: [userId] })
    : await db.execute('SELECT id FROM property');
  
  const results = [];
  for (const p of properties.rows as any[]) {
    try {
      const result = await syncProperty(p.id, userId);
      results.push(result);
    } catch (e: any) {
      results.push({ propertyId: p.id, error: e.message });
    }
  }
  return c.json({ synced: results.length, results });
});

// Sync all properties (unified: Smoobu primary, iCal fallback) - alias for /api/sync-all
app.post('/api/smoobu-sync', async (c) => {
  const userId = c.get('userId');
  const properties = userId && userId !== 'dev-user'
    ? await db.execute({ sql: 'SELECT id FROM property WHERE user_id = ? OR user_id IS NULL', args: [userId] })
    : await db.execute('SELECT id FROM property');
  
  const results = [];
  let totalCreated = 0;
  let totalUpdated = 0;

  for (const p of properties.rows as any[]) {
    try {
      const result = await syncProperty(p.id, userId);
      results.push(result);
      totalCreated += result.created || 0;
      totalUpdated += result.updated || 0;
    } catch (e: any) {
      results.push({ propertyId: p.id, error: e.message });
    }
  }

  // The Sync button counts as a sync when every home came through Smoobu.
  if (userId && results.length && results.every((r) => r.source === 'smoobu')) await markSmoobuSync(userId);

  return c.json({
    synced: results.length,
    totalEnriched: totalCreated + totalUpdated, // For backward compatibility with frontend
    totalCreated,
    totalUpdated,
    results
  });
});

// List all Smoobu apartments
app.get('/api/smoobu/apartments', async (c) => {
  const userId = c.get('userId');

  // Get user's encrypted Smoobu API key
  const keyResult = await db.execute({
    sql: 'SELECT smoobu_api_key_encrypted FROM user WHERE id = ?',
    args: [userId]
  });

  const encryptedKey = keyResult.rows[0] ? (keyResult.rows[0] as any).smoobu_api_key_encrypted : null;

  if (!encryptedKey) {
    return c.json({ error: 'Smoobu API key not configured. Please add it in Settings.' }, 400);
  }

  // Decrypt the API key
  const { decryptApiKey } = await import('./encryption.js');
  const { parseSmoobuCredentials } = await import('./smoobu-client.js');
  const smoobuCreds = parseSmoobuCredentials(decryptApiKey(encryptedKey));

  try {
    const { fetchSmoobuApartments } = await import('./smoobu-sync.js');
    const apartments = await fetchSmoobuApartments(smoobuCreds);
    return c.json({ apartments });
  } catch (e: any) {
    return c.json({ error: e.message }, 400);
  }
});

// Sync ALL Smoobu bookings (auto-detects all apartments)
app.post('/api/smoobu/sync-all', async (c) => {
  const userId = c.get('userId');

  // Get user's encrypted Smoobu API key
  const keyResult = await db.execute({
    sql: 'SELECT smoobu_api_key_encrypted FROM user WHERE id = ?',
    args: [userId]
  });

  const encryptedKey = keyResult.rows[0] ? (keyResult.rows[0] as any).smoobu_api_key_encrypted : null;

  if (!encryptedKey) {
    return c.json({ error: 'Smoobu API key not configured. Please add it in Settings.' }, 400);
  }

  // Decrypt the API key
  const { decryptApiKey } = await import('./encryption.js');
  const { parseSmoobuCredentials } = await import('./smoobu-client.js');
  const smoobuCreds = parseSmoobuCredentials(decryptApiKey(encryptedKey));

  try {
    const { fetchSmoobuApartments, fetchSmoobuBookings, syncSmoobuBookings } = await import('./smoobu-sync.js');
    
    // Step 1: Fetch all apartments from Smoobu
    const apartments = await fetchSmoobuApartments(smoobuCreds);
    
    // Step 2: Fetch all reservations from Smoobu
    const reservations = await fetchSmoobuBookings(smoobuCreds);
    
    // Step 3: Get all existing properties from DB
    const propertiesResult = userId && userId !== 'dev-user'
      ? await db.execute({ sql: 'SELECT id, name, smoobu_apartment_id FROM property WHERE user_id = ? OR user_id IS NULL', args: [userId] })
      : await db.execute('SELECT id, name, smoobu_apartment_id FROM property');
    
    const properties = propertiesResult.rows as any[];
    
    // Step 4: For each apartment, find or update matching property
    const results = [];
    for (const apartment of apartments) {
      // Find existing property by smoobu_apartment_id or name
      let property = properties.find(p => p.smoobu_apartment_id === apartment.id);
      
      if (!property) {
        // Try matching by name (fuzzy)
        property = properties.find(p => 
          p.name.toLowerCase().includes(apartment.name.toLowerCase()) ||
          apartment.name.toLowerCase().includes(p.name.toLowerCase())
        );
        
        // Auto-update smoobu_apartment_id if found
        if (property) {
          await forgetApartment(Number(property.id));
          await db.execute({
            sql: 'UPDATE property SET smoobu_apartment_id = ? WHERE id = ?',
            args: [apartment.id, property.id]
          });
          property.smoobu_apartment_id = apartment.id;
        }
      }
      
      if (property) {
        // Sync bookings for this property
        const syncResult = await syncSmoobuBookings(property.id, smoobuCreds, apartment.id);
        results.push({
          propertyName: property.name,
          apartmentName: apartment.name,
          ...syncResult
        });
      } else {
        results.push({
          apartmentId: apartment.id,
          apartmentName: apartment.name,
          skipped: true,
          reason: 'No matching property in Kozy (create property manually or rename to match)'
        });
      }
    }
    
    return c.json({
      success: true,
      apartments: apartments.length,
      synced: results.filter(r => !r.skipped).length,
      skipped: results.filter(r => r.skipped).length,
      results
    });
  } catch (e: any) {
    return c.json({ error: e.message }, 400);
  }
});

// Smoobu sync for a single property
app.post('/api/properties/:id/smoobu-sync', async (c) => {
  const id = Number(c.req.param('id'));
  const userId = c.get('userId');

  // Get user's encrypted Smoobu API key
  const keyResult = await db.execute({
    sql: 'SELECT smoobu_api_key_encrypted FROM user WHERE id = ?',
    args: [userId]
  });

  const encryptedKey = keyResult.rows[0] ? (keyResult.rows[0] as any).smoobu_api_key_encrypted : null;

  if (!encryptedKey) {
    return c.json({ error: 'Smoobu API key not configured. Please add it in Settings.' }, 400);
  }

  // Decrypt the API key
  const { decryptApiKey } = await import('./encryption.js');
  const { parseSmoobuCredentials } = await import('./smoobu-client.js');
  const smoobuCreds = parseSmoobuCredentials(decryptApiKey(encryptedKey));

  // Get property's Smoobu apartment ID if configured
  const propResult = await db.execute({ sql: 'SELECT smoobu_apartment_id FROM property WHERE id = ?', args: [id] });
  const property = propResult.rows[0] as any;
  const apartmentId = property?.smoobu_apartment_id || undefined;

  try {
    const result = await syncSmoobuData(id, smoobuCreds, apartmentId);
    return c.json(result);
  } catch (e: any) {
    return c.json({ error: e.message }, 400);
  }
});

// === API Token Management ===

// One active token per owner: it opens /api/external/* for that owner's homes only.
async function createApiToken(userId: string) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.execute({ sql: 'INSERT INTO api_token (token, name, user_id) VALUES (?, ?, ?)', args: [token, 'default', userId] });
  return (await db.execute({ sql: 'SELECT * FROM api_token WHERE token = ?', args: [token] })).rows[0];
}
const revokeApiTokens = (userId: string) =>
  db.execute({ sql: 'UPDATE api_token SET revoked = 1 WHERE revoked = 0 AND user_id = ?', args: [userId] });

app.get('/api/settings/api-token', async (c) => {
  const userId = c.get('userId');
  const result = await db.execute({ sql: 'SELECT * FROM api_token WHERE revoked = 0 AND user_id = ? ORDER BY id DESC LIMIT 1', args: [userId] });
  return c.json(result.rows[0] ?? await createApiToken(userId));
});

app.post('/api/settings/api-token/regenerate', async (c) => {
  await revokeApiTokens(c.get('userId'));
  return c.json(await createApiToken(c.get('userId')));
});

app.post('/api/settings/api-token/revoke', async (c) => {
  await revokeApiTokens(c.get('userId'));
  return c.json({ ok: true, message: 'Token revoked' });
});

// === Smoobu Settings ===

app.get('/api/settings/smoobu-key-exists', async (c) => {
  const userId = c.get('userId');
  const result = await db.execute({
    sql: 'SELECT smoobu_api_key_encrypted FROM user WHERE id = ?',
    args: [userId]
  });
  const hasKey = result.rows[0] && (result.rows[0] as any).smoobu_api_key_encrypted !== null;
  // automatic: without a scheduler secret, nothing can call the hourly sync.
  return c.json({ exists: hasKey, lastSync: await lastSmoobuSync(userId), automatic: Boolean(process.env.MESSAGING_CRON_SECRET) });
});

app.get('/api/settings/smoobu-key', async (c) => {
  // SECURITY: Never return the plaintext key to frontend
  // This endpoint is removed for security reasons
  return c.json({ error: 'Endpoint disabled for security. API key is encrypted and cannot be retrieved.' }, 403);
});

app.post('/api/settings/smoobu-key', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json();
  const { key, secret } = body;

  if (!key) {
    return c.json({ error: 'key is required' }, 400);
  }

  const { smoobuFetch, serializeSmoobuCredentials } = await import('./smoobu-client.js');
  const smoobuCreds = { keyId: String(key).trim(), secret: secret ? String(secret).trim() : undefined };

  // Test the API key first
  try {
    const testResponse = await smoobuFetch(smoobuCreds, '/api/me');

    if (!testResponse.ok) {
      return c.json({ error: 'Invalid Smoobu API key' }, 400);
    }
  } catch (e: any) {
    return c.json({ error: 'Failed to validate Smoobu API key' }, 400);
  }

  // Encrypt and save the key
  const { encryptApiKey } = await import('./encryption.js');
  const encryptedKey = encryptApiKey(serializeSmoobuCredentials(smoobuCreds));

  await db.execute({
    sql: 'INSERT INTO user (id, smoobu_api_key_encrypted, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET smoobu_api_key_encrypted = ?, updated_at = ?',
    args: [userId, encryptedKey, new Date().toISOString(), encryptedKey, new Date().toISOString()]
  });

  return c.json({ ok: true });
});

// === External API ===

/** The owner of the API token, or null. Tokens from before they had an owner (user_id NULL) are refused. */
async function externalTokenOwner(c: any): Promise<string | null> {
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  const result = await db.execute({
    sql: 'SELECT id, user_id FROM api_token WHERE token = ? AND revoked = 0 AND user_id IS NOT NULL', args: [authHeader.slice(7)],
  });
  const row = result.rows[0] as any;
  if (!row) return null;
  // 'dev-user' sees every home: it only exists without Clerk
  if (row.user_id === 'dev-user' && process.env.CLERK_SECRET_KEY) return null;
  await db.execute({ sql: 'UPDATE api_token SET last_used_at = ? WHERE id = ?', args: [new Date().toISOString(), row.id] });
  return String(row.user_id);
}

app.get('/api/external/properties', async (c) => {
  const owner = await externalTokenOwner(c);
  if (!owner) {
    return c.json({ error: 'Unauthorized. Provide a valid Bearer token.' }, 401);
  }

  const propResult = await db.execute({
    sql: 'SELECT * FROM property WHERE enabled = 1 AND (? OR user_id = ?)', args: [owner === 'dev-user' ? 1 : 0, owner],
  });
  const properties = propResult.rows as any[];

  const result = await Promise.all(properties.map(async (p: any) => {
    const bookingsResult = await db.execute({ sql: 'SELECT * FROM booking WHERE property_id = ?', args: [p.id] });
    const bookings = bookingsResult.rows as any[];

    const now = new Date();
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const monthEnd = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, '0')}-01`;
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();

    let bookedNights = 0;
    for (const b of bookings) {
      const cin = new Date(b.checkin_date);
      const cout = new Date(b.checkout_date);
      const start = cin < new Date(monthStart) ? new Date(monthStart) : cin;
      const end = cout > new Date(monthEnd) ? new Date(monthEnd) : cout;
      const nights = Math.max(0, Math.floor((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)));
      bookedNights += nights;
    }

    const occupancyRate = daysInMonth > 0 ? Math.round((bookedNights / daysInMonth) * 100) : 0;

    const tasksResult = await db.execute({ sql: 'SELECT * FROM cleaning_task WHERE property_id = ?', args: [p.id] });
    const tasks = tasksResult.rows as any[];
    const totalCleaningCosts = tasks.reduce((sum: number, t: any) => sum + (t.rate || 0), 0);
    const estimatedRevenue = bookedNights * (p.rate || 50);

    return {
      id: p.id,
      name: p.name,
      address: p.address,
      color: p.color,
      enabled: !!p.enabled,
      bookings_count: bookings.length,
      occupancy: {
        current_month: {
          booked_nights: bookedNights,
          total_nights: daysInMonth,
          rate_percent: occupancyRate,
        },
      },
      costs: {
        cleaning_total: totalCleaningCosts,
        cleaning_tasks_count: tasks.length,
      },
      revenue: {
        estimated: estimatedRevenue,
        note: 'Estimated from booked nights. Connect a PMS for accurate revenue.',
      },
    };
  }));

  return c.json({ properties: result, generated_at: new Date().toISOString() });
});


// /api/dev/seed — Task #829: Seed test bookings + cleaning tasks for cleaner testing
app.post('/api/dev/seed', async (c) => {
  if (process.env.NODE_ENV === 'production') {
    return c.json({ error: 'Dev-only endpoint' }, 403);
  }
  try {
    const result = await seedCleanerTestData();
    return c.json(result);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});


// Seed / Reset
app.post('/api/seed', async (c) => {
  await seedTestData();
  return c.json({ ok: true, message: 'Test data seeded' });
});

app.post('/api/reset', async (c) => {
  await clearAll();
  return c.json({ ok: true, message: 'All data cleared' });
});

// Weekly summary helper
function getNextWeekRange() {
  const now = new Date();
  const day = now.getDay(); // 0=Sun, 1=Mon
  const daysUntilMon = day === 0 ? 1 : 8 - day;
  const mon = new Date(now);
  mon.setDate(now.getDate() + daysUntilMon);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  return { from: fmt(mon), to: fmt(sun) };
}



// ── Dev Seed (test cleaners, properties and tasks) ──────────────
app.post('/api/dev/seed', async (c) => {
  // Ensure we have test cleaners/properties
  const cleaners = await db.execute('SELECT COUNT(*) as cnt FROM cleaner');
  if ((cleaners.rows[0] as any).cnt === 0) {
    await db.execute({ sql: 'INSERT INTO cleaner (name,email,phone) VALUES (?,?,?)', args: ['Test Owner','owner@example.com','+33600000001'] });
    await db.execute({ sql: 'INSERT INTO cleaner (name,email,phone) VALUES (?,?,?)', args: ['Test Cleaner','cleaner@example.com','+33600000002'] });
  }
  const props = await db.execute('SELECT COUNT(*) as cnt FROM property');
  if ((props.rows[0] as any).cnt === 0) {
    await db.execute({ sql: 'INSERT INTO property (name,address,rate,sunday_rate,color) VALUES (?,?,?,?,?)', args: ['Studio Montmartre','12 Rue Lepic, Paris',50,70,'#3B82F6'] });
    await db.execute({ sql: 'INSERT INTO property (name,address,rate,sunday_rate,color) VALUES (?,?,?,?,?)', args: ['Apt Marais','8 Rue de Turenne, Paris',60,80,'#10B981'] });
  }
  // Get IDs
  const cl = await db.execute('SELECT id FROM cleaner ORDER BY id LIMIT 2');
  const pr = await db.execute('SELECT id FROM property ORDER BY id LIMIT 2');
  const cleanerId = (cl.rows[0] as any).id;
  const propId1 = (pr.rows[0] as any).id;
  const propId2 = pr.rows.length > 1 ? (pr.rows[1] as any).id : propId1;

  // Assign cleaner to properties
  await db.execute({ sql: 'INSERT OR IGNORE INTO property_cleaner (property_id,cleaner_id,role) VALUES (?,?,?)', args: [propId1, cleanerId, 'primary'] });
  await db.execute({ sql: 'INSERT OR IGNORE INTO property_cleaner (property_id,cleaner_id,role) VALUES (?,?,?)', args: [propId2, cleanerId, 'primary'] });

  // Create cleaning tasks for next week
  const { from } = getNextWeekRange();
  const day1 = from; // Monday
  const day2 = (() => { const d = new Date(from); d.setDate(d.getDate() + 2); return d.toISOString().slice(0,10); })(); // Wednesday
  const day3 = (() => { const d = new Date(from); d.setDate(d.getDate() + 4); return d.toISOString().slice(0,10); })(); // Friday

  // Check if tasks already exist for that week
  const existing = await db.execute({ sql: 'SELECT id FROM cleaning_task WHERE date >= ? AND assigned_to = ?', args: [from, cleanerId] });
  if ((existing.rows as any[]).length === 0) {
    await db.execute({ sql: 'INSERT INTO cleaning_task (property_id,date,status,assigned_to,rate) VALUES (?,?,?,?,?)', args: [propId1, day1, 'pending', cleanerId, 50] });
    await db.execute({ sql: 'INSERT INTO cleaning_task (property_id,date,status,assigned_to,rate) VALUES (?,?,?,?,?)', args: [propId2, day2, 'pending', cleanerId, 60] });
    await db.execute({ sql: 'INSERT INTO cleaning_task (property_id,date,status,assigned_to,rate) VALUES (?,?,?,?,?)', args: [propId1, day3, 'confirmed', cleanerId, 50] });
  }

  return c.json({ ok: true, cleanerId, message: 'Dev seed complete — tasks for next week created' });
});

// Export app for Vercel adapter
export default app;

// Node.js server (only when not on Vercel)
if (!process.env.VERCEL) {
  const { serve } = await import('@hono/node-server');
  const { listenHost } = await import('./listen-host.js');
  const port = Number(process.env.PORT) || 5002;
  const hostname = listenHost(process.env);
  serve({ fetch: app.fetch, port, hostname }, () => {
    console.log(`Kozy API running on port ${port} (${hostname ?? 'all interfaces'})`);
  });
}
