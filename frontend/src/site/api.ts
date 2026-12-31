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
  contact?: string;
  pool?: 'none' | 'barrier' | 'cover' | 'shelter' | 'alarm';
  registration: string | null;
}
export interface Site { slug: string; live: boolean; content: SiteContent; deposit: number; cleaning_fee: number; min_nights: number }
export interface Night { date: string; price: number; min: number; free: boolean }

/** The page of one request, opened from an email. `token` is its key; the owner's differs from the guest's. */
export interface StayRequest {
  role: 'owner' | 'guest'; status: 'pending' | 'approved' | 'declined' | 'expired' | 'lapsed' | 'booking' | 'confirmed' | 'gone' | 'failed'; test: boolean;
  home: string; photo: string | null; from: string; to: string; adults: number; children: number;
  rent: number; cleaning: number; total: number; deposit: number; first_name: string; answer_by: string; pay_by: string | null;
  signed: boolean; paying: boolean;
  /** The deposit of a paid booking. `status` empty: not blocked yet. The rest says what this visitor can do now. */
  held?: {
    status: null | 'held' | 'refused' | 'released' | 'waived' | 'keeping' | 'kept' | 'skipped' | 'lost' | 'ended';
    kept: number | null; reason: string | null; photos: number[]; checking: boolean; keep?: boolean; release?: boolean; waive?: boolean; retry?: boolean;
  };
  last_name?: string; email?: string; phone?: string; message?: string;
}

export interface Contract { title: string; rows: [string, string][]; name: string }

const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
const preview = params.get('preview');
export const link = { token: params.get('request'), asks: params.get('do'), paid: params.has('paid') };
const query = preview ? `?preview=${encodeURIComponent(preview)}` : '';
const base = (slug: string) => `${API_BASE}/site/${slug}`;

export const photoUrl = (slug: string, id: string) => `${base(slug)}/photo/${id}${query}`;

/** A photo of damage, for the owner and the guest of this request. */
export const requestPhotoUrl = (slug: string, id: number) => `${base(slug)}/requests/${link.token}/photos/${id}${query}`;

/** The signed contract, as a file. */
export const contractUrl = (slug: string) => `${base(slug)}/requests/${link.token}/contract${query ? `${query}&` : '?'}pdf`;

export async function load<T>(slug: string, path = ''): Promise<T> {
  const res = await fetch(`${base(slug)}${path}${query}`);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/** The answer, also when it is a refusal: `error` then says why. */
export async function send(slug: string, path: string, body: unknown): Promise<any> {
  try {
    const res = await fetch(`${base(slug)}${path}${query}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const answer = await res.json();
    return res.ok || answer.error ? answer : { error: 'failed' };
  } catch {
    return { error: 'failed' };
  }
}
