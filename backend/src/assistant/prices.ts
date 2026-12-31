import { parisClock } from '../cleaning/engine.js';
import { MAX_DATES, MAX_PERCENT, type DateRule } from '../pricing/dates.js';
import { limitsOf, type Rails } from '../pricing/engine.js';
import { previewPrices, type Preview, type PreviewNight, type PublicSettings } from '../pricing/preview.js';
import { RULE_RANGE, type Rules } from '../pricing/rules.js';
import { pushMode } from '../pricing/sender.js';
import { readChanges, versionOf, withChanges } from '../pricing/settings.js';
import { savedSettings, ShadowError } from '../pricing/shadow.js';
import type { Stays } from '../pricing/stays.js';
import { DATE, isDate, PROPERTY, tool, ToolError } from './define.js';

// Kozy's own prices in the chat: why a night costs what it costs, and changes of rules or dates. A change is only prepared,
// with the checks and the calculation of the Prices page. The owner reads the nights there, and saves or not.

/** What to save, as the settings route reads it. */
export interface PricePatch extends Partial<Rails> { cleaning_fee?: number; min_stay?: number | null; rules?: Partial<Rules>; dates?: DateRule[]; stays?: Partial<Stays> }
/** A value the owner asked for that the limits do not allow, and the nearest one that they do. */
export interface Stopped { field: string; asked: number; limit: number }
export interface PriceProposal {
  patch: PricePatch;
  /** The settings it starts from, and what stands for them: once they moved, the proposal is out of date. */
  before: PublicSettings; version: string;
  stopped: Stopped[];
  /** Free nights whose price moves, by how much on average, and those where only the minimum stay does. */
  prices: number; average: number; stays: number;
}

const MAX_NIGHTS = 14;
const PRICE = [10, 10_000] as const, STAY = [1, 60] as const;
const RULES = Object.keys(RULE_RANGE) as Array<keyof Rules>;
const AUTOMATIC = ['late', 'early', 'min_stay', 'weekend_min_stay'] as const;
const NUMBERS = ['base', 'min', 'max', ...RULES, 'cleaning_fee', 'min_stay', 'weekend_min_stay', 'short_gaps_from'];

const percent = (what: string, key: keyof Rules) => ({ type: 'integer', description: `${what}, in %, ${RULE_RANGE[key][0]} to ${RULE_RANGE[key][1]}` });
const LATER = 'Nothing is saved or sent: the owner sees every new price first, then saves or not. When the owner asks for more than a limit allows, pass what they asked: the nearest allowed value is prepared, and `stopped` says so.';

export const PRICE_TOOLS = [
  tool('get_price_details', `Kozy’s own prices: the settings of a property, and for ${MAX_NIGHTS} nights at most (\`to\` excluded) how each price is made: a starting price plus steps in euros. Use it to say why a night has its price, and before proposing a change relative to a current setting.`, {
    property_id: PROPERTY, from: DATE, to: DATE,
  }, ['property_id']),
  tool('propose_price_rules', `Prepares a change of the pricing rules of a property. Give only what changes, all of it in one call. ${LATER}`, {
    property_id: PROPERTY,
    base: { type: 'integer', description: 'Usual price, €' }, min: { type: 'integer', description: 'Lowest price, €' }, max: { type: 'integer', description: 'Highest price, €' },
    room: percent('How far a price may move from last year’s', 'room'), month: percent('Most a full month adds or a quiet one takes off', 'month'),
    pace: percent('Most that selling fast or slowly moves the price', 'pace'), busy: percent('Added in busy weeks', 'busy'), holiday: percent('Added on public holidays', 'holiday'),
    weekend: percent('Added on Friday and Saturday nights', 'weekend'), late: percent('Cut at the last minute (a positive number)', 'late'),
    early: percent('Added over 90 days ahead', 'early'), gap: percent('Cut on one or two free nights between two stays (a positive number)', 'gap'),
    cleaning_fee: { type: 'integer', description: 'Cleaning fee included in each stay’s total, €' },
    min_stay: { type: 'integer', description: 'Minimum stay, nights' }, weekend_min_stay: { type: 'integer', description: 'Minimum stay on Friday and Saturday nights' },
    short_gaps_from: { type: 'integer', description: 'Sell gaps between two bookings that are shorter than the minimum stay, from this many nights; 0 = no' },
    shorter_last_minute: { type: 'boolean', description: 'One night less as minimum stay over the next seven days' },
    automatic: { type: 'array', items: { type: 'string', enum: [...AUTOMATIC] }, description: 'Settings to put back to automatic: late and early as learnt, min_stay as in Smoobu, weekend_min_stay like the week' },
  }, ['property_id']),
  tool('propose_price_dates', `Prepares the owner’s own price, or a percentage on Kozy’s price, for some dates; or takes them away. All periods in one call. A percentage goes from -${MAX_PERCENT} to ${MAX_PERCENT}; doubling is 100. ${LATER}`, {
    property_id: PROPERTY,
    periods: {
      type: 'array', description: 'Each with exactly one of price, percent and remove', items: {
        type: 'object', properties: {
          from: { ...DATE, description: 'First night, YYYY-MM-DD' }, to: { ...DATE, description: 'Last night, included, YYYY-MM-DD' },
          price: { type: 'integer', description: '€ per night' }, percent: { type: 'integer' }, remove: { type: 'boolean', description: 'true = back to Kozy’s price' },
        }, required: ['from', 'to'],
      },
    },
  }, ['property_id', 'periods']),
];

