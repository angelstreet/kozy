import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, MessageSquare, Send } from 'lucide-react';
import { apiFetch } from '@/api';
import { isBlock } from '@/pages/owner/Dashboard';
import SendDialog from './SendDialog';
import { REPLY_ICONS, errorText, templateLabel, type OutgoingMessage, type SendProblem, type Template } from './shared';

interface Booking { id: number; reference_id?: string | null; guest_name: string; property_name: string; checkin_date: string; checkout_date: string; channel_name?: string | null; source?: string | null; price?: number | null }

/** Choose a guest, choose a reply, preview it, send it. Works for guests who have never written. */
export default function QuickReplies({ fr, replies, onSent }: { fr: boolean; replies: Template[]; onSent: (bookingId: number, text: string) => void }) {
  const today = new Date().toLocaleDateString('sv-SE');
  const soon = new Date(Date.now() + 14 * 86400000).toLocaleDateString('sv-SE');
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [bookingId, setBookingId] = useState('');
  const [preview, setPreview] = useState<OutgoingMessage | null>(null);
  const [key, setKey] = useState('');
  const [state, setState] = useState<'idle' | 'loading' | 'confirm' | 'sent'>('idle');
  const [problem, setProblem] = useState<SendProblem | null>(null);
  const latest = useRef(0); // ignore the preview of a guest or reply that is no longer chosen

  useEffect(() => {
    apiFetch('/bookings').then(r => r.json()).then(b => setBookings(Array.isArray(b) ? b : []))
      .catch(() => { setBookings([]); setProblem({ outcome: 'failed', text: errorText(undefined, fr) }); });
  }, []);

  // Bookings synced from Smoobu have a reference; calendar-link bookings do not and cannot be messaged.
  const options = useMemo(() => (bookings || [])
    .filter(b => !isBlock(b) && b.reference_id && b.checkout_date >= today && b.checkin_date <= soon)
    .sort((a, b) => a.checkin_date.localeCompare(b.checkin_date)), [bookings, today, soon]);
  useEffect(() => { if (!bookingId && options[0]) setBookingId(String(options[0].id)); }, [options, bookingId]);

  const reset = () => { latest.current++; setPreview(null); setKey(''); setState('idle'); setProblem(null); };

  const render = async (k: string) => {
    const run = ++latest.current;
    setKey(k); setPreview(null); setState('loading'); setProblem(null);
    try {
      const res = await apiFetch(`/messaging/reply/${bookingId}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: k }),
      });
      const d = await res.json();
      if (run !== latest.current) return;
      if (res.ok) setPreview({ bookingId: d.bookingId, guestName: d.guestName, channel: d.channel, text: d.body, subject: d.subject, templateKey: k });
      else setProblem({ outcome: 'failed', text: errorText(d.code, fr) });
    } catch {
      if (run !== latest.current) return;
      setProblem({ outcome: 'failed', text: errorText(undefined, fr) });
    }
    setState('idle');
  };

  if (!replies.length) return null;

  return (
    <section className="space-y-2">
      <h2 className="section-title flex items-center min-h-[44px]">{fr ? 'Réponses rapides' : 'Quick replies'}</h2>
      <div className="card p-4 space-y-3">
        <label className="block text-[13px] text-muted" htmlFor="qr-booking">{fr ? 'Voyageur' : 'Guest'}</label>
        <select id="qr-booking" value={bookingId} onChange={e => { setBookingId(e.target.value); reset(); }} disabled={!options.length}
          className="w-full min-h-[44px] rounded-xl border border-line bg-surface px-3 text-base lg:text-sm">
          {options.length === 0 && <option value="">{bookings === null ? (fr ? 'Chargement…' : 'Loading…') : (fr ? 'Aucun séjour dans les 14 jours' : 'No stay in the next 14 days')}</option>}
          {options.map(b => (
            <option key={b.id} value={b.id}>
              {b.guest_name} · {b.property_name} · {new Date(`${b.checkin_date}T12:00:00`).toLocaleDateString(fr ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short' })}
            </option>
          ))}
        </select>
        <div className="flex flex-wrap gap-2">
          {replies.map(r => {
            const Icon = REPLY_ICONS[r.key] || MessageSquare;
            return (
              <button type="button" key={r.key} aria-pressed={key === r.key} className={`chip min-h-[44px] ${key === r.key ? 'chip-on' : ''}`} disabled={!bookingId || state === 'loading'} onClick={() => render(r.key)}>
                <Icon size={16} aria-hidden />{templateLabel(r.key, fr)}
              </button>
            );
          })}
        </div>
        {state === 'loading' && <p className="text-sm text-muted flex items-center gap-2"><Loader2 size={16} className="animate-spin" aria-hidden />{fr ? 'Préparation…' : 'Preparing…'}</p>}
        {preview && (
          <>
            <textarea value={preview.text} rows={6} readOnly
              className="w-full rounded-xl border border-line bg-page p-3 text-sm leading-relaxed" aria-label={fr ? 'Aperçu du message' : 'Message preview'} />
            <div className="flex items-center justify-between gap-3">
              <span role="status" className="text-[13px] text-muted">
                {state === 'sent' ? (fr ? 'Envoyé via Smoobu.' : 'Sent through Smoobu.') : (fr ? 'Rien n’est envoyé avant votre confirmation.' : 'Nothing is sent until you confirm.')}
              </span>
              <button type="button" className="btn-primary flex-none" onClick={() => { setProblem(null); setState('confirm'); }} disabled={state === 'sent'}>
                {state === 'sent' ? <CheckCircle2 size={18} aria-hidden /> : <Send size={18} aria-hidden />}
                {state === 'sent' ? (fr ? 'Envoyé' : 'Sent') : (fr ? 'Envoyer' : 'Send')}
              </button>
            </div>
          </>
        )}
        {problem && (
          <p role="alert" className={`text-sm flex items-start gap-2 ${problem.outcome === 'unknown' ? 'text-warn' : 'text-danger'}`}>
            <AlertCircle size={16} className="mt-0.5 flex-none" aria-hidden />{problem.text}
          </p>
        )}
      </div>
      {preview && state === 'confirm' && (
        <SendDialog message={preview} fr={fr} onCancel={() => setState('idle')}
          onProblem={p => { setProblem(p); setState('idle'); }}
          onSent={() => { setState('sent'); onSent(preview.bookingId, preview.text); }} />
      )}
    </section>
  );
}
