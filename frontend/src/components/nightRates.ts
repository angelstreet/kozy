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
