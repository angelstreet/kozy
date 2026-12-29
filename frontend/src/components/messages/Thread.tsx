import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, MessageSquare, RefreshCw, Send } from 'lucide-react';
import { apiFetch } from '@/api';
import SendDialog from './SendDialog';
import { REPLY_ICONS, channelLabel, errorText, templateLabel, type OutgoingMessage, type SendProblem, type Template } from './shared';

interface ThreadBooking { bookingId: number; guestName: string; propertyName: string; channel: string; arrival: string; departure: string }
interface ThreadMessage { id: number; from: 'guest' | 'host'; text: string }

// Unsent text per booking, kept while the app is open: leaving a conversation does not lose it.
const drafts = new Map<number, string>();

/** One guest conversation with a reply box. `bookingRef` is a Kozy booking id or "smoobu-<id>". */
export default function Thread({ bookingRef, fr, replies, onBack, onOpened, onSent }: {
  bookingRef: string; fr: boolean; replies: Template[];
  onBack: () => void; onOpened: (bookingId: number) => void; onSent: (bookingId: number, text: string) => void;
}) {
  const [booking, setBooking] = useState<ThreadBooking | null>(null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null); // error code
  const [text, setText] = useState('');
  const [filling, setFilling] = useState('');
  const [problem, setProblem] = useState<SendProblem | null>(null);
  const [confirm, setConfirm] = useState<OutgoingMessage | null>(null);
  const [justSent, setJustSent] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const filled = useRef(''); // last quick reply put in the box

  const load = useCallback(async () => {
    setLoading(true); setLoadError(null);
    try {
      const res = await apiFetch(`/messaging/conversations/${encodeURIComponent(bookingRef)}`);
      const d = await res.json();
      if (!res.ok) { setLoadError(d.code || 'internal'); return; }
      setBooking(d.booking); setMessages(d.messages); setTruncated(d.truncated);
      setText(t => t || drafts.get(d.booking.bookingId) || '');
      onOpened(d.booking.bookingId);
    } catch {
      setLoadError('internal');
    } finally {
      setLoading(false);
    }
  }, [bookingRef, onOpened]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (end.current) end.current.scrollTop = end.current.scrollHeight; }, [messages]);

  const write = (value: string) => {
    setText(value); setJustSent(false);
    if (booking) drafts.set(booking.bookingId, value);
  };

  const fill = async (key: string) => {
    if (!booking || filling) return;
    setFilling(key); setProblem(null);
    try {
      const res = await apiFetch(`/messaging/reply/smoobu-${booking.bookingId}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
      });
      const d = await res.json();
      if (!res.ok) { setProblem({ outcome: 'failed', text: errorText(d.code, fr) }); return; }
      // Replace an untouched quick reply; never drop words the owner typed.
      write(!text.trim() || text === filled.current ? d.body : `${text.trimEnd()}\n\n${d.body}`);
      filled.current = d.body;
    } catch {
      setProblem({ outcome: 'failed', text: errorText(undefined, fr) });
    } finally {
      setFilling('');
    }
  };

  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(fr ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short' });

  return (
    <section aria-label={booking ? (fr ? `Conversation avec ${booking.guestName}` : `Conversation with ${booking.guestName}`) : 'Conversation'}
      className="card flex flex-col overflow-hidden h-[calc(100dvh-10.5rem)] lg:h-[calc(100dvh-13rem)] min-h-[440px]">
      <header className="flex items-center gap-1 border-b border-line px-1.5 py-1.5">
        <button type="button" className="icon-btn flex-none" onClick={onBack} aria-label={fr ? 'Retour aux conversations' : 'Back to conversations'} title={fr ? 'Retour' : 'Back'}>
          <ArrowLeft size={20} strokeWidth={1.75} aria-hidden />
        </button>
        <div className="flex-1 min-w-0">
          <h2 className="text-[15px] font-semibold truncate">{booking?.guestName || (loading ? (fr ? 'Chargement…' : 'Loading…') : 'Conversation')}</h2>
          {booking && (
            <p className="text-[13px] text-muted truncate">
              {booking.propertyName} · {day(booking.arrival)} – {day(booking.departure)} · {channelLabel(booking.channel, fr)}
            </p>
          )}
        </div>
        <button type="button" className="icon-btn flex-none" onClick={load} disabled={loading} aria-label={fr ? 'Actualiser' : 'Refresh'} title={fr ? 'Actualiser' : 'Refresh'}>
          <RefreshCw size={18} strokeWidth={1.75} className={loading ? 'animate-spin' : ''} aria-hidden />
        </button>
      </header>

      <div ref={end} tabIndex={0} role="log" aria-busy={loading} aria-label="Messages" className="flex-1 min-h-0 overflow-y-auto p-4 space-y-2">
        {loading && !booking && [0, 1, 2].map(i => (
          <div key={i} aria-hidden className={`h-12 w-3/5 rounded-xl bg-soft animate-pulse ${i === 1 ? 'ml-auto' : ''}`} />
        ))}
        {loadError && (
          <div role="alert" className="text-center py-8 space-y-4">
            <p className="text-sm text-danger flex items-center justify-center gap-2"><AlertCircle size={18} className="flex-none" aria-hidden />{errorText(loadError, fr)}</p>
            <button type="button" className="btn-secondary" onClick={load}><RefreshCw size={18} aria-hidden />{fr ? 'Réessayer' : 'Try again'}</button>
          </div>
        )}
        {truncated && <p className="text-[13px] text-muted text-center">{fr ? 'Longue conversation : certains messages sont seulement dans Smoobu.' : 'Long conversation: some messages are only in Smoobu.'}</p>}
        {booking && !loadError && messages.length === 0 && (
          <div className="py-8 text-center text-sm text-muted">
            <span className="tile mx-auto mb-3"><MessageSquare size={20} strokeWidth={1.75} aria-hidden /></span>
            {fr ? 'Aucun message. Écrivez le premier.' : 'No messages yet. Write the first one.'}
          </div>
        )}
        {messages.map(m => (
          <div key={m.id} className={`flex ${m.from === 'host' ? 'justify-end' : ''}`}>
            <div className={`max-w-[85%] rounded-xl px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words ${m.from === 'host' ? 'bg-tint' : 'bg-soft border border-line'}`}>
              <span className="sr-only">{m.from === 'host' ? (fr ? 'Vous : ' : 'You: ') : `${booking?.guestName}: `}</span>
              {m.text || <span className="text-muted">{fr ? 'Message sans texte' : 'Message without text'}</span>}
            </div>
          </div>
        ))}
      </div>

      {booking && (
        <form className="border-t border-line p-3 space-y-2" onSubmit={e => {
          e.preventDefault();
          if (text.trim()) { setProblem(null); setConfirm({ bookingId: booking.bookingId, guestName: booking.guestName, channel: booking.channel, text: text.trim() }); }
        }}>
          {replies.length > 0 && (
            <div className="flex gap-2 overflow-x-auto" role="group" aria-label={fr ? 'Réponses rapides' : 'Quick replies'}>
              {replies.map(r => {
                const Icon = REPLY_ICONS[r.key] || MessageSquare;
                return (
                  <button type="button" key={r.key} className="chip min-h-[44px] flex-none" disabled={!!filling} onClick={() => fill(r.key)}>
                    {filling === r.key ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Icon size={16} aria-hidden />}{templateLabel(r.key, fr)}
                  </button>
                );
              })}
            </div>
          )}
          {problem && (
            <p role="alert" className={`text-sm flex items-start gap-2 ${problem.outcome === 'unknown' ? 'text-warn' : 'text-danger'}`}>
              <AlertCircle size={16} className="mt-0.5 flex-none" aria-hidden />{problem.text}
            </p>
          )}
          <p role="status" className={justSent ? 'text-sm text-accent flex items-center gap-2' : 'sr-only'}>
            {justSent && <><CheckCircle2 size={16} aria-hidden />{fr ? 'Envoyé via Smoobu.' : 'Sent through Smoobu.'}</>}
          </p>
          <div className="flex items-end gap-2">
            <textarea value={text} onChange={e => write(e.target.value)} rows={text.length > 80 || text.includes('\n') ? 5 : 2} maxLength={10000}
              aria-label={fr ? 'Votre réponse' : 'Your reply'} placeholder={fr ? 'Votre réponse' : 'Your reply'}
              className="flex-1 min-w-0 resize-none rounded-xl border border-line bg-surface p-3 text-base lg:text-sm leading-relaxed placeholder:text-muted" />
            <button type="submit" className="btn-primary" disabled={!text.trim()} title={text.trim() ? undefined : errorText('empty_text', fr)}>
              <Send size={18} aria-hidden />{fr ? 'Envoyer' : 'Send'}
            </button>
          </div>
        </form>
      )}

      {confirm && (
        <SendDialog message={confirm} fr={fr} onCancel={() => setConfirm(null)}
          onProblem={p => { setProblem(p); setConfirm(null); }}
          onSent={() => {
            setMessages(ms => [...ms, { id: Math.max(0, ...ms.map(m => m.id)) + 1, from: 'host', text: confirm.text }]);
            write(''); filled.current = ''; setJustSent(true); setConfirm(null);
            onSent(confirm.bookingId, confirm.text);
          }} />
      )}
    </section>
  );
}
