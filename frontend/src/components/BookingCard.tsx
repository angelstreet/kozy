import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Eye, Loader2, Unlock, MessageSquare, Pencil, Phone, X } from 'lucide-react';
import { apiFetch } from '@/api';
import { useApp } from '@/contexts/AppContext';
import { dateText, DASH, guestsText, guestTitle, moneyText, nightsBetween, nightsText, telHref, type BookingRecord } from './bookingFormat';
import { isOwnerBlock } from './owner/bookingActivityUtils';
import Modal from './Modal';
import SourcePill from './SourcePill';
import { smoobuFailure } from './smoobuFailure';

/** One booking as a pop-up in the middle of the screen. Opened from the calendar and from Today. */
export default function BookingCard({ booking, onClose, onChanged }: { booking: BookingRecord; onClose: () => void; onChanged?: () => void }) {
  const { lang } = useApp();
  const fr = lang === 'fr';
  const title = guestTitle(booking, fr);
  const tel = telHref(booking.phone);
  const price = moneyText(booking.price, fr);
  const nights = nightsText(nightsBetween(booking), fr);
  const button = 'whitespace-nowrap !px-2';
  // Only a block made by hand in Smoobu or Kozy can be freed, not an unpriced stay with a guest's name; Smoobu's own "auto" blocks would come back.
  const canFree = isOwnerBlock(booking) && (/blocked/i.test(booking.channel_name || '') || !(booking.guest_name || '').trim())
    && /^smoobu-\d+$/.test(booking.reference_id || '') && !/auto/i.test(booking.channel_name || '');
  const [step, setStep] = useState<'card' | 'confirm' | 'saving'>('card');
  const [error, setError] = useState('');

  const free = async () => {
    setStep('saving');
    setError('');
    try {
      const res = await apiFetch(`/bookings/${booking.id}/block`, { method: 'DELETE' });
      if (res.ok) { onChanged?.(); return onClose(); }
      const answer = await res.json().catch(() => ({}));
      setError(smoobuFailure(answer.error, answer.detail, fr));
    } catch {
      setError(smoobuFailure(undefined, undefined, fr));
    }
    setStep('confirm');
  };

  const rows: Array<[string, string]> = [
    [fr ? 'Voyageurs' : 'Guests', guestsText(booking, fr)],
    [fr ? 'Arrivée' : 'Check-in', dateText(booking.checkin_date, booking.checkin_time, fr)],
    [fr ? 'Départ' : 'Check-out', dateText(booking.checkout_date, booking.checkout_time, fr)],
    [fr ? 'Prix' : 'Price', `${price} · ${nights}`],
  ];

  return (
    <Modal label={title} onClose={() => { if (step !== 'saving') onClose(); }}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-xl font-semibold pt-1.5 min-w-0 break-words">{title}</h2>
        <button onClick={onClose} disabled={step === 'saving'} className="icon-btn flex-none -mr-2" aria-label={fr ? 'Fermer' : 'Close'}><X size={20} aria-hidden /></button>
      </div>
      <div className="flex flex-wrap items-center gap-2 mt-1">
        <SourcePill booking={booking} fr={fr} />
        <span className="text-sm text-muted">{booking.property_name || DASH}</span>
      </div>

      <dl className="mt-3 px-3 rounded-xl border border-line divide-y divide-line">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 py-3 text-[15px]">
            <dt className="text-muted">{label}</dt>
            <dd className="font-semibold text-right tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      {step !== 'card' ? (
        <div className="mt-3">
          <p className="font-semibold">{fr ? 'Libérer ces dates ?' : 'Free these dates?'}</p>
          <p className="text-sm text-muted mt-1">{fr ? 'Elles redeviennent réservables sur tous les sites.' : 'Guests can book them again on every site.'}</p>
          {error && <p role="alert" className="mt-3 p-3 rounded-xl bg-danger-tint text-danger text-sm flex items-start gap-2"><AlertCircle size={18} className="flex-none" aria-hidden />{error}</p>}
          <div className="grid grid-cols-2 gap-2.5 mt-4">
            <button type="button" className={`btn-secondary ${button}`} disabled={step === 'saving'} onClick={() => { setStep('card'); setError(''); }}><ArrowLeft size={18} aria-hidden />{fr ? 'Retour' : 'Back'}</button>
            <button type="button" className={`btn-primary ${button}`} disabled={step === 'saving'} onClick={free}>
              {step === 'saving' ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Unlock size={18} aria-hidden />}{fr ? 'Libérer' : 'Free dates'}
            </button>
          </div>
        </div>
      ) : (
      <div className="grid grid-cols-2 gap-2.5 mt-3">
        {(!isOwnerBlock(booking) || tel) && (
          <Link to={`/messages?booking=${booking.id}`} onClick={onClose} className={`btn-secondary ${button} ${tel ? '' : 'col-span-2'}`}>
            <MessageSquare size={18} aria-hidden />Message
          </Link>
        )}
        {tel && (
          <a href={tel} className={`btn-secondary ${button}`}><Phone size={18} aria-hidden />{fr ? 'Appeler' : 'Call'}</a>
        )}
        <Link to={`/booking/${booking.id}`} onClick={onClose} className={`btn-primary ${button}`}>
          <Eye size={18} aria-hidden />{fr ? 'Voir plus' : 'View more'}
        </Link>
        <Link to={`/booking/${booking.id}/edit`} onClick={onClose} className={`btn-secondary ${button}`}>
          <Pencil size={18} aria-hidden />{fr ? 'Modifier' : 'Edit booking'}
        </Link>
        {canFree && (
          <button type="button" onClick={() => setStep('confirm')} className={`btn-secondary ${button} col-span-2`}>
            <Unlock size={18} aria-hidden />{fr ? 'Libérer ces dates' : 'Free these dates'}
          </button>
        )}
      </div>
      )}
    </Modal>
  );
}
