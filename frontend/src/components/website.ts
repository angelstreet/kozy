import type { SiteContent, Text } from '@/site/api';

export interface WebsiteDraft { slug: string; discount: number; cleaning_fee: number; deposit: number; min_nights: number; content: SiteContent }
export interface Website extends WebsiteDraft { enabled: boolean; preview_token: string; own_address: string | null }

const same = (s: string): Text => ({ fr: s, en: s });
export const slugFrom = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '');

/** A first version for a home that has no website: the owner fills in the rest. */
export const newWebsite = (name: string): WebsiteDraft => ({
  slug: slugFrom(name), discount: 10, cleaning_fee: 0, deposit: 0, min_nights: 2,
  content: {
    name: name.slice(0, 40), title: same(name.slice(0, 80)), town: '', region: '', adults: 2, children: 0, bedrooms: 1, beds: 1, baths: 1, airbnb: null, photos: [],
    highlights: [], intro: { fr: '', en: '' }, more: [], topics: [], sleeping: [], features: [], amenities: [], map: null,
    arrival: { fr: 'Dès 16 h, départ avant 11 h', en: 'From 4 pm, out by 11 am' },
    rules: [{ fr: 'Fêtes interdites', en: 'No parties' }, { fr: 'Non-fumeur', en: 'No smoking' }], safety: { fr: 'Détecteur de fumée', en: 'Smoke alarm' },
    host: { name: '', photo: null, reviews: 0, rating: 0, years: 0 }, professional: false, registration: null,
  },
});

/** A list in both languages, typed as two texts with one line per item. Lines are matched by position. */
export const linesOf = (list: Text[], lang: 'fr' | 'en') => list.map((t) => t[lang]).join('\n');
export function fromLines(fr: string, en: string): Text[] | null {
  const split = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean);
  const a = split(fr), b = split(en);
  return a.length === b.length ? a.map((line, i) => ({ fr: line, en: b[i] })) : null;
}
export const move = <T,>(list: T[], from: number, by: -1 | 1): T[] => {
  const to = from + by;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
};
