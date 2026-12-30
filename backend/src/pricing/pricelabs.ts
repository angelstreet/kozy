// PriceLabs customer API. Read only, but for one thing the owner can ask for: whether PriceLabs sends its prices for a home.
// A Smoobu apartment is the PriceLabs listing with the same id and pms "smoobu".

const BASE = 'https://api.pricelabs.co';
const TIMEOUT_MS = 12_000;
const PMS = 'smoobu';

export interface PriceLabsListing { id: string; pms: string; no_of_bedrooms?: number | null; min?: number | null; base?: number | null; max?: number | null; push_enabled?: boolean }
export interface PriceLabsNight { price: number | null; raw: number | null; min_stay: number | null; demand: string | null }
export interface MarketNight { p25: number | null; p50: number | null; p75: number | null; p90: number | null }

export class PriceLabsError extends Error {
  constructor(public status: number) { super(`PriceLabs answered ${status}`); }
}

async function call<T>(key: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-API-Key': key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new PriceLabsError(res.status);
  return await res.json() as T;
}

const number = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

export async function listings(key: string): Promise<PriceLabsListing[]> {
  const answer = await call<{ listings?: PriceLabsListing[] }>(key, '/v1/listings');
  return Array.isArray(answer?.listings) ? answer.listings : [];
}

export const findListing = (all: PriceLabsListing[], apartment: number) =>
  all.find((l) => l.pms === PMS && String(l.id) === String(apartment)) ?? null;

/** Turns PriceLabs' own sending on or off for one home, and reads it back. The documented value is a string, not a boolean. */
export async function setPush(key: string, apartment: number, on: boolean): Promise<boolean> {
  await call(key, '/v1/listings', { listings: [{ id: String(apartment), pms: PMS, push_enabled: on ? 'true' : 'false' }] });
  return findListing(await listings(key), apartment)?.push_enabled === on;
}

/** The price PriceLabs sends for each night, and the one its rules give before the owner's lowest and highest price. */
export async function listingPrices(key: string, apartment: number, from: string, to: string): Promise<Map<string, PriceLabsNight>> {
  const answer = await call<any>(key, '/v1/listing_prices', { listings: [{ id: String(apartment), pms: PMS, dateFrom: from, dateTo: to }] });
  const rows: any[] = Array.isArray(answer) ? answer[0]?.data ?? [] : [];
  return new Map(rows.filter((r) => typeof r?.date === 'string').map((r) => [r.date as string, {
    price: number(r.price), raw: number(r.uncustomized_price), min_stay: number(r.min_stay),
    demand: typeof r.demand_desc === 'string' && r.demand_desc !== 'Unavailable' ? r.demand_desc : null,
  }]));
}

/** What the nearby listings with the same number of bedrooms ask, night by night. */
export async function marketPrices(key: string, apartment: number, bedrooms: number | null | undefined): Promise<Map<string, MarketNight>> {
  const answer = await call<any>(key, `/v1/neighborhood_data?listing_id=${apartment}&pms=${PMS}`);
  const future = answer?.data?.['Future Percentile Prices'];
  const category = future?.Category?.[String(bedrooms)];
  const labels: string[] = future?.Labels ?? [];
  const out = new Map<string, MarketNight>();
  if (!category || !Array.isArray(category.X_values)) return out;
  const series = (label: string): unknown[] => category.Y_values?.[labels.indexOf(label)] ?? [];
  const [p25, p50, p75, p90] = ['25th Percentile', '50th Percentile', '75th Percentile', '90th Percentile'].map(series);
  category.X_values.forEach((date: string, i: number) => {
    out.set(date, { p25: number(p25[i]), p50: number(p50[i]), p75: number(p75[i]), p90: number(p90[i]) });
  });
  return out;
}
