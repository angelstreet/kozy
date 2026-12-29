import { DASH, type BookingRecord } from './bookingFormat';

export const EDIT_FIELDS = ['checkin_time', 'checkout_time', 'adults', 'children', 'phone', 'notice'] as const;
export type EditField = (typeof EDIT_FIELDS)[number];
export type EditForm = Record<EditField, string>;
export interface Change { field: EditField; from: string; to: string; value: string | number }

export const EDIT_LABELS: Record<EditField, [string, string]> = {
  checkin_time: ['Check-in', 'Arrivée'],
  checkout_time: ['Check-out', 'Départ'],
  adults: ['Adults', 'Adultes'],
  children: ['Children', 'Enfants'],
  phone: ['Phone', 'Téléphone'],
  notice: ['Note', 'Note'],
};

/** The booking as text in the form. What we do not know stays empty. */
export function toForm(b: BookingRecord): EditForm {
  return {
    checkin_time: b.checkin_time?.slice(0, 5) ?? '',
    checkout_time: b.checkout_time?.slice(0, 5) ?? '',
    adults: b.adults ? String(b.adults) : '',
    children: b.children == null ? '' : String(b.children),
    phone: b.phone ?? '',
    notice: b.notice ?? '',
  };
}

/** What the owner changed, old to new, and the fields whose new value cannot be saved (same rules as the server). */
export function diffForm(b: BookingRecord, form: EditForm): { changes: Change[]; invalid: EditField[] } {
  const before = toForm(b);
  const changes: Change[] = [];
  const invalid: EditField[] = [];
  for (const field of EDIT_FIELDS) {
    const to = form[field].trim();
    const from = before[field].trim();
    if (to === from) continue;
    const isCount = field === 'adults' || field === 'children';
    const ok = isCount ? /^\d{1,2}$/.test(to) && Number(to) >= (field === 'adults' ? 1 : 0) && Number(to) <= 50
      : field === 'phone' ? to === '' || (to.length <= 30 && /^\+?[\d\s().\-/]{4,}$/.test(to))
        : field === 'notice' ? to.length <= 2000
          : /^([01]\d|2[0-3]):[0-5]\d$/.test(to);
    if (!ok) { invalid.push(field); continue; }
    if (isCount && Number(to) === Number(from || 0)) continue; // "0" typed where nothing was stored
    changes.push({ field, from: from || DASH, to: isCount ? String(Number(to)) : to || DASH, value: isCount ? Number(to) : to });
  }
  return { changes, invalid };
}
