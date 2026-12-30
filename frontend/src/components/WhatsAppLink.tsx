import { apiFetch } from '@/api';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { enableAlerts } from '@/devicePush';
import { useVisiblePolling } from '@/hooks/useVisiblePolling';
import { AlertTriangle, CheckCircle2, Link2Off, Loader2, type LucideIcon } from 'lucide-react';
import { useCallback, useState } from 'react';

export interface WhatsAppState {
  senderOnline: boolean;
  state: 'off' | 'linking' | 'connected' | 'down' | 'logged_out';
  phone: string | null;
  qr: string | null;
  error: string | null;
}

/** It was linked and messages are not going out: the owner has something to do or to know. */
export const whatsAppBroken = (w: WhatsAppState | null) =>
  Boolean(w) && (w!.state === 'logged_out' || w!.state === 'down' || (w!.state === 'connected' && !w!.senderOnline));

/** Never linked, or linking was not finished: the owner can do it now. */
export const whatsAppToLink = (w: WhatsAppState | null) => Boolean(w?.senderOnline) && (w!.state === 'off' || w!.state === 'linking');

/** The owner's own WhatsApp: link it with a QR code, see whether it works, unlink it. */
export default function WhatsAppLink() {
  const { lang } = useApp();
  const { userId } = useAuth();
  const fr = lang === 'fr';
  const [link, setLink] = useState<WhatsAppState | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [unread, setUnread] = useState(false);

  const load = useCallback(async () => {
    const r = await apiFetch('/whatsapp/link').catch(() => null);
    if (r?.ok) { setLink(await r.json()); setUnread(false); } else setUnread(true);
  }, []);
  useVisiblePolling(load, link?.state === 'linking' ? 3_000 : 30_000);

  const change = async (method: 'POST' | 'DELETE') => {
    if (method === 'DELETE' && !confirm(fr ? 'Délier WhatsApp ? Les messages ne partiront plus.' : 'Unlink WhatsApp? Messages will stop.')) return;
    if (method === 'POST') enableAlerts(userId, lang, true).catch(() => {}); // to be told when the link drops
    setBusy(true); setFailed(false);
    const r = await apiFetch('/whatsapp/link', { method }).catch(() => null);
    if (r?.ok) setLink(await r.json()); else { setFailed(true); await load(); }
    setBusy(false);
  };

  if (!link && unread) return (
    <div className="card p-4" role="alert">
      <p className="text-sm font-semibold">{fr ? 'Votre WhatsApp' : 'Your WhatsApp'}</p>
      <p className="text-xs text-danger">{fr ? 'Kozy ne répond pas. Rechargez la page.' : 'Kozy is not answering. Reload the page.'}</p>
    </div>
  );
  if (!link) return <div className="card h-[76px]" aria-busy="true" />;

  const { state, senderOnline } = link;
  const offline = !senderOnline;
  const view: { icon: LucideIcon; cls: string; word: string; text: string } =
    offline ? { icon: AlertTriangle, cls: 'bg-warn-tint text-warn', word: fr ? 'Indisponible' : 'Unavailable', text: fr ? 'Le service d’envoi ne répond pas.' : 'The sending service is not answering.' }
    : state === 'connected' ? { icon: CheckCircle2, cls: 'bg-tint text-accent', word: fr ? 'Lié' : 'Linked', text: link.phone || '' }
    : state === 'down' ? { icon: AlertTriangle, cls: 'bg-warn-tint text-warn', word: fr ? 'Coupé' : 'Cut off', text: fr ? 'Reconnexion automatique en cours.' : 'Reconnecting by itself.' }
    : state === 'logged_out' ? { icon: Link2Off, cls: 'bg-danger-tint text-danger', word: fr ? 'Délié' : 'Link lost', text: fr ? 'Les messages attendent. Scannez à nouveau.' : 'Messages are waiting. Scan again.' }
    : state === 'linking' ? { icon: Loader2, cls: 'bg-soft text-muted', word: fr ? 'En cours' : 'Linking', text: fr ? 'Scannez le code avec votre téléphone.' : 'Scan the code with your phone.' }
    : { icon: Link2Off, cls: 'bg-soft text-muted', word: fr ? 'Non lié' : 'Not linked', text: link.error ? (fr ? 'Le lien n’a pas abouti. Réessayez.' : 'Linking did not finish. Try again.') : (fr ? 'Les messages partent de votre numéro.' : 'Messages go out from your number.') };
  const Icon = view.icon;
  const canLink = !offline && (state === 'off' || state === 'logged_out');
  const canUnlink = state === 'connected' || state === 'down' || state === 'linking';

  return (
    <div className="card p-4 space-y-4">
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold">{fr ? 'Votre WhatsApp' : 'Your WhatsApp'}</p>
          <p className="text-xs text-muted">{view.text}</p>
        </div>
        <span className={`pill ${view.cls}`} role="status"><Icon size={14} aria-hidden className={state === 'linking' && !offline ? 'animate-spin' : ''} />{view.word}</span>
      </div>

      {state === 'linking' && !offline && (
        <div className="flex flex-col sm:flex-row items-center gap-4">
          <div className="w-[240px] h-[240px] shrink-0 rounded-xl border border-line bg-soft grid place-items-center overflow-hidden">
            {link.qr
              ? <img src={link.qr} width={240} height={240} alt={fr ? 'Code QR à scanner avec WhatsApp' : 'QR code to scan with WhatsApp'} />
              : <Loader2 size={24} className="animate-spin text-muted" aria-label={fr ? 'Préparation du code' : 'Preparing the code'} />}
          </div>
          <ol className="text-sm space-y-2 list-decimal pl-5">
            <li>{fr ? 'Ouvrez WhatsApp sur votre téléphone.' : 'Open WhatsApp on your phone.'}</li>
            <li>{fr ? 'Réglages, puis Appareils connectés.' : 'Settings, then Linked devices.'}</li>
            <li>{fr ? 'Connecter un appareil, puis scannez.' : 'Link a device, then scan.'}</li>
          </ol>
        </div>
      )}

      {failed && <p className="text-sm text-danger" role="alert">{fr ? 'Cela n’a pas marché. Réessayez dans une minute.' : 'That did not work. Try again in a minute.'}</p>}
      {canLink && (
        <button className="btn-primary" disabled={busy} onClick={() => change('POST')}>{fr ? 'Lier avec un code QR' : 'Link with a QR code'}</button>
      )}
      {canUnlink && (
        <button className="btn-secondary text-sm" disabled={busy} onClick={() => change('DELETE')}>
          {state === 'linking' ? (fr ? 'Annuler' : 'Cancel') : (fr ? 'Délier' : 'Unlink')}
        </button>
      )}
    </div>
  );
}
