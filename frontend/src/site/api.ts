import { API_BASE } from '../apiBase';

export type Lang = 'fr' | 'en';
export interface Text { fr: string; en: string }
/** Same shape as SiteContent in backend/src/sites/content.ts. */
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
  map: string | null;
  arrival: Text; rules: Text[]; safety: Text;
  host: { name: string; photo: string | null; reviews: number; rating: number; years: number };
  professional: boolean;
  registration: string | null;
}
export interface Site { slug: string; live: boolean; content: SiteContent; deposit: number; cleaning_fee: number; min_nights: number }
export interface Night { date: string; price: number; min: number; free: boolean }

const preview = new URLSearchParams(typeof location === 'undefined' ? '' : location.search).get('preview');
const query = preview ? `?preview=${encodeURIComponent(preview)}` : '';
const base = (slug: string) => `${API_BASE}/site/${slug}`;

export const photoUrl = (slug: string, id: string) => `${base(slug)}/photo/${id}${query}`;

export async function load<T>(slug: string, path = ''): Promise<T> {
  const res = await fetch(`${base(slug)}${path}${query}`);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}
