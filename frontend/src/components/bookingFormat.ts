import { cleanGuestName } from './owner/bookingActivityUtils';

/** A row of GET /api/bookings. Only the first group is always there: Smoobu fills the rest, iCal does not. */
export interface BookingRecord {
  id: number;
  checkin_date: string;
  checkout_date: string;
  guest_name: string | null;
  property_name: string;

  property_color?: string | null;
  source?: string | null;
  channel_name?: string | null;
  checkin_time?: string | null;
  checkout_time?: string | null;
  adults?: number | null;
  children?: number | null;
  price?: number | null;
  price_paid?: number | null;
  prepayment?: number | null;
  prepayment_paid?: number | null;
  deposit?: number | null;
  deposit_paid?: number | null;
  phone?: string | null;
  email?: string | null;
  language?: string | null;
  notice?: string | null;
  reference_id?: string | null;
  status?: string | null;
}

export const DASH = '—';

/** The guest's name, or "Reservation" when the calendar feed gives none. */
export function guestTitle(b: Pick<BookingRecord, 'guest_name'>, fr: boolean): string {
  const name = cleanGuestName(b.guest_name || '');
  return name === 'Reservation' && fr ? 'Réservation' : name;
}

/** "5 adults, 3 children", with only the numbers we have; a dash when we have none. */
export function guestsText(b: Pick<BookingRecord, 'adults' | 'children'>, fr: boolean): string {
  const parts: string[] = [];
  if (b.adults) parts.push(`${b.adults} ${fr ? 'adulte' : 'adult'}${b.adults > 1 ? 's' : ''}`);
  if (b.children) parts.push(`${b.children} ${fr ? (b.children > 1 ? 'enfants' : 'enfant') : (b.children > 1 ? 'children' : 'child')}`);
  return parts.join(', ') || DASH;
}

export function nightsBetween(b: Pick<BookingRecord, 'checkin_date' | 'checkout_date'>): number {
  return Math.round((Date.parse(b.checkout_date) - Date.parse(b.checkin_date)) / 86400000);
}

export const nightsText = (n: number, fr: boolean) => `${n} ${fr ? 'nuit' : 'night'}${n > 1 ? 's' : ''}`;

/** "Tue 29 Dec, 16:00". The year shows for dates more than about six months away; no time when it is unknown. */
export function dateText(date: string, time: string | null | undefined, fr: boolean): string {
  const at = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(at.getTime())) return DASH;
  const far = Math.abs(at.getTime() - Date.now()) > 183 * 86400000;
  const day = new Intl.DateTimeFormat(fr ? 'fr-FR' : 'en-GB', {
    timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', ...(far && { year: 'numeric' as const }),
  }).format(at).replace(/^(\p{L}+),/u, '$1');
  return time ? `${day}, ${time.slice(0, 5)}` : day;
}

export function moneyText(value: number | null | undefined, fr: boolean): string {
  if (!value) return DASH;
  return new Intl.NumberFormat(fr ? 'fr-FR' : 'en-GB', {
    style: 'currency', currency: 'EUR', minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
  }).format(value);
}

/** "fr" → "French" / "Français"; the stored code when it is not a language code. */
export function languageText(code: string | null | undefined, fr: boolean): string {
  if (!code) return DASH;
  try {
    const name = new Intl.DisplayNames([fr ? 'fr' : 'en'], { type: 'language' }).of(code) || code;
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return code;
  }
}

/** A tel: link, or null when the booking has no usable phone number. */
export function telHref(phone: string | null | undefined): string | null {
  const digits = (phone || '').replace(/[^\d+]/g, '');
  return /\d{4}/.test(digits) ? `tel:${digits}` : null;
}
