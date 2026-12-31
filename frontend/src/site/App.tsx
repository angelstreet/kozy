import { useCallback, useEffect, useMemo, useState } from 'react';
import Answer from './Answer';
import { link, load, type Lang, type Night, type Site, type StayRequest } from './api';
import Pay from './Pay';
import Home from './Home';
import Icon from './icons';
import Request from './Request';
import { slugOf, type Nights, type Stay } from './stay';

const remembered = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const remember = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };

export default function App() {
  const slug = useMemo(() => slugOf(location), []);
  const [site, setSite] = useState<Site | null | 'none'>(null);
  const [nights, setNights] = useState<Nights | null | 'none'>(null);
  const [request, setRequest] = useState<StayRequest | null>(null); // opened from an email
  const [asking, setAsking] = useState(false); // the request form, one step after the home page
  const [stay, setStay] = useState<Stay>({ from: null, to: null });
  const [lang, setLang] = useState<Lang>(() => (remembered('site_lang') ?? navigator.language.slice(0, 2)) === 'fr' ? 'fr' : 'en');
  const [dark, setDark] = useState(() => remembered('site_dark') === '1'); // light unless the visitor asks for dark

  const readNights = useCallback(() => load<{ nights: Night[] }>(slug, '/nights')
    .then((r) => setNights(r.nights.length ? new Map(r.nights.map((n) => [n.date, n])) : 'none')).catch(() => setNights('none')), [slug]);
  useEffect(() => {
    if (!slug) { setSite('none'); return; }
    if (link.token) { load<StayRequest>(slug, `/requests/${encodeURIComponent(link.token)}`).then(setRequest).catch(() => setSite('none')); return; }
    load<Site>(slug).then(setSite).catch(() => setSite('none'));
    readNights();
  }, [slug, readNights]);
  useEffect(() => { // the browser's own Back button leaves the form
    const back = () => { setAsking(false); scrollTo(0, 0); };
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, []);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  useEffect(() => { document.documentElement.className = dark ? 'dark' : ''; }, [dark]);
  useEffect(() => {
    if (request) document.title = request.home;
    else if (site && site !== 'none') document.title = `${site.content.name}, ${site.content.town}`;
  }, [site, request]);

  const fr = lang === 'fr';
  if (!site && !request) return <main aria-busy="true" />;
  if (site === 'none') {
    return <main><div className="wrap narrow" style={{ paddingTop: 64 }}><h1>{fr ? 'Ce site n’est pas en ligne' : 'This website is not online'}</h1>
      <p className="mut" style={{ marginTop: 8 }}>{fr ? 'Vérifiez l’adresse ou réessayez plus tard.' : 'Check the address or try again later.'}</p></div></main>;
  }
  const draft = request ? request.test : site && !site.live;
  return <>
    <header className={request || asking ? undefined : 'home'}><div className="wrap">
      <b>{request?.home ?? site!.content.name}</b>
      {draft && <span className="draft">{request ? 'Test' : fr ? 'Aperçu, pas en ligne' : 'Preview, not online'}</span>}
      <button className="ib" title={fr ? 'English' : 'Français'} aria-label={fr ? 'English' : 'Français'}
        onClick={() => { const next = fr ? 'en' : 'fr'; setLang(next); remember('site_lang', next); }}><Icon name="globe" /></button>
      <button className="ib" title={fr ? 'Thème' : 'Theme'} aria-label={fr ? 'Thème' : 'Theme'}
        onClick={() => { setDark(!dark); remember('site_dark', dark ? '0' : '1'); }}><Icon name={dark ? 'sun' : 'moon'} /></button>
    </div></header>
    <main>{request?.role === 'guest' && ['approved', 'booking', 'confirmed'].includes(request.status) ? <Pay slug={slug} request={request} onChange={setRequest} lang={lang} />
      : request ? <Answer slug={slug} request={request} onChange={setRequest} lang={lang} />
      : asking && nights instanceof Map ? <Request site={site!} nights={nights} stay={stay} setStay={setStay} lang={lang} onBack={() => history.back()} onStale={readNights} />
        : <Home site={site!} nights={nights} stay={stay} setStay={setStay} lang={lang} onRequest={() => { history.pushState(null, ''); setAsking(true); scrollTo(0, 0); }} />}</main>
  </>;
}
