import { isWeekend, seasonOf, type CalendarNight, type Season } from './engine.js';

// The minimum stay of each night: the home's, another one at weekends, a season's, and shorter where the owner allows it.

export interface Stays {
  /** Friday and Saturday nights; null = like the other nights. */
  weekend: number | null;
  /** The shortest gap between two bookings sold as it is; 0 = gaps shorter than the minimum stay are not sold. */
  gaps: number;
  /** One night less over the next seven days, except in the gaps `gaps` does not open. */
  late: boolean;
}
export const DEFAULT_STAYS: Readonly<Stays> = { weekend: null, gaps: 0, late: false };
const LATE_NIGHTS = 7;

const whole = (v: unknown, low: number, high: number) => Number.isInteger(v) && (v as number) >= low && (v as number) <= high;
const OK: Record<keyof Stays, (v: unknown) => boolean> = {
  weekend: (v) => v === null || whole(v, 1, 60), gaps: (v) => whole(v, 0, 14), late: (v) => typeof v === 'boolean',
};
const KEYS = Object.keys(DEFAULT_STAYS) as Array<keyof Stays>;

/** The values given, or null when one is unknown or wrong. */
export function readGivenStays(v: unknown): Partial<Stays> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  return Object.entries(v).every(([k, value]) => Object.hasOwn(OK, k) && OK[k as keyof Stays](value)) ? { ...v } : null;
}

/** As stored. Anything unreadable falls back to its default. */
export function readStays(stored: unknown): Stays {
  let given: Record<string, unknown> = {};
  try { given = JSON.parse(String(stored ?? '{}')) ?? {}; } catch { console.error('Minimum stays not readable: the usual ones apply'); }
  return Object.fromEntries(KEYS.map((k) => [k, OK[k](given[k]) ? given[k] : DEFAULT_STAYS[k]])) as unknown as Stays;
}

/**
 * The minimum stay Kozy sets for each night; null = none, Smoobu keeps its own. A season with its own minimum stay is never
 * shortened: that is what it is for. A gap is sold whole: its nights ask for its full length.
 */
export function minStays(calendar: CalendarNight[], today: string, s: { minStay: number | null; seasons: Season[]; stays: Stays }): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const late = new Date(Date.parse(today) + LATE_NIGHTS * 86_400_000).toISOString().slice(0, 10);
  const gap = new Map<string, number>();
  let run: string[] = [];
  // Nobody can arrive before today: the nights left until the next booking are a gap too.
  let closed = calendar[0]?.date <= today;
  for (const n of calendar) {
    if (n.available) { run.push(n.date); continue; }
    if (closed) for (const date of run) gap.set(date, run.length);
    run = [];
    closed = true;
  }
  for (const { date } of calendar) {
    const season = seasonOf(date, s.seasons)?.min_stay;
    let stay = season ?? (isWeekend(date) ? s.stays.weekend ?? s.minStay : s.minStay);
    if (stay !== null && !season) {
      const length = gap.get(date);
      // Too short for the usual minimum stay: only `gaps` opens it, never the night less of the last minute.
      if (length !== undefined && length < stay) { if (s.stays.gaps && length >= s.stays.gaps) stay = length; }
      else if (s.stays.late && date < late) stay = Math.max(1, stay - 1);
    }
    out.set(date, stay);
  }
  return out;
}
