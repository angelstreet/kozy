// Kozy's own nightly price, computed from the property's booking history. Pure: no database, no network.
// Nothing here sends a price anywhere: see sender.ts. How far each step may go is the owner's choice: rules.ts.
//
// The chain, one small bounded step after the other:
//   1. base      what a guest paid for the same night last year (same weekday, 364 days earlier), cleaning fee out, when that is
//                at least what the nights around it sold for, weekends from weekends and weekdays from weekdays. One cheap stay never
//                sets a price: under them, or not sold, the night starts from them. One odd dear stay counts for half more than them at most.
//                Easter, Ascension and Whitsun weekends move: they start from the same weekend last year when it sold for more
//                Hardly anything sold around it: what that month sold for over two years
//                A stay of a week or more sold at a long-stay price: it never pulls a night under what shorter stays paid around it
//                20 December to 2 January, not sold last year: what those two weeks sold for over three years, never ordinary December
//   2. filling   last year the month was nearly full: dearer; half empty: cheaper
//   3. pace      more nights sold than at the same distance last year: dearer; fewer: cheaper
//   4. the night holiday, distance, short gap, busy fortnight
//   5. limits    steps 2 to 4 together stay within 20 % of the base (`room`)
//   6. shown     never under the price Smoobu showed before Kozy, even beyond the 20 %; this lets go over the last month, to sell the night.
//                Then the owner's lowest and highest price

import { dateRuleOf, type DateRule } from './dates.js';
import { DEFAULT_RULES, type Rules } from './rules.js';

/** Goes up by one each time this file gives other prices from the same bookings: a live home then waits for its owner (sender.ts). */
export const ENGINE = 3;

/** One line of the booking table. A price of 0 or none is an owner block. `bookedOn` = the day it was booked, when known. */
export interface Stay { checkin: string; checkout: string; price: number | null; bookedOn?: string | null }
/** A stay that was called off. It was on the books from `bookedOn` until `cancelledOn` (unknown = still there). */
export interface CancelledStay { checkin: string; checkout: string; bookedOn: string | null; cancelledOn: string | null }
/** sold = a paid short stay; held = taken without saying anything about demand (owner block, long let). */
export type NightUse = { kind: 'sold'; rate: number; bookedOn: string | null; stay: string; nights: number } | { kind: 'held' };
export interface CalendarNight { date: string; available: boolean }
export interface Rails { base: number; min: number; max: number }
/**
 * A part of the year with its own limits, every year: `from` and `to` are MM-DD, both included, and may go over New Year.
 * What is null follows the home. When two seasons cover a night, the first one counts.
 */
export interface Season { from: string; to: string; min_price: number | null; max_price: number | null; min_stay: number | null }
export type Reason = 'weekend' | 'full_month' | 'quiet_month' | 'ahead' | 'behind' | 'holiday' | 'last_minute' | 'far_out' | 'in_time' | 'gap' | 'busy' | 'shown' | 'floor' | 'ceiling' | 'own_price' | 'own_percent';
/** What moved a price, for the breakdown: the reasons, the owner's weekend extra, and the room that holds them all together. */
export type StepKey = Reason | 'weekend_extra' | 'room';
export interface PricedNight { date: string; price: number; raw: number; reasons: Reason[];
  /** From `base` to `price`, each step in whole euros: base plus the steps is the price. */
  steps: Array<[StepKey, number]>;
  /** Step 1 alone, and what a guest paid for the same weekday last year (null = not sold). */
  base: number; last_year: number | null;
  /** False when too little was sold last year around this night: the base is the month's over two years, or the owner's usual. */
  from_last_year: boolean;
  /** The base comes from the Christmas weeks of the last three years. */
  from_year_end: boolean }
/** How deep the last-minute cut goes, and how much more a night far ahead costs, as shares of the price. */
export interface Distance { late: number; early: number }
/** One night as paid (holiday effect out), the same as a weekday price, and the last-minute or early effect that was in it. */
export interface LastYear { paid: number; rate: number; distance: number; stay: string; long?: boolean }
export interface Model {
  /** Weekday price per month, January first; null when there is too little history: the owner's usual price is used. */
  base: number[] | null;
  weekend: number;
  /** What each night of the last 53 weeks sold for, weekend and holiday effects taken out. */
  rates: Map<string, LastYear>;
  /** What weekends really added last year, no limit: puts back exactly what was taken out of `rates`' weekday price. */
  paidWeekend: number;
  /** Share of the sellable nights sold in each month last year; null = not enough nights to say. */
  filling: Array<number | null>;
  /** What the nights of the Christmas weeks sold for over three years, holiday effect out; `rate` is as paid too. */
  yearEnd: Map<string, LastYear>;
  distance: Distance;
  /** Paid nights the model was learnt from. */
  nights: number;
  uses: Map<string, NightUse>;
  /** Per night, the stays that held it for a while and were called off. */
  lost: Map<string, CancelledStay[]>;
}

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const at = (date: string) => Date.parse(`${date}T00:00:00Z`);
const shift = (date: string, days: number) => iso(at(date) + days * DAY);
const between = (from: string, to: string) => Math.round((at(to) - at(from)) / DAY);
const monthOf = (date: string) => Number(date.slice(5, 7)) - 1;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const mean = (values: number[]) => values.reduce((s, v) => s + v, 0) / values.length;

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** The average without the lowest and the highest fifth: one odd amount does not move it. */
export function trimmedMean(values: number[]): number {
  if (!values.length) return 0;
  const cut = Math.floor(values.length / 5);
  return mean([...values].sort((a, b) => a - b).slice(cut, values.length - cut));
}

