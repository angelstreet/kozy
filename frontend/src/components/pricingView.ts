// What the Prices page shows, worked out from the nights the API returns. Pure, so it can be tested.

export type Reason = 'weekend' | 'full_month' | 'quiet_month' | 'ahead' | 'behind' | 'holiday' | 'last_minute' | 'far_out' | 'in_time' | 'gap' | 'busy' | 'floor' | 'ceiling' | 'own_price' | 'own_percent';
export interface PricingNight {
  date: string; available: boolean;
  now: number | null; now_min_stay: number | null;
  kozy: number; kozy_raw: number; reasons: Reason[];
  /** Last year's price Kozy starts from, and what a guest paid that same weekday last year (null = not sold). */
  base: number | null; last_year: number | null;
  pricelabs: number | null; pricelabs_raw: number | null; pricelabs_min_stay: number | null; demand: string | null;
  market_p25: number | null; market_p50: number | null; market_p75: number | null; market_p90: number | null;
}
export interface Rails { base: number; min: number; max: number }
/** From and to as MM-DD, both included, every year. What is null follows the home. */
export interface Season { from: string; to: string; min_price: number | null; max_price: number | null; min_stay: number | null }
export interface Pricing {
  snapshot_date: string; rails: Rails; rails_source: 'saved' | 'last_year' | 'pricelabs' | 'smoobu';
  /** partial = no market today; stale = read earlier today; refused = PriceLabs refuses the key. */
  pricelabs: 'connected' | 'partial' | 'stale' | 'missing' | 'not_listed' | 'refused' | 'error'; history_nights: number;
  /** False when Smoobu did not give the booking dates: these prices leave the pace out. */
  booking_days: boolean;
  /** Whole euros included in the total of each stay. */
  cleaning_fee: number;
  min_stay: number | null;
  seasons: Season[];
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

/** Kozy may move this share up or down from last year's price (the room in the engine). */
export const ROOM = 0.2;
/** Change from one price to another in whole per cent; null when one is unknown. */
export const percent = (price: number | null, from: number | null) => (price === null || !from ? null : Math.round((price / from - 1) * 100));
/** "+12 %", "−8 %", "0 %". */
export const signed = (p: number) => `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p)} %`;

/** Empty squares before the first night, for a calendar whose weeks start on Monday. */
export const blanksBefore = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

export interface MonthRow { month: string; nights: number; sold: number; lastYear: number | null; kozy: number | null; change: number | null }
/** Month by month: nights sold and average paid last year, Kozy's average for those same nights (all nights when none was sold), and the change. */
export function yearRows(nights: PricingNight[]): MonthRow[] {
  return monthsOf(nights).map((month) => {
    const own = nights.filter((n) => n.date.startsWith(month));
    const sold = own.filter((n) => n.last_year !== null);
    const lastYear = average(sold.map((n) => n.last_year)), kozy = average((sold.length ? sold : own).map((n) => n.kozy));
    return { month, nights: own.length, sold: sold.length, lastYear, kozy, change: percent(kozy, lastYear) };
  });
}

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

/**
 * What the settings form would save: only what changed, so that a new fee does not turn a range taken from PriceLabs into
 * the owner's own, and a starting range outside the limits does not hold the fee back. `send` is null when nothing can be saved.
 */
export function settingsToSave(form: { rails: Record<keyof Rails, string>; fee: string }, saved: Pick<Pricing, 'rails' | 'cleaning_fee'>) {
  const railsChanged = (['base', 'min', 'max'] as const).some((k) => Number(form.rails[k]) !== saved.rails[k]);
  const feeChanged = Number(form.fee) !== saved.cleaning_fee;
  const wrongRails = railsChanged ? railsErrors(form.rails) : [];
  const wrongFee = feeWrong(form.fee);
  const send = !(railsChanged || feeChanged) || wrongRails.length || wrongFee ? null : {
    ...(railsChanged ? { base: Number(form.rails.base), min: Number(form.rails.min), max: Number(form.rails.max) } : {}),
    ...(feeChanged ? { cleaning_fee: Number(form.fee) } : {}),
  };
  return { wrongRails, wrongFee, send };
}

/** Whole euros from 0 to 1000. */
export const feeWrong = (v: string) => !/^\d+$/.test(v.trim()) || Number(v) > 1000;

export interface PushChange {
  date: string; old_price: number | null; new_price: number; old_min_stay: number | null; new_min_stay: number | null;
  held: 'big_change' | 'changed_elsewhere' | 'new_rules' | null;
}
/** What sending would change in Smoobu now, and what stands in the way. `plan_id` stands for this exact list. */
export interface PushPlan {
  /** True: the settings changed since the owner last approved a list. The nights held for it go together or not at all. */
  new_rules: boolean;
  plan_id: string; free: number; blockers: Array<'no_range' | 'incomplete_prices' | 'pricelabs_pushing' | 'pricelabs_unknown'>;
  pricelabs_push: 'on' | 'off' | 'none' | 'unknown'; changes: PushChange[];
}
export interface PushState {
  mode: 'off' | 'dry_run' | 'live'; plan: PushPlan | null; error?: string;
  last_run: { day: string; status: 'ok' | 'failed'; error: string | null; detail: string | null; sent: number; held: number } | null;
}

/** Averages before and after, over the nights that have a price today. */
export function planSummary(changes: PushChange[]) {
  const known = changes.filter((c) => c.old_price !== null);
  return {
    nights: changes.length, held: changes.filter((c) => c.held).length,
    before: average(known.map((c) => c.old_price)), after: average(known.map((c) => c.new_price)),
  };
}

export type SeasonForm = Record<keyof Season, string>;
export const seasonForm = (s: Season): SeasonForm => ({
  from: s.from, to: s.to, min_price: String(s.min_price ?? ''), max_price: String(s.max_price ?? ''), min_stay: String(s.min_stay ?? ''),
});

/** The minimum stay and seasons as typed, ready to save; null when something is wrong. An empty field is null. */
export function readSeasons(minStay: string, rows: SeasonForm[]): { min_stay: number | null; seasons: Season[] } | null {
  let wrong = false;
  const whole = (v: string, low: number, high: number) => {
    if (!v.trim()) return null;
    if (!/^\d+$/.test(v.trim()) || Number(v) < low || Number(v) > high) wrong = true;
    return Number(v);
  };
  const out = {
    min_stay: whole(minStay, 1, 60),
    seasons: rows.map((r) => ({
      from: r.from, to: r.to, min_price: whole(r.min_price, 10, 10_000), max_price: whole(r.max_price, 10, 10_000), min_stay: whole(r.min_stay, 1, 60),
    })),
  };
  if (out.seasons.some((s) => s.min_price !== null && s.max_price !== null && s.min_price > s.max_price)) wrong = true;
  return wrong ? null : out;
}
