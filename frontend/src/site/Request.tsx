import { useRef, useState, type FormEvent } from 'react';
import { send, type Lang, type Site } from './api';
import DatePicker, { DateFields } from './DatePicker';
import { Bill } from './Home';
import Icon from './icons';
import { bill, day, euros, type Nights, type Stay } from './stay';

const upTo = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** The guest's details and the button that asks the owner. No payment here. */
export default function Request({ site, nights, stay, setStay, lang, onBack, onStale }: {
  site: Site; nights: Nights; stay: Stay; setStay: (s: Stay) => void; lang: Lang; onBack: () => void; onStale: () => void;
}) {
  const fr = lang === 'fr';
  const T = (f: string, e: string) => (fr ? f : e);
  const c = site.content;
  const fields = useRef<HTMLDivElement>(null);
  const [end, setEnd] = useState<'from' | 'to' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  /** The server's own price, when ours was out of date. */
  const [price, setPrice] = useState<{ rent: number; cleaning: number; total: number } | null>(null);
  const local = bill(nights, stay, site.cleaning_fee);
  const sum = { ...local, cleaning: site.cleaning_fee, ...price };
  const chosen = !!(stay.from && stay.to);

  const ERRORS: Record<string, string> = {
    price_changed: T('Le prix a changé. Vérifiez-le, puis renvoyez.', 'The price has changed. Check it, then send again.'),
    unavailable: T('Dates indisponibles, réessayez plus tard.', 'Dates unavailable, try again later.'),
    too_many: T('Trop de demandes. Réessayez plus tard.', 'Too many requests. Try again later.'),
    failed: T('Pas de réponse. Réessayez.', 'No answer. Try again.'),
    not_found: T('Ce site n’est plus en ligne.', 'This website is no longer online.'),
    invalid: T('Vérifiez vos coordonnées.', 'Check your details.'),
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const { adults, children, ...form } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true); setError('');
    const r = await send(site.slug, '/requests', { ...form, adults: Number(adults), children: Number(children ?? 0), from: stay.from, to: stay.to, total: sum.total, lang });
    setBusy(false);
    if (!r.error) { setSent(form.first_name.trim()); scrollTo(0, 0); return; }
    if (r.error === 'price_changed') setPrice({ rent: r.rent, cleaning: r.cleaning, total: r.total });
    else if (!ERRORS[r.error]) onStale(); // the dates: someone else has them now
    setError(ERRORS[r.error] ?? T('Ces dates ne sont plus libres. Choisissez-en d’autres.', 'These dates are no longer free. Choose others.'));
  };

  if (sent !== null) {
    const row = (icon: string, what: string, detail: string) => <li><Icon name={icon} /><span>{what}</span><span>{detail}</span></li>;
    return (
      <div className="wrap narrow enter" role="status"><div className="tile"><Icon name="check" /></div>
        <h1>{T('Demande envoyée, ', 'Request sent, ')}{sent}</h1>
        <p className="mut" style={{ marginTop: 4 }}>{c.name} · {day(stay.from!, lang)} – {day(stay.to!, lang)} · {euros(sum.total, lang)}</p>
        <div className="card"><h2>{T('La suite', 'What happens next')}</h2><ul className="rows">
          {row('clock', T('L’hôte accepte ou refuse', 'Host approves or declines'), T('sous 24 h', 'within 24 h'))}
          {row('mail', T('Vous recevez la réponse', 'You get the answer'), T('par e-mail', 'by email'))}
          {row('card', T('Si accepté, signez et payez', 'If approved, sign and pay'), euros(sum.total, lang))}
        </ul></div>
      </div>
    );
  }

  const field = (name: string, label: string, more: object) => <label>{label}<input name={name} required maxLength={60} {...more} /></label>;
  const people = (name: string, label: string, from: number, to: number, start: number) => (
    <label>{label}<select name={name} defaultValue={start}>{upTo(from, to).map((n) => <option key={n}>{n}</option>)}</select></label>
  );
  return (
    <div className="wrap enter">
      <button className="link" onClick={onBack}><Icon name="left" />{c.name}</button>
      <h1>{T('Demande de réservation', 'Request to book')}</h1>
      <form className="cols" style={{ marginTop: 16 }} onSubmit={submit}>
        <div>
          <section className="first"><h2>{T('Vos coordonnées', 'Your details')}</h2><div className="f">
            {field('first_name', T('Prénom', 'First name'), { autoComplete: 'given-name' })}
            {field('last_name', T('Nom', 'Last name'), { autoComplete: 'family-name' })}
            {field('email', 'E-mail', { type: 'email', autoComplete: 'email', maxLength: 120 })}
            {field('phone', T('Téléphone', 'Phone'), { type: 'tel', autoComplete: 'tel', pattern: '[+0-9][0-9 \\(\\).\\-]{5,24}', title: T('Chiffres et espaces', 'Digits and spaces'), maxLength: 25 })}
            <label className="full">{T('Adresse', 'Address')}<input name="address" required minLength={5} maxLength={200} autoComplete="street-address" /></label>
            {people('adults', T('Adultes', 'Adults'), 1, c.adults, Math.min(2, c.adults))}
            {c.children > 0 && people('children', T('Enfants', 'Children'), 0, c.children, 0)}
          </div></section>
          <section><h2>Message</h2><textarea name="message" rows={3} maxLength={1000} aria-label="Message" /></section>
        </div>
        <aside className="card stick">
          <h2>{c.name}</h2>
          <div ref={fields}><DateFields stay={stay} lang={lang} active={end ?? undefined} onPick={setEnd} /></div>
          {chosen && <Bill {...sum} lang={lang} />}
          {error && <p className="bad" role="alert">{error}</p>}
          <button className="btn" disabled={busy || !chosen}>{busy ? T('Envoi…', 'Sending…') : T('Envoyer la demande', 'Send request')}</button>
          <p className="sm mut" style={{ marginTop: 8 }}>{T('Rien à payer maintenant', 'No payment now')}</p>
        </aside>
      </form>
      {end && <DatePicker nights={nights} stay={stay} onChange={(s) => { setStay(s); setPrice(null); setError(''); }} cleaning={site.cleaning_fee} minNights={site.min_nights} lang={lang}
        start={end} beside={fields} onClose={() => setEnd(null)} />}
    </div>
  );
}
