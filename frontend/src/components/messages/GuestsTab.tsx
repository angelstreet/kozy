import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Check, Inbox, Link2, Loader2, MessageCircle, RefreshCw } from 'lucide-react';
import { apiFetch } from '@/api';
import QuickReplies from './QuickReplies';
import Thread from './Thread';
import { errorText, shortWhen, type Template } from './shared';

interface Conversation { bookingId: number; guestName: string; propertyName: string; lastMessage: string; lastAt: string | null; needsReply: boolean | null }

const byUrgency = (a: Conversation, b: Conversation) =>
  Number(b.needsReply === true) - Number(a.needsReply === true) || (b.lastAt || '').localeCompare(a.lastAt || '');

export default function GuestsTab({ fr, bookingRef, onOpen, onClose }: {
  fr: boolean; bookingRef: string | null; onOpen: (ref: string) => void; onClose: () => void;
}) {
  const [list, setList] = useState<Conversation[] | null>(null);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null); // error code
  const [replies, setReplies] = useState<Template[]>([]);
  const [openId, setOpenId] = useState<number | null>(null);
  const lastRef = useRef<string | null>(null);

  const load = useCallback(async (nextPage: number, refresh = false) => {
    setBusy(true); setError(null);
    try {
      const res = await apiFetch(`/messaging/conversations?page=${nextPage}${refresh ? '&refresh=1' : ''}`);
      const d = await res.json();
      if (!res.ok) { setError(d.code || 'internal'); return; }
      setList(old => {
        const fresh: Conversation[] = d.conversations;
        const kept = nextPage === 1 ? [] : (old || []).filter(c => !fresh.some(f => f.bookingId === c.bookingId));
        return [...kept, ...fresh].sort(byUrgency);
      });
      setPage(nextPage); setPageCount(d.pageCount);
    } catch {
      setError('internal');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { load(1); }, [load]);
  useEffect(() => {
    apiFetch('/messaging/templates').then(r => r.json())
      .then(t => setReplies((t.templates || []).filter((x: Template) => x.anchor === 'manual'))).catch(() => {});
  }, []);

  // Coming back from a conversation: put the focus on its row again.
  useEffect(() => {
    if (!bookingRef && lastRef.current) document.getElementById(`conversation-${lastRef.current}`)?.focus();
    lastRef.current = bookingRef?.replace('smoobu-', '') || null;
  }, [bookingRef]);

  const markSent = useCallback((bookingId: number, text: string) => setList(l => l && l
    .map(c => (c.bookingId === bookingId ? { ...c, lastMessage: text, needsReply: false } : c)).sort(byUrgency)), []);

  const waiting = list?.filter(c => c.needsReply).length || 0;

  if (error === 'smoobu_not_connected') {
    return (
      <div className="card flex flex-col items-center text-center px-6 py-12 gap-2">
        <span className="tile mb-2"><Link2 size={20} strokeWidth={1.75} aria-hidden /></span>
        <h2 className="text-xl font-semibold">{fr ? 'Connectez Smoobu' : 'Connect Smoobu'}</h2>
        <p className="text-sm text-muted max-w-xs">{fr ? 'Vos conversations Airbnb, Booking.com et directes s’afficheront ici.' : 'Your Airbnb, Booking.com and direct conversations will show here.'}</p>
        <Link to="/more" className="btn-primary mt-6">{fr ? 'Ajouter la clé dans Plus' : 'Add the key in More'}</Link>
      </div>
    );
  }

  return (
    <div className="space-y-5 lg:space-y-0 lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-6 lg:items-start">
      <section className={`space-y-2 ${bookingRef ? 'hidden lg:block' : ''}`} aria-busy={busy}>
        <div className="flex items-center justify-between min-h-[44px]">
          <h2 className="section-title" aria-live="polite">
            Conversations{waiting > 0 && <span className="text-muted font-normal"> · {waiting} {fr ? 'à répondre' : 'to answer'}</span>}
          </h2>
          <button type="button" className="icon-btn" onClick={() => load(1, true)} disabled={busy} aria-label={fr ? 'Actualiser les conversations' : 'Refresh conversations'} title={fr ? 'Actualiser' : 'Refresh'}>
            <RefreshCw size={18} strokeWidth={1.75} className={busy ? 'animate-spin' : ''} aria-hidden />
          </button>
        </div>
        {error && (
          <div role="alert" className="card p-4 space-y-3">
            <p className="text-sm text-danger flex items-start gap-2"><AlertCircle size={18} className="flex-none" aria-hidden />{errorText(error, fr)}</p>
            {error === 'smoobu_auth'
              ? <Link to="/more" className="btn-secondary">{fr ? 'Ouvrir Plus' : 'Open More'}</Link>
              : <button type="button" className="btn-secondary" onClick={() => load(1, true)}>{fr ? 'Réessayer' : 'Try again'}</button>}
          </div>
        )}
        {list === null && !error && (
          <div className="card divide-y divide-line" role="status" aria-label={fr ? 'Chargement des conversations' : 'Loading conversations'}>
            {[0, 1, 2].map(i => (
              <div key={i} className="px-4 py-3 h-[68px] flex items-center gap-3 animate-pulse">
                <span className="w-10 h-10 rounded-full bg-page flex-none" />
                <span className="flex-1 space-y-2"><span className="block h-3 w-1/2 rounded bg-page" /><span className="block h-3 w-3/4 rounded bg-page" /></span>
              </div>
            ))}
          </div>
        )}
        {list?.length === 0 && !error && (
          <div className="card flex flex-col items-center text-center px-6 py-8 gap-1">
            <span className="tile mb-2"><Inbox size={20} strokeWidth={1.75} aria-hidden /></span>
            <h3 className="text-[15px] font-semibold">{fr ? 'Aucune conversation' : 'No conversations yet'}</h3>
            <p className="text-sm text-muted">{fr ? 'Écrivez à un voyageur avec une réponse rapide.' : 'Write to a guest with a quick reply.'}</p>
          </div>
        )}
        {!!list?.length && (
          <ul className="card divide-y divide-line overflow-hidden">
            {list.map(c => {
              const current = !!bookingRef && openId === c.bookingId;
              return (
                <li key={c.bookingId}>
                  <button type="button" id={`conversation-${c.bookingId}`} aria-current={current || undefined} onClick={() => onOpen(`smoobu-${c.bookingId}`)}
                    className={`w-full px-4 py-3 flex items-center gap-3 text-left focus-visible:-outline-offset-2 ${current ? 'bg-tint' : 'hover:bg-page'}`}>
                    <span aria-hidden className="tile rounded-full font-semibold">{(c.guestName.trim()[0] || '?').toUpperCase()}</span>
                    <span className="flex-1 min-w-0">
                      <span className="flex items-baseline gap-2">
                        <span className="text-[15px] font-semibold truncate">{c.guestName || (fr ? 'Voyageur' : 'Guest')}</span>
                        <span className="flex-1 min-w-[4rem] text-[13px] text-muted truncate">{c.propertyName}</span>
                        <span className="text-[13px] text-muted flex-none tabular-nums">{shortWhen(c.lastAt, fr)}</span>
                      </span>
                      <span className="flex items-center gap-2 mt-0.5 min-h-[24px]">
                        <span className={`flex-1 text-sm truncate ${c.needsReply ? 'text-ink' : 'text-muted'}`}>{c.lastMessage || (fr ? 'Message sans texte' : 'Message without text')}</span>
                        {c.needsReply === true && <span className="pill bg-tint text-accent flex-none"><MessageCircle size={14} aria-hidden />{fr ? 'À répondre' : 'To answer'}</span>}
                        {c.needsReply === false && <span className="text-muted flex-none" title={fr ? 'Répondu' : 'Answered'}><Check size={16} aria-hidden /><span className="sr-only">{fr ? 'Répondu' : 'Answered'}</span></span>}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {!!list && page < pageCount && (
          <button type="button" className="btn-secondary w-full" onClick={() => load(page + 1)} disabled={busy}>
            {busy && <Loader2 size={18} className="animate-spin" aria-hidden />}{fr ? 'Conversations plus anciennes' : 'Older conversations'}
          </button>
        )}
      </section>
      {bookingRef
        ? <Thread key={bookingRef} bookingRef={bookingRef} fr={fr} replies={replies} onBack={onClose} onOpened={setOpenId} onSent={markSent} />
        : <QuickReplies fr={fr} replies={replies} onSent={markSent} />}
    </div>
  );
}
