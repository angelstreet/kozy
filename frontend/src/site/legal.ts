import type { Lang, Site } from './api';

/** Who publishes the page, what is kept about a guest, and how a booking ends. Keep it true to backend/src/sites/requests.ts. */
export function legal({ content: c, deposit }: Pick<Site, 'content' | 'deposit'>, lang: Lang): [string, string[]][] {
  const T = (fr: string, en: string) => (lang === 'fr' ? fr : en);
  const contact = c.contact ?? T('e-mail à renseigner', 'email to be entered');
  return [
    [T('Éditeur', 'Publisher'), [
      `${c.host.name}, ${c.professional ? T('loueur professionnel', 'professional host') : T('loueur particulier', 'private host')}`,
      T(`Contact : ${contact}`, `Contact: ${contact}`),
      ...(c.registration ? [T(`Enregistrement : ${c.registration}`, `Registration: ${c.registration}`)] : []),
    ]],
    [T('Hébergeur', 'Hosting'), ['Vercel Inc., 440 N Barranca Ave #4133, Covina, CA 91723, USA, vercel.com']],
    [T('Vos données', 'Your data'), [
      T('Nom, adresse, e-mail, téléphone et message, pour votre demande et le contrat', 'Name, address, email, phone and message, for your request and the contract'),
      T('Vues par l’hôte et ses prestataires : Kozy, Smoobu, Stripe, Resend, Vercel, Turso', 'Seen by the host and their providers: Kozy, Smoobu, Stripe, Resend, Vercel, Turso'),
      T('Demande sans réservation : effacée après 30 jours', 'Request without a booking: deleted after 30 days'),
      T('Réservation : gardée pour le contrat et les impôts', 'Booking: kept for the contract and taxes'),
      T('Carte : saisie chez Stripe, jamais vue par l’hôte', 'Card: entered at Stripe, never seen by the host'),
      T('Aucun cookie publicitaire ni mesure d’audience', 'No advertising cookies, no tracking'),
      T(`Accès, correction ou effacement : ${contact}. Réclamation : cnil.fr`, `Access, correction or deletion: ${contact}. Complaints: cnil.fr`),
    ]],
    [T('Annulation', 'Cancellation'), [
      T('Remboursement total jusqu’à un mois avant l’arrivée, aucun ensuite', 'Full refund until one month before arrival, none after'),
      T('Dates réservées : pas de droit de rétractation de 14 jours', 'Booked dates: no 14-day right of withdrawal'),
      ...(deposit ? [T('Caution libérée le lendemain du départ, sauf dégâts', 'Deposit released the day after departure, unless there is damage')] : []),
    ]],
  ];
}
