import { useEffect, useMemo, useState } from 'react';
import { load, type Lang, type Night, type Site } from './api';
import Home from './Home';
import Icon from './icons';
import { slugOf, type Nights, type Stay } from './stay';

const remembered = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const remember = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };

export default function App() {
  const slug = useMemo(() => slugOf(location), []);
  const [site, setSite] = useState<Site | null | 'none'>(null);
  const [nights, setNights] = useState<Nights | null | 'none'>(null);
  const [stay, setStay] = useState<Stay>({ from: null, to: null });
  const [lang, setLang] = useState<Lang>(() => (remembered('site_lang') ?? navigator.language.slice(0, 2)) === 'fr' ? 'fr' : 'en');
  const [dark, setDark] = useState(() => remembered('site_dark') === '1'); // light unless the visitor asks for dark

  useEffect(() => {
    if (!slug) { setSite('none'); return; }
    load<Site>(slug).then(setSite).catch(() => setSite('none'));
    load<{ nights: Night[] }>(slug, '/nights').then((r) => setNights(r.nights.length ? new Map(r.nights.map((n) => [n.date, n])) : 'none')).catch(() => setNights('none'));
  }, [slug]);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  useEffect(() => { document.documentElement.className = dark ? 'dark' : ''; }, [dark]);
  useEffect(() => { if (site && site !== 'none') document.title = `${site.content.name}, ${site.content.town}`; }, [site]);

  const fr = lang === 'fr';
  if (!site) return <main aria-busy="true" />;
  if (site === 'none') {
    return <main><div className="wrap narrow" style={{ paddingTop: 64 }}><h1>{fr ? 'Ce site n’est pas en ligne' : 'This website is not online'}</h1>
      <p className="mut" style={{ marginTop: 8 }}>{fr ? 'Vérifiez l’adresse ou réessayez plus tard.' : 'Check the address or try again later.'}</p></div></main>;
  }
  return <>
    <header className="home"><div className="wrap">
      <b>{site.content.name}</b>
      {!site.live && <span className="draft">{fr ? 'Aperçu, pas en ligne' : 'Preview, not online'}</span>}
      <button className="ib" title={fr ? 'English' : 'Français'} aria-label={fr ? 'English' : 'Français'}
        onClick={() => { const next = fr ? 'en' : 'fr'; setLang(next); remember('site_lang', next); }}><Icon name="globe" /></button>
      <button className="ib" title={fr ? 'Thème' : 'Theme'} aria-label={fr ? 'Thème' : 'Theme'}
        onClick={() => { setDark(!dark); remember('site_dark', dark ? '0' : '1'); }}><Icon name={dark ? 'sun' : 'moon'} /></button>
    </div></header>
    <main><Home site={site} nights={nights} stay={stay} setStay={setStay} lang={lang} /></main>
  </>;
}
