import { useState } from 'react';
import { link, load, requestPhotoUrl, send, type Lang, type StayRequest } from './api';
import Icon from './icons';
import Sheet from './Sheet';
import { day, euros, plus } from './stay';

const MAX_PHOTOS = 12;

/** Where the deposit stands, in a few words. */
export function depositLine(r: StayRequest, lang: Lang): string {
  const T = (f: string, e: string) => (lang === 'fr' ? f : e);
  const end = day(plus(r.to, 1), lang).replace(/ /g, '\u00a0');
  switch (r.held?.status ?? null) {
    case null: return `${T('Bloquée le', 'Held on')} ${day(plus(r.from, -1), lang)}`;
    case 'held': return `${T('Bloquée au', 'Held until')} ${end}`;
    case 'refused': return T('Refusée par la carte', 'Refused by the card');
    case 'released': return T('Libérée', 'Released');
    case 'waived': return T('Sans caution', 'Not needed');
    case 'keeping': return T('Retenue en cours', 'Being kept');
    case 'kept': return T(`${euros(r.held!.kept!, lang)} retenus`, `${euros(r.held!.kept!, lang)} kept`);
    case 'lost': return T('Blocage terminé, rien retenu', 'Hold ended, nothing kept');
    default: return T('Non bloquée', 'Not held');
  }
}

/** What was kept, why, and the photos: the same for the guest and the owner. */
export function Kept({ slug, request: r, lang }: { slug: string; request: StayRequest; lang: Lang }) {
  if (r.held?.status !== 'kept' && r.held?.status !== 'keeping') return null;
  return <>
    <p className="said">{r.held.reason}</p>
    <div className="ph">{r.held.photos.map((id) => (
      <a key={id} href={requestPhotoUrl(slug, id)} target="_blank" rel="noopener noreferrer"><img src={requestPhotoUrl(slug, id)} alt={lang === 'fr' ? 'Photo du dégât' : 'Photo of the damage'} /></a>
    ))}</div>
  </>;
}

/** Phone photos are far bigger than needed. */
async function shrink(file: File): Promise<string> {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.75);
}

