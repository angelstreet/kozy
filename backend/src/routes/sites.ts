import { Hono } from 'hono';
import crypto from 'crypto';
import db from '../db.js';
import { parisClock } from '../cleaning/engine.js';
import { loadCredentials } from '../messaging/access.js';
import { badContent, isPhotoId, isSlug, photosOf, type SiteContent } from '../sites/content.js';
import { plusDays, quote, siteNights, type SiteNight } from '../sites/price.js';
import { canBePaid } from '../sites/stripe.js';
import { heldStays, ownAddress } from '../sites/requests.js';
import { ownedProperty, readNights } from './calendar.js';

// The booking website of each home. /api/properties/:id/site is the owner's side; /api/site/:slug is public, read only.
const app = new Hono<{ Variables: { userId: string } }>();

const DAYS_OPEN = 365;
const KEEP_MS = 5 * 60_000;
const RETRY_MS = 45_000;
const MAX_PHOTO = 1_500_000;
const MAX_PHOTOS = 80;

const siteOf = async (propertyId: number) =>
  (await db.execute({ sql: 'SELECT * FROM booking_site WHERE property_id = ?', args: [propertyId] })).rows[0] as any;

const ownerView = (s: any) => ({
  slug: s.slug, enabled: !!s.enabled, content: JSON.parse(s.content), discount: s.discount, cleaning_fee: s.cleaning_fee,
  deposit: s.deposit, min_nights: s.min_nights, preview_token: s.preview_token, own_address: ownAddress(s.slug),
});

app.get('/api/properties/:id/site', async (c) => {
  const property = await ownedProperty(c.get('userId'), c.req.param('id'));
  if (!property) return c.json({ error: 'not_found' }, 404);
  const site = await siteOf(Number(property.id));
  return c.json({ site: site ? ownerView(site) : null });
});

/** What a public offer needs: the law wants the registration number in it, and an offer needs a photo. The contract needs the address and the pool's safety. */
const missingFrom = (content: SiteContent, property: any) =>
  [!content.registration && 'registration', !property.address?.trim() && 'home_address', !content.pool && 'pool', !content.contact && 'contact', !content.photos.length && 'photos', !property.smoobu_apartment_id && 'smoobu', !canBePaid(property.user_id) && 'payment'].filter(Boolean);

const count = (min: number, max: number) => (v: unknown) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const SETTINGS: Record<string, (v: unknown) => boolean> = {
  slug: isSlug, discount: count(0, 30), cleaning_fee: count(0, 1000), deposit: count(0, 5000), min_nights: count(1, 60),
};

/** Saves the whole site. It stays as it was, on or off; one that is on must stay complete. */
app.put('/api/properties/:id/site', async (c) => {
  const property = await ownedProperty(c.get('userId'), c.req.param('id'));
  if (!property) return c.json({ error: 'not_found' }, 404);
  const body = await c.req.json().catch(() => null) as any;
  const fields = Object.entries(SETTINGS).filter(([k, ok]) => !ok(body?.[k])).map(([k]) => k);
  fields.push(...badContent(body?.content));
  if (fields.length) return c.json({ error: 'invalid', fields }, 400);
  const id = Number(property.id);
  const own = new Set((await db.execute({ sql: 'SELECT id FROM booking_site_photo WHERE property_id = ?', args: [id] })).rows.map((r) => String(r.id)));
  if (photosOf(body.content).some((p) => !own.has(p))) return c.json({ error: 'invalid', fields: ['photos'] }, 400);
  const missing = (await siteOf(id))?.enabled ? missingFrom(body.content, property) : [];
  if (missing.length) return c.json({ error: 'incomplete', fields: missing }, 409);
  const taken = await db.execute({ sql: 'SELECT 1 FROM booking_site WHERE slug = ? AND property_id != ?', args: [body.slug, id] });
  if (taken.rows.length) return c.json({ error: 'slug_taken' }, 409);
  await db.execute({
    sql: `INSERT INTO booking_site (property_id, slug, content, discount, cleaning_fee, deposit, min_nights, preview_token)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(property_id) DO UPDATE SET slug = excluded.slug, content = excluded.content, discount = excluded.discount,
            cleaning_fee = excluded.cleaning_fee, deposit = excluded.deposit, min_nights = excluded.min_nights, updated_at = datetime('now')`,
    args: [id, body.slug, JSON.stringify(body.content), body.discount, body.cleaning_fee, body.deposit, body.min_nights, crypto.randomBytes(16).toString('hex')],
  });
  // Photos taken off the page. Recent ones stay: another tab may be about to use them.
  const used = photosOf(body.content);
  await db.execute({
    sql: `DELETE FROM booking_site_photo WHERE property_id = ? AND created_at < datetime('now', '-1 day') ${used.length ? `AND id NOT IN (${used.map(() => '?').join(', ')})` : ''}`,
    args: [id, ...used],
  });
  return c.json({ site: ownerView(await siteOf(id)) });
});

