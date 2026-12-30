import type { DateRule, Rules, Settings } from '@/components/pricing/draft';
import type { Text } from '@/components/pricing/text';
import type { Season } from '@/components/pricingView';

// A change of settings in words: each setting that moved, from what to what. Used by the last changes and by the chat.

/** Settings as they were at some time: no range of the owner's own yet = null. */
export type Past = Omit<Settings, 'base' | 'min' | 'max'> & { base: number | null; min: number | null; max: number | null };
export interface Moved { name: string; from: string; to: string }
type Words = Pick<Text, 'tr' | 'euro' | 'signed' | 'nights' | 'period' | 'date'>;

export const ruleName = (rule: keyof Rules, tr: Text['tr']) => ({
  room: tr('Room around last year', 'Marge autour de l’an dernier'), month: tr('Full or quiet month', 'Mois rempli ou calme'), pace: tr('Selling fast or slowly', 'Ventes rapides ou lentes'),
  busy: tr('Busy weeks', 'Semaines chargées'), holiday: tr('Public holidays', 'Jours fériés'), weekend: tr('Weekend extra', 'Supplément week-end'),
  late: tr('Last minute', 'Dernière minute'), early: tr('Far ahead', 'Longtemps avant'), gap: tr('Short gaps', 'Petits creux'),
}[rule]);
export const railName = (rail: 'min' | 'base' | 'max', tr: Text['tr']) =>
  ({ min: tr('Lowest price', 'Prix le plus bas'), base: tr('Usual price', 'Prix habituel'), max: tr('Highest price', 'Prix le plus haut') }[rail]);
export const SIGN: Record<keyof Rules, string> = { room: '±', month: '±', pace: '±', busy: '+', holiday: '+', weekend: '+', late: '−', early: '+', gap: '−' };

const NONE = '–';

export function describe(before: Past, after: Past, { tr, euro, signed, nights, period, date }: Words): Moved[] {
  const out: Moved[] = [];
  const add = (name: string, from: string, to: string) => { if (from !== to) out.push({ name, from, to }); };
  const auto = tr('Automatic', 'Automatique'), off = tr('Off', 'Non'), on = tr('On', 'Oui');
  for (const k of ['min', 'max', 'base'] as const) {
    const show = (s: Past) => (!s.own_range || s[k] === null ? auto : euro(s[k]!));
    add(railName(k, tr), show(before), show(after));
  }
  for (const k of Object.keys(SIGN) as Array<keyof Rules>) {
    const show = (v: number | null) => (v === null ? tr('Learnt', 'Appris') : v === 0 ? off : `${v < 0 ? '−' : SIGN[k]} ${Math.abs(v)} %`);
    add(ruleName(k, tr), show(before.rules[k]), show(after.rules[k]));
  }
  const stay = (v: number | null) => (v === null ? 'Smoobu' : nights(v));
  add(tr('Minimum stay', 'Séjour minimum'), stay(before.min_stay), stay(after.min_stay));
  const weekend = (v: number | null) => (v === null ? tr('Like the week', 'Comme la semaine') : nights(v));
  add(tr('Weekend minimum stay', 'Séjour minimum week-end'), weekend(before.stays.weekend), weekend(after.stays.weekend));
  const gaps = (v: number) => (v ? tr(`From ${nights(v)}`, `Dès ${nights(v)}`) : off);
  add(tr('Sell short gaps', 'Vendre les petits creux'), gaps(before.stays.gaps), gaps(after.stays.gaps));
  add(tr('Shorter at the last minute', 'Plus court en dernière minute'), before.stays.late ? on : off, after.stays.late ? on : off);
  add(tr('Cleaning fee', 'Frais de ménage'), euro(before.cleaning_fee), euro(after.cleaning_fee));

  // Own dates and seasons: one line for each that came, went or changed.
  const value = (d?: DateRule) => (!d ? NONE : d.price !== null ? euro(d.price) : signed(d.percent!, '%'));
  const spans = <T extends { from: string; to: string }>(a: T[], b: T[]) => [...new Set([...a, ...b].map((x) => `${x.from} ${x.to}`))].map((k) => {
    const [from, to] = k.split(' '), find = (l: T[]) => l.filter((x) => x.from === from && x.to === to).at(-1);
    return { from, to, was: find(a), is: find(b) };
  });
  for (const s of spans(before.dates, after.dates)) add(period(s.from, s.to), value(s.was), value(s.is));
  const season = (s?: Season) => (!s ? NONE : [s.min_price !== null && `≥ ${euro(s.min_price)}`, s.max_price !== null && `≤ ${euro(s.max_price)}`, s.min_stay !== null && nights(s.min_stay)].filter(Boolean).join(', ') || NONE);
  const day = (d: string) => date(`2024-${d}`, { day: 'numeric', month: 'short' });
  for (const s of spans(before.seasons, after.seasons)) add(tr(`Season ${day(s.from)} – ${day(s.to)}`, `Saison ${day(s.from)} – ${day(s.to)}`), season(s.was), season(s.is));
  return out;
}
