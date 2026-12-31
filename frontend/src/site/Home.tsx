import { useEffect, useRef, useState, type ReactNode } from 'react';
import { photoUrl, type Lang, type Site, type Text } from './api';
import { legal } from './legal';
import DatePicker, { DateFields } from './DatePicker';
import Icon from './icons';
import Sheet from './Sheet';
import { bill, day, euros, type Nights, type Stay } from './stay';

type Panel = 'dates' | 'text' | 'topics' | 'amenities' | 'rules' | 'photos' | 'legal';
const THUMBS = 8;

/** Adds `wait` until the block is first seen, for the bars and the map pin. */
function useSeen<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const eye = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); eye.disconnect(); } }, { threshold: 0.35 });
    if (ref.current) eye.observe(ref.current);
    return () => eye.disconnect();
  }, []);
  return { ref, className: seen ? '' : 'wait' };
}

export function Bill({ nights, rent, cleaning, total, lang }: { nights: number; rent: number; cleaning: number; total: number; lang: Lang }) {
  const fr = lang === 'fr';
  return (
    <dl className="sum">
      <div><dt>{nights} {fr ? (nights > 1 ? 'nuits' : 'nuit') : nights > 1 ? 'nights' : 'night'}</dt><dd>{euros(rent, lang)}</dd></div>
      <div><dt>{fr ? 'Ménage' : 'Cleaning'}</dt><dd>{euros(cleaning, lang)}</dd></div>
      <div className="tot"><dt>Total</dt><dd>{euros(total, lang)}</dd></div>
      <div className="mut"><dt>{fr ? 'Taxe de séjour' : 'Tourist tax'}</dt><dd>{fr ? 'en plus' : 'not included'}</dd></div>
    </dl>
  );
}

function Hero({ name, photos, src, lang, onAll }: { name: string; photos: string[]; src: (id: string) => string; lang: Lang; onAll: () => void }) {
  const fr = lang === 'fr';
  const shown = photos.slice(0, THUMBS);
  const [at, setAt] = useState(0);
  const [stop, setStop] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  return (
    <div className={`hero ${stop ? 'stop' : ''}`}>
      <div className="ph5" ref={strip} onScroll={() => { const s = strip.current!; if (innerWidth <= 980) setAt(Math.round(s.scrollLeft / s.clientWidth)); }}>
        {shown.map((p, i) => <img key={p} className={i === at ? 'on' : ''} src={src(p)} alt={`${name}, photo ${i + 1}`} loading={i ? 'lazy' : 'eager'} />)}
      </div>
      <div className="over"><div className="wrap">
        <p className="nm" aria-hidden="true"><span>{name}</span></p>
        <span className="count">{at + 1} / {shown.length}</span>
        <div>
          <div className="tools">
            <button className="ib" onClick={() => setStop(!stop)} aria-label={stop ? (fr ? 'Lecture' : 'Play') : 'Pause'}><Icon name={stop ? 'play' : 'pause'} /></button>
            <button className="btn" onClick={onAll}>{fr ? 'Tout afficher' : 'Show all'} {photos.length}</button>
          </div>
          <div className="thumbs" onAnimationEnd={(e) => { if (e.animationName === 'run') setAt((at + 1) % shown.length); }}>
            {shown.map((p, i) => (
              <button key={p} className={i === at ? 'on' : ''} onClick={() => { setAt(i); setStop(true); }} aria-label={`Photo ${i + 1}`}><img src={src(p)} alt="" /></button>
            ))}
          </div>
        </div>
      </div></div>
    </div>
  );
}