app.put('/api/properties/:id/site/enabled', async (c) => {
  const property = await ownedProperty(c.get('userId'), c.req.param('id'));
  const site = property && await siteOf(Number(property.id));
  if (!site) return c.json({ error: 'not_found' }, 404);
  const { enabled } = await c.req.json().catch(() => ({})) as { enabled?: unknown };
  if (typeof enabled !== 'boolean') return c.json({ error: 'invalid', fields: ['enabled'] }, 400);
  const missing = missingFrom(JSON.parse(site.content), property);
  if (enabled && missing.length) return c.json({ error: 'incomplete', fields: missing }, 409);
  await db.execute({ sql: 'UPDATE booking_site SET enabled = ? WHERE property_id = ?', args: [enabled ? 1 : 0, Number(property.id)] });
  return c.json({ enabled });
});

/** The type from the first bytes, never from what the sender says: these files are served from our own address. */
function imageType(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  const ascii = (from: number) => String.fromCharCode(...b.slice(from, from + 4));
  return ascii(0) === 'RIFF' && ascii(8) === 'WEBP' ? 'image/webp' : null;
}

app.post('/api/properties/:id/site/photos', async (c) => {
  const property = await ownedProperty(c.get('userId'), c.req.param('id'));
  if (!property) return c.json({ error: 'not_found' }, 404);
  if (Number(c.req.header('content-length') ?? 0) > MAX_PHOTO) return c.json({ error: 'too_big' }, 413);
  const data = new Uint8Array(await c.req.arrayBuffer());
  if (data.length > MAX_PHOTO) return c.json({ error: 'too_big' }, 413);
  const mime = imageType(data);
  if (!mime) return c.json({ error: 'not_an_image' }, 400);
  const id = Number(property.id);
  const stored = await db.execute({ sql: 'SELECT COUNT(*) AS n FROM booking_site_photo WHERE property_id = ?', args: [id] });
  if (Number(stored.rows[0].n) >= MAX_PHOTOS) return c.json({ error: 'too_many' }, 409);
  const photo = crypto.randomBytes(12).toString('hex');
  await db.execute({ sql: 'INSERT INTO booking_site_photo (id, property_id, mime, data) VALUES (?, ?, ?, ?)', args: [photo, id, mime, data] });
  return c.json({ id: photo }, 201);
});

app.delete('/api/properties/:id/site/photos/:photo', async (c) => {
  const property = await ownedProperty(c.get('userId'), c.req.param('id'));
  if (!property) return c.json({ error: 'not_found' }, 404);
  const site = await siteOf(Number(property.id));
  if (site && photosOf(JSON.parse(site.content)).includes(c.req.param('photo'))) return c.json({ error: 'in_use' }, 409);
  await db.execute({ sql: 'DELETE FROM booking_site_photo WHERE id = ? AND property_id = ?', args: [c.req.param('photo'), Number(property.id)] });
  return c.json({ ok: true });
});

// ---- Public ----

/** A site that is on, or one its owner previews. Anything else is "not found": an address that exists reveals nothing. */
export async function publicSite(c: any): Promise<any | null> {
  const slug = c.req.param('slug');
  if (!isSlug(slug)) return null;
  const site = (await db.execute({
    sql: `SELECT s.*, p.user_id, p.smoobu_apartment_id, r.min_price AS floor, r.seasons AS season_list FROM booking_site s JOIN property p ON p.id = s.property_id
          LEFT JOIN pricing_settings r ON r.property_id = s.property_id WHERE s.slug = ? AND COALESCE(p.enabled, 1) = 1`,
    args: [slug],
  })).rows[0] as any;
  if (!site) return null;
  site.seasons = JSON.parse(site.season_list ?? '[]');
  const token = Buffer.from(String(c.req.query('preview') ?? ''));
  const wanted = Buffer.from(String(site.preview_token));
  return site.enabled || (token.length === wanted.length && crypto.timingSafeEqual(token, wanted)) ? site : null;
}

