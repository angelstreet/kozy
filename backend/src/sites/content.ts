// What a booking website says about its home. The page design is the same for every home: only this changes.

/** A text in both languages of the site. */
export interface Text { fr: string; en: string }

export interface SiteContent {
  name: string; title: Text; town: string; region: string;
  adults: number; children: number; bedrooms: number; beds: number; baths: number;
  airbnb: { rating: number; reviews: number } | null;
  photos: string[];
  highlights: { icon: string; title: Text; text: Text }[];
  intro: Text; more: Text[];
  topics: { label: Text; count: number }[];
  sleeping: { photo: string | null; room: Text; beds: Text }[];
  features: { icon: string; label: Text }[];
  amenities: { group: Text; items: Text[] }[];
  /** A picture of the area, never the exact address. */
  map: string | null;
  arrival: Text; rules: Text[]; safety: Text;
  host: { name: string; photo: string | null; reviews: number; rating: number; years: number };
  professional: boolean;
  /** Where guests write to the host, about their stay or their data. Shown on the page. Absent: not answered yet. */
  contact?: string;
  /** What keeps small children out of the pool: the law wants one of the four (Code de la construction, L134-10 and D134-52). Absent: not answered yet. */
  pool?: Pool;
  registration: string | null;
}

export const POOLS = ['none', 'barrier', 'cover', 'shelter', 'alarm'] as const;
export type Pool = typeof POOLS[number];

type Check = (v: unknown) => boolean;
const text = (max: number, min = 1): Check => (v) => typeof v === 'string' && v.trim().length >= min && v.length <= max;
const int = (min: number, max: number): Check => (v) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const num = (min: number, max: number): Check => (v) => typeof v === 'number' && v >= min && v <= max;
const bool: Check = (v) => typeof v === 'boolean';
const maybe = (check: Check): Check => (v) => v === null || check(v);
const list = (check: Check, max: number, min = 0): Check => (v) => Array.isArray(v) && v.length >= min && v.length <= max && v.every(check);
/** Exactly these fields: an unknown one is refused, so nothing private is published by mistake. */
const shape = (fields: Record<string, Check>): Check => (v) => !!v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).every((k) => Object.hasOwn(fields, k)) && Object.entries(fields).every(([k, ok]) => ok((v as any)[k]));

const both = (max: number) => shape({ fr: text(max), en: text(max) });
const icon: Check = (v) => typeof v === 'string' && /^[a-z]{2,12}$/.test(v);
export const isPhotoId: Check = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);

const FIELDS: Record<keyof SiteContent, Check> = {
  name: text(40), title: both(80), town: text(60), region: text(60),
  adults: int(1, 30), children: int(0, 20), bedrooms: int(0, 20), beds: int(1, 40), baths: int(0, 20),
  airbnb: maybe(shape({ rating: num(1, 5), reviews: int(1, 100_000) })),
  photos: list(isPhotoId, 60),
  highlights: list(shape({ icon, title: both(60), text: both(120) }), 3),
  intro: both(300), more: list(both(300), 20),
  topics: list(shape({ label: both(40), count: int(1, 100_000) }), 20),
  sleeping: list(shape({ photo: maybe(isPhotoId), room: both(40), beds: both(80) }), 20),
  features: list(shape({ icon, label: both(60) }), 12),
  amenities: list(shape({ group: both(40), items: list(both(80), 60, 1) }), 30),
  map: maybe(isPhotoId),
  arrival: both(120), rules: list(both(80), 20), safety: both(160),
  host: shape({ name: text(40), photo: maybe(isPhotoId), reviews: int(0, 100_000), rating: num(0, 5), years: int(0, 80) }),
  professional: bool,
  contact: (v) => v === undefined || (text(120)(v) && /^[^\s@<>,;"]+@([^\s@<>,;".]+\.)+[^\s@<>,;".]{2,}$/.test(v as string)),
  pool: (v) => v === undefined || POOLS.includes(v as Pool),
  registration: maybe(text(40)),
};

/** The names of the fields that are missing or wrong; empty when the content can be stored. */
export function badContent(v: unknown): string[] {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return ['content'];
  const given = v as Record<string, unknown>;
  return [...Object.entries(FIELDS).filter(([k, ok]) => !ok(given[k])).map(([k]) => k),
    ...Object.keys(given).filter((k) => !Object.hasOwn(FIELDS, k))];
}

/** Every picture the content points at. */
export const photosOf = (c: SiteContent): string[] =>
  [...c.photos, ...c.sleeping.map((s) => s.photo), c.host.photo, c.map].filter((p): p is string => p !== null);

const RESERVED = new Set(['www', 'api', 'app', 'kozy', 'mail', 'email', 'admin', 'demo', 'site', 'send', 'static', 'assets', 'status', 'help']);
export const isSlug = (v: unknown): v is string =>
  typeof v === 'string' && v.length >= 3 && v.length <= 40 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) && !RESERVED.has(v);