/** The owner's choices: release everything, keep a part, or let the guest in without a deposit. */
export default function Deposit({ slug, request: r, onChange, lang }: { slug: string; request: StayRequest; onChange: (r: StayRequest) => void; lang: Lang }) {
  const T = (f: string, e: string) => (lang === 'fr' ? f : e);
  const [open, setOpen] = useState<'release' | 'keep' | 'waive' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [photos, setPhotos] = useState<number[] | null>(null);
  const [chosen, setChosen] = useState<number[]>([]);
  const held = r.held;
  if (!held) return null;

  const show = (what: 'release' | 'keep' | 'waive') => {
    setError(''); setOpen(what);
    if (what === 'keep' && !photos) load<{ photos: number[] }>(slug, `/requests/${link.token}/photos`).then((a) => setPhotos((now) => [...new Set([...(now ?? []), ...a.photos])])).catch(() => setPhotos((now) => now ?? []));
  };
  const decide = async (body: object) => {
    setBusy(true); setError('');
    const a = await send(slug, `/requests/${link.token}/deposit`, body);
    setBusy(false);
    if (a.request && (!a.error || a.error === 'closed')) { setOpen(null); onChange(a.request); return; }
    setError(a.error === 'busy' ? T('Mise à jour en cours. Réessayez dans une minute.', 'Being updated. Try again in a minute.') : T('Pas de réponse. Réessayez.', 'No answer. Try again.'));
  };
  const add = async (files: FileList | null) => {
    setBusy(true); setError('');
    for (const file of [...(files ?? [])].slice(0, MAX_PHOTOS - chosen.length)) {
      const a = await shrink(file).then((photo) => send(slug, `/requests/${link.token}/photos`, { photo })).catch(() => ({ error: 'photo' }));
      if (a.id) { setPhotos((now) => [a.id, ...(now ?? [])]); setChosen((now) => [...now, a.id]); }
      else setError(T('Photo non ajoutée. Réessayez.', 'Photo not added. Try again.'));
    }
    setBusy(false);
  };
  const toggle = (id: number) => setChosen((now) => (now.includes(id) ? now.filter((x) => x !== id) : now.length < MAX_PHOTOS ? [...now, id] : now));

  const euro = Number(amount), fits = /^\d+$/.test(amount) && euro >= 1 && euro <= r.deposit;
  const missing = !fits ? T(`Montant de 1 à ${r.deposit} €`, `Amount from 1 to ${r.deposit} €`) : reason.trim().length < 3 ? T('Raison à écrire', 'Write the reason') : !chosen.length ? T('Une photo au moins', 'At least one photo') : '';
  const problem = error && <p className="bad" role="alert">{error}</p>;
  const close = () => setOpen(null);

  return <>
    <Kept slug={slug} request={r} lang={lang} />
    {(held.release || held.keep) && <div className="two">
      {held.release && <button className={held.keep ? 'btn' : 'btn sec'} onClick={() => show('release')}><Icon name="check" />{T('Libérer la caution', 'Release the deposit')}</button>}
      {held.keep && <button className="btn sec" onClick={() => show('keep')}><Icon name="shield" />{T('Garder une partie', 'Keep a part')}</button>}
    </div>}
    {held.waive && held.status === 'refused' && <button className="btn sec" onClick={() => show('waive')}><Icon name="key" />{T('Accueillir sans caution', 'Let them in without it')}</button>}

    {(open === 'release' || open === 'waive') && (
      <Sheet kind="ask" title={open === 'release' ? T('Libérer la caution ?', 'Release the deposit?') : T('Accueillir sans caution ?', 'Let them in without a deposit?')} closeLabel={T('Fermer', 'Close')} onClose={close}>
        <p>{open === 'release' ? T(`${euros(r.deposit, lang)} rendus à ${r.first_name}, sans retour possible`, `${euros(r.deposit, lang)} back to ${r.first_name}, for good`)
          : T('Le code de la porte part sans caution', 'The door code goes out without a deposit')}</p>
        {problem}
        <button className="btn" disabled={busy} onClick={() => decide({ action: open })}>{open === 'release' ? T('Libérer', 'Release') : T('Envoyer le code', 'Send the code')}</button>
      </Sheet>
    )}
    {open === 'keep' && (
      <Sheet kind="keep" title={T('Garder une partie', 'Keep a part')} closeLabel={T('Fermer', 'Close')} onClose={close}>
        <div className="f">
          <label className="full">{T(`Montant, sur ${r.deposit} €`, `Amount, out of ${r.deposit} €`)}<input inputMode="numeric" value={amount} maxLength={5} onChange={(e) => setAmount(e.target.value.trim())} /></label>
          <label className="full">{T('Raison, envoyée au voyageur', 'Reason, sent to the guest')}<input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
        </div>
        <h3>{T('Photos du dégât', 'Photos of the damage')}</h3>
        {!!photos?.length && <div className="ph pick">{photos.map((id, n) => (
          <button key={id} type="button" aria-pressed={chosen.includes(id)} aria-label={`Photo ${n + 1}`} onClick={() => toggle(id)}>
            <img src={requestPhotoUrl(slug, id)} alt="" loading="lazy" />{chosen.includes(id) && <Icon name="check" />}</button>
        ))}</div>}
        <label className={`btn soft file ${busy ? 'off' : ''}`}><Icon name="camera" />{T('Ajouter des photos', 'Add photos')}
          <input type="file" accept="image/*" multiple disabled={busy} onChange={(e) => { add(e.target.files); e.target.value = ''; }} /></label>
        {problem}
        <button className="btn" disabled={busy || !!missing} onClick={() => decide({ action: 'keep', amount: euro, reason: reason.trim(), photos: chosen })}>
          {fits ? T(`Garder ${euros(euro, lang)}, libérer ${euros(r.deposit - euro, lang)}`, `Keep ${euros(euro, lang)}, release ${euros(r.deposit - euro, lang)}`) : T('Garder', 'Keep')}</button>
        {missing && <p className="mut" style={{ marginTop: 12 }}>{missing}</p>}
      </Sheet>
    )}
  </>;
}
