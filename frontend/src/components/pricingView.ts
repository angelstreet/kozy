// What the Prices page shows, worked out from the nights the API returns. Pure, so it can be tested.

export type Reason = 'weekend' | 'full_month' | 'quiet_month' | 'ahead' | 'behind' | 'holiday' | 'last_minute' | 'far_out' | 'gap' | 'busy' | 'floor' | 'ceiling';
export interface PricingNight {
  date: string; available: boolean;
  now: number | null; now_min_stay: number | null;
  kozy: number; kozy_raw: number; reasons: Reason[];
  pricelabs: number | null; pricelabs_raw: number | null; pricelabs_min_stay: number | null; demand: string | null;
  market_p25: number | null; market_p50: number | null; market_p75: number | null; market_p90: number | null;
}
export interface Rails { base: number; min: number; max: number }
export interface Pricing {
  snapshot_date: string; rails: Rails; rails_source: 'saved' | 'pricelabs' | 'smoobu';
  /** partial = no market today; stale = read earlier today; refused = PriceLabs refuses the key. */
  pricelabs: 'connected' | 'partial' | 'stale' | 'missing' | 'not_listed' | 'refused' | 'error'; history_nights: number;
  /** False when Smoobu did not give the booking dates: these prices leave the pace out. */
  booking_days: boolean;
  /** Whole euros included in the total of each stay. */
  cleaning_fee: number;
  nights: PricingNight[];
}

/** PriceLabs figures are there to show (today's, or the ones read earlier today). */
export const showsPriceLabs = (state: Pricing['pricelabs']) => state === 'connected' || state === 'partial' || state === 'stale';

const average = (values: Array<number | null>): number | null => {
  const known = values.filter((v): v is number => typeof v === 'number');
  return known.length ? Math.round(known.reduce((s, v) => s + v, 0) / known.length) : null;
};

export interface Summary { nights: number; now: number | null; kozy: number | null; pricelabs: number | null; market: number | null; ceiling: number }

/** Averages over the free nights of the first `days` days: only those can still be sold. */
export function summarise(nights: PricingNight[], days: number): Summary {
  const free = nights.slice(0, days).filter((n) => n.available);
  return {
    nights: free.length,
    now: average(free.map((n) => n.now)), kozy: average(free.map((n) => n.kozy)),
    pricelabs: average(free.map((n) => n.pricelabs)), market: average(free.map((n) => n.market_p50)),
    ceiling: free.filter((n) => n.reasons.includes('ceiling')).length,
  };
}

/** The months covered, in order, as YYYY-MM. */
export const monthsOf = (nights: PricingNight[]) => [...new Set(nights.map((n) => n.date.slice(0, 7)))];

/** "+12", "−8" or "" when the two prices are the same or one is unknown. A real minus sign, not a hyphen. */
export function gap(price: number | null, against: number | null): string {
  if (price === null || against === null) return '';
  const d = Math.round(price - against);
  return d === 0 ? '' : d > 0 ? `+${d}` : `−${-d}`;
}

/** Whole prices only, each from 10 to 10000, lowest ≤ usual ≤ highest. Returns the wrong fields. */
export function railsErrors(r: { base: string; min: string; max: string }): Array<keyof Rails> {
  const ok = (v: string) => /^\d+$/.test(v.trim()) && Number(v) >= 10 && Number(v) <= 10_000;
  const bad = (['base', 'min', 'max'] as const).filter((k) => !ok(r[k]));
  if (bad.length) return bad;
  if (Number(r.min) > Number(r.base)) return ['min'];
  if (Number(r.max) < Number(r.base)) return ['max'];
  return [];
}

/** Whole euros from 0 to 1000. */
export const feeWrong = (v: string) => !/^\d+$/.test(v.trim()) || Number(v) > 1000;
