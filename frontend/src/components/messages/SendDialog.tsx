import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, Send } from 'lucide-react';
import { apiFetch } from '@/api';
import { channelLabel, errorText, sendErrorText, type OutgoingMessage, type SendProblem } from './shared';

/**
 * Last look before a guest gets a message. One dialog = one request id, so a double tap or a retry after a lost
 * connection can never send the message twice. Mount it to open it.
 */
export default function SendDialog({ message, fr, onSent, onProblem, onCancel }: {
  message: OutgoingMessage; fr: boolean; onSent: () => void; onProblem: (p: SendProblem) => void; onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const requestId = useRef(crypto.randomUUID());
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const [lost, setLost] = useState(false);

  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);

  const unknown: SendProblem = {
    outcome: 'unknown',
    text: fr ? 'Envoi non confirmé. Vérifiez dans Smoobu avant de renvoyer.' : 'Not confirmed as sent. Check in Smoobu before sending again.',
  };

  const send = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true); setLost(false);
    try {
      const res = await apiFetch(`/messaging/conversations/${message.bookingId}/send`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: message.text, requestId: requestId.current, subject: message.subject || undefined, templateKey: message.templateKey,
        }),
      });
      const d = await res.json();
      if (d.outcome === 'sent') return onSent();
      if (d.outcome === 'unknown') return onProblem(unknown);
      if (d.outcome === 'failed') return onProblem({ outcome: 'failed', text: sendErrorText(d.error, fr) });
      if (d.code && d.code !== 'internal') return onProblem({ outcome: 'failed', text: `${fr ? 'Non envoyé.' : 'Not sent.'} ${errorText(d.code, fr)}` });
      throw new Error('no outcome');
    } catch {
      // The answer was lost, not necessarily the message. Same request id: trying again is safe.
      setLost(true); setSending(false);
      inFlight.current = false;
    }
  };

  const close = () => { if (!inFlight.current) (lost ? onProblem(unknown) : onCancel()); };

  return (
    <dialog ref={ref} aria-labelledby="send-title" onCancel={e => { e.preventDefault(); close(); }}
      className="card p-5 w-[min(92vw,480px)] text-ink backdrop:bg-black/50">
      <h2 id="send-title" className="text-lg font-semibold">{fr ? 'Envoyer ce message ?' : 'Send this message?'}</h2>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">{fr ? 'À' : 'To'}</dt><dd className="font-semibold break-words">{message.guestName}</dd>
        <dt className="text-muted">{fr ? 'Canal' : 'Channel'}</dt><dd className="font-semibold">{channelLabel(message.channel, fr)}</dd>
        {message.subject && <><dt className="text-muted">{fr ? 'Objet' : 'Subject'}</dt><dd className="font-semibold break-words">{message.subject}</dd></>}
      </dl>
      <p tabIndex={0} aria-label={fr ? 'Texte exact' : 'Exact text'}
        className="mt-3 max-h-[40vh] overflow-y-auto rounded-xl border border-line bg-page p-3 text-sm leading-relaxed whitespace-pre-wrap break-words">{message.text}</p>
      {lost && (
        <p role="alert" className="mt-3 text-sm text-danger flex items-start gap-2">
          <AlertCircle size={16} className="mt-0.5 flex-none" aria-hidden />
          {fr ? 'Connexion perdue. Réessayez : le message ne partira pas deux fois.' : 'Connection lost. Try again: the message will not go out twice.'}
        </p>
      )}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={close} disabled={sending}>{fr ? 'Annuler' : 'Cancel'}</button>
        <button type="button" className="btn-primary" onClick={send} disabled={sending}>
          {sending ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Send size={18} aria-hidden />}
          {sending ? (fr ? 'Envoi…' : 'Sending…') : lost ? (fr ? 'Réessayer' : 'Try again') : (fr ? 'Envoyer' : 'Send')}
        </button>
      </div>
    </dialog>
  );
}
