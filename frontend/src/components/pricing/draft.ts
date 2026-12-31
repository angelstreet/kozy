import type { Past } from '@/components/pricing/describe';
import type { Rails, Season } from '@/components/pricingView';

// The settings of one home as the Prices page edits them, and what a change does to its nights. Pure, so it can be tested.

export interface Rules { room: number; month: number; pace: number; busy: number; holiday: number; weekend: number; late: number | null; early: number | null; gap: number }
export interface DateRule { from: string; to: string; price: number | null; percent: number | null }
export interface Stays { weekend: number | null; gaps: number; late: boolean }
export interface Settings extends Rails { own_range: boolean; cleaning_fee: number; min_stay: number | null; seasons: Season[]; rules: Rules; dates: DateRule[]; stays: Stays }
/** What was edited and not saved. `own_range` false = back to the range Kozy works out by itself, true = this range is kept even where it equals that one. */
export type Patch = Partial<Omit<Settings, 'rules' | 'stays' | 'own_range'>> & { own_range?: boolean; rules?: Partial<Rules>; stays?: Partial<Stays> };

export type StepKey = 'weekend' | 'full_month' | 'quiet_month' | 'ahead' | 'behind' | 'holiday' | 'last_minute' | 'far_out' | 'in_time' | 'gap' | 'busy' | 'shown' | 'floor' | 'ceiling'
  | 'own_price' | 'own_percent' | 'weekend_extra' | 'room';
export interface Priced { price: number; min_stay: number | null; base: number; from_last_year: boolean; from_year_end: boolean; steps: Array<[StepKey, number]> }
export interface Night { date: string; free: boolean; sold: boolean; shown_min_stay: number | null; last_year: number | null; now: Priced; next?: Priced }
export interface Preview { snapshot_date: string; version: string; settings: Settings; range: Rails; learnt: { late: number; early: number }; complete: boolean; nights: Night[] }

/** Above this a new price is worth a second look, as when sending (backend/src/pricing/sender.ts). */
export const BIG_CHANGE = 0.25;
export const MAX_DATES = 60;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const withPatch = (s: Settings, p: Patch): Settings => ({ ...s, ...p, rules: { ...s.rules, ...p.rules }, stays: { ...s.stays, ...p.stays } });

/** One more edit on top of the others. */
export const addPatch = ({ own_range, ...p }: Patch, more: Patch): Patch => ({
  ...p, ...(own_range !== undefined && (own_range || more.base === undefined) && { own_range }), ...more, ...(more.rules && { rules: { ...p.rules, ...more.rules } }), ...(more.stays && { stays: { ...p.stays, ...more.stays } }),
});

const differing = <T extends object>(saved: T, wanted: T): Partial<T> | null => {
  const keys = (Object.keys(wanted) as Array<keyof T>).filter((k) => !same(saved[k], wanted[k]));
  return keys.length ? Object.fromEntries(keys.map((k) => [k, wanted[k]])) as Partial<T> : null;
};

/** What to save: only what really differs, so that putting a value back leaves nothing to save. The range goes as a whole. */
export function changesOf(saved: Settings, patch: Patch): Record<string, unknown> | null {
  const wanted = withPatch(saved, patch);
  const rules = differing(saved.rules, wanted.rules), stays = differing(saved.stays, wanted.stays);
  const out = {
    ...(patch.own_range === false ? saved.own_range && { base: null, min: null, max: null }
      : (patch.own_range && !saved.own_range) || (['base', 'min', 'max'] as const).some((k) => saved[k] !== wanted[k]) ? { base: wanted.base, min: wanted.min, max: wanted.max } : {}),
    ...differing({ cleaning_fee: saved.cleaning_fee, min_stay: saved.min_stay, seasons: saved.seasons, dates: saved.dates },
      { cleaning_fee: wanted.cleaning_fee, min_stay: wanted.min_stay, seasons: wanted.seasons, dates: wanted.dates }),
    ...(rules && { rules }), ...(stays && { stays }),
  };
  return Object.keys(out).length ? out : null;
}

const between = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/** The draft that takes back one change: only what it moved, and no date gone by. */
export function undoOf(before: Past, after: Past, today: string): Patch {
  const rules = differing(after.rules, before.rules), stays = differing(after.stays, before.stays);
  const { base, min, max } = before, moved = before.own_range !== after.own_range || (['base', 'min', 'max'] as const).some((k) => before[k] !== after[k]);
  const ahead = (d: DateRule[]) => d.filter((x) => x.to >= today);
  return {
    ...(moved && (before.own_range && base !== null && min !== null && max !== null ? { base, min, max, ...(!after.own_range && { own_range: true }) } : { own_range: false })),
    ...differing({ cleaning_fee: after.cleaning_fee, min_stay: after.min_stay, seasons: after.seasons, dates: ahead(after.dates) },
      { cleaning_fee: before.cleaning_fee, min_stay: before.min_stay, seasons: before.seasons, dates: ahead(before.dates) }),
    ...(rules && { rules }), ...(stays && { stays }),
  };
}