/** Two years: each month is seen twice, and older prices no longer say much. */
export const HISTORY_DAYS = 730;
/** The Christmas weeks come once a year and owners often keep them for themselves: three of them are looked at. */
export const YEAR_END_DAYS = 1110;
/** A longer stay is a let: its nightly price says nothing about the season, nor its nights about demand. */
export const MAX_STAY = 30;
/** From a week on, guests get a long-stay price: it is no price for one night. */
const LONG_STAY = 7;
/** Below this many nights, a month (or a period) says nothing by itself. */
const MIN_NIGHTS = 10;
/** The same weekday one year earlier. */
const YEAR = 364;

/** Sorts by booking day, unknown first. */
const newest = (s: Stay) => [s.bookedOn ?? '0000-00-00', s.checkin, s.checkout, String(s.price ?? 0).padStart(12, '0')].join('|');
/**
 * What each night was used for. The stay's price, less the cleaning fee it includes, is spread evenly over its nights;
 * a stay that leaves nothing after the fee is like a block. A paid stay wins over a block. Two paid stays on one night:
 * the one booked last counts (the other is most likely an old line), a known booking day before an unknown one,
 * then the later arrival; the order of `stays` never matters.
 */
export function usesOf(stays: Stay[], cleaningFee = 0): Map<string, NightUse> {
  const uses = new Map<string, NightUse>();
  // A booking day after the arrival is the day the stay was typed in, not the day it was sold: unknown.
  const known = stays.map((s) => ({ ...s, bookedOn: s.bookedOn && s.bookedOn <= s.checkin ? s.bookedOn : null }));
  for (const s of known.sort((a, b) => (newest(a) < newest(b) ? -1 : 1))) {
    const nights = between(s.checkin, s.checkout);
    if (!(nights >= 1)) continue;
    const rent = typeof s.price === 'number' ? s.price - cleaningFee : 0;
    const sold = rent > 0 && nights <= MAX_STAY;
    for (let i = 0; i < nights; i++) {
      const date = shift(s.checkin, i);
      if (sold) uses.set(date, { kind: 'sold', rate: rent / nights, bookedOn: s.bookedOn, stay: s.checkin, nights });
      else if (!uses.has(date)) uses.set(date, { kind: 'held' });
    }
  }
  return uses;
}

function lostNights(cancelled: CancelledStay[]): Map<string, CancelledStay[]> {
  const lost = new Map<string, CancelledStay[]>();
  for (const s of cancelled) {
    const nights = between(s.checkin, s.checkout);
    if (!s.bookedOn || s.bookedOn > s.checkin || !(nights >= 1 && nights <= MAX_STAY)) continue;
    for (let i = 0; i < nights; i++) {
      const date = shift(s.checkin, i);
      lost.set(date, [...(lost.get(date) ?? []), s]);
    }
  }
  return lost;
}

export const isWeekend = (date: string) => { const d = new Date(at(date)).getUTCDay(); return d === 5 || d === 6; };

/** Easter Sunday (Gregorian, Meeus). */
function easter(year: number): number {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(year, month - 1, day);
}

