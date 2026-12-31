import { useEffect, useState } from 'react';
import { contractUrl, link, load, photoUrl, send, type Contract, type Lang, type StayRequest } from './api';
import { depositLine, Kept } from './Deposit';
import Icon from './icons';
import Sheet from './Sheet';
import { day, euros, plus } from './stay';

/** What an approved guest sees: read and sign the contract, pay at Stripe, then the confirmation. */
export default function Pay({ slug, request, onChange, lang }: { slug: string; request: StayRequest; onChange: (r: StayRequest) => void; lang: Lang }) {
  const fr = lang === 'fr';
  const T = (f: string, e: string) => (fr ? f : e);
  const r = request, dates = `${day(r.from, lang)} – ${day(r.to, lang)}`;
  const [contract, setContract] = useState<Contract | null>(null);
  const [open, setOpen] = useState(false);
  const [inking, setInking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState((link.paid && r.paying && r.status === 'approved') || r.status === 'booking' || (link.paid && !!r.held?.checking && !!r.held.retry));

  const path = `/requests/${link.token}`;
  const read = () => load<Contract>(slug, `${path}/contract`).then(setContract).catch(() => setError(T('Le contrat ne s’affiche pas. Rechargez la page.', 'The contract does not load. Reload the page.')));
  useEffect(() => { read(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // back from Stripe: a few looks, then the email tells the rest
    if (!checking) return;
    let left = 4, timer = 0;
    const look = async () => {
      const a = await send(slug, `${path}/check`, {});
      if (a.request && a.request.status !== 'approved' && a.request.status !== 'booking') { setChecking(false); onChange(a.request); scrollTo(0, 0); return; }
      if (--left) timer = window.setTimeout(look, 4000);
      else { setChecking(false); if (a.request) onChange(a.request); }
    };
    look();
    return () => clearTimeout(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const ERRORS: Record<string, string> = {
    contract_changed: T('Le contrat a changé. Relisez-le, puis signez.', 'The contract has changed. Read it again, then sign.'),
    taken: T('Ces dates ne sont plus libres. Rien n’a été débité.', 'These dates are no longer free. Nothing was charged.'),
    payment_off: T('Le paiement ne répond pas. Réessayez plus tard.', 'The payment does not answer. Try again later.'),
    unavailable: T('Dates indisponibles, réessayez plus tard.', 'Dates unavailable, try again later.'),
  };
  const fail = (a: any) => {
    if (a.error === 'closed' && a.request) { onChange(a.request); return; }
    if (a.error === 'contract_changed') read();
    setError(ERRORS[a.error] ?? T('Pas de réponse. Réessayez.', 'No answer. Try again.'));
  };
  const sign = async () => {
    setBusy(true); setError('');
    const a = await send(slug, `${path}/sign`, { rows: contract!.rows });
    setBusy(false);
    if (a.error) { fail(a); return; }
    setInking(true);
    onChange(a.request);
    setTimeout(() => setOpen(false), 1500); // time to see the signature written
  };
  const pay = async () => {
    setBusy(true); setError('');
    const a = await send(slug, `${path}/pay`, {});
    if (a.url) { location.href = a.url; return; }
    setBusy(false);
    if (a.error) { fail(a); return; }
    const done = await send(slug, `${path}/check`, {}); // paid already, in another tab
    if (done.request) onChange(done.request);
  };

  const block = async () => {
    setBusy(true); setError('');
    const a = await send(slug, `${path}/deposit/pay`, {});
    if (a.url) { location.href = a.url; return; }
    setBusy(false);
    if (a.error) { fail(a); return; }
    const done = await send(slug, `${path}/check`, {});
    if (done.request) onChange(done.request);
  };

  const row = (icon: string, what: string, detail: string) => <li key={what}><Icon name={icon} /><span>{what}</span><span>{detail}</span></li>;
  const signature = <div><span className={`sig ${inking ? 'ink' : ''}`} aria-hidden="true">{contract?.name}</span></div>;
  const sheet = open && contract && (
    <Sheet kind="contract" title={contract.title} closeLabel={T('Fermer', 'Close')} onClose={() => { setOpen(false); setInking(false); }}>
      <dl className="ct">{contract.rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <div className="sign">{error && !r.signed && <p className="bad" role="alert">{error}</p>}
        {r.signed ? signature : <button className="btn" disabled={busy} onClick={sign}>{T('Signer', 'Sign')}</button>}</div>
    </Sheet>
  );

  if (checking) {
    return <div className="wrap narrow enter" role="status"><div className="tile"><Icon name="clock" /></div>
      <h1>{T('Nous confirmons votre réservation', 'We are confirming your booking')}</h1>
      <p className="mut" style={{ marginTop: 8 }}>{T('Quelques secondes, gardez cette page ouverte', 'A few seconds, keep this page open')}</p></div>;
  }
  if (r.status !== 'approved') {
    const done = r.status === 'confirmed', retry = !!r.held?.retry;
    return (
      <div className="wrap narrow enter" role="status"><div className="tile"><Icon name={retry ? 'shield' : done ? 'check' : 'clock'} /></div>
        <h1>{retry ? T('Il reste la caution à bloquer', 'One step left: the deposit') : done ? `${T('Réservation confirmée', 'Booking confirmed')}, ${r.first_name}` : T('Votre réservation est en cours', 'Your booking is in progress')}</h1>
        <p className="mut" style={{ marginTop: 8 }}>{r.home} · {dates} · {euros(r.total, lang)}</p>
        {retry && <div className="card">
          <h2>{T('Caution', 'Deposit')} · {euros(r.deposit, lang)}</h2>
          <p className="mut">{T('Votre carte l’a refusée. Bloquée, pas débitée.', 'Your card refused it. Held, not charged.')}</p>
          <button className="btn" disabled={busy} onClick={block}><Icon name="lock" />{T('Bloquer avec une autre carte', 'Hold with another card')}</button>
          {error && <p className="bad" role="alert">{error}</p>}
        </div>}
        <div className="card">{done ? <>
          <h2>{T('La suite', 'What happens next')}</h2>
          <ul className="rows">
            {row('mail', T('Contrat et confirmation', 'Contract and confirmation'), T('par e-mail', 'by email'))}
            {r.deposit > 0 && row('shield', `${T('Caution', 'Deposit')} · ${euros(r.deposit, lang)}`, depositLine(r, lang))}
            {row('key', T('Infos d’arrivée', 'Arrival details'), T('avant l’arrivée', 'before arrival'))}
            {r.held?.status === null && row('check', T('Caution libérée', 'Deposit released'), day(plus(r.to, 1), lang))}
          </ul>
          <Kept slug={slug} request={r} lang={lang} />
          <a className="btn sec" href={contractUrl(slug)}><Icon name="file" />{T('Télécharger le contrat', 'Download the contract')}</a>
        </> : <p>{T('La confirmation arrive par e-mail', 'The confirmation comes by email')}</p>}</div>
      </div>
    );
  }
  return (
    <div className="wrap enter" style={{ paddingTop: 32, paddingBottom: 56 }}>
      <h1>{T('Acceptée : signez et payez', 'Approved: sign and pay')}</h1>
      <div className="cols" style={{ marginTop: 32 }}>
        <div>
          <section className="first"><h2>1. {T('Contrat', 'Contract')}</h2>
            {r.signed ? <>{signature}<p className="signed">{T('Signé par', 'Signed by')} {contract?.name}</p></>
              : <p className="mut">{T('Une page, à lire et signer ici', 'One page, read and sign here')}</p>}
            <button className="btn soft" disabled={!contract} onClick={() => setOpen(true)}>{r.signed ? T('Relire', 'View') : T('Lire et signer', 'Read and sign')}</button>
          </section>
          <section><h2>2. {T('Paiement', 'Payment')}</h2>
            <p className="mut">{T('Par carte, sur la page sécurisée de Stripe', 'By card, on Stripe’s secure page')}</p>
          </section>
        </div>
        <aside className="card stick">
          {r.photo && <img src={photoUrl(slug, r.photo)} alt="" style={{ width: '100%', aspectRatio: '16/9', objectFit: 'cover', borderRadius: 8 }} onError={(e) => { e.currentTarget.hidden = true; }} />}
          <h2 style={{ marginTop: 16 }}>{r.home}</h2>
          <ul className="rows">
            {row('calendar', T('Dates', 'Dates'), dates)}
            {row('card', T('Total, ménage compris', 'Total, cleaning included'), euros(r.total, lang))}
            {r.deposit > 0 && row('shield', T('Caution, bloquée la veille', 'Deposit, held the day before'), euros(r.deposit, lang))}
          </ul>
          <button className="btn" disabled={busy || !r.signed} title={r.signed ? undefined : T('Signez le contrat', 'Sign the contract first')} onClick={pay}><Icon name="lock" />{T('Payer', 'Pay')} · {euros(r.total, lang)}</button>
          {error && !open ? <p className="bad" role="alert">{error}</p> : <p className="mut" style={{ marginTop: 12 }}>{r.signed ? T('Aucun débit si les dates sont prises', 'No charge if the dates are gone') : T('Signez d’abord le contrat', 'Sign the contract first')}</p>}
        </aside>
      </div>
      {sheet}
    </div>
  );
}
