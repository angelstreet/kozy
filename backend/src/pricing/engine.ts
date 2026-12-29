// Kozy's own nightly price, computed from the property's booking history. Pure: no database, no network.
// Test mode only: nothing here sends a price anywhere.
//
// The chain, one small bounded step after the other:
//   1. base      what the home's own nights sold for in that month over the last two years, and its weekend lift
//   2. filling   last year the month was nearly full: dearer; half empty: cheaper
//   3. pace      more nights sold than at the same distance last year: dearer; fewer: cheaper
//   4. the night holiday, distance, short gap, busy fortnight
//   5. limits    steps 2 to 4 together stay within TOTAL, then the owner's lowest and highest price

/** One line of the booking table. A price of 0 or none is an owner block. `bookedOn` = the day it was booked, when known. */
export interface Stay { checkin: string; checkout: string; price: number | null; bookedOn?: string | null }
/** sold = a paid short stay; held = taken without saying anything about demand (owner block, long let). */
export type NightUse = { kind: 'sold'; rate: number; bookedOn: string | null } | { kind: 'held' };
export interface CalendarNight { date: string; available: boolean }
export interface Rails { base: number; min: number; max: number }
export type Reason = 'weekend' | 'full_month' | 'quiet_month' | 'ahead' | 'behind' | 'holiday' | 'last_minute' | 'far_out' | 'gap' | 'busy' | 'floor' | 'ceiling';
export interface PricedNight { date: string; price: number; raw: number; reasons: Reason[] }
/** How deep the last-minute cut goes, and how much more a night far ahead costs, as shares of the price. */
export interface Distance { late: number; early: number }
export interface Model {
  /** Price per month, January first; null when there is too little history: the owner's usual price is used. */
  base: number[] | null;
  weekend: number;
  /** Share of the sellable nights sold in each month last year; null = not enough nights to say. */
  filling: Array<number | null>;
  distance: Distance;
  /** Paid nights the model was learnt from. */
  nights: number;
  uses: Map<string, NightUse>;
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
/** A longer stay is a let: its nightly price says nothing about the season, nor its nights about demand. */
const MAX_STAY = 30;
/** Below this many nights, a month (or a period) says nothing by itself. */
const MIN_NIGHTS = 10;
/** The same weekday one year earlier. */
const YEAR = 364;

/** What each night was used for. The stay's price is spread evenly over its nights; a paid stay wins over a block. */
export function usesOf(stays: Stay[]): Map<string, NightUse> {
  const uses = new Map<string, NightUse>();
  for (const s of stays) {
    const nights = between(s.checkin, s.checkout);
    if (!(nights >= 1)) continue;
    const sold = typeof s.price === 'number' && s.price > 0 && nights <= MAX_STAY;
    for (let i = 0; i < nights; i++) {
      const date = shift(s.checkin, i);
      if (sold) uses.set(date, { kind: 'sold', rate: s.price! / nights, bookedOn: s.bookedOn ?? null });
      else if (!uses.has(date)) uses.set(date, { kind: 'held' });
    }
  }
  return uses;
}

const isWeekend = (date: string) => { const d = new Date(at(date)).getUTCDay(); return d === 5 || d === 6; };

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

interface SoldNight { date: string; rate: number; days: number | null }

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

/** Learns the home from its stays, future ones included (they are only used for the pace). */
export function learn(input: { today: string; stays: Stay[] }): Model {
  const { today } = input;
  const uses = usesOf(input.stays);
  const sold: SoldNight[] = [];
  for (const [date, use] of uses) {
    if (use.kind !== 'sold' || date >= today || date < shift(today, -HISTORY_DAYS)) continue;
    sold.push({ date, rate: use.rate, days: use.bookedOn ? Math.max(0, between(use.bookedOn, date)) : null });
  }
  const distance = distanceOf(sold);

  // A night sold in the last days, far ahead or on a holiday already carries that effect in its price: it is taken out
  // here, because step 4 puts it back on the nights that call for it.
  const plain = sold.map((n) => ({ date: n.date, rate: n.rate / holidayFactor(n.date) / (n.days === null ? 1 : distanceFactor(n.days, distance)) }));
  const months = byMonth(plain);
  const known = months.map((ns) => (ns.length >= MIN_NIGHTS ? trimmedMean(ns.map((n) => n.rate)) : null));
  const usual = trimmedMean(plain.map((n) => n.rate));
  const base = known.some((k) => k !== null) ? fillMonths(known).map((p) => clamp(p, usual * 0.5, usual * 2.5)) : null;

  // Weekend against weekday inside the same month, so the season does not pass for a weekend effect.
  const lifts = months.flatMap((ns) => {
    const we = ns.filter((n) => isWeekend(n.date)).map((n) => n.rate);
    const wd = ns.filter((n) => !isWeekend(n.date)).map((n) => n.rate);
    return we.length >= 4 && wd.length >= 4 ? [trimmedMean(we) / trimmedMean(wd)] : [];
  });

  // Filling over the last twelve months; owner blocks and long lets were not for sale and do not count either way.
  // Before the first stay the home was not on the market.
  const first = [...uses.keys()].sort()[0] ?? today;
  const tally = Array.from({ length: 12 }, () => ({ sold: 0, open: 0 }));
  for (let i = 1; i <= 365; i++) {
    const date = shift(today, -i);
    const use = uses.get(date);
    if (date < first || use?.kind === 'held') continue;
    tally[monthOf(date)].open++;
    if (use) tally[monthOf(date)].sold++;
  }
  return {
    base, weekend: lifts.length ? clamp(median(lifts), 1, 1.3) : 1, distance, nights: sold.length, uses,
    filling: tally.map((t) => (t.open >= MIN_NIGHTS ? t.sold / t.open : null)),
  };
}

/** The target: earning the most, not filling every night. Between the two the price was right. */
const TARGET = { low: 0.8, high: 0.85 };
const FILLING_STEP = 0.1;
/** +10 % for a full month, down to −10 % at half empty and below, in proportion in between. */
export function fillingFactor(share: number | null): number {
  if (share === null) return 1;
  if (share > TARGET.high) return 1 + FILLING_STEP * (share - TARGET.high) / (1 - TARGET.high);
  if (share < TARGET.low) return 1 - FILLING_STEP * Math.min(1, (TARGET.low - share) / (TARGET.low - 0.5));
  return 1;
}

const PACE_WINDOW = 15;
const PACE_STEP = 0.08;
/** Under this difference in the share of nights sold, it is chance. */
const PACE_QUIET = 0.05;
/**
 * The month around a night: share sold now, against the share that was sold on the same day last year for the same
 * month. 1 when either year has too few nights for sale, or when last year's booking days are not known.
 */
export function paceFactor(date: string, today: string, model: Pick<Model, 'uses'>, first: string, closed: Set<string>): number {
  if (shift(date, -YEAR - PACE_WINDOW) < first) return 1;
  let open = 0, sold = 0, openBefore = 0, soldBefore = 0, unknown = 0, soldInTheEnd = 0;
  for (let i = -PACE_WINDOW; i <= PACE_WINDOW; i++) {
    const night = shift(date, i);
    const use = model.uses.get(night);
    // Nights already gone, blocked nights and long lets say nothing about how the rest is selling.
    if (night >= today && use?.kind !== 'held' && (use || !closed.has(night))) { open++; if (use) sold++; }
    const before = shift(night, -YEAR);
    const past = model.uses.get(before);
    if (night < today || past?.kind === 'held') continue;
    openBefore++;
    if (!past) continue;
    soldInTheEnd++;
    if (!past.bookedOn) unknown++;
    else if (past.bookedOn <= shift(today, -YEAR)) soldBefore++;
  }
  if (open < MIN_NIGHTS || openBefore < MIN_NIGHTS || !soldInTheEnd || unknown > soldInTheEnd / 10) return 1;
  const lead = sold / open - soldBefore / openBefore;
  if (Math.abs(lead) <= PACE_QUIET) return 1;
  return 1 + clamp((lead - Math.sign(lead) * PACE_QUIET) / 2, -PACE_STEP, PACE_STEP);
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

/** Everything steps 2 to 4 may do together to the base. */
const TOTAL = { low: 0.7, high: 1.3 };
const round = (v: number) => Math.round(v);

/**
 * A price for each night of `calendar` (which must be in date order, one row per night).
 * `raw` is what the rules give; `price` is the same, held between the property's lowest and highest price.
 */
export function priceNights(input: { today: string; calendar: CalendarNight[]; model: Model; rails: Rails }): PricedNight[] {
  const { today, calendar, model, rails } = input;
  const open = calendar.map((n) => n.available);
  // Taken by guests, as far as is known: an owner block or a long let does not make a fortnight busy.
  const taken = calendar.map((n) => !n.available && model.uses.get(n.date)?.kind !== 'held');
  const closed = new Set(calendar.filter((n) => !n.available).map((n) => n.date));
  const first = [...model.uses.keys()].sort()[0] ?? today;
  const base = model.base ?? Array<number>(12).fill(rails.base);
  const filling = model.filling.map(fillingFactor);
  // Weekdays are priced a little under the month's price so that the week still averages to it.
  const weekAverage = (5 + 2 * model.weekend) / 7;

  return calendar.map((night, i) => {
    const reasons: Reason[] = [];
    const weekend = isWeekend(night.date);
    const start = glide(night.date, base) * (weekend ? model.weekend : 1) / weekAverage;
    if (weekend && model.weekend >= 1.01) reasons.push('weekend');

    let factor = glide(night.date, filling);
    if (factor >= 1.01) reasons.push('full_month');
    if (factor <= 0.99) reasons.push('quiet_month');

    if (holidayFactor(night.date) > 1) { factor *= HOLIDAY; reasons.push('holiday'); }

    const days = between(today, night.date);
    const distance = distanceFactor(days, model.distance);
    factor *= distance;
    if (distance < 1) reasons.push('last_minute');
    if (distance >= 1.01) reasons.push('far_out');

    // In the last two weeks the last-minute cut already answers a slow sale: a slow pace would cut twice.
    let pace = paceFactor(night.date, today, model, first, closed);
    if (pace < 1 && days <= 14) pace = 1;

    let busy = 1;
    if (open[i]) {
      // One or two free nights caught between two stays are hard to sell.
      let from = i, to = i;
      while (from > 0 && open[from - 1]) from--;
      while (to < open.length - 1 && open[to + 1]) to++;
      const enclosed = from > 0 && to < open.length - 1;
      if (enclosed && to - from + 1 <= 2) { factor *= 0.9; reasons.push('gap'); }
      else {
        // Most of the two weeks around this night are sold: what is left is worth more.
        const around = taken.slice(Math.max(0, i - 7), i + 8);
        if (around.length >= 10 && around.filter(Boolean).length / around.length >= 0.7) busy = 1.08;
      }
    }
    // A busy fortnight and a fast pace are the same nights seen twice: only the stronger counts.
    if (busy > 1 && busy >= pace) { factor *= busy; reasons.push('busy'); }
    else {
      factor *= pace;
      if (pace >= 1.01) reasons.push('ahead');
      if (pace <= 0.99) reasons.push('behind');
    }

    const raw = round(start * clamp(factor, TOTAL.low, TOTAL.high));
    const price = clamp(raw, rails.min, rails.max);
    if (price > raw) reasons.push('floor');
    if (price < raw) reasons.push('ceiling');
    return { date: night.date, price, raw, reasons };
  });
}

/** Starting guard rails when the owner has set none: from the prices the property shows today. */
export function railsFromPrices(prices: number[]): Rails | null {
  const base = round(median(prices.filter((p) => p > 0)));
  return base > 0 ? { base, min: round(base * 0.7), max: round(base * 1.6) } : null;
}
