import { learn, priceNights, railsFromLastYear, type PricedNight, type Rails } from './engine.js';
import { versionOf, withChanges, type Changes } from './settings.js';
import { minStays } from './stays.js';
import { buildShadow, loadShadow, savedSettings, storedInputs, type SavedSettings, type Shadow } from './shadow.js';

// The prices under other settings, next to those under the saved ones. From what is kept of the day: no call to Smoobu.

/**
 * One night under one set of settings: base plus the steps is the price. The base is last year's price where there is one.
 * `min_stay` null = Kozy sets none, Smoobu keeps its own.
 */
export interface Priced { price: number; min_stay: number | null; base: number; from_last_year: boolean; from_year_end: boolean; steps: PricedNight['steps'] }
export interface PreviewNight {
  date: string; free: boolean;
  /** Taken by a guest, or closed by the owner (a block, a long let). */
  sold: boolean;
  /** Smoobu's minimum stay as read today. */
  shown_min_stay: number | null;
  /** What was paid that very night last year. */
  last_year: number | null;
  /** With the settings saved; `next`, with the changes, only where it differs. Both from the bookings known this minute. */
  now: Priced; next?: Priced;
}
export interface Preview {
  snapshot_date: string; version: string;
  settings: PublicSettings;
  /** The range in use with the changes: Kozy's own when the owner's is taken away. */
  range: Rails;
  /** What this home's own bookings say of the last minute and of far ahead, in %: used where the rule is null. */
  learnt: { late: number; early: number };
  /** False when Smoobu did not give the booking dates today: these prices leave out how fast nights sell. */
  complete: boolean;
  nights: PreviewNight[];
}

/** The settings as the page and the save route write them. The range is the one in use, also when the owner saved none. */
export const publicSettings = (s: SavedSettings, rails: Rails | null) => ({
  base: rails?.base ?? null, min: rails?.min ?? null, max: rails?.max ?? null, own_range: s.rails !== null, cleaning_fee: s.cleaningFee, min_stay: s.minStay, seasons: s.seasons, rules: s.rules, dates: s.dates, stays: s.stays,
});

export type PublicSettings = ReturnType<typeof publicSettings>;

type Inputs = Awaited<ReturnType<typeof storedInputs>>;
/** Every night under `settings`, from the day's inputs. */
export function priceWith(inputs: Inputs, settings: SavedSettings, shadow: Pick<Shadow, 'rails' | 'rails_source'>) {
  const { today, calendar, stays, shown } = inputs;
  const model = learn({ today, cleaningFee: settings.cleaningFee, ...stays });
  // Without a range of the owner's own it follows last year's prices, so the cleaning fee too: as when the day's prices are made.
  // The day's range is no help when it is the owner's: these settings may be the ones without it.
  const rails = settings.rails ?? railsFromLastYear(calendar, model) ?? (shadow.rails_source === 'saved' ? inputs.starting : null) ?? shadow.rails;
  const nights = priceNights({ today, calendar, model, rails, seasons: settings.seasons, rules: settings.rules, dates: settings.dates, shown });
  const stay = minStays(calendar, today, settings);
  return { model, rails, nights: nights.map((n) => ({ ...n, min_stay: stay.get(n.date)! })) };
}

export async function previewPrices(userId: string, home: { id: number; smoobu_apartment_id: number }, today: string, changes: Changes): Promise<Preview> {
  const id = Number(home.id);
  const shadow = await loadShadow(id, today) ?? await buildShadow(userId, home, today);
  const [saved, inputs] = [await savedSettings(id), await storedInputs(id, shadow)];
  const now = priceWith(inputs, saved, shadow);
  const wanted = withChanges(saved, changes);
  const next = versionOf(wanted) === versionOf(saved) ? now : priceWith(inputs, wanted, shadow);
  const priced = (n: (typeof now.nights)[number]): Priced => ({
    price: n.price, min_stay: n.min_stay, base: n.base, from_last_year: n.from_last_year, from_year_end: n.from_year_end, steps: n.steps });
  const percent = (share: number) => Math.round(share * 100);
  return {
    snapshot_date: today, version: versionOf(saved), settings: publicSettings(saved, now.rails), range: next.rails,
    learnt: { late: percent(now.model.distance.late), early: percent(now.model.distance.early) },
    complete: shadow.booking_days,
    nights: now.nights.map((a, i) => {
      const b = next.nights[i];
      return {
        date: a.date, free: shadow.nights[i].available, sold: !shadow.nights[i].available && !inputs.stays.closed.has(a.date), shown_min_stay: shadow.nights[i].now_min_stay,
        last_year: b.last_year, now: priced(a),
        ...(a.price !== b.price || a.min_stay !== b.min_stay ? { next: priced(b) } : {}),
      };
    }),
  };
}
