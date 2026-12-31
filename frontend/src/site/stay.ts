import type { Lang, Night } from './api';

// Dates are YYYY-MM-DD texts everywhere: they compare as texts and no time zone can move them.
const DAY = 86_400_000;
export const plus = (date: string, n: number) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
export const addMonths = (month: string, n: number) => {
  const d = new Date(`${month}-01`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};
export function between(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d < to; d = plus(d, 1)) out.push(d);
  return out;
}

export type Stay = { from: string | null; to: string | null };
export type Nights = Map<string, Night>;

const open = (nights: Nights, from: string, to: string) => between(from, to).every((d) => nights.get(d)?.free);
export const canArrive = (nights: Nights, date: string) => {
  const night = nights.get(date);
  return !!night?.free && open(nights, date, plus(date, night.min));
};
export const canLeave = (nights: Nights, from: string, date: string) =>
  date >= plus(from, nights.get(from)?.min ?? 1) && open(nights, from, date);

/** The first click is the arrival, the next one the departure; a day that cannot be a departure starts again. */
export function pick(nights: Nights, stay: Stay, end: 'from' | 'to', date: string): Stay | null {
  if (end === 'to' && stay.from && canLeave(nights, stay.from, date)) return { from: stay.from, to: date };
  if (!canArrive(nights, date)) return null;
  return { from: date, to: end === 'from' && stay.to && canLeave(nights, date, stay.to) ? stay.to : null };
}

/** Shown while choosing. The server works the price out again for a request. */
export function bill(nights: Nights, stay: Stay, cleaning: number) {
  const dates = stay.from && stay.to ? between(stay.from, stay.to) : [];
  const rent = dates.reduce((sum, d) => sum + (nights.get(d)?.price ?? 0), 0);
  return { nights: dates.length, rent, total: rent + cleaning };
}

const LOCALE = { fr: 'fr-FR', en: 'en-GB' };
export const euros = (n: number, lang: Lang) =>
  new Intl.NumberFormat(LOCALE[lang], { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n);
export const day = (date: string, lang: Lang, o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) =>
  new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'UTC', ...o }).format(new Date(date));

/** A deadline, on the clock of the home. */
export const moment = (iso: string, lang: Lang) =>
  new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** villa-miami.mykozy.online, or /site/villa-miami on any other address. */
export function slugOf({ hostname, pathname }: { hostname: string; pathname: string }): string {
  return pathname.match(/\/site\/([a-z0-9-]+)/)?.[1] ?? hostname.match(/^([a-z0-9-]+)\.mykozy\.online$/)?.[1] ?? '';
}
