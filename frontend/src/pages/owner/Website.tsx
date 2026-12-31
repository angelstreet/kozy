import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, ChevronLeft, Clock, ExternalLink, ImagePlus, Loader2, Trash2, X } from 'lucide-react';
import { apiFetch } from '@/api';
import { API_BASE } from '@/apiBase';
import FormField from '@/components/FormField';
import { fromLines, linesOf, move, newWebsite, type Website, type WebsiteDraft } from '@/components/website';
import { useApp } from '@/contexts/AppContext';
import { useProperties } from '@/hooks/useProperties';
import type { SiteContent } from '@/site/api';

const AREA = 'w-full px-3 py-2 rounded-xl border border-line bg-surface text-ink outline-none focus:ring-2 focus:ring-accent';

type Lines = { fr: string; en: string };
interface Edits { draft: WebsiteDraft; rules: Lines; more: Lines; fresh: Record<string, string> }
/** Edits not saved yet, by home: they survive a look at another home or page. */
const unsaved = new Map<number, Edits>();
const keyOf = (draft: WebsiteDraft, rules: Lines, more: Lines) => JSON.stringify([draft, rules, more]);

/** Phone photos are far bigger than a page needs. */
async function shrink(file: File): Promise<Blob> {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('photo'))), 'image/jpeg', 0.82));
}

