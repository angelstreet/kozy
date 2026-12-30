import { learn, priceNights, seasonOf, type PricedNight } from './engine.js';
import { versionOf, withChanges, type Changes } from './settings.js';
import { buildShadow, loadShadow, savedSettings, storedInputs, type SavedSettings, type Shadow } from './shadow.js';

// The prices under other settings, next to those under the saved ones. From what is kept of the day: no call to Smoobu.

/** One night under one set of settings. `min_stay` null = Kozy sets none, Smoobu keeps its own. */
export interface Priced { price: number; min_stay: number | null; steps: PricedNight['steps'] }
export interface PreviewNight {
  date: string; free: boolean;
  /** Smoobu's minimum stay as read today. */
  shown_min_stay: number | null;
  /** Last year's price the steps start from, whether it is last year's at all, and what was paid that very night. */
  base: number; from_last_year: boolean; last_year: number | null;
  /** With the settings saved; `next`, with the changes, only where it differs. */
  now: Priced; next?: Priced;
}
export interface Preview {
  snapshot_date: string; version: string;
  settings: ReturnType<typeof publicSettings>;
  /** What this home's own bookings say of the last minute and of far ahead, in %: used where the rule is null. */
  learnt: { late: number; early: number };
  nights: PreviewNight[];
}

/** The settings as the page and the save route write them. The range is the one in use, also when the owner saved none. */
export const publicSettings = (s: SavedSettings, shadow: Pick<Shadow, 'rails'>) => ({
  ...(s.rails ?? shadow.rails), own_range: s.rails !== null, cleaning_fee: s.cleaningFee, min_stay: s.minStay, seasons: s.seasons, rules: s.rules,
});

type Inputs = Awaited<ReturnType<typeof storedInputs>>;
/** Every night under `settings`, from the day's inputs. */
export function priceWith(inputs: Inputs, settings: SavedSettings, shadow: Pick<Shadow, 'rails'>) {
  const { today, calendar, stays } = inputs;
  const model = learn({ today, cleaningFee: settings.cleaningFee, ...stays });
  const nights = priceNights({ today, calendar, model, rails: settings.rails ?? shadow.rails, seasons: settings.seasons, rules: settings.rules });
  return { model, nights: nights.map((n) => ({ ...n, min_stay: seasonOf(n.date, settings.seasons)?.min_stay ?? settings.minStay })) };
}

export async function previewPrices(userId: string, home: { id: number; smoobu_apartment_id: number }, today: string, changes: Changes): Promise<Preview> {
  const id = Number(home.id);
  const shadow = await loadShadow(id, today) ?? await buildShadow(userId, home, today);
  const [saved, inputs] = [await savedSettings(id), await storedInputs(id, shadow)];
  const now = priceWith(inputs, saved, shadow);
  const wanted = withChanges(saved, changes);
  const next = versionOf(wanted) === versionOf(saved) ? now : priceWith(inputs, wanted, shadow);
  const priced = (n: (typeof now.nights)[number]): Priced => ({ price: n.price, min_stay: n.min_stay, steps: n.steps });
  const percent = (share: number) => Math.round(share * 100);
  return {
    snapshot_date: today, version: versionOf(saved), settings: publicSettings(saved, shadow),
    learnt: { late: percent(now.model.distance.late), early: percent(now.model.distance.early) },
    nights: now.nights.map((a, i) => {
      const b = next.nights[i];
      return {
        date: a.date, free: shadow.nights[i].available, shown_min_stay: shadow.nights[i].now_min_stay,
        base: b.base, from_last_year: b.from_last_year, last_year: b.last_year, now: priced(a),
        ...(a.price !== b.price || a.min_stay !== b.min_stay ? { next: priced(b) } : {}),
      };
    }),
  };
}
