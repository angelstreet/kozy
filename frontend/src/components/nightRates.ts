import { moneyText } from './bookingFormat';

/** One night of GET /api/properties/:id/rates. */
export interface Night { date: string; price: number | null; min_stay: number | null; available: boolean }

export const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
}

/** The phone's own date, as in <input type="date">. */
export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Price of the whole stay, or null when one night has none. */
export function stayTotal(nights: Night[]): number | null {
  return nights.length && nights.every(n => n.price) ? nights.reduce((sum, n) => sum + n.price!, 0) : null;
}

/** "€95", or "€95 – €110" when the nights differ; a dash when none has a price. */
export function priceRange(nights: Night[], fr: boolean): string {
  const prices = nights.flatMap(n => (n.price ? [n.price] : []));
  if (!prices.length) return moneyText(null, fr);
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  return low === high ? moneyText(low, fr) : `${moneyText(low, fr)} – ${moneyText(high, fr)}`;
}

/** The nights' minimum stay: "2", or "2 – 3" when they differ; empty when unknown. */
export function minStayRange(nights: Night[]): string {
  const stays = nights.flatMap(n => (n.min_stay ? [n.min_stay] : []));
  if (!stays.length) return '';
  const [low, high] = [Math.min(...stays), Math.max(...stays)];
  return low === high ? String(low) : `${low} – ${high}`;
}

/**
 * The dates a new booking or block starts on: the first free night from `wanted` on, never a taken one.
 * With `keep` (a day clicked in the calendar) a free `wanted` stays, even when the free gap is shorter
 * than the minimum stay; without it, the first gap long enough wins. Null when every night is taken.
 */
export function defaultStay(nights: Night[], wanted: string, keep: boolean): { from: string; to: string } | null {
  const free = (i: number) => {
    const min = Math.max(1, nights[i].min_stay ?? 1);
    let length = 0;
    while (length < min && nights[i + length]?.available && nights[i + length].date === addDays(nights[i].date, length)) length++;
    return { from: nights[i].date, to: addDays(nights[i].date, length), length, enough: length === min };
  };
  const stays = nights.flatMap((n, i) => (n.date >= wanted && n.available ? [free(i)] : []));
  const found = (keep && stays[0]?.from === wanted ? stays[0] : stays.find(s => s.enough)) ?? stays[0];
  return found ? { from: found.from, to: found.to } : null;
}
