import type { Mail } from '../alerts/email.js';
import { plusDays } from './price.js';

export type MailKind = 'asked' | 'approved' | 'declined' | 'expired' | 'lapsed' | 'confirmed' | 'gone' | 'failed' | 'booked' | 'unpaid' | 'stuck'
  | 'held' | 'refused' | 'released' | 'kept' | 'unheld' | 'waiting' | 'fixed' | 'ending' | 'lost'; // about the deposit
type Lang = 'fr' | 'en';

const day = (date: string, lang: Lang) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const moment = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const euros = (n: number, lang: Lang) => new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n);
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** What an email says. `link` opens the page of this request, for the one it is sent to. */
export function requestMail(kind: MailKind, r: any, home: string, link: string, lang: Lang): Mail {
  const T = (fr: string, en: string) => (lang === 'fr' ? fr : en);
  const guest = `${r.first_name} ${r.last_name}`;
  const dates: [string, string][] = [[T('Logement', 'Home'), home], [T('Arrivée', 'Check in'), day(r.checkin, lang)], [T('Départ', 'Check out'), day(r.checkout, lang)]];
  const total: [string, string] = ['Total', euros(r.total, lang)];
  const people = `${r.adults} ${T(r.adults > 1 ? 'adultes' : 'adulte', r.adults > 1 ? 'adults' : 'adult')}${r.children ? ` + ${r.children} ${T(r.children > 1 ? 'enfants' : 'enfant', r.children > 1 ? 'children' : 'child')}` : ''}`;
  const free = T('Rien n’a été débité.', 'Nothing was charged.');
  const other = [{ label: T('Choisir d’autres dates', 'Choose other dates'), url: link }];
  const see = [{ label: T('Voir la demande', 'See the request'), url: link }];
  const deposit: [string, string] = [T('Caution', 'Deposit'), euros(r.deposit, lang)];
  const back: [string, string] = [T('Libérée le', 'Released on'), day(plusDays(r.checkout, 1), lang)];
  const untouched = T('Rien n’est débité.', 'Nothing is charged.');
  const inside = !!r.deposit_id; // a first block was made: this is about renewing it on a long stay
  const booking = [{ label: T('Voir la réservation', 'See the booking'), url: link }];
  const parts: Record<MailKind, { title: string; rows: [string, string][]; note?: string; buttons: { label: string; url: string }[] }> = {
    asked: {
      title: T(`Nouvelle demande de ${guest}`, `New request from ${guest}`),
      rows: [...dates, [T('Voyageurs', 'Guests'), people], total, ...(r.message ? [['Message', r.message] as [string, string]] : []), [T('Répondre avant', 'Answer before'), moment(r.answer_by, lang)]],
      buttons: [{ label: T('Accepter', 'Approve'), url: `${link}&do=approve` }, { label: T('Refuser', 'Decline'), url: `${link}&do=decline` }],
    },
    approved: {
      title: T('Votre demande est acceptée', 'Your request is approved'), rows: [...dates, total, [T('Signer et payer avant', 'Sign and pay before'), moment(r.pay_by ?? r.answer_by, lang)]],
      buttons: [{ label: T('Signer et payer', 'Sign and pay'), url: link }],
    },
    declined: { title: T('Votre demande est refusée', 'Your request is declined'), rows: dates, note: free, buttons: other },
    expired: { title: T('Votre demande est restée sans réponse', 'Your request was not answered in time'), rows: dates, note: free, buttons: other },
    lapsed: { title: T('Le délai de paiement est passé', 'The time to pay is over'), rows: dates, note: `${T('Les dates sont de nouveau libres.', 'The dates are free again.')} ${free}`, buttons: other },
    confirmed: {
      title: T('Réservation confirmée', 'Booking confirmed'), rows: [...dates, [T('Voyageurs', 'Guests'), people], [T('Payé', 'Paid'), euros(r.total, lang)]],
      note: T('Votre contrat signé est joint à cet e-mail.', 'Your signed contract is attached to this email.'), buttons: [{ label: T('Voir la réservation', 'See the booking'), url: link }],
    },
    gone: { title: T('Ces dates ne sont plus libres', 'These dates are no longer free'), rows: dates, note: free, buttons: other },
    failed: { title: T('La réservation n’a pas abouti', 'The booking did not go through'), rows: dates, note: T('Vous ne payez rien.', 'You pay nothing.'), buttons: other },
    held: { title: T('Votre caution est bloquée', 'Your deposit is held'), rows: [...dates, deposit, back], note: untouched, buttons: booking },
    refused: {
      title: T('Votre carte a refusé la caution', 'Your card refused the deposit'), rows: [...dates, deposit],
      note: `${inside ? '' : T('Les infos d’arrivée arrivent une fois la caution bloquée. ', 'The arrival details come once the deposit is held. ')}${untouched}`, buttons: [{ label: T('Bloquer la caution', 'Hold the deposit'), url: link }],
    },
    released: { title: T('Votre caution est libérée', 'Your deposit is released'), rows: [...dates, deposit], note: T('Votre banque peut mettre quelques jours à l’afficher.', 'Your bank may take a few days to show it.'), buttons: booking },
    kept: {
      title: T('Une partie de votre caution est retenue', 'Part of your deposit is kept'),
      rows: [...dates, deposit, [T('Retenu', 'Kept'), euros(r.deposit_kept ?? 0, lang)], [T('Libéré', 'Released'), euros(r.deposit - (r.deposit_kept ?? 0), lang)], [T('Raison', 'Reason'), r.deposit_reason ?? '']],
      buttons: [{ label: T('Voir les photos', 'See the photos'), url: link }],
    },
    // The owner's.
    unheld: {
      title: T(`Caution refusée, ${guest}`, `Deposit refused, ${guest}`), rows: [...dates, deposit, [T('Téléphone', 'Phone'), r.phone]],
      note: `${T('Le voyageur peut utiliser une autre carte.', 'The guest can use another card.')}${inside ? '' : T(' Le code de la porte attend, sauf si vous l’envoyez sans caution.', ' The door code waits, unless you send it without a deposit.')}`, buttons: booking,
    },
    waiting: {
      title: T(`Caution pas encore bloquée, ${guest}`, `Deposit not held yet, ${guest}`), rows: [...dates, deposit, [T('Téléphone', 'Phone'), r.phone]],
      note: `${T('Stripe ou Smoobu ne répond pas. Kozy réessaie toutes les dix minutes.', 'Stripe or Smoobu does not answer. Kozy tries again every ten minutes.')}${inside ? '' : T(' Le code de la porte attend, sauf si vous l’envoyez sans caution.', ' The door code waits, unless you send it without a deposit.')}`, buttons: booking,
    },
    fixed: { title: T(`Caution bloquée, ${guest}`, `Deposit held, ${guest}`), rows: [...dates, deposit], note: T('Avec une autre carte. Rien à faire.', 'With another card. Nothing to do.'), buttons: booking },
    ending: {
      title: T(`Caution libérée demain, ${guest}`, `Deposit released tomorrow, ${guest}`), rows: [...dates, deposit],
      note: T('Un dégât ? Gardez une partie avant demain 18 h.', 'Any damage? Keep a part before 18:00 tomorrow.'), buttons: [{ label: T('Voir la caution', 'See the deposit'), url: link }],
    },
    lost: { title: T(`Caution non retenue, ${guest}`, `Deposit not kept, ${guest}`), rows: [...dates, deposit], note: T('Le blocage était terminé : rien n’a été pris sur la carte.', 'The hold had ended: nothing was taken from the card.'), buttons: booking },
    booked: {
      title: T(`${guest} a payé`, `${guest} has paid`), rows: [...dates, [T('Voyageurs', 'Guests'), people], [T('Payé', 'Paid'), euros(r.total, lang)], [T('Téléphone', 'Phone'), r.phone]],
      note: r.test ? T('Un test : rien n’est réservé dans Smoobu.', 'A test: nothing is booked in Smoobu.') : T('La réservation est dans Smoobu.', 'The booking is in Smoobu.'), buttons: see,
    },
    unpaid: { title: T(`Réservation non aboutie, ${guest}`, `Booking failed, ${guest}`), rows: [...dates, total], note: T('Dates prises, refus de Smoobu ou de la carte, ou annulation dans Smoobu. Le voyageur ne paie rien.', 'Dates taken, refused by Smoobu or the card, or cancelled in Smoobu. The guest pays nothing.'), buttons: see },
    stuck: {
      title: T(`Réservation à vérifier, ${guest}`, `Booking to check, ${guest}`), rows: [...dates, total],
      note: T('La carte est bloquée, mais la réservation n’aboutit pas. Kozy réessaie. Pour tout arrêter, annulez-la dans Smoobu : le voyageur ne paiera rien.', 'The card is blocked, but the booking does not go through. Kozy keeps trying. To stop it, cancel it in Smoobu: the guest will pay nothing.'), buttons: see,
    },
  };
  const { title, rows, note, buttons } = parts[kind];
  const subject = `${r.test ? 'TEST · ' : ''}${title.includes(guest) ? title : `${title} · ${home}`}`;
  return {
    subject,
    text: `${title}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n${note ? `\n${note}\n` : ''}\n${buttons.map((b) => `${b.label}: ${b.url}`).join('\n')}\n`,
    html: `<div style="background:#f5f3ed;padding:24px 12px;font-family:Arial,sans-serif;color:#1c1608"><div style="max-width:520px;margin:0 auto;background:#fff;border-radius:14px;padding:28px">
<h1 style="font-size:22px;margin:0 0 16px">${esc(title)}</h1><table style="width:100%;border-collapse:collapse;font-size:16px">${rows.map(([k, v]) =>
  `<tr><td style="padding:9px 12px 9px 0;border-bottom:1px solid #e5e0d3;color:#6b6455;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:9px 0;border-bottom:1px solid #e5e0d3">${esc(v).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table>
${note ? `<p style="margin:16px 0 0">${esc(note)}</p>` : ''}<p style="margin:24px 0 0">${buttons.map((b, i) =>
  `<a href="${esc(b.url)}" style="display:inline-block;padding:13px 24px;margin:0 8px 8px 0;border-radius:8px;text-decoration:none;font-weight:bold;border:1px solid ${i ? '#8a8272' : '#d4aa3c'};background:${i ? '#fff' : '#d4aa3c'};color:#1c1608">${esc(b.label)}</a>`).join('')}</p></div></div>`,
  };
}