/** Owner: the public booking website of each home. Off until the owner turns it on. */
export default function WebsitePage() {
  const { lang } = useApp();
  const fr = lang === 'fr';
  const { properties } = useProperties();
  const [pid, setPid] = useState<number | null>(null);
  useEffect(() => { if (!pid && properties.length) setPid(properties[0].id); }, [properties, pid]);
  const property = properties.find((p) => p.id === pid);
  return (
    <div className="max-w-[720px] mx-auto">
      <div className="px-2 h-14 flex items-center gap-1 border-b border-line">
        <Link to="/more" className="icon-btn" aria-label={fr ? 'Retour' : 'Back'}><ChevronLeft size={20} /></Link>
        <h1 className="font-semibold">{fr ? 'Sites de réservation' : 'Booking websites'}</h1>
      </div>
      <div className="p-4 space-y-4">
        {properties.length > 1 && (
          <div className="grid gap-1 p-1 rounded-xl bg-surface border border-line" style={{ gridTemplateColumns: `repeat(${properties.length}, minmax(0, 1fr))` }} role="group" aria-label={fr ? 'Logement' : 'Property'}>
            {properties.map((p) => (
              <button key={p.id} aria-pressed={pid === p.id} onClick={() => setPid(p.id)}
                className={`min-h-[44px] rounded-[9px] text-sm font-semibold truncate px-2 ${pid === p.id ? 'bg-tint text-accent' : 'text-muted'}`}>{p.name}</button>
            ))}
          </div>
        )}
        {property && <Editor key={property.id} id={property.id} name={property.name} fr={fr} />}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="card p-4 space-y-4"><h2 className="section-title">{title}</h2>{children}</section>;
}

interface Asked { id: string; status: Exclude<keyof typeof STATES, 'refused'>; test: boolean; name: string; from: string; to: string; total: number; deposit: string | null; page: string }
const STATES = {
  pending: { fr: 'À répondre', en: 'To answer', icon: Clock }, approved: { fr: 'Acceptée', en: 'Approved', icon: Check },
  declined: { fr: 'Refusée', en: 'Declined', icon: X }, expired: { fr: 'Sans réponse', en: 'Not answered', icon: X }, lapsed: { fr: 'Non payée', en: 'Not paid', icon: X },
  booking: { fr: 'Paiement', en: 'Paying', icon: Clock }, confirmed: { fr: 'Payée', en: 'Paid', icon: Check },
  refused: { fr: 'Sans caution', en: 'No deposit', icon: X },
  gone: { fr: 'Dates prises', en: 'Dates taken', icon: X }, failed: { fr: 'Non aboutie', en: 'Failed', icon: X },
};

/** Who asked to stay; a row opens the same page as the email. */
function Requests({ id, fr }: { id: number; fr: boolean }) {
  const [asked, setAsked] = useState<Asked[] | null | 'failed'>(null);
  useEffect(() => {
    apiFetch(`/properties/${id}/site/requests`).then(async (r) => { if (!r.ok) throw new Error(); setAsked((await r.json()).requests); }).catch(() => setAsked('failed'));
  }, [id]);
  if (asked === 'failed') return <p className="text-sm text-danger">{fr ? 'Les demandes n’ont pas pu être chargées.' : 'The requests could not be loaded.'}</p>;
  if (!asked?.length) return null;
  const root = API_BASE.replace(/\/api$/, '');
  const day = (d: string) => new Date(d).toLocaleDateString(fr ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <Section title={fr ? 'Demandes' : 'Requests'}>
      <ul className="divide-y divide-line">{asked.map((r) => {
        const state = STATES[r.deposit === 'refused' ? 'refused' : r.status], Shape = state.icon;
        return (
          <li key={r.id}><a href={`${root}${r.page}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 min-h-[44px] text-sm whitespace-nowrap">
            <span className="flex-1 min-w-0 truncate font-semibold" title={r.name}>{r.name}{r.test && <span className="text-muted font-normal"> · test</span>}</span>
            <span className="text-muted">{day(r.from)} – {day(r.to)}</span>
            <span className="hidden sm:inline tabular-nums w-16 text-right">{r.total} €</span>
            <span className={`flex items-center gap-1 sm:w-28 ${r.status === 'pending' ? 'text-accent font-semibold' : r.deposit === 'refused' ? 'text-danger' : 'text-muted'}`}><Shape size={16} aria-hidden />{state[fr ? 'fr' : 'en']}</span>
          </a></li>
        );
      })}</ul>
    </Section>
  );
}

function Editor({ id, name, fr }: { id: number; name: string; fr: boolean }) {
  const T = (f: string, e: string) => (fr ? f : e);
  const [saved, setSaved] = useState<Website | null>(null);
  const [draft, setDraft] = useState<WebsiteDraft | null>(null);
  const [rules, setRules] = useState({ fr: '', en: '' });
  const [more, setMore] = useState({ fr: '', en: '' });
  const [fresh, setFresh] = useState<Record<string, string>>({}); // photos added since the last save, as local previews
  const [busy, setBusy] = useState<'' | 'save' | 'photo' | 'switch'>('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [base, setBase] = useState(''); // what is stored, to know if something changed
  const [failed, setFailed] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const show = useCallback((site: Website | null) => {
    const { enabled: _on, preview_token: _token, own_address: _own, ...rest } = site ?? { ...newWebsite(name), enabled: false, preview_token: '', own_address: null };
    setSaved(site);
    setDraft(rest);
    const r = { fr: linesOf(rest.content.rules, 'fr'), en: linesOf(rest.content.rules, 'en') };
    const m = { fr: linesOf(rest.content.more, 'fr'), en: linesOf(rest.content.more, 'en') };
    setRules(r);
    setMore(m);
    setBase(keyOf(rest, r, m));
  }, [name]);
  useEffect(() => {
    apiFetch(`/properties/${id}/site`).then(async (r) => { if (!r.ok) throw new Error(); show((await r.json()).site);
      const mine = unsaved.get(id);
      if (mine) { setDraft(mine.draft); setRules(mine.rules); setMore(mine.more); setFresh(mine.fresh); }
    }).catch(() => setFailed(true));
  }, [id, show]);

  const changed = !!draft && keyOf(draft, rules, more) !== base;
  useEffect(() => {
    if (!draft) return;
    if (changed) unsaved.set(id, { draft, rules, more, fresh }); else unsaved.delete(id);
  }, [id, changed, draft, rules, more, fresh]);
  useEffect(() => {
    if (!changed) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  if (failed) return <p className="text-sm text-danger">{T('Le site n’a pas pu être chargé. Rechargez la page.', 'The website could not be loaded. Reload the page.')}</p>;
  if (!draft) return <div className="flex justify-center pt-10"><Loader2 className="animate-spin text-muted" size={24} aria-label={T('Chargement', 'Loading')} /></div>;

  const c = draft.content;
  const set = (change: Partial<WebsiteDraft>) => { setNote(null); setDraft({ ...draft, ...change }); };
  const setC = (change: Partial<SiteContent>) => set({ content: { ...c, ...change } });
  const LABELS: Record<string, string> = {
    slug: T('adresse', 'address'), title: T('titre', 'title'), name: T('nom', 'name'), town: T('ville', 'town'), region: T('région', 'region'), intro: T('présentation', 'introduction'),
    more: T('description', 'description'), rules: T('règlement', 'house rules'), arrival: T('arrivée', 'arrival'), safety: T('sécurité', 'safety'), host: T('hôte', 'host'),
    home_address: T('adresse du logement (page du logement)', 'home address (the home’s page)'), pool: T('piscine', 'pool'), contact: T('e-mail de contact', 'contact email'),
    registration: T('numéro d’enregistrement', 'registration number'), photos: 'photos', smoobu: 'Smoobu', payment: T('compte Stripe', 'Stripe account'), discount: T('remise', 'discount'), cleaning_fee: T('ménage', 'cleaning fee'),
    deposit: T('caution', 'deposit'), min_nights: T('nuits minimum', 'minimum nights'), adults: T('adultes', 'adults'), children: T('enfants', 'children'),
  };
  const names = (fields: string[] = []) => fields.map((f) => LABELS[f] ?? f).join(', ');
  const unreachable = T('Pas de réponse. Réessayez.', 'No answer. Try again.');

  const refusal = (error: string, fields?: string[]) =>
    error === 'slug_taken' ? T('Cette adresse est déjà prise.', 'This address is already taken.')
      : !fields?.length ? unreachable : (error === 'incomplete' ? T('Il manque : ', 'Missing: ') : T('À vérifier : ', 'To check: ')) + names(fields);

  const save = async (): Promise<boolean> => {
    const lists = { rules: fromLines(rules.fr, rules.en), more: fromLines(more.fr, more.en) };
    const uneven = (['rules', 'more'] as const).filter((k) => !lists[k]);
    if (uneven.length) { setNote({ ok: false, text: T('Même nombre de lignes dans les deux langues : ', 'Same number of lines in both languages: ') + names(uneven) }); return false; }
    setBusy('save');
    try {
      const res = await apiFetch(`/properties/${id}/site`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...draft, content: { ...c, rules: lists.rules, more: lists.more } }),
      });
      const body = await res.json();
      if (res.ok) { show(body.site); setNote({ ok: true, text: T('Enregistré', 'Saved') }); return true; }
      else setNote({ ok: false, text: refusal(body.error, body.fields) });
    } catch { setNote({ ok: false, text: unreachable }); } finally { setBusy(''); }
    return false;
  };
  const turn = async () => {
    const on = !saved!.enabled;
    if (on && changed && !(await save())) return;
    setBusy('switch');
    try {
      const res = await apiFetch(`/properties/${id}/site/enabled`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: on }) });
      const body = await res.json();
      if (res.ok) { setSaved((s) => s && { ...s, enabled: body.enabled }); setNote(null); }
      else setNote({ ok: false, text: refusal(body.error, body.fields) });
    } catch { setNote({ ok: false, text: unreachable }); } finally { setBusy(''); }
  };
  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy('photo');
    const added: string[] = [], previews: Record<string, string> = {};
    let bad = 0;
    for (const f of files) {
      try {
        const blob = await shrink(f);
        const res = await apiFetch(`/properties/${id}/site/photos`, { method: 'POST', body: blob });
        if (!res.ok) throw new Error();
        const { id: photo } = await res.json();
        added.push(photo);
        previews[photo] = URL.createObjectURL(blob);
      } catch { bad++; }
    }
    setFresh((old) => ({ ...old, ...previews }));
    setDraft((d) => d && { ...d, content: { ...d.content, photos: [...d.content.photos, ...added] } });
    setNote(bad ? { ok: false, text: T(`${bad} photo(s) non ajoutée(s)`, `${bad} photo(s) not added`) } : null);
    setBusy('');
  };

  const number = (label: string, value: number, change: (n: number) => void, max: number, min = 0) => (
    <FormField label={label} type="number" inputMode="numeric" min={min} max={max} value={String(value)} onValue={(v) => change(Math.round(Number(v)) || 0)} />
  );
  const both = (label: string, key: 'title' | 'intro' | 'arrival' | 'safety') => (
    <div className="grid sm:grid-cols-2 gap-3">
      <FormField label={`${label} (FR)`} value={c[key].fr} onValue={(v) => setC({ [key]: { ...c[key], fr: v } })} />
      <FormField label={`${label} (EN)`} value={c[key].en} onValue={(v) => setC({ [key]: { ...c[key], en: v } })} />
    </div>
  );
  const lines = (label: string, value: { fr: string; en: string }, change: (v: { fr: string; en: string }) => void) => (
    <div className="grid sm:grid-cols-2 gap-3">
      {(['fr', 'en'] as const).map((l) => (
        <label key={l} className="block text-sm font-medium">{label} ({l.toUpperCase()})
          <textarea rows={4} className={`${AREA} mt-1 font-normal`} value={value[l]} title={T('Une ligne par élément', 'One line per item')} onChange={(e) => { setNote(null); change({ ...value, [l]: e.target.value }); }} />
        </label>
      ))}
    </div>
  );
  const address = saved && (saved.own_address ?? `${API_BASE.replace(/\/api$/, '')}/site/${saved.slug}`);
  const photo = (p: string) => fresh[p] ?? `${API_BASE}/site/${saved?.slug}/photo/${p}?preview=${saved?.preview_token}`;

  return <>
    {saved && (
      <section className="card p-4 flex items-center gap-3 flex-wrap">
        <p className="basis-full sm:basis-0 sm:flex-1 font-semibold">{saved.enabled ? T('En ligne', 'Online') : T('Pas en ligne', 'Not online')}</p>
        <a className="btn-secondary" href={saved.enabled ? address! : `${address}?preview=${saved.preview_token}`} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={16} aria-hidden />{saved.enabled ? T('Ouvrir', 'Open') : T('Aperçu', 'Preview')}</a>
        <button className="btn-secondary" disabled={!!busy} onClick={turn}>{saved.enabled ? T('Mettre hors ligne', 'Take offline') : changed ? T('Enregistrer et mettre en ligne', 'Save and put online') : T('Mettre en ligne', 'Put online')}</button>
      </section>
    )}
    {saved && <Requests id={id} fr={fr} />}
    <fieldset disabled={busy === 'save'} className="space-y-4 min-w-0">
    <Section title={T('Adresse et prix', 'Address and prices')}>
      <FormField label={T('Adresse du site', 'Website address')} value={draft.slug} maxLength={40} onValue={(v) => set({ slug: v.toLowerCase() })} />
      <div className="grid grid-cols-2 gap-3">
        {number(T('Remise Smoobu (%)', 'Below Smoobu (%)'), draft.discount, (n) => set({ discount: n }), 30)}
        {number(T('Ménage (€)', 'Cleaning fee (€)'), draft.cleaning_fee, (n) => set({ cleaning_fee: n }), 1000)}
        {number(T('Caution (€)', 'Deposit (€)'), draft.deposit, (n) => set({ deposit: n }), 5000)}
        {number(T('Nuits minimum', 'Minimum nights'), draft.min_nights, (n) => set({ min_nights: n }), 60, 1)}
      </div>
    </Section>
    <Section title="Photos">
      <ul className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {c.photos.map((p, i) => (
          <li key={p} className="rounded-xl border border-line overflow-hidden">
            <img src={photo(p)} alt={`Photo ${i + 1}`} className="w-full aspect-[4/3] object-cover" />
            <div className="flex justify-between">
              <button className="icon-btn" disabled={!i} onClick={() => setC({ photos: move(c.photos, i, -1) })} aria-label={T('Avancer', 'Move earlier')}><ArrowLeft size={16} /></button>
              <button className="icon-btn text-danger" onClick={() => setC({ photos: c.photos.filter((x) => x !== p) })} aria-label={T('Retirer', 'Remove')}><Trash2 size={16} /></button>
              <button className="icon-btn" disabled={i === c.photos.length - 1} onClick={() => setC({ photos: move(c.photos, i, 1) })} aria-label={T('Reculer', 'Move later')}><ArrowRight size={16} /></button>
            </div>
          </li>
        ))}
      </ul>
      <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => { addPhotos(e.target.files).finally(() => { if (file.current) file.current.value = ''; }); }} />
      <button className="btn-secondary" disabled={!!busy} onClick={() => file.current?.click()}>
        {busy === 'photo' ? <Loader2 className="animate-spin" size={16} aria-hidden /> : <ImagePlus size={16} aria-hidden />}{T('Ajouter des photos', 'Add photos')}</button>
    </Section>
    <Section title={T('Logement', 'Home')}>
      <FormField label={T('Nom', 'Name')} value={c.name} maxLength={40} onValue={(v) => setC({ name: v })} />
      {both(T('Titre', 'Title'), 'title')}
      <div className="grid grid-cols-2 gap-3">
        <FormField label={T('Ville', 'Town')} value={c.town} onValue={(v) => setC({ town: v })} />
        <FormField label={T('Région', 'Region')} value={c.region} onValue={(v) => setC({ region: v })} />
        {number(T('Adultes', 'Adults'), c.adults, (n) => setC({ adults: n }), 30, 1)}
        {number(T('Enfants', 'Children'), c.children, (n) => setC({ children: n }), 20)}
        {number(T('Chambres', 'Bedrooms'), c.bedrooms, (n) => setC({ bedrooms: n }), 20)}
        {number(T('Lits', 'Beds'), c.beds, (n) => setC({ beds: n }), 40, 1)}
      </div>
      {both(T('Présentation', 'Introduction'), 'intro')}
      {lines('Description', more, setMore)}
    </Section>
    <Section title={T('Séjour', 'Stay')}>
      {both(T('Arrivée', 'Arrival'), 'arrival')}
      {lines(T('Règlement', 'House rules'), rules, setRules)}
      {both(T('Sécurité', 'Safety'), 'safety')}
      <label className="block text-sm font-medium" title={T('Écrit dans le contrat', 'Written in the contract')}>{T('Protection de la piscine', 'Pool protection')}
        <select className={`${AREA} mt-1 font-normal min-h-[44px]`} value={c.pool ?? ''} onChange={(e) => setC({ pool: (e.target.value || undefined) as SiteContent['pool'] })}>
          <option value="">{T('À choisir', 'To choose')}</option>
          <option value="none">{T('Pas de piscine', 'No pool')}</option>
          <option value="barrier">{T('Barrière', 'Barrier')}</option>
          <option value="cover">{T('Couverture', 'Cover')}</option>
          <option value="shelter">{T('Abri', 'Shelter')}</option>
          <option value="alarm">{T('Alarme', 'Alarm')}</option>
        </select></label>
    </Section>
    <Section title={T('Hôte', 'Host')}>
      <FormField label={T('Nom affiché', 'Name shown')} value={c.host.name} maxLength={40} onValue={(v) => setC({ host: { ...c.host, name: v } })} />
      <FormField label={T('E-mail de contact', 'Contact email')} type="email" value={c.contact ?? ''} maxLength={120}
        hint={T('Visible sur le site, obligatoire', 'Shown on the site, needed to go online')} onValue={(v) => setC({ contact: v.trim() || undefined })} />
      <FormField label={T('Numéro d’enregistrement', 'Registration number')} value={c.registration ?? ''} maxLength={40}
        hint={T('Obligatoire pour mettre en ligne', 'Needed to go online')} onValue={(v) => setC({ registration: v.trim() ? v : null })} />
      <label className="flex items-center gap-3 min-h-[44px] text-sm"><input type="checkbox" className="w-5 h-5" checked={c.professional} onChange={(e) => setC({ professional: e.target.checked })} />
        {T('Loueur professionnel', 'Professional host')}</label>
    </Section>
    </fieldset>
    <div className="sticky bottom-20 md:bottom-4 card p-3 pr-20 md:pr-3 flex items-center gap-3">
      <p role="status" className={`flex-1 min-w-0 text-sm ${note ? (note.ok ? 'text-accent' : 'text-danger') : 'text-muted'}`}>{note?.text ?? (changed ? T('Pas encore enregistré', 'Not saved yet') : '')}</p>
      <button className="btn-primary" disabled={!!busy} onClick={save}>{busy === 'save' && <Loader2 className="animate-spin" size={16} aria-hidden />}{saved ? T('Enregistrer', 'Save') : T('Créer le site', 'Create website')}</button>
    </div>
  </>;
}
