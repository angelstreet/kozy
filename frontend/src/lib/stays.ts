/**
 * Which bookings count as guest stays, and what they earn. Today and Results both use this, so their totals agree.
 * Dates are plain YYYY-MM-DD strings; a period runs from `start` (included) to `end` (excluded).
 */
export interface StayRecord {
  property_id: number;
  checkin_date: string;
  checkout_date: string;
  guest_name?: string | null;
  source?: string | null;
  channel_name?: string | null;
  price?: number | null;
  status?: string | null;
}

/** Local calendar date as YYYY-MM-DD. */
export function ymd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Whole nights between two dates (negative when b is before a). */
export const nightsBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/** Owner blocks: Smoobu's "Blocked channel", or a direct booking without a price. */
export const isBlock = (b: Pick<StayRecord, 'channel_name' | 'source' | 'price'>) => {
  const channel = (b.channel_name || b.source || '').toLowerCase();
  return channel.includes('blocked') || (channel.includes('direct') && !b.price);
};

const isCancelled = (b: Pick<StayRecord, 'status'>) => /^cancell?ed$/i.test(b.status || '');
const hasRealName = (b: StayRecord) => Boolean(b.guest_name) && !/^(language:|message:|Check-(in|out)\s)/i.test(b.guest_name!.trim());

/**
 * Guest stays only: no cancelled bookings, no owner blocks. A calendar feed can repeat a stay without its price
 * (same property and dates): that copy is dropped. Bookings with a price are never dropped.
 */
export function guestStays<T extends StayRecord>(bookings: T[]): T[] {
  const kept = bookings.filter(b => !isCancelled(b) && !isBlock(b));
  const groups = new Map<string, T[]>();
  for (const b of kept) {
    const key = `${b.property_id}|${b.checkin_date}|${b.checkout_date}`;
    const group = groups.get(key);
    if (group) group.push(b);
    else groups.set(key, [b]);
  }
  const drop = new Set<T>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const priced = group.filter(b => b.price);
    const keep = priced.length ? priced : [group.find(hasRealName) || group[0]];
    for (const b of group) if (!keep.includes(b)) drop.add(b);
  }
  return kept.filter(b => !drop.has(b));
}

/** Nights of a stay that fall inside the period. */
export function nightsInPeriod(b: StayRecord, start: string, end: string): number {
  const from = b.checkin_date > start ? b.checkin_date : start;
  const to = b.checkout_date < end ? b.checkout_date : end;
  return Math.max(0, nightsBetween(from, to));
}

/** Booked nights in the period: a night counts once per property, however many bookings cover it. */
export function bookedNights(stays: StayRecord[], start: string, end: string): number {
  const booked = new Set<string>();
  for (const b of stays) {
    const first = Date.parse(b.checkin_date > start ? b.checkin_date : start);
    for (let i = 0; i < nightsInPeriod(b, start, end); i++) booked.add(`${b.property_id}|${first + i * 86400000}`);
  }
  return booked.size;
}

/** Booked nights over available nights, in percent. Today and Results both use this. */
export function occupancyRate(stays: StayRecord[], propertyCount: number, start: string, end: string): number {
  const available = propertyCount * nightsBetween(start, end);
  return available > 0 ? Math.min(100, Math.round((bookedNights(stays, start, end) / available) * 100)) : 0;
}

/** The months a period covers, for a KPI caption: "December", "December 2026 – February 2027" or "2026". */
export function periodCaption(start: string, end: string, locale: string): string {
  const at = (d: string, offset = 0) => new Date(Date.parse(d) + offset);
  const format = (d: Date, options: Intl.DateTimeFormatOptions) => d.toLocaleDateString(locale, { ...options, timeZone: 'UTC' });
  const first = at(start);
  const last = at(end, -86400000);
  if (start.endsWith('-01-01') && nightsBetween(start, end) >= 365) return String(first.getUTCFullYear());
  if (start.slice(0, 7) === last.toISOString().slice(0, 7)) return format(first, { month: 'long' });
  return `${format(first, { month: 'short', year: 'numeric' })} – ${format(last, { month: 'short', year: 'numeric' })}`;
}

/** The full booking price, counted in the period of the check-in. A stay is never split over two months. */
export function revenueInPeriod(b: StayRecord, start: string, end: string): number {
  return b.checkin_date >= start && b.checkin_date < end ? Number(b.price) || 0 : 0;
}

/** Total of revenueInPeriod for a list already passed through guestStays. */
export const totalRevenue = (stays: StayRecord[], start: string, end: string) =>
  stays.reduce((sum, b) => sum + revenueInPeriod(b, start, end), 0);

/** Average price per night of the stays earned in the period. Stays without a known price are left out. */
export function averageRate(stays: StayRecord[], start: string, end: string): number {
  let revenue = 0;
  let nights = 0;
  for (const b of stays) {
    const price = revenueInPeriod(b, start, end);
    if (price <= 0) continue;
    revenue += price;
    nights += nightsBetween(b.checkin_date, b.checkout_date);
  }
  return nights > 0 ? Math.round(revenue / nights) : 0;
}