export default function Home({ site, nights, stay, setStay, lang, onRequest }: {
  site: Site; nights: Nights | null | 'none'; stay: Stay; setStay: (s: Stay) => void; lang: Lang; onRequest: () => void;
}) {
  const fr = lang === 'fr';
  const T = (f: string, e: string) => (fr ? f : e);
  const c = site.content;
  const tx = (t: Text) => t[lang];
  const src = (id: string) => photoUrl(site.slug, id);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [end, setEnd] = useState<'from' | 'to'>('from');
  const fields = useRef<HTMLDivElement>(null);
  const topics = useSeen<HTMLElement>(), area = useSeen<HTMLElement>();
  const ready = nights instanceof Map ? nights : null;
  const chosen = !!(ready && stay.from && stay.to);
  const sum = ready && bill(ready, stay, site.cleaning_fee);
  const many = (n: number, f: string, e: string) => `${n} ${T(f, e)}${n > 1 ? 's' : ''}`;
  const guests = c.children ? T(`${c.adults} adultes + ${c.children} enfants`, `${c.adults} adults + ${c.children} children`) : many(c.adults, 'voyageur', 'guest');
  const rating = (n: number) => n.toFixed(2).replace('.', fr ? ',' : '.');
  const openDates = (e: 'from' | 'to') => { if (ready) { setEnd(e); setPanel('dates'); } };
  const more = (p: Panel, label: string) => <button className="btn soft" onClick={() => setPanel(p)}>{label}</button>;
  const all = T('Tout afficher', 'Show all');
  const list = (items: ReactNode[]) => <ul className="plain">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;
  const close = T('Fermer', 'Close');
  const next = chosen ? <button className="btn" onClick={onRequest}>{T('Demander', 'Request to book')}</button>
    : <button className="btn" disabled={!ready} onClick={() => openDates('from')}>{T('Choisir les dates', 'Select dates')}</button>;
  const noDates = nights === 'none' && <p className="sm mut" style={{ marginTop: 8 }}>{T('Dates indisponibles, réessayez plus tard', 'Dates unavailable, try again later')}</p>;
  const know = (icon: string, title: string, text: string, open?: Panel) => (
    <li key={title}><Icon name={icon} /><div><b>{title}</b><p className="mut">{text}</p></div>
      {open && <button className="ib" onClick={() => setPanel(open)} aria-label={`${T('Afficher', 'Show')}: ${title}`}><Icon name="right" /></button>}</li>
  );

  return <>
    <div className="listing">
      {c.photos.length > 0 ? <Hero name={c.name} photos={c.photos} src={src} lang={lang} onAll={() => setPanel('photos')} /> : <div className="hero" />}
      <div className="wrap"><div className="cols"><div>
        <div className="head">
          <h1>{tx(c.title)}</h1>
          <p className="mut">{T('Logement entier', 'Entire home')} · {c.town}, France</p>
          <p className="mut">{guests} · {many(c.bedrooms, 'chambre', 'bedroom')} · {many(c.beds, 'lit', 'bed')} · {many(c.baths, 'salle', 'bath')}{fr ? ' de bain' : ''}</p>
        </div>
        {c.airbnb && <section className="stats">
          <div><b>{rating(c.airbnb.rating)}</b><span className="stars" aria-hidden="true">{[1, 2, 3, 4, 5].map((n) => <Icon key={n} name="star" />)}</span></div>
          <div>{T('Noté sur', 'Rated on')}&nbsp;Airbnb</div>
          <div><b>{c.airbnb.reviews}</b><span className="sm">{T('avis', 'reviews')}</span></div>
        </section>}
        <section><ul className="hi">
          {c.highlights.map((h) => <li key={h.title.en}><Icon name={h.icon} /><div><h3>{tx(h.title)}</h3><p className="mut">{tx(h.text)}</p></div></li>)}
          <li>{c.host.photo && <img className="av" src={src(c.host.photo)} alt="" />}<div><h3>{T('Hôte : ', 'Hosted by ')}{c.host.name}</h3><p className="mut">{T('Répond sous 24 heures', 'Answers within 24 hours')}</p></div></li>
        </ul></section>
        <section><p className="lead">{tx(c.intro)}</p>{c.more.length > 0 && more('text', T('Afficher plus', 'Show more'))}</section>
        <div className="pair">
          {c.topics.length > 0 && <section ref={topics.ref} className={topics.className}><h2>{T('Avis', 'Reviews')}</h2>
            <ul className="tags">{c.topics.slice(0, 5).map((t, n) => (
              <li key={t.label.en}><span>{tx(t.label)}</span><i style={{ ['--v' as string]: t.count / Math.max(...c.topics.map((x) => x.count)), ['--n' as string]: n }} /><span className="mut">{t.count}</span></li>
            ))}</ul>{more('topics', all)}</section>}
          {c.features.length > 0 && <section><h2>{T('Équipements', 'Features')}</h2>
            <ul className="am">{c.features.map((f) => <li key={f.label.en}><Icon name={f.icon} />{tx(f.label)}</li>)}</ul>
            {c.amenities.length > 0 && more('amenities', `${all} ${c.amenities.reduce((n, g) => n + g.items.length, 0)}`)}</section>}
        </div>
        {c.sleeping.length > 0 && <section><h2>{T('Couchages', 'Sleeping')}</h2><ul className="sleep">{c.sleeping.map((s, i) => (
          <li key={i}>{s.photo && <div><img src={src(s.photo)} alt="" loading="lazy" /></div>}<h3>{tx(s.room)}</h3><p className="mut sm">{tx(s.beds)}</p></li>
        ))}</ul></section>}
        <section ref={area.ref} className={area.className}><h2>{T('Emplacement', 'Location')}</h2>
          {c.map && <div className="map"><img src={src(c.map)} alt={`${T('Carte', 'Map')}: ${c.town}`} loading="lazy" /><span className="pin"><Icon name="pin" /></span>
            <a className="osm" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a></div>}
          <p className="mut" style={{ marginTop: 12 }}>{T('Adresse exacte envoyée après la réservation', 'Exact address sent after booking')}</p></section>
        <section><h2>{T('Votre hôte', 'Your host')}</h2>
          <div className="host">{c.host.photo && <img src={src(c.host.photo)} alt={c.host.name} loading="lazy" />}<div><h3>{c.host.name}</h3><dl>
            {c.host.reviews > 0 && <div><dd>{c.host.reviews}</dd><dt>{T('Avis', 'Reviews')}</dt></div>}
            {c.host.rating > 0 && <div><dd>{rating(c.host.rating)}</dd><dt>{T('Note', 'Rating')}</dt></div>}
            {c.host.years > 0 && <div><dd>{c.host.years}</dd><dt>{T('Ans d’expérience', 'Years hosting')}</dt></div>}
          </dl></div></div>
          <p className="mut" style={{ marginTop: 8 }}>{c.professional ? T('Annonce proposée par un professionnel', 'Offered by a professional') : T('Annonce proposée par un particulier', 'Offered by an individual')}</p></section>
        <section><button className="line" disabled={!ready} onClick={() => openDates('from')}><h2>{T('Disponibilités', 'Availability')}</h2><Icon name="right" /></button></section>
      </div>
      <aside className="card stick">
        {chosen ? <p><span className="big">{euros(Math.round(sum!.rent / sum!.nights), lang)}</span> <span className="mut">{T('par nuit', 'per night')}</span></p>
          : <p className="big">{T('Ajoutez vos dates pour voir le prix', 'Add dates for prices')}</p>}
        <div ref={fields}><DateFields stay={stay} lang={lang} active={panel === 'dates' ? end : undefined} onPick={openDates} /></div>
        {chosen && <Bill {...sum!} cleaning={site.cleaning_fee} lang={lang} />}
        {next}{noDates}
        {chosen && <p className="sm mut" style={{ marginTop: 8 }}>{T('Rien à payer maintenant', 'No payment now')}</p>}
      </aside></div></div>
      <section className="band"><div className="wrap"><h2>{T('À savoir', 'Things to know')}</h2><ul className="know">
        {know('clock', 'Confirmation', T('L’hôte répond sous 24 heures', 'Host answers within 24 hours'))}
        {know('door', T('Arrivée', 'Check in'), tx(c.arrival))}
        {c.rules.length > 0 && know('rules', T('Règlement', 'House rules'), c.rules.slice(0, 2).map(tx).join(', '), 'rules')}
        {know('shield', T('Sécurité', 'Safety'), tx(c.safety))}
        {know('cancel', T('Annulation', 'Cancellation'), T('Remboursé jusqu’à 1 mois avant', 'Full refund until 1 month before'))}
        {site.deposit > 0 && know('card', T('Caution', 'Deposit'), `${euros(site.deposit, lang)}, ${T('rendue le lendemain du départ', 'released the day after departure')}`)}
        {know('file', T('Enregistrement', 'Registration'), c.registration ?? T('Numéro à renseigner', 'Number to be entered'))}
      </ul><button className="link legal" onClick={() => setPanel('legal')}>{T('Mentions légales et données personnelles', 'Legal notice and privacy')}</button></div></section>
    </div>
    <div className="bar">{chosen
      ? <button className="when" onClick={() => openDates('from')} aria-label={T('Changer les dates', 'Change dates')}>
        <b>{euros(sum!.total, lang)}</b><span className="sm mut">{day(stay.from!, lang)} – {day(stay.to!, lang)}</span></button>
      : <div>{T('Dates pour voir le prix', 'Add dates for prices')}</div>}{next}</div>

    {panel === 'dates' && ready && <DatePicker nights={ready} stay={stay} onChange={setStay} cleaning={site.cleaning_fee} minNights={site.min_nights} lang={lang}
      start={end} beside={fields} onClose={() => setPanel(null)} />}
    {panel === 'text' && <Sheet kind="text" title={T('Le logement', 'The home')} closeLabel={close} onClose={() => setPanel(null)}>{list([c.intro, ...c.more].map(tx))}</Sheet>}
    {panel === 'topics' && <Sheet kind="tags" title={T('Avis', 'Reviews')} closeLabel={close} onClose={() => setPanel(null)}>
      {list(c.topics.map((t) => <span className="kv"><span>{tx(t.label)}</span><span className="mut">{t.count}</span></span>))}</Sheet>}
    {panel === 'amenities' && <Sheet kind="am" title={T('Équipements', 'Features')} closeLabel={close} onClose={() => setPanel(null)}>
      {c.amenities.map((g) => <div key={g.group.en}><h3>{tx(g.group)}</h3>{list(g.items.map(tx))}</div>)}</Sheet>}
    {panel === 'rules' && <Sheet kind="rules" title={T('Règlement', 'House rules')} closeLabel={close} onClose={() => setPanel(null)}>{list(c.rules.map(tx))}</Sheet>}
    {panel === 'legal' && <Sheet kind="text" title={T('Mentions légales', 'Legal notice')} closeLabel={close} onClose={() => setPanel(null)}>
      {legal(site, lang).map(([title, lines]) => <div key={title}><h3>{title}</h3>{list(lines)}</div>)}</Sheet>}
    {panel === 'photos' && <Sheet kind="photos" title="Photos" closeLabel={close} onClose={() => setPanel(null)}>
      <div className="allph">{c.photos.map((p, i) => <img key={p} src={src(p)} alt={`${c.name}, photo ${i + 1}`} loading="lazy" />)}</div></Sheet>}
  </>;
}
