// What the Prices page shows, worked out from what the API returns. Pure, so it can be tested.

export interface Rails { base: number; min: number; max: number }
/** From and to as MM-DD, both included, every year. What is null follows the home. */
export interface Season { from: string; to: string; min_price: number | null; max_price: number | null; min_stay: number | null }
const average = (values: Array<number | null>): number | null => {
  const known = values.filter((v): v is number => typeof v === 'number');
  return known.length ? Math.round(known.reduce((s, v) => s + v, 0) / known.length) : null;
};

/** The months covered, in order, as YYYY-MM. */
export const monthsOf = (nights: Array<{ date: string }>) => [...new Set(nights.map((n) => n.date.slice(0, 7)))];

/** Empty squares before the first night, for a calendar whose weeks start on Monday. */
export const blanksBefore = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

export interface PushChange {
  date: string; old_price: number | null; new_price: number; old_min_stay: number | null; new_min_stay: number | null;
  held: 'big_change' | 'changed_elsewhere' | 'new_rules' | null;
}
/** What sending would change in Smoobu now, and what stands in the way. `plan_id` stands for this exact list. */
export interface PushPlan {
  /** True: the settings changed since the owner last approved a list. The nights held for it go together or not at all. */
  new_rules: boolean;
  plan_id: string; free: number; closed: number; blockers: Array<'no_range' | 'incomplete_prices' | 'pricelabs_pushing' | 'pricelabs_unknown'>;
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

/** The seasons as typed, ready to save; null when something is wrong. An empty field is null. */
export function readSeasons(rows: SeasonForm[]): Season[] | null {
  let wrong = false;
  const whole = (v: string, low: number, high: number) => {
    if (!v.trim()) return null;
    if (!/^\d+$/.test(v.trim()) || Number(v) < low || Number(v) > high) wrong = true;
    return Number(v);
  };
  const out = rows.map((r) => ({
    from: r.from, to: r.to, min_price: whole(r.min_price, 10, 10_000), max_price: whole(r.max_price, 10, 10_000), min_stay: whole(r.min_stay, 1, 60),
  }));
  if (out.some((s) => s.min_price !== null && s.max_price !== null && s.min_price > s.max_price)) wrong = true;
  return wrong ? null : out;
}