const today = () => parisClock(new Date()).date;
const dayAfter = (date: string, by: number) => new Date(Date.parse(date) + by * 86_400_000).toISOString().slice(0, 10);

const PROBLEMS: Record<string, string> = {
  no_smoobu_key: 'No Smoobu key is saved in Kozy, so there are no prices.', smoobu_refused: 'Smoobu refused the key, so the prices could not be worked out.',
  smoobu_unreachable: 'Smoobu does not answer, so the prices could not be worked out.', no_prices: 'Smoobu has no prices for this property.',
};

interface Home { id: number; name: string; smoobu_apartment_id: number }
async function preview(userId: string, home: Home, patch: PricePatch): Promise<Preview> {
  if (!home.smoobu_apartment_id) throw new ToolError('This property is not linked to Smoobu, so it has no Kozy prices.');
  const changes = readChanges(patch);
  if ('fields' in changes) throw new ToolError(`Not valid: ${changes.fields.join(', ')}.`);
  try {
    return await previewPrices(userId, home, today(), changes);
  } catch (e) {
    if (e instanceof ShadowError) throw new ToolError(PROBLEMS[e.code] ?? 'The prices could not be worked out.');
    throw e;
  }
}

const settingsText = (p: Preview) => {
  const { rules, stays, own_range, ...s } = p.settings;
  return {
    ...s, ...rules, late: rules.late ?? p.learnt.late, early: rules.early ?? p.learnt.early,
    automatic: [rules.late === null && 'late', rules.early === null && 'early', s.min_stay === null && 'min_stay', stays.weekend === null && 'weekend_min_stay', !own_range && 'base, min, max'].filter(Boolean),
    weekend_min_stay: stays.weekend, short_gaps_from: stays.gaps, shorter_last_minute: stays.late,
  };
};
const state = (n: PreviewNight) => (n.free ? 'free' : n.sold ? 'sold' : 'closed');

export async function priceDetails(userId: string, home: Home, input: Record<string, unknown>) {
  const p = await preview(userId, home, {});
  const from = input.from ?? p.snapshot_date;
  if (!isDate(from)) throw new ToolError('from must be a real date, YYYY-MM-DD.');
  const to = input.to ?? dayAfter(from, 1);
  if (!isDate(to) || to <= from) throw new ToolError('to must be a real date after from, YYYY-MM-DD.');
  const all = p.nights.filter((n) => n.date >= from && n.date < to);
  if (input.from !== undefined && !all.length) throw new ToolError(`Prices go from ${p.nights[0]?.date} to ${p.nights.at(-1)?.date}.`);
  return {
    result: {
      property: home.name, currency: 'EUR', sending_to_smoobu: await pushMode(home.id), settings: settingsText(p),
      nights: all.slice(0, MAX_NIGHTS).map((n) => ({
        date: n.date, state: state(n), price: n.now.price, starts_from: n.now.base, start_is: n.now.from_year_end ? 'what the Christmas weeks sold for over the last three years' : n.now.from_last_year ? 'last year’s price that night' : 'the usual price of this home',
        steps: Object.fromEntries(n.now.steps), paid_last_year: n.last_year, min_stay: n.now.min_stay ?? n.shown_min_stay,
      })),
      ...(all.length > MAX_NIGHTS ? { note: `Only the first ${MAX_NIGHTS} nights are shown.` } : {}),
    },
    // One night: the app offers to open it on the calendar.
    ...(input.from !== undefined && all.length === 1 ? { night: { id: home.id, date: from } } : {}),
  };
}

