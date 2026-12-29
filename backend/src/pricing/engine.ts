// Kozy's own nightly price, computed from the property's booking history. Pure: no database, no network.
// Shadow mode only: nothing here sends a price anywhere.

export interface PastBooking { checkin: string; checkout: string; price: number }
export interface HistoryNight { date: string; rate: number }
export interface CalendarNight { date: string; available: boolean }
export interface Rails { base: number; min: number; max: number }
/** How the property's prices move through the year: one factor per month (1 = the usual price), and the weekend's lift. */
export interface Shape { months: number[]; weekend: number; nights: number }
export type Reason = 'weekend' | 'holiday' | 'last_minute' | 'far_out' | 'gap' | 'busy' | 'floor' | 'ceiling';
export interface PricedNight { date: string; price: number; raw: number; reasons: Reason[] }

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const at = (date: string) => Date.parse(`${date}T00:00:00Z`);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** A stay longer than this is a let, not a short stay: its nightly price says nothing about the season. */
const MAX_STAY = 30;

/** One row per paid night: the booking's price spread evenly over its nights. */
export function nightsOf(bookings: PastBooking[]): HistoryNight[] {
  const byDate = new Map<string, number>();
  for (const b of bookings) {
    const nights = Math.round((at(b.checkout) - at(b.checkin)) / DAY);
    if (!(b.price > 0) || !(nights >= 1) || nights > MAX_STAY) continue;
    for (let i = 0; i < nights; i++) byDate.set(iso(at(b.checkin) + i * DAY), b.price / nights);
  }
  return [...byDate].map(([date, rate]) => ({ date, rate }));
}

const isWeekend = (date: string) => { const d = new Date(at(date)).getUTCDay(); return d === 5 || d === 6; };
/** A month with fewer nights than this borrows from its neighbours. */
const MIN_NIGHTS = 10;

export function shapeOf(history: HistoryNight[]): Shape {
  const usual = median(history.map((n) => n.rate));
  const flat: Shape = { months: Array(12).fill(1), weekend: 1, nights: history.length };
  if (!(usual > 0) || history.length < MIN_NIGHTS) return flat;

  const perMonth = Array.from({ length: 12 }, (_, m) => history.filter((n) => new Date(at(n.date)).getUTCMonth() === m));
  const known = perMonth.map((ns) => (ns.length >= MIN_NIGHTS ? median(ns.map((n) => n.rate)) / usual : null));
  const months = known.map((factor, m) => {
    if (factor !== null) return factor;
    // The nearest months that have enough nights, before and after, the year being a circle.
    const near = [-1, 1].map((step) => {
      for (let i = 1; i < 12; i++) { const k = known[(m + step * i + 120) % 12]; if (k !== null) return k; }
      return 1;
    });
    return (near[0] + near[1]) / 2;
  }).map((f) => clamp(f, 0.5, 2.5));

  // Weekend against weekday inside the same month, so the season does not pass for a weekend effect.
  const ratios = perMonth.flatMap((ns) => {
    const we = ns.filter((n) => isWeekend(n.date)).map((n) => n.rate);
    const wd = ns.filter((n) => !isWeekend(n.date)).map((n) => n.rate);
    return we.length >= 4 && wd.length >= 4 && median(wd) > 0 ? [median(we) / median(wd)] : [];
  });
  return { months, weekend: ratios.length ? clamp(median(ratios), 1, 1.3) : 1, nights: history.length };
}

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

const round = (v: number) => Math.round(v);

/**
 * A price for each night of `calendar` (which must be in date order, one row per night).
 * `raw` is what the rules give; `price` is the same, held between the property's lowest and highest price.
 */
export function priceNights(input: { today: string; calendar: CalendarNight[]; shape: Shape; rails: Rails }): PricedNight[] {
  const { today, calendar, shape, rails } = input;
  const open = calendar.map((n) => n.available);
  // Weekdays are priced a little under the month's usual price so that the week still averages to it.
  const weekAverage = (5 + 2 * shape.weekend) / 7;

  return calendar.map((night, i) => {
    const reasons: Reason[] = [];
    let factor = shape.months[new Date(at(night.date)).getUTCMonth()];

    if (isWeekend(night.date)) { factor *= shape.weekend / weekAverage; if (shape.weekend > 1) reasons.push('weekend'); }
    else factor /= weekAverage;

    // The holiday itself and the night before it.
    if (isHoliday(night.date) || isHoliday(iso(at(night.date) + DAY))) { factor *= 1.1; reasons.push('holiday'); }

    const lead = Math.round((at(night.date) - at(today)) / DAY);
    if (lead <= 2) { factor *= 0.85; reasons.push('last_minute'); }
    else if (lead <= 7) { factor *= 0.9; reasons.push('last_minute'); }
    else if (lead <= 14) { factor *= 0.95; reasons.push('last_minute'); }
    else if (lead > 90) { factor *= 1.05; reasons.push('far_out'); }

    if (open[i]) {
      // One or two free nights caught between two stays are hard to sell.
      let start = i, end = i;
      while (start > 0 && open[start - 1]) start--;
      while (end < open.length - 1 && open[end + 1]) end++;
      const enclosed = start > 0 && end < open.length - 1;
      if (enclosed && end - start + 1 <= 2) { factor *= 0.9; reasons.push('gap'); }
      else {
        // Most of the two weeks around this night are taken: what is left is worth more.
        const around = open.slice(Math.max(0, i - 7), i + 8);
        if (around.length >= 10 && around.filter((o) => !o).length / around.length >= 0.7) { factor *= 1.08; reasons.push('busy'); }
      }
    }

    const raw = round(rails.base * factor);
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
