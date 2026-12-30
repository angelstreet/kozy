// The owner's own dates: a price in euros, or a percentage on Kozy's price, for some nights.

/** One of `price` and `percent`. The one added last wins where two cover the same night. */
export interface DateRule { from: string; to: string; price: number | null; percent: number | null }

export const MAX_DATES = 60;
/** As far as a percentage may go: Kozy's price stays inside its room around last year's anyway. */
export const MAX_PERCENT = 20;

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

/** The dates as they are stored, or null when one is wrong. Those entirely before `today` are left out. */
export function readDates(v: unknown, today: string): DateRule[] | null {
  if (!Array.isArray(v)) return null;
  const out: DateRule[] = [];
  for (const d of v) {
    const { from, to, price = null, percent = null } = (d && typeof d === 'object' ? d : {}) as Record<string, any>;
    if (!isDate(from) || !isDate(to) || from > to || (price === null) === (percent === null)) return null;
    if (price !== null && !(Number.isInteger(price) && price >= 10 && price <= 10_000)) return null;
    if (percent !== null && !(Number.isInteger(percent) && percent !== 0 && Math.abs(percent) <= MAX_PERCENT)) return null;
    if (to >= today) out.push({ from, to, price, percent });
  }
  return out.length > MAX_DATES ? null : out;
}

export const dateRuleOf = (date: string, dates: DateRule[]): DateRule | undefined => dates.filter((d) => date >= d.from && date <= d.to).at(-1);