app.get('/api/site/:slug', async (c) => {
  const site = await publicSite(c);
  if (!site) return c.json({ error: 'not_found' }, 404);
  c.header('Cache-Control', 'no-store');
  return c.json({
    slug: site.slug, live: !!site.enabled, content: JSON.parse(site.content), deposit: site.deposit,
    cleaning_fee: site.cleaning_fee, min_nights: site.min_nights,
  });
});

app.get('/api/site/:slug/photo/:photo', async (c) => {
  const photo = c.req.param('photo');
  const site = isPhotoId(photo) ? await publicSite(c) : null;
  // Only pictures the page shows: one that was uploaded but not used stays private.
  if (!site || !photosOf(JSON.parse(site.content)).includes(photo)) return c.json({ error: 'not_found' }, 404);
  const row = (await db.execute({ sql: 'SELECT mime, data FROM booking_site_photo WHERE id = ? AND property_id = ?', args: [photo, site.property_id] })).rows[0] as any;
  if (!row) return c.json({ error: 'not_found' }, 404);
  return c.body(row.data as ArrayBuffer, 200, {
    'Content-Type': row.mime, 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': site.enabled ? 'public, max-age=300, s-maxage=300' : 'private, max-age=3600',
  });
});

/** Nights read a moment ago, so that many visitors do not use up the owner's Smoobu allowance. */
const kept = new Map<number, { at: number; terms: string; nights: Promise<SiteNight[] | null> }>();
export const forgetNights = () => kept.clear();

async function readSiteNights(site: any): Promise<SiteNight[] | null> {
  const creds = site.user_id && site.smoobu_apartment_id ? await loadCredentials(site.user_id) : null;
  if (!creds) return null;
  const from = parisClock(new Date()).date;
  const nights = await readNights(creds, Number(site.smoobu_apartment_id), from, plusDays(from, DAYS_OPEN));
  if (nights instanceof Response) { console.error(`booking site ${site.slug}: Smoobu answered ${nights.status}`); return null; }
  return siteNights(nights, site);
}

/**
 * The nights guests can ask for. `fresh` asks Smoobu again: for a request or a payment, never for a page view.
 * `mine`: the request being paid, whose own nights are not in its way.
 */
export async function nightsFor(site: any, fresh = false, mine = '', test = !site.enabled): Promise<SiteNight[] | null> {
  const [nights, held] = await Promise.all([smoobuNights(site, fresh), heldStays(Number(site.property_id), test, mine)]);
  return nights && nights.map((n) => (held.some((h) => n.date >= h.checkin && n.date < h.checkout) ? { ...n, free: false } : n));
}

async function smoobuNights(site: any, fresh: boolean): Promise<SiteNight[] | null> {
  const id = Number(site.property_id);
  const old = kept.get(id);
  const terms = `${site.discount}/${site.min_nights}/${site.floor}/${site.season_list}/${site.smoobu_apartment_id}`;
  if (!fresh && old && Date.now() - old.at < KEEP_MS && old.terms === terms) return old.nights;
  const nights = readSiteNights(site).catch((e) => { console.error(`booking site ${site.slug}: ${e?.name}`); return null; });
  kept.set(id, { at: Date.now(), terms, nights });
  // A failure is kept for a short while too: visitors must not keep hitting a Smoobu that is down or refusing.
  if (await nights === null && kept.get(id)?.nights === nights) kept.set(id, { at: Date.now() - KEEP_MS + RETRY_MS, terms, nights });
  return nights;
}

app.get('/api/site/:slug/nights', async (c) => {
  const site = await publicSite(c);
  if (!site) return c.json({ error: 'not_found' }, 404);
  const nights = await nightsFor(site);
  if (!nights) return c.json({ error: 'unavailable' }, 503);
  if (site.enabled) c.header('Cache-Control', 'public, max-age=0, s-maxage=60');
  return c.json({ nights });
});

app.get('/api/site/:slug/quote', async (c) => {
  const site = await publicSite(c);
  if (!site) return c.json({ error: 'not_found' }, 404);
  const nights = await nightsFor(site);
  if (!nights) return c.json({ error: 'unavailable' }, 503);
  const { from = '', to = '' } = c.req.query();
  const q = quote(nights, from, to, site);
  return 'error' in q ? c.json(q, 409) : c.json(q);
});

export default app;