/** French public holidays of one year. */
export function publicHolidays(year: number): Set<string> {
  const fixed = ['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].map((d) => `${year}-${d}`);
  const e = easter(year);
  return new Set([...fixed, iso(e + DAY), iso(e + 39 * DAY), iso(e + 50 * DAY)]);
}

const holidayCache = new Map<number, Set<string>>();
function isHoliday(date: string): boolean {
  const year = Number(date.slice(0, 4));
  if (!holidayCache.has(year)) holidayCache.set(year, publicHolidays(year));
  return holidayCache.get(year)!.has(date);
}

/** What a holiday is taken to have added to a price paid in the past. What it adds to a new price is the owner's rule. */
const HOLIDAY = 1.1;
/** The holiday itself and the night before it. */
const holidayFactor = (date: string) => (isHoliday(date) || isHoliday(shift(date, 1)) ? HOLIDAY : 1);

const USUAL_DISTANCE: Distance = { late: 0.15, early: 0.05 };
function distanceFactor(days: number, d: Distance): number {
  if (days <= 2) return 1 - d.late;
  if (days <= 7) return 1 - d.late * 2 / 3;
  if (days <= 14) return 1 - d.late / 3;
  return days > 90 ? 1 + d.early : 1;
}

interface SoldNight { date: string; rate: number; days: number | null; stay: string; long: boolean }

const byMonth = <T extends { date: string }>(nights: T[]) => Array.from({ length: 12 }, (_, m) => nights.filter((n) => monthOf(n.date) === m));

/**
 * What this home's guests really paid close to the date and far ahead, against the same month's usual price. Some homes
 * sell at half price in the last days, others at the same price all along: the second kind needs no deep cut.
 */
function distanceOf(sold: SoldNight[]): Distance {
  const months = byMonth(sold);
  const typical = months.map((ns) => (ns.length >= MIN_NIGHTS ? trimmedMean(ns.map((n) => n.rate)) : 0));
  const against = (keep: (days: number) => boolean) => sold
    .filter((n) => n.days !== null && keep(n.days) && typical[monthOf(n.date)] > 0).map((n) => n.rate / typical[monthOf(n.date)]);
  const late = against((d) => d <= 7), early = against((d) => d > 90);
  return {
    late: late.length >= MIN_NIGHTS ? clamp(1 - trimmedMean(late), 0.05, 0.2) : USUAL_DISTANCE.late,
    early: early.length >= MIN_NIGHTS ? clamp(trimmedMean(early) - 1, 0, 0.05) : USUAL_DISTANCE.early,
  };
}

/** Months without enough nights take the average of the nearest months that have them, the year being a circle. */
function fillMonths(known: Array<number | null>): number[] {
  return known.map((own, m) => own ?? mean([-1, 1].map((step) => {
    for (let i = 1; ; i++) { const k = known[(m + step * i + 120) % 12]; if (k !== null) return k; }
  })));
}

/** When no month has both weekend and weekday nights to compare. */
const USUAL_WEEKEND = 1.1;
/** What a weekend may add when pricing. What past weekends really added has no limit: see `learn`. */
const cappedLift = (lift: number) => clamp(lift, 1, 1.3);
/** Weekend against weekday inside the same month, so the season does not pass for a weekend effect. As paid, not capped. */
function weekendLift(nights: SoldNight[]): number {
  const lifts = byMonth(nights).flatMap((ns) => {
    const we = ns.filter((n) => isWeekend(n.date)).map((n) => n.rate);
    const wd = ns.filter((n) => !isWeekend(n.date)).map((n) => n.rate);
    return we.length >= 4 && wd.length >= 4 ? [trimmedMean(we) / trimmedMean(wd)] : [];
  });
  return lifts.length ? median(lifts) : USUAL_WEEKEND;
}

/** Nights looked at on each side of the same night last year: a week, more only while too few of them were sold. */
const AROUND = [7, 14, 21];
const MIN_AROUND = 5;
/** One guest's nights, however many, say what that guest paid: past the second they do not weigh more. */
const NIGHTS_PER_STAY = 2;
function perStay<T extends { stay: string }>(nights: T[]): T[] {
  const seen = new Map<string, number>();
  return nights.filter((n) => { const count = (seen.get(n.stay) ?? 0) + 1; seen.set(n.stay, count); return count <= NIGHTS_PER_STAY; });
}
/** Fridays and Saturdays are few: each stay counts once, and it takes three, so that one odd stay never sets the price. */
const MIN_WEEKEND_STAYS = 3;
function weekendRate(nights: LastYear[]): number | null {
  const stays = new Map<string, number[]>();
  for (const n of nights) stays.set(n.stay, [...(stays.get(n.stay) ?? []), n.paid]);
  const prices = [...stays.values()].map(mean);
  if (prices.length < MIN_WEEKEND_STAYS) return null;
  return prices.length < 5 ? median(prices) : trimmedMean(prices);
}
/**
 * What the nights around this date sold for last year: weekends from weekends, weekdays from weekdays, because the
 * difference changes a lot with the season. When one kind hardly sold, from all of them with the home's weekend lift.
 * Null when hardly anything was sold. Long stays may hold the price up, as in summer, but never pull it down.
 */
export function lastYearRate(date: string, model: Pick<Model, 'rates' | 'paidWeekend'>): { rate: number; distance: number } | null {
  const all = rateAround(date, model, () => true);
  // Within two weeks, or as near as all of them: further out is another season.
  const short = all && rateAround(date, model, (p) => !p.long, Math.max(AROUND[1], all.around));
  return short && short.rate > all.rate ? short : all;
}

function rateAround(date: string, model: Pick<Model, 'rates' | 'paidWeekend'>, keep: (paid: LastYear) => boolean, within = AROUND[AROUND.length - 1]): { rate: number; distance: number; around: number } | null {
  const same = shift(date, -YEAR), weekend = isWeekend(date);
  const near = (around: number) => Array.from({ length: 2 * around + 1 }, (_, i) => shift(same, i - around)).filter((d) => { const paid = model.rates.get(d); return paid && keep(paid); });
  const nights = (dates: string[]) => dates.map((d) => model.rates.get(d)!);
  const distance = (paid: LastYear[]) => mean(paid.map((p) => p.distance));
  for (const around of AROUND.filter((days) => days <= within)) {
    const alike = nights(near(around).filter((d) => isWeekend(d) === weekend));
    const counted = perStay(alike);
    const rate = weekend ? weekendRate(alike) : counted.length >= MIN_AROUND ? trimmedMean(counted.map((p) => p.paid)) : null;
    if (rate !== null) return { rate, distance: distance(alike), around };
  }
  const all = perStay(nights(near(within)));
  return all.length < MIN_AROUND ? null : { rate: trimmedMean(all.map((p) => p.rate)) * (weekend ? model.paidWeekend : 1), distance: distance(all), around: within };
}

/** The same night last year at the very price paid; null when it was not sold, or for a token price. */
function sameNight(date: string, model: Pick<Model, 'rates' | 'uses'>): { rate: number; distance: number; holiday: number; long: boolean } | null {
  const same = shift(date, -YEAR), paid = model.rates.get(same), use = model.uses.get(same);
  return paid && use?.kind === 'sold' ? { rate: use.rate, distance: paid.distance, holiday: holidayFactor(same), long: use.nights >= LONG_STAY } : null;
}

/** Nights of the three long weekends that move with Easter, from the day of Easter Sunday: Friday to Monday, Wednesday to Saturday for Ascension. */
const MOVING: ReadonlyArray<readonly [number, number]> = [[-2, 1], [38, 41], [47, 50]];
/** The same night of the same moving weekend last year, at the price paid; null outside them, not sold, or for a token price. */
function sameFeast(date: string, model: Pick<Model, 'rates' | 'uses'>): ReturnType<typeof sameNight> {
  const year = Number(date.slice(0, 4)), day = between(iso(easter(year)), date);
  return MOVING.some(([from, to]) => day >= from && day <= to) ? sameNight(shift(iso(easter(year - 1)), day + YEAR), model) : null;
}

/** 20 December to 2 January: school holidays, sold at prices of their own. */
const isYearEnd = (date: string) => date.slice(5) >= '12-20' || date.slice(5) <= '01-02';
/** Days from 1 January, December counting as before it: the same evening of two winters has the same number. */
const winterOf = (date: string) => Number(date.slice(0, 4)) + (date.slice(5, 7) === '12' ? 1 : 0);
const yearEndDay = (date: string) => between(`${winterOf(date)}-01-01`, date);
const WINTERS = 3;
const MIN_YEAR_END = 3;
/** What the Christmas weeks sold for, from the evenings within three days of this one, else from all of them. Null outside, or with too few sold. Long stays never pull it down here either. */
export function yearEndRate(date: string, model: Pick<Model, 'yearEnd'>): { rate: number; distance: number } | null {
  if (!isYearEnd(date)) return null;
  const winters = [...model.yearEnd].filter(([d]) => winterOf(d) < winterOf(date) && winterOf(d) >= winterOf(date) - WINTERS);
  for (const around of [3, 14]) {
    const paid = winters.filter(([d]) => Math.abs(yearEndDay(d) - yearEndDay(date)) <= around).map(([, p]) => p);
    if (perStay(paid).length < MIN_YEAR_END) continue;
    const of = (nights: LastYear[]) => ({ rate: trimmedMean(nights.map((p) => p.paid)), distance: mean(nights.map((p) => p.distance)) });
    const all = of(perStay(paid)), short = perStay(paid.filter((p) => !p.long));
    return short.length >= MIN_YEAR_END && of(short).rate > all.rate ? of(short) : all;
  }
  return null;
}

/** One stay counts for this many times what the nights around it sold for, at most. */
const ODD = 1.5;
/** The price Smoobu showed holds until this many days before the night, then lets go little by little until the last-minute cuts begin. */
const SHOWN = { full: 30, none: 14 };
/** Below this many days ahead a slow pace cuts the price; earlier, there is time left to sell at last year's price. */
const CUT_FROM = 90;

/** Learns the home from its stays, future ones included (they are only used for the pace). */
export function learn(input: { today: string; stays: Stay[]; cleaningFee?: number; cancelled?: CancelledStay[] }): Model {
  const { today } = input;
  // The third year is for the Christmas weeks alone: everywhere else it would count as an older start on the market.
  const uses = usesOf(input.stays.filter((s) => s.checkout > shift(today, -HISTORY_DAYS)), input.cleaningFee);
  const sold: SoldNight[] = [];
  for (const [date, use] of uses) {
    if (use.kind !== 'sold' || date >= today || date < shift(today, -HISTORY_DAYS)) continue;
    sold.push({ date, rate: use.rate / holidayFactor(date), days: use.bookedOn ? between(use.bookedOn, date) : null, stay: use.stay, long: use.nights >= LONG_STAY });
  }

  // A night sold on a weekend, on a holiday, in the last days or far ahead already carries that effect in its price: each
  // is taken out here, because pricing puts it back on the nights that call for it. What is left is a weekday price, so
  // a month that sold mostly weekends is not taken for a dear month. The weekend effect is taken out in full, beyond what
  // pricing may put back: the rest would otherwise stay in the weekday price of the months that sold more weekends.
  const without = (nights: SoldNight[], effect: (n: SoldNight) => number) => nights.map((n) => ({ ...n, rate: n.rate / effect(n) }));
  const onWeekend = (lift: number) => (n: SoldNight) => (isWeekend(n.date) ? lift : 1);
  const distance = distanceOf(without(sold, onWeekend(weekendLift(sold))));
  const near = without(sold, (n) => (n.days === null ? 1 : distanceFactor(n.days, distance)));
  const paidLift = weekendLift(near);
  const plain = without(near, onWeekend(paidLift));
  // One guest alone does not make a month's price either.
  const known = byMonth(plain).map((ns) => (ns.length >= MIN_NIGHTS && new Set(ns.map((n) => n.stay)).size > 1 ? trimmedMean(perStay(ns).map((n) => n.rate)) : null));
  const usual = trimmedMean(plain.map((n) => n.rate));
  const base = known.some((k) => k !== null) ? fillMonths(known).map((p) => clamp(p, usual * 0.5, usual * 2.5)) : null;

  // As paid, last-minute and early prices included: the owner must recognise last year's prices.
  const paid = sold.filter((n) => n.date >= shift(today, -YEAR - AROUND[AROUND.length - 1]))
    .map((n) => [n.date, { stay: n.stay, long: n.long, paid: n.rate, rate: n.rate / (isWeekend(n.date) ? paidLift : 1), distance: n.days === null ? 1 : distanceFactor(n.days, distance) }] as const);
  // A token price (a friend's stay, under a third of the usual) is no price: a long one would drag its whole fortnight down.
  const token = median(paid.map(([, p]) => p.rate)) / 3;
  const rates = new Map(paid.filter(([, p]) => p.rate >= token));

  const yearEnd = new Map<string, LastYear>();
  for (const [date, use] of usesOf(input.stays, input.cleaningFee)) {
    if (use.kind !== 'sold' || !isYearEnd(date) || date >= today || date < shift(today, -YEAR_END_DAYS)) continue;
    const rate = use.rate / holidayFactor(date);
    if (rate >= token) yearEnd.set(date, { stay: use.stay, long: use.nights >= LONG_STAY, paid: rate, rate, distance: use.bookedOn ? distanceFactor(between(use.bookedOn, date), distance) : 1 });
  }

  // Filling over the last twelve months; owner blocks and long lets were not for sale and do not count either way.
  // Before the first stay the home was not on the market.
  const first = firstSold(uses) ?? today;
  const tally = Array.from({ length: 12 }, () => ({ sold: 0, open: 0 }));
  for (let i = 1; i <= 365; i++) {
    const date = shift(today, -i);
    const use = uses.get(date);
    if (date < first || use?.kind === 'held') continue;
    tally[monthOf(date)].open++;
    if (use) tally[monthOf(date)].sold++;
  }
  return {
    base, weekend: cappedLift(paidLift), paidWeekend: paidLift, rates, yearEnd, distance, nights: sold.length, uses, lost: lostNights(input.cancelled ?? []),
    filling: tally.map((t) => (t.open >= MIN_NIGHTS ? t.sold / t.open : null)),
  };
}

/** The target: earning the most, not filling every night. Between the two the price was right. */
const TARGET = { low: 0.8, high: 0.85 };
/** +`step` for a full month, down to −`step` at half empty and below, in proportion in between. */
export function fillingFactor(share: number | null, step = DEFAULT_RULES.month / 100): number {
  if (share === null) return 1;
  if (share > TARGET.high) return 1 + step * (share - TARGET.high) / (1 - TARGET.high);
  if (share < TARGET.low) return 1 - step * Math.min(1, (TARGET.low - share) / (TARGET.low - 0.5));
  return 1;
}

const PACE_WINDOW = 15;
/** Under this difference in the share of nights sold, it is chance. */
const PACE_QUIET = 0.05;
/** The first night a guest paid for: an owner block before it does not put the home on the market. */
const firstSold = (uses: Map<string, { kind: string }>) => [...uses].filter(([, u]) => u.kind === 'sold').map(([d]) => d).sort()[0];

/**
 * The month around a night: share sold now, against the share that was on the books on the same day last year for the
 * same month, stays called off since then included (this year's future cancellations are still on the books too).
 * 1 when either year has too few nights for sale, or when last year's booking days are not known.
 * Only the nights of `calendar` count, and Smoobu's calendar has the last word: a night it shows free is not sold.
 */
export function paceFactor(date: string, today: string, model: Pick<Model, 'uses' | 'lost'>, first: string, calendar: Map<string, boolean>,
  step = DEFAULT_RULES.pace / 100): number {
  if (shift(date, -YEAR - PACE_WINDOW) < first) return 1;
  const sameDay = shift(today, -YEAR);
  let open = 0, sold = 0, openBefore = 0, soldBefore = 0, unknown = 0, soldInTheEnd = 0;
  for (let i = -PACE_WINDOW; i <= PACE_WINDOW; i++) {
    const night = shift(date, i);
    // Nights already gone, or past the nights read: nothing to say, on either side.
    const available = calendar.get(night);
    if (available === undefined) continue;
    // A closed night that no guest paid for (block, long let) says nothing about how the rest is selling.
    const guest = !available && model.uses.get(night)?.kind === 'sold';
    if (available || guest) { open++; if (guest) sold++; }
    const before = shift(night, -YEAR);
    const past = model.uses.get(before);
    if (past?.kind === 'held') continue;
    openBefore++;
    if (past) {
      soldInTheEnd++;
      if (!past.bookedOn) unknown++;
    }
    if ((past?.bookedOn && past.bookedOn <= sameDay)
      || model.lost.get(before)?.some((s) => s.bookedOn! <= sameDay && (!s.cancelledOn || s.cancelledOn > sameDay))) soldBefore++;
  }
  if (open < MIN_NIGHTS || openBefore < MIN_NIGHTS || !soldInTheEnd || unknown > soldInTheEnd / 10) return 1;
  const lead = sold / open - soldBefore / openBefore;
  if (Math.abs(lead) <= PACE_QUIET) return 1;
  return 1 + clamp((lead - Math.sign(lead) * PACE_QUIET) / 2, -step, step);
}

/** Month prices glide into each other over the week on each side of the month's end, instead of jumping overnight. */
const GLIDE = 7;
function glide(date: string, months: number[]): number {
  const m = monthOf(date), day = Number(date.slice(8, 10));
  const left = between(date, iso(Date.UTC(Number(date.slice(0, 4)), m + 1, 1)));
  const own = (nights: number) => 0.5 + 0.5 * Math.min(1, (nights - 0.5) / GLIDE);
  if (day <= GLIDE) return months[m] * own(day) + months[(m + 11) % 12] * (1 - own(day));
  if (left <= GLIDE) return months[m] * own(left) + months[(m + 1) % 12] * (1 - own(left));
  return months[m];
}

export function seasonOf(date: string, seasons: Season[]): Season | undefined {
  const day = date.slice(5);
  return seasons.find((s) => (s.from <= s.to ? day >= s.from && day <= s.to : day >= s.from || day <= s.to));
}

/** The lowest and highest price of one night: the season's, else the home's. A season's lowest price wins over the home's highest. */
export function limitsOf(date: string, rails: Pick<Rails, 'min' | 'max'>, seasons: Season[]): { min: number; max: number } {
  const season = seasonOf(date, seasons);
  const min = season?.min_price ?? rails.min;
  return { min, max: Math.max(min, season?.max_price ?? rails.max) };
}

const round = (v: number) => Math.round(v);

/** The steps in euros, rounded one after the other so that they add up to the price; what does not show is left out. */
function stepsOf(own: number, parts: Array<[StepKey, number]>, worked: number, raw: number, price: number): Array<[StepKey, number]> {
  let run = own;
  const steps = parts.map(([key, by]): [StepKey, number] => { const before = round(run); run *= by; return [key, round(run) - before]; });
  steps.push(['room', worked - round(run)], ['shown', raw - worked], [price > raw ? 'floor' : 'ceiling', price - raw]);
  return steps.filter(([, euros]) => euros !== 0);
}

/**
 * A price for each night of `calendar`. A date missing from it is unknown: neither free nor taken.
 * `raw` is what the rules give; `price` is the same, held between the property's lowest and highest price.
 */
export function priceNights(input: { today: string; calendar: CalendarNight[]; model: Model; rails: Rails; seasons?: Season[]; rules?: Rules; dates?: DateRule[];
  /** What Smoobu showed for each night before Kozy changed it: the owner does not sell under it. */
  shown?: ReadonlyMap<string, number> }): PricedNight[] {
  const { today, calendar, model, rails, rules = DEFAULT_RULES } = input;
  const distances: Distance = { late: rules.late === null ? model.distance.late : rules.late / 100, early: rules.early === null ? model.distance.early : rules.early / 100 };
  const free = new Map(calendar.map((n) => [n.date, n.available]));
  // Taken by guests, as far as is known: an owner block or a long let does not make a fortnight busy.
  const taken = (date: string) => free.get(date) === false && model.uses.get(date)?.kind !== 'held';
  const first = firstSold(model.uses) ?? today;
  // The owner's usual price is a price for the whole week: weekdays a little under it, weekends over.
  const base = model.base ?? Array<number>(12).fill(rails.base * 7 / (5 + 2 * model.weekend));
  const filling = model.filling.map((share) => fillingFactor(share, rules.month / 100));

  return calendar.map((night) => {
    const reasons: Reason[] = [];
    const parts: Array<[StepKey, number]> = [];
    const weekend = isWeekend(night.date);
    const around = lastYearRate(night.date, model), christmasRate = yearEndRate(night.date, model);
    // What the month sold for over two years, else the owner's usual price, when hardly anything sold around the night last year.
    const month = glide(night.date, base) * (weekend ? model.weekend : 1);
    const usual = christmasRate ?? around ?? { rate: month };
    // What the holiday rule adds further down to a price without the holiday in it: both are compared as they will come out.
    const feast = holidayFactor(night.date) > 1 ? 1 + rules.holiday / 100 : 1;
    const worth = (paid: { rate: number; holiday: number }) => (paid.holiday > 1 ? paid.rate : paid.rate * feast);
    const [night364, moving] = [sameNight(night.date, model), sameFeast(night.date, model)];
    const sold = moving && (!night364 || worth(moving) > worth(night364)) ? moving : night364;
    // One guest's cheap stay, short or long, is not a price to start from when the nights around it made more.
    const kept = sold && usual && worth(sold) < usual.rate * feast ? null : sold;
    // Nor is one odd dear stay, such as a single night with the cleaning in its price.
    const most = usual ? usual.rate * ODD * (kept && kept.holiday > 1 ? kept.holiday : 1) : Infinity;
    const same = kept && { ...kept, rate: Math.min(kept.rate, most) };
    const christmas = same ? null : christmasRate, before = same ?? christmas ?? around;
    const start = before?.rate ?? month;
    // Dearer than the Wednesday before, last year; without last year, by the weekend lift.
    const midweek = weekend && around ? lastYearRate(shift(night.date, -((new Date(at(night.date)).getUTCDay() + 4) % 7)), model) : null;
    const lift = christmas ? 1 : before && midweek ? before.rate / midweek.rate : model.weekend;
    if (weekend && lift >= 1.01) reasons.push('weekend');

    // A quiet month is no reason to go under a price that did sell.
    let factor = Math.max(glide(night.date, filling), sold || christmas ? 1 : 0);
    if (factor >= 1.01) reasons.push('full_month');
    if (factor <= 0.99) reasons.push('quiet_month');
    parts.push([factor >= 1 ? 'full_month' : 'quiet_month', factor]);

    if (holidayFactor(night.date) > (same?.holiday ?? 1) && rules.holiday) { factor *= 1 + rules.holiday / 100; reasons.push('holiday'); parts.push(['holiday', 1 + rules.holiday / 100]); }

    const days = between(today, night.date);
    const distance = distanceFactor(days, distances);
    // Last year's price already holds the last-minute cuts and early prices of its own nights: only the difference counts.
    // A night booked early then is no reason to go lower now.
    const step = distance / (before?.distance ?? 1), early = distance >= 1 ? Math.max(1, step) : step;
    factor *= early;
    parts.push([early < 1 ? 'last_minute' : distance >= 1.01 ? 'far_out' : 'in_time', early]);
    if (before && distance >= 1 && 1 / before.distance >= 1.01) reasons.push('in_time');
    if (distance < 1) reasons.push('last_minute');
    if (distance >= 1.01 && early >= 1.005) reasons.push('far_out');

    // In the last two weeks the last-minute cut already answers a slow sale: a slow pace would cut twice.
    let pace = paceFactor(night.date, today, model, first, free, rules.pace / 100);
    if (pace < 1 && (days <= 14 || days > CUT_FROM)) pace = 1;

    let busy = 1;
    if (night.available) {
      // One or two free nights caught between two stays are hard to sell.
      let from = night.date, to = night.date;
      // Two steps each way are enough to know it is longer than two nights.
      for (let i = 0; i < 2 && free.get(shift(from, -1)); i++) from = shift(from, -1);
      for (let i = 0; i < 2 && free.get(shift(to, 1)); i++) to = shift(to, 1);
      const enclosed = free.get(shift(from, -1)) === false && free.get(shift(to, 1)) === false;
      if (enclosed && between(from, to) + 1 <= 2) { if (rules.gap) { factor *= 1 - rules.gap / 100; reasons.push('gap'); parts.push(['gap', 1 - rules.gap / 100]); } }
      else {
        // Most of the two weeks around this night are sold: what is left is worth more.
        const around = Array.from({ length: 15 }, (_, k) => shift(night.date, k - 7)).filter((d) => free.has(d));
        if (around.length >= 10 && around.filter(taken).length / around.length >= 0.7) busy = 1 + rules.busy / 100;
      }
    }
    // A busy fortnight and a fast pace are the same nights seen twice: only the stronger counts.
    if (busy > 1 && busy >= pace) { factor *= busy; reasons.push('busy'); parts.push(['busy', busy]); }
    else {
      factor *= pace;
      parts.push([pace > 1 ? 'ahead' : 'behind', pace]);
      if (pace >= 1.01) reasons.push('ahead');
      if (pace <= 0.99) reasons.push('behind');
    }

    if (weekend && rules.weekend) { factor *= 1 + rules.weekend / 100; parts.push(['weekend_extra', 1 + rules.weekend / 100]); }

    const mine = input.dates && dateRuleOf(night.date, input.dates);
    if (mine?.percent) { factor *= 1 + mine.percent / 100; reasons.push('own_percent'); parts.push(['own_percent', 1 + mine.percent / 100]); }

    const own = round(start);
    // Whole euros inside the room, never rounded past it.
    const worked = clamp(round(own * factor), Math.ceil(own * (1 - rules.room / 100) - 1e-9), Math.floor(own * (1 + rules.room / 100) + 1e-9));
    // The owner's own price stands for everything above; only the lowest and highest price still hold.
    // Beyond the room too: the owner sells no night under what Smoobu asked, but for the last weeks or a date set by hand.
    const asked = mine ? 0 : input.shown?.get(night.date) ?? 0;
    const hold = clamp((days - SHOWN.none) / (SHOWN.full - SHOWN.none), 0, 1);
    const held = asked > worked ? round(worked + (asked - worked) * hold) : worked;
    if (held > worked) reasons.push('shown');
    const raw = mine?.price ?? held;
    if (mine?.price) { reasons.splice(0, Infinity, 'own_price'); parts.length = 0; }
    const limits = limitsOf(night.date, rails, input.seasons ?? []);
    const price = clamp(raw, limits.min, limits.max);
    if (price > raw) reasons.push('floor');
    if (price < raw) reasons.push('ceiling');
    const use = model.uses.get(shift(night.date, -YEAR));
    return { date: night.date, price, raw, reasons, steps: mine?.price ? stepsOf(own, parts, raw, raw, price).map(([k, e]): [StepKey, number] => [k === 'room' ? 'own_price' : k, e]) : stepsOf(own, parts, worked, raw, price), base: own, last_year: use?.kind === 'sold' ? round(use.rate) : null, from_last_year: before !== null, from_year_end: christmas !== null };
  });
}

/** The range last year's prices give by themselves: nothing is held back beyond the 20 % steps. Null with under half a year sold, or when no month had two guests: its price would then be one guest's. */
export function railsFromLastYear(calendar: CalendarNight[], model: Model): Rails | null {
  if (model.rates.size < 180 || !model.base) return null;
  const bases = priceNights({ today: calendar[0].date, calendar, model, rails: { base: 1, min: 1, max: 1 } }).map((n) => n.base);
  const room = DEFAULT_RULES.room / 100;
  return { base: round(median(bases)), min: Math.floor(Math.min(...bases) * (1 - room)), max: Math.ceil(Math.max(...bases) * (1 + room)) };
}

/** Starting guard rails when the owner has set none: from the prices the property shows today. */
export function railsFromPrices(prices: number[]): Rails | null {
  const base = round(median(prices.filter((p) => p > 0)));
  return base > 0 ? { base, min: round(base * 0.7), max: round(base * 1.6) } : null;
}
