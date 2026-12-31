import { limitsOf, type Season } from '../pricing/engine.js';
import type { Night } from '../routes/calendar.js';

const DAY = 86_400_000;
export const plusDays = (date: string, n: number) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);

/** A real calendar day, written 2027-05-01. */
export const isDay = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && plusDays(v, 0) === v;

export interface SitePrices { discount: number; cleaning_fee: number; min_nights: number; floor?: number | null; seasons?: Season[] }
/** A night as guests see it. A night without a price cannot be sold, so it is closed. */
export interface SiteNight { date: string; price: number; min: number; free: boolean }

/** The discount never takes a night under the owner's lowest price (Prices page, season included), unless Smoobu already sells it for less. */
const direct = (date: string, price: number, site: SitePrices) => {
  const lowest = limitsOf(date, { min: site.floor ?? 0, max: Infinity }, site.seasons ?? []).min;
  return Math.max(Math.round(price * (100 - site.discount) / 100), Math.min(Math.round(price), lowest));
};

export function siteNights(nights: Night[], site: SitePrices): SiteNight[] {
  return nights.map((n) => ({
    date: n.date,
    price: n.price ? direct(n.date, n.price, site) : 0,
    min: Math.max(site.min_nights, n.min_stay ?? 1),
    free: n.available && !!n.price,
  }));
}

export type Quote = { nights: number; rent: number; cleaning: number; total: number };
export type NoQuote = { error: 'dates' | 'taken' | 'too_short'; min?: number };

/** The price of a stay, always worked out here: the page shows it but never decides it. */
export function quote(nights: SiteNight[], from: string, to: string, site: SitePrices): Quote | NoQuote {
  const byDate = new Map(nights.map((n) => [n.date, n]));
  const stay: SiteNight[] = [];
  if (!isDay(from) || !isDay(to) || from >= to) return { error: 'dates' };
  for (let d = from; d < to; d = plusDays(d, 1)) {
    const night = byDate.get(d);
    if (!night) return { error: 'dates' };
    if (!night.free) return { error: 'taken' };
    stay.push(night);
  }
  if (stay.length < stay[0].min) return { error: 'too_short', min: stay[0].min };
  const rent = stay.reduce((sum, n) => sum + n.price, 0);
  return { nights: stay.length, rent, cleaning: site.cleaning_fee, total: rent + site.cleaning_fee };
}
