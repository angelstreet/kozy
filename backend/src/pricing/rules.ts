// The owner's pricing rules for one home: how far each step of the engine may go, in whole %.
// Stored as JSON holding only what the owner changed: nothing stored = DEFAULT_RULES = the prices Kozy gave before rules existed.

export interface Rules {
  /** How far a price may move from last year's, up or down. Only ever smaller than 20. */
  room: number;
  /** Most a full month adds, or a quiet month takes off. */
  month: number;
  /** Most that selling faster or slower than last year moves the price. */
  pace: number;
  busy: number;
  holiday: number;
  /** On top of what weekends already made last year. */
  weekend: number;
  /** The cut in the last two days (less up to two weeks before); null = as learnt from this home's own bookings. */
  late: number | null;
  /** What a night over 90 days ahead costs more; null = as learnt. */
  early: number | null;
  /** The cut on one or two free nights between two stays. */
  gap: number;
}

export const DEFAULT_RULES: Readonly<Rules> = { room: 20, month: 10, pace: 8, busy: 8, holiday: 10, weekend: 0, late: null, early: null, gap: 10 };

/** Lowest and highest value of each rule. */
export const RULE_RANGE: Readonly<Record<keyof Rules, readonly [number, number]>> = {
  room: [0, 20], month: [0, 10], pace: [0, 8], busy: [0, 15], holiday: [0, 20], weekend: [-10, 20], late: [0, 20], early: [0, 10], gap: [0, 20],
};
const KEYS = Object.keys(DEFAULT_RULES) as Array<keyof Rules>;

/** The value a rule may take: a whole number in its range, or null where the home's own habit is the default. */
export const isRule = (key: keyof Rules, v: unknown): boolean => (v === null ? DEFAULT_RULES[key] === null
  : Number.isInteger(v) && (v as number) >= RULE_RANGE[key][0] && (v as number) <= RULE_RANGE[key][1]);

/** The rules as stored. Anything unreadable falls back to its default: never a price out of a damaged row. */
export function readRules(stored: unknown): Rules {
  let given: Record<string, unknown> = {};
  try { given = JSON.parse(String(stored ?? '{}')) ?? {}; } catch { console.error('Pricing rules not readable: the usual ones apply'); }
  return Object.fromEntries(KEYS.map((k) => [k, given[k] !== undefined && isRule(k, given[k]) ? given[k] : DEFAULT_RULES[k]])) as unknown as Rules;
}