const number = (v: unknown, name: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new ToolError(`${name} must be a number.`);
  return Math.round(v);
};
const only = (input: Record<string, unknown>, known: string[]) => {
  const wrong = Object.keys(input).filter((k) => !known.includes(k));
  if (wrong.length) throw new ToolError(`Not editable here: ${wrong.join(', ')}.`);
};

/** The value asked for, brought inside its limits; `stopped` then keeps what was asked. */
const allowed = (stopped: Stopped[], field: string, asked: number, [low, high]: readonly [number, number]) => {
  const limit = Math.min(high, Math.max(low, asked));
  if (limit !== asked) stopped.push({ field, asked, limit });
  return limit;
};

async function proposal(userId: string, home: Home, given: PricePatch, stopped: Stopped[], dates: string[] = []) {
  const p = await preview(userId, home, given);
  const stored = await savedSettings(home.id), changes = readChanges(given);
  // Dates gone by are dropped at the next save: on their own they are no change.
  const saved = { ...stored, dates: stored.dates.filter((d) => d.to >= p.snapshot_date) };
  // The dates as they will be kept, so that the page can tell once they are.
  const patch: PricePatch = 'dates' in changes ? { ...given, dates: changes.dates } : given;
  const said = stopped.map((s) => (s.field === 'season' ? `${s.asked} is not allowed in a season with limits of its own: its nights stay at ${s.limit}`
    : `${s.field}: ${s.asked} is not allowed, the nearest allowed value is ${s.limit}`));
  if ('fields' in changes || versionOf(withChanges(saved, changes)) === versionOf(saved)) throw new ToolError(['Nothing to change: it is already so.', ...said].join(' '));
  const moved = p.nights.filter((n) => !n.sold && n.next), prices = moved.filter((n) => n.next!.price !== n.now.price);
  const average = prices.length ? Math.round(prices.reduce((t, n) => t + n.next!.price - n.now.price, 0) / prices.length) : 0;
  const live = await pushMode(home.id) === 'live';
  const shown = dates.length ? p.nights.filter((n) => dates.some((d) => { const [a, b] = d.split(' '); return n.date >= a && n.date <= b; })) : moved;
  return {
    result: {
      status: 'Prepared, not saved. The owner opens “See the new prices”, reads them and saves or not.',
      ...(said.length ? { stopped: said } : {}),
      free_nights_with_a_new_price: prices.length, average_change_eur: average, nights_where_only_the_minimum_stay_changes: moved.length - prices.length,
      examples: shown.slice(0, MAX_NIGHTS).map((n) => ({ date: n.date, state: state(n), now: n.now.price, new: (n.next ?? n.now).price })),
      guests: live ? 'This home is live: guests see the new prices only once the owner has approved the list.' : 'This home is not live: guests never see these prices.',
    },
    proposal: {
      kind: 'prices' as const, id: home.id, title: home.name, live, changes: [],
      prices: { patch, before: { ...p.settings, dates: saved.dates }, version: p.version, stopped, prices: prices.length, average, stays: moved.length - prices.length },
    },
  };
}

export async function proposePriceRules(userId: string, home: Home, input: Record<string, unknown>) {
  const { property_id: _, automatic = [], shorter_last_minute: shorter, ...given } = input;
  only(given, NUMBERS);
  if (!Array.isArray(automatic) || !automatic.every((a) => AUTOMATIC.includes(a))) throw new ToolError(`automatic takes: ${AUTOMATIC.join(', ')}.`);
  if (shorter !== undefined && typeof shorter !== 'boolean') throw new ToolError('shorter_last_minute must be true or false.');
  const both = automatic.filter((a) => given[a] !== undefined);
  if (both.length) throw new ToolError(`Either a value or automatic, not both: ${both.join(', ')}.`);
  const stopped: Stopped[] = [];
  const asked = (key: string, range: readonly [number, number]) => (given[key] === undefined ? undefined : allowed(stopped, key, number(given[key], key), range));

  const patch: PricePatch = {};
  const [base, min, max] = [asked('base', PRICE), asked('min', PRICE), asked('max', PRICE)];
  if (base !== undefined || min !== undefined || max !== undefined) {
    const { range } = await preview(userId, home, {});
    const low = min ?? range.min, high = max ?? range.max;
    if (low > high) throw new ToolError(`The lowest price (${low} €) cannot be above the highest (${high} €). Ask the owner.`);
    // The usual price stays between the two: it follows them, and is stopped by them when it is what the owner asked for.
    Object.assign(patch, { min: low, max: high, base: base === undefined ? Math.min(high, Math.max(low, range.base)) : allowed(stopped, 'base', base, [low, high]) });
  }
  const rules: Partial<Rules> = {};
  for (const k of RULES) { const v = asked(k, RULE_RANGE[k]); if (v !== undefined) rules[k] = v; }
  if (automatic.includes('late')) rules.late = null;
  if (automatic.includes('early')) rules.early = null;
  if (Object.keys(rules).length) patch.rules = rules;

  const fee = asked('cleaning_fee', [0, 1000]), stay = asked('min_stay', STAY);
  if (fee !== undefined) patch.cleaning_fee = fee;
  if (stay !== undefined) patch.min_stay = stay; else if (automatic.includes('min_stay')) patch.min_stay = null;
  const stays: Partial<Stays> = {};
  const weekend = asked('weekend_min_stay', STAY), gaps = asked('short_gaps_from', [0, 14]);
  if (weekend !== undefined) stays.weekend = weekend; else if (automatic.includes('weekend_min_stay')) stays.weekend = null;
  if (gaps !== undefined) stays.gaps = gaps;
  if (shorter !== undefined) stays.late = shorter;
  if (Object.keys(stays).length) patch.stays = stays;
  if (!Object.keys(patch).length) throw new ToolError('Give at least one setting to change.');
  return proposal(userId, home, patch, stopped);
}

