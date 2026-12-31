import { useState } from 'react';
import { link, photoUrl, send, type Lang, type StayRequest } from './api';
import Deposit, { depositLine } from './Deposit';
import Icon from './icons';
import { day, euros, moment } from './stay';

/** The page behind the email links: the owner answers here, the guest sees the answer. */
export default function Answer({ slug, request, onChange, lang }: { slug: string; request: StayRequest; onChange: (r: StayRequest) => void; lang: Lang }) {
  const fr = lang === 'fr';
  const T = (f: string, e: string) => (fr ? f : e);
  const r = request, owner = r.role === 'owner';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unsent, setUnsent] = useState(false);

  const answer = async (approve: boolean) => {
    setBusy(true); setError('');
    const a = await send(slug, `/requests/${link.token}/answer`, { approve });
    setBusy(false);
    if (a.request) { onChange(a.request); setUnsent(a.emailed === false); return; }
    setError(a.error === 'taken' ? T('Ces dates ne sont plus libres. Vous pouvez refuser.', 'These dates are no longer free. You can decline.')
      : a.error === 'unavailable' ? T('Smoobu ne répond pas. Réessayez.', 'Smoobu does not answer. Try again.') : T('Pas de réponse. Réessayez.', 'No answer. Try again.'));
  };

  const title = {
    pending: owner ? `${T('Demande de', 'Request from')} ${r.first_name} ${r.last_name}` : T('Votre demande est chez l’hôte', 'Your request is with the host'),
    approved: T('Demande acceptée', 'Request approved'), // the guest has another page from here: Pay
    booking: T('Paiement en cours', 'Payment in progress'), confirmed: T('Réservation payée', 'Booking paid'),
    gone: T('Ces dates ne sont plus libres', 'These dates are no longer free'), failed: T('La réservation n’a pas abouti', 'The booking did not go through'),
    declined: owner ? T('Demande refusée', 'Request declined') : T('Votre demande est refusée', 'Your request is declined'),
    expired: T('Demande restée sans réponse', 'Request not answered in time'),
    lapsed: T('Le délai de paiement est passé', 'The time to pay is over'),
  }[r.status];
  const people = `${r.adults} ${T(r.adults > 1 ? 'adultes' : 'adulte', r.adults > 1 ? 'adults' : 'adult')}${r.children ? ` + ${r.children} ${T(r.children > 1 ? 'enfants' : 'enfant', r.children > 1 ? 'children' : 'child')}` : ''}`;
  const row = (icon: string, what: string, detail: string) => <li key={what}><Icon name={icon} /><span>{what}</span><span>{detail}</span></li>;
  // The email's button only says which answer to offer first: opening a link never answers.
  const buttons = [
    <button key="yes" className={`btn ${link.asks === 'decline' ? 'sec' : ''}`} disabled={busy} onClick={() => answer(true)}><Icon name="check" />{T('Accepter', 'Approve')}</button>,
    <button key="no" className="btn dan" disabled={busy} onClick={() => answer(false)}><Icon name="x" />{T('Refuser', 'Decline')}</button>,
  ];
  return (
    <div className="wrap narrow enter"><div className="card mail" style={{ marginTop: 0 }}>
      <h1 style={{ marginTop: 0 }} role="status">{title}</h1>
      {r.photo && <img src={photoUrl(slug, r.photo)} alt={r.home} onError={(e) => { e.currentTarget.hidden = true; }} />}
      <ul className="rows">
        {row('calendar', r.home, `${day(r.from, lang)} – ${day(r.to, lang)}`)}
        {row('card', 'Total', euros(r.total, lang))}
        {row('users', T('Voyageurs', 'Guests'), people)}
        {r.held && row('shield', `${T('Caution', 'Deposit')} · ${euros(r.deposit, lang)}`, depositLine(r, lang))}
        {owner && row('phone', T('Téléphone', 'Phone'), r.phone!)}
        {owner && row('mail', 'E-mail', r.email!)}
        {r.status === 'pending' && row('clock', owner ? T('Répondre avant', 'Answer before') : T('Réponse avant', 'Answer before'), moment(r.answer_by, lang))}
        {r.status === 'approved' && row('clock', T('Dates gardées jusqu’à', 'Dates held until'), moment(r.pay_by!, lang))}
      </ul>
      {owner && r.message && <p className="said">{r.message}</p>}
      {error && <p className="bad" role="alert">{error}</p>}
      {owner && r.status === 'pending' && <div className="two">{link.asks === 'decline' ? buttons.reverse() : buttons}</div>}
      {owner && <Deposit slug={slug} request={r} onChange={onChange} lang={lang} />}
      {owner && r.status !== 'pending' && !r.held && <p className="mut">{unsent ? T('L’e-mail au client partira un peu plus tard', 'The email to the guest will go out a little later') : T('Le client est prévenu par e-mail', 'The guest is told by email')}</p>}
      {!owner && r.status !== 'pending' && <p className="mut">{r.status === 'failed' ? T('Vous ne payez rien', 'You pay nothing') : T('Rien n’a été débité', 'Nothing was charged')}</p>}
    </div></div>
  );
}