/** The next round value up or down. */
export const stepped = (value: number, by: number, step: number, low: number, high: number) =>
  between(by > 0 ? (Math.floor(value / step) + 1) * step : (Math.ceil(value / step) - 1) * step, low, high);

/** Another lowest, usual or highest price. The usual price follows, so that it stays between the two. */
export function withRail(s: Rails, key: keyof Rails, value: number): Rails {
  if (key === 'min') { const min = between(value, 10, s.max); return { ...s, min, base: Math.max(s.base, min) }; }
  if (key === 'max') { const max = between(value, s.min, 10_000); return { ...s, max, base: Math.min(s.base, max) }; }
  return { ...s, base: between(value, s.min, s.max) };
}

/** Nights no guest has booked: free, or closed by the owner. Kozy prices them all. */
export const isPriced = (n: Night) => !n.sold;
/** Nights whose price or minimum stay changes. */
export const changed = (nights: Night[]) => nights.filter((n): n is Night & { next: Priced } => isPriced(n) && Boolean(n.next));
export const isBig = (n: Night) => Boolean(n.next) && Math.abs(n.next!.price - n.now.price) / n.now.price > BIG_CHANGE;

/** Prices moved, by how much on average, and nights where only the minimum stay changes. */
export function sumUp(nights: Night[]) {
  const all = changed(nights), prices = all.filter((n) => n.next.price !== n.now.price);
  return {
    nights: all.length, prices: prices.length, stays: all.length - prices.length, big: all.filter(isBig).length,
    average: prices.length ? Math.round(prices.reduce((t, n) => t + n.next.price - n.now.price, 0) / prices.length) : 0,
  };
}

/** Nights sold over the first `days`, in %. */
export const soldShare = (nights: Night[], days: number) => {
  const first = nights.slice(0, days);
  return first.length ? Math.round(first.filter((n) => n.sold).length / first.length * 100) : 0;
};

/** What a rule does to the nights Kozy prices: how many it moves, and by how much on average. */
export function effectOf(nights: Night[], keys: StepKey[]) {
  const moved = nights.filter(isPriced).map((n) => (n.next ?? n.now).steps.filter(([k]) => keys.includes(k)).reduce((t, [, by]) => t + by, 0)).filter((by) => by !== 0);
  return { nights: moved.length, average: moved.length ? Math.round(moved.reduce((t, by) => t + by, 0) / moved.length) : 0 };
}

/** The season of a night; from and to are MM-DD and may go over New Year. */
export const seasonOf = (date: string, seasons: Season[]) => {
  const day = date.slice(5);
  return seasons.find((s) => (s.from <= s.to ? day >= s.from && day <= s.to : day >= s.from || day <= s.to));
};
export function limitsOf(date: string, s: Settings) {
  const season = seasonOf(date, s.seasons), min = season?.min_price ?? s.min;
  return { min, max: Math.max(min, season?.max_price ?? s.max) };
}

export const dateRuleOf = (date: string, dates: DateRule[]) => dates.filter((d) => date >= d.from && date <= d.to).at(-1);
/** The owner's price for one night, in place of an earlier one; null takes it away. */
export function withOwnPrice(dates: DateRule[], date: string, price: number | null): DateRule[] {
  const rest = dates.filter((d) => !(d.from === date && d.to === date));
  return price === null ? rest : [...rest, { from: date, to: date, price, percent: null }];
}

/** The free nights in a row around each free night, when a booking (or today) closes them on both sides. */
export function gapsOf(nights: Night[]): Map<string, number> {
  const out = new Map<string, number>();
  let run: string[] = [];
  for (const n of nights) {
    if (n.free) { run.push(n.date); continue; }
    for (const d of run) out.set(d, run.length);
    run = [];
  }
  return out;
}

export interface Waiting { date: string; old_price: number | null; new_price: number; new_min_stay: number | null }
/** A jump the owner should look at twice, against what guests see now. */
export const isJump = (w: Pick<Waiting, 'old_price' | 'new_price'>) => Boolean(w.old_price) && Math.abs(w.new_price - w.old_price!) / w.old_price! > BIG_CHANGE;

/**
 * Is the list about to be sent the one the owner has just read, from the price guests see now to the new one? An earlier
 * change saved but not sent makes the real step bigger than the one read. A night Smoobu already shows right may be missing from it. */
export function isListSeen(seen: Night[], waiting: Waiting[]): boolean {
  const read = new Map(changed(seen).map((n) => [n.date, n]));
  return waiting.every((w) => {
    const n = read.get(w.date);
    return n?.now.price === w.old_price && n?.next.price === w.new_price && n?.next.min_stay === w.new_min_stay;
  });
}

/**
 * The draft after the saved settings moved elsewhere (the chat, another device). Dates and seasons are drafted as whole
 * lists: an older list would silently remove what was added there, so that part of the draft goes.
 */
export function withoutStale(patch: Patch, before: Settings, now: Settings): Patch {
  const stale = (['dates', 'seasons'] as const).filter((k) => patch[k] && JSON.stringify(before[k]) !== JSON.stringify(now[k]));
  return stale.length ? Object.fromEntries(Object.entries(patch).filter(([k]) => !(stale as string[]).includes(k))) : patch;
}
