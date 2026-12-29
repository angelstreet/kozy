/**
 * Which bookings count as guest stays, and what they earn. Same rules as frontend/src/lib/stays.ts (Today and Results),
 * so the assistant gives the totals the owner sees there. assistant.test.ts checks that both files agree.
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

export const nightsBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/** Owner blocks: Smoobu's "Blocked channel", or a direct booking without a price. */
export const isBlock = (b: Pick<StayRecord, 'channel_name' | 'source' | 'price'>) => {
  const channel = (b.channel_name || b.source || '').toLowerCase();
  return channel.includes('blocked') || (channel.includes('direct') && !b.price);
};

export const isCancelled = (b: Pick<StayRecord, 'status'>) => /^cancell?ed$/i.test(b.status || '');
const hasRealName = (b: StayRecord) => Boolean(b.guest_name) && !/^(language:|message:|Check-(in|out)\s)/i.test(b.guest_name!.trim());

/** No cancelled bookings, no owner blocks, and no unpriced copy of a stay that a calendar feed repeats. */
export function guestStays<T extends StayRecord>(bookings: T[]): T[] {
  const kept = bookings.filter((b) => !isCancelled(b) && !isBlock(b));
  const groups = new Map<string, T[]>();
  for (const b of kept) {
    const key = `${b.property_id}|${b.checkin_date}|${b.checkout_date}`;
    groups.set(key, [...(groups.get(key) ?? []), b]);
  }
  const drop = new Set<T>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const priced = group.filter((b) => b.price);
    const keep = priced.length ? priced : [group.find(hasRealName) || group[0]];
    for (const b of group) if (!keep.includes(b)) drop.add(b);
  }
  return kept.filter((b) => !drop.has(b));
}

/** Nights of a stay inside the period (`end` excluded). */
export function nightsInPeriod(b: StayRecord, start: string, end: string): number {
  const from = b.checkin_date > start ? b.checkin_date : start;
  const to = b.checkout_date < end ? b.checkout_date : end;
  return Math.max(0, nightsBetween(from, to));
}

/** The full booking price, counted in the period of the check-in. */
export function revenueInPeriod(b: StayRecord, start: string, end: string): number {
  return b.checkin_date >= start && b.checkin_date < end ? Number(b.price) || 0 : 0;
}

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