/** The owner's dates without the nights from `from` to `to`: a period around them is cut in two. */
export const withoutDates = (dates: DateRule[], from: string, to: string): DateRule[] => dates.flatMap((d) => (d.to < from || d.from > to ? [d] : [
  ...(d.from < from ? [{ ...d, to: dayAfter(from, -1) }] : []), ...(d.to > to ? [{ ...d, from: dayAfter(to, 1) }] : []),
]));

export async function proposePriceDates(userId: string, home: Home, input: Record<string, unknown>) {
  const { property_id: _, periods, ...rest } = input;
  only(rest, []);
  if (!Array.isArray(periods) || !periods.length || periods.length > MAX_DATES) throw new ToolError(`periods must be a list of 1 to ${MAX_DATES} periods.`);
  const now = await preview(userId, home, {});
  const first = now.snapshot_date, last = now.nights.at(-1)?.date ?? first;
  const stopped: Stopped[] = [];
  let dates = now.settings.dates.filter((d) => d.to >= first);
  const asked: string[] = [];
  for (const p of periods as unknown[]) {
    if (!p || typeof p !== 'object') throw new ToolError('Each period must be an object.');
    const { from: start, to, price, percent: share, remove, ...more } = p as Record<string, unknown>;
    only(more, []);
    if (!isDate(start) || !isDate(to) || to < start) throw new ToolError('from and to must be real dates, YYYY-MM-DD, with to on or after from.');
    if ([price !== undefined, share !== undefined, remove === true].filter(Boolean).length !== 1) throw new ToolError('Each period takes exactly one of price, percent and remove.');
    if (to < first) throw new ToolError(`${start} to ${to} is in the past.`);
    if (to > last) throw new ToolError(`Prices go up to ${last}.`);
    const from = start < first ? first : start;
    asked.push(`${from} ${to}`);
    dates = withoutDates(dates, from, to);
    if (remove === true) continue;
    if (price !== undefined) {
      // Seasons have limits of their own. Where they differ inside the period, the widest count: each night is then held to its own.
      const limits = now.nights.filter((n) => n.date >= from && n.date <= to).map((n) => limitsOf(n.date, now.range, now.settings.seasons));
      const range = [Math.min(...limits.map((l) => l.min)), Math.max(...limits.map((l) => l.max))] as const;
      const value = allowed(stopped, 'price', number(price, 'price'), range);
      for (const limit of new Set(limits.map((l) => Math.min(l.max, Math.max(l.min, value))))) if (limit !== value) stopped.push({ field: 'season', asked: value, limit });
      dates = [...dates, { from, to, price: value, percent: null }];
    } else {
      const value = allowed(stopped, 'percent', number(share, 'percent'), [-MAX_PERCENT, MAX_PERCENT]);
      if (value === 0) throw new ToolError('0 % is Kozy’s price: use remove.');
      dates = [...dates, { from, to, price: null, percent: value }];
    }
  }
  if (dates.length > MAX_DATES) throw new ToolError(`At most ${MAX_DATES} periods with an own price can be kept. The owner can take some away on the Prices page.`);
  return proposal(userId, home, { dates }, stopped, asked);
}
