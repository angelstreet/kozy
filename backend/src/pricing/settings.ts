import crypto from 'crypto';
import type { SavedSettings } from './shadow.js';
import { ENGINE, type Rails, type Season } from './engine.js';
import { parisClock } from '../cleaning/engine.js';
import { readDates, type DateRule } from './dates.js';
import { DEFAULT_RULES, isRule, type Rules } from './rules.js';
import { readGivenStays, type Stays } from './stays.js';

// One reading of what the owner (or the chat, for the owner) asks to change, for the preview and the save alike:
// what is shown before and what is stored after can never follow two different sets of checks.

/** What to change; a missing part stays as it is. `null` as minimum stay = none, as range = the starting one. */
export interface Changes { rails?: Rails | null; cleaningFee?: number; minStay?: number | null; seasons?: Season[]; rules?: Partial<Rules>; dates?: DateRule[]; stays?: Partial<Stays> }

const isPrice = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 10 && (v as number) <= 10_000;
const isFee = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1000;
export const isStay = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 60;
// 2024 is a leap year: 29 February is a day a season can start or end on.
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{2}-\d{2}$/.test(v)
  && !Number.isNaN(Date.parse(`2024-${v}`)) && new Date(`2024-${v}`).toISOString().slice(5, 10) === v;

/** The seasons as they are stored, or null when one is wrong. */
function readSeasons(v: unknown): Season[] | null {
  if (!Array.isArray(v) || v.length > 12) return null;
  const out: Season[] = [];
  for (const s of v) {
    const { from, to, min_price = null, max_price = null, min_stay = null } = (s && typeof s === 'object' ? s : {}) as Record<string, any>;
    if (!isDay(from) || !isDay(to) || (min_price !== null && !isPrice(min_price)) || (max_price !== null && !isPrice(max_price))
      || (min_stay !== null && !isStay(min_stay)) || (min_price !== null && max_price !== null && min_price > max_price)) return null;
    out.push({ from, to, min_price, max_price, min_stay });
  }
  return out;
}

/** The rules given, or null when one is unknown or out of its range. */
function readGivenRules(v: unknown): Partial<Rules> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const ok = Object.entries(v).every(([k, value]) => Object.hasOwn(DEFAULT_RULES, k) && isRule(k as keyof Rules, value));
  return ok ? { ...v } : null;
}

/** The changes asked for, or the names of the fields that are wrong. The range goes as a whole: base, min and max. */
export function readChanges(body: unknown): Changes | { fields: string[] } {
  const { base, min, max, cleaning_fee: fee, min_stay: minStay, seasons: givenSeasons, rules: givenRules, dates: givenDates, stays: givenStays } = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const changes: Changes = {};
  const fields: string[] = [];
  if (base === null && min === null && max === null) changes.rails = null;
  else if ([base, min, max].some((v) => v !== undefined)) {
    fields.push(...[!isPrice(base) && 'base', !isPrice(min) && 'min', !isPrice(max) && 'max'].filter(Boolean) as string[]);
    if (!fields.length && (min as number) > (base as number)) fields.push('min');
    if (!fields.length && (max as number) < (base as number)) fields.push('max');
    changes.rails = { base: base as number, min: min as number, max: max as number };
  }
  if (fee !== undefined) { if (isFee(fee)) changes.cleaningFee = fee; else fields.push('cleaning_fee'); }
  if (minStay !== undefined) { if (minStay === null || isStay(minStay)) changes.minStay = minStay; else fields.push('min_stay'); }
  if (givenSeasons !== undefined) { const s = readSeasons(givenSeasons); if (s) changes.seasons = s; else fields.push('seasons'); }
  if (givenRules !== undefined) { const r = readGivenRules(givenRules); if (r) changes.rules = r; else fields.push('rules'); }
  if (givenDates !== undefined) { const d = readDates(givenDates, parisClock(new Date()).date); if (d) changes.dates = d; else fields.push('dates'); }
  if (givenStays !== undefined) { const s = readGivenStays(givenStays); if (s) changes.stays = s; else fields.push('stays'); }
  return fields.length ? { fields } : changes;
}

export const withChanges = (s: SavedSettings, c: Changes): SavedSettings => ({
  rails: c.rails === undefined ? s.rails : c.rails, cleaningFee: c.cleaningFee ?? s.cleaningFee, minStay: c.minStay === undefined ? s.minStay : c.minStay,
  seasons: c.seasons ?? s.seasons, rules: { ...s.rules, ...c.rules },
  dates: c.dates ?? s.dates, stays: { ...s.stays, ...c.stays },
});

/** Stands for the exact settings, and the way Kozy calculates: tells whether prices moved since someone looked. */
export const versionOf = (s: SavedSettings) => crypto.createHash('sha256').update(JSON.stringify([ENGINE, s])).digest('hex').slice(0, 16);
