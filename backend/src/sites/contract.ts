import type { Pool, SiteContent } from './content.js';
import { pdf } from './pdf.js';
import { plusDays } from './price.js';

type Lang = 'fr' | 'en';
/** What the guest signed, word for word. Kept with the request: a later change to the site changes no contract. */
export interface Contract { lang: Lang; title: string; rows: [string, string][] }

/** Under one month before arrival nothing is paid back; up to this day, everything. Null when that day is over. */
export function freeUntil(checkin: string, today: string): string | null {
  const [y, m, d] = checkin.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1, 0)).getUTCDate(); // 31 March goes back to 28 February
  const day = new Date(Date.UTC(y, m - 2, Math.min(d, last))).toISOString().slice(0, 10);
  return day >= today ? day : null;
}

const POOL: Record<Exclude<Pool, 'none'>, [string, string]> = {
  barrier: ['barrière de protection', 'safety barrier'], cover: ['couverture de sécurité', 'safety cover'],
  shelter: ['abri fermé', 'closed shelter'], alarm: ['alarme', 'alarm'],
};

/** `r.home_address` is private: it goes in the contract of an approved guest, never on the public pages. */
export function contractOf(r: any, content: SiteContent, lang: Lang, today: string): Contract {
  const T = (fr: string, en: string) => (lang === 'fr' ? fr : en);
  const locale = lang === 'fr' ? 'fr-FR' : 'en-GB';
  const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const euros = (n: number) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n);
  const free = freeUntil(r.checkin, today);
  const nights = (Date.parse(r.checkout) - Date.parse(r.checkin)) / 86_400_000;
  const n = (count: number, one: [string, string], many: [string, string]) => { const [f, e] = count > 1 ? many : one; return `${count} ${T(f, e)}`; };
  const children = r.children ? `${T(' et ', ' and ')}${n(r.children, ['enfant', 'child'], ['enfants', 'children'])}` : '';
  return {
    lang, title: T('Contrat de location saisonnière', 'Holiday rental contract'),
    rows: [
      [T('Bailleur', 'Host'), `${content.host.name}, ${content.professional ? T('professionnel', 'professional') : T('particulier', 'individual')}`],
      [T('Locataire', 'Guest'), `${r.first_name} ${r.last_name}, ${r.address}`],
      [T('Logement', 'Home'), `${content.name}, ${r.home_address?.trim() || content.town}. ${n(content.bedrooms, ['chambre', 'bedroom'], ['chambres', 'bedrooms'])}, ${n(content.beds, ['lit', 'bed'], ['lits', 'beds'])}`],
      ...(content.registration ? [[T('Enregistrement', 'Registration'), content.registration] as [string, string]] : []),
      [T('Dates', 'Dates'), `${T(`Du ${day(r.checkin)} au`, `${day(r.checkin)} to`)} ${day(r.checkout)}, ${n(nights, ['nuit', 'night'], ['nuits', 'nights'])}`],
      [T('Horaires', 'Times'), T(`Arrivée dès ${r.checkin_time || '16:00'}, départ avant ${r.checkout_time || '12:00'}`, `Arrival from ${r.checkin_time || '16:00'}, departure before ${r.checkout_time || '12:00'}`)],
      [T('Occupants', 'Guests'), `${n(r.adults, ['adulte', 'adult'], ['adultes', 'adults'])}${children}, ${T('pas plus', 'no more')}`],
      [T('Prix', 'Price'), T(`${euros(r.total)}, dont ménage ${euros(r.cleaning)}. Taxe de séjour en plus.`, `${euros(r.total)}, of which cleaning ${euros(r.cleaning)}. Tourist tax not included.`)],
      [T('Paiement', 'Payment'), T('En une fois, par carte, à la réservation', 'In full, by card, when booking')],
      ...(r.deposit ? [
        [T('Caution', 'Deposit'), T(`${euros(r.deposit)}, bloqués sur la carte le ${day(plusDays(r.checkin, -1))}, libérés le ${day(plusDays(r.checkout, 1))}`,
          `${euros(r.deposit)}, held on the card on ${day(plusDays(r.checkin, -1))}, released on ${day(plusDays(r.checkout, 1))}`)],
        [T('Dégâts', 'Damage'), T('Retenus sur la caution, avec photos', 'Taken from the deposit, with photos')]] as [string, string][] : []),
      [T('Annulation', 'Cancellation'), free ? T(`Remboursement total jusqu’au ${day(free)}, aucun ensuite`, `Full refund until ${day(free)}, none after`)
        : T('Arrivée dans moins d’un mois : aucun remboursement', 'Arrival within a month: no refund')],
      ...(content.pool && content.pool !== 'none' ? [[T('Piscine', 'Pool'), T(`Sécurité : ${POOL[content.pool][0]}, à refermer ou réactiver après chaque baignade. Un adulte surveille les enfants en permanence.`,
        `Safety: ${POOL[content.pool][1]}, to be closed or switched back on after each swim. An adult watches children at all times.`)] as [string, string]] : []),
      ...(content.rules.length ? [[T('Règlement', 'House rules'), content.rules.map((x) => x[lang]).join(', ')] as [string, string]] : []),
    ],
  };
}

/** The signed contract of a request. */
export function contractPdf(r: any): Uint8Array {
  const contract = JSON.parse(r.contract) as Contract, name = `${r.first_name} ${r.last_name}`;
  const fr = contract.lang === 'fr';
  const when = new Date(r.signed_at).toLocaleString(fr ? 'fr-FR' : 'en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' });
  return pdf(contract.title, [...contract.rows, ['Signature', fr ? `Signé en ligne par ${name}, le ${when}` : `Signed online by ${name}, ${when}`]]);
}
