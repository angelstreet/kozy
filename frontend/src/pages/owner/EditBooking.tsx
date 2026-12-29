import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, Check, Info, Loader2, X } from 'lucide-react';
import { apiFetch } from '@/api';
import { useApp } from '@/contexts/AppContext';
import Modal from '@/components/Modal';
import SourcePill from '@/components/SourcePill';
import { guestTitle } from '@/components/bookingFormat';
import { diffForm, EDIT_LABELS, toForm, type EditField } from '@/components/bookingEdit';
import { BookingPage, useBooking, type BookingDetail } from './BookingDetails';

const HINTS: Record<EditField, [string, string]> = {
  checkin_time: ['Enter a time.', 'Indiquez une heure.'],
  checkout_time: ['Enter a time.', 'Indiquez une heure.'],
  adults: ['Enter a number from 1 to 50.', 'Indiquez un nombre de 1 à 50.'],
  children: ['Enter a number from 0 to 50.', 'Indiquez un nombre de 0 à 50.'],
  phone: ['Enter a phone number, or leave it empty.', 'Indiquez un numéro, ou laissez vide.'],
  notice: ['2,000 characters at most.', '2 000 caractères au maximum.'],
};

/** What the server answers when it does not save, in words. Nothing was saved in Kozy in any of these cases. */
function failure(error: string, detail: string | undefined, fr: boolean): string {
  switch (error) {
    case 'smoobu_refused':
      return `${fr ? 'Smoobu a refusé. Rien n’a changé.' : 'Smoobu refused the change. Nothing was saved.'}${detail ? ` (${detail})` : ''}`;
    case 'smoobu_unreachable':
      return fr ? 'Pas de réponse de Smoobu. Vérifiez la réservation dans Smoobu avant de réessayer.' : 'No answer from Smoobu. Check the booking in Smoobu before trying again.';
    case 'smoobu_not_found':
      return fr ? 'Réservation introuvable dans Smoobu. Lancez une synchronisation, puis réessayez.' : 'Booking not found in Smoobu. Run a sync, then try again.';
    case 'no_smoobu_key':
      return fr ? 'Aucune clé Smoobu. Ajoutez-la dans Plus.' : 'No Smoobu key. Add it in More.';
    default:
      return fr ? 'Enregistrement non confirmé. Vérifiez la réservation avant de réessayer.' : 'The change was not confirmed. Check the booking before trying again.';
  }
}

export default function EditBooking() {
  const { id } = useParams<{ id: string }>();
  const { lang } = useApp();
  const fr = lang === 'fr';
  const { booking, error } = useBooking(id);
  return (
    <BookingPage title={fr ? 'Modifier' : 'Edit'} booking={booking} error={error} fr={fr}>
      {booking && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{guestTitle(booking, fr)}</span>
            <SourcePill booking={booking} fr={fr} />
            <span className="text-sm text-muted">{booking.property_name}</span>
          </div>
          {booking.reference_id ? <Form booking={booking} fr={fr} /> : <NotEditable id={booking.id} fr={fr} />}
        </>
      )}
    </BookingPage>
  );
}

function NotEditable({ id, fr }: { id: number; fr: boolean }) {
  return (
    <div className="card p-4 space-y-4">
      <p className="flex gap-3 text-[15px]">
        <Info size={20} className="text-info flex-none mt-0.5" aria-hidden />
        {fr
          ? 'Cette réservation ne peut pas être modifiée ici. Elle vient d’un lien de calendrier (iCal), pas de Smoobu. Modifiez-la sur le site où elle a été faite.'
          : 'This booking can’t be edited here. It comes from a calendar link (iCal), not from Smoobu. Change it on the site where it was made.'}
      </p>
      <Link to={`/booking/${id}`} replace className="btn-secondary w-full">{fr ? 'Voir la réservation' : 'View booking'}</Link>
    </div>
  );
}

function Form({ booking, fr }: { booking: BookingDetail; fr: boolean }) {
  const navigate = useNavigate();
  const [form, setForm] = useState(() => toForm(booking));
  const [checked, setChecked] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { changes, invalid } = diffForm(booking, form);
  const label = (f: EditField) => EDIT_LABELS[f][fr ? 1 : 0];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    setError('');
    if (!invalid.length && changes.length) setConfirming(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await apiFetch(`/bookings/${booking.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(changes.map(c => [c.field, c.value]))),
      });
      if (res.ok) return navigate(`/booking/${booking.id}`, { replace: true, state: { saved: true } });
      const body = await res.json().catch(() => ({}));
      setError(failure(body.error, body.detail, fr));
    } catch {
      setError(failure('', undefined, fr));
    }
    setSaving(false);
    setConfirming(false);
  };

  const field = (f: EditField, input: 'time' | 'number' | 'tel' | 'note') => {
    const bad = checked && invalid.includes(f);
    const props = {
      id: `booking-${f}`, value: form[f], 'aria-invalid': bad, 'aria-describedby': bad ? `booking-${f}-hint` : undefined,
      onChange: (e: { target: { value: string } }) => setForm(prev => ({ ...prev, [f]: e.target.value })),
      className: `block w-full min-h-[48px] px-3 py-2.5 rounded-xl border bg-surface text-base text-ink ${bad ? 'border-danger' : 'border-line'}`,
    };
    return (
      <div className="min-w-0 space-y-1.5">
        <label htmlFor={props.id} className="block text-sm text-muted">{label(f)}</label>
        {input === 'note'
          ? <textarea {...props} rows={3} />
          : <input {...props} type={input} {...(input === 'number' && { min: f === 'adults' ? 1 : 0, max: 50, inputMode: 'numeric' as const })} />}
        {bad && <p id={`booking-${f}-hint`} className="flex items-center gap-1.5 text-sm text-danger"><AlertCircle size={14} className="flex-none" aria-hidden />{HINTS[f][fr ? 1 : 0]}</p>}
      </div>
    );
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        {field('checkin_time', 'time')}
        {field('checkout_time', 'time')}
        {field('adults', 'number')}
        {field('children', 'number')}
      </div>
      {field('phone', 'tel')}
      {field('notice', 'note')}

      {error && <p role="alert" className="card p-3 bg-danger-tint text-danger text-sm flex items-start gap-2"><AlertCircle size={18} className="flex-none" aria-hidden />{error}</p>}

      <div className="grid grid-cols-2 gap-2.5">
        <Link to={`/booking/${booking.id}`} replace className="btn-secondary bg-surface"><X size={18} aria-hidden />{fr ? 'Annuler' : 'Cancel'}</Link>
        <button type="submit" className="btn-primary" disabled={!changes.length && !invalid.length}><Check size={18} aria-hidden />{fr ? 'Enregistrer' : 'Save'}</button>
      </div>

      {confirming && (
        <Modal label={fr ? 'Confirmer les modifications' : 'Confirm the changes'} onClose={() => { if (!saving) setConfirming(false); }}>
          <h2 className="text-lg font-semibold">{fr ? 'Enregistrer dans Smoobu ?' : 'Save to Smoobu?'}</h2>
          <p className="text-sm text-muted mt-1">{guestTitle(booking, fr)} · {booking.property_name}</p>
          <dl className="mt-3 px-3 rounded-xl border border-line divide-y divide-line">
            {changes.map(c => (
              <div key={c.field} className="py-3 text-[15px]">
                <dt className="text-sm text-muted">{label(c.field)}</dt>
                <dd className="flex items-start gap-2 mt-0.5">
                  <span className="min-w-0 break-words whitespace-pre-line text-muted">{c.from}</span>
                  <ArrowRight size={16} className="flex-none mt-1" aria-label={fr ? 'devient' : 'becomes'} />
                  <span className="min-w-0 break-words whitespace-pre-line font-semibold">{c.to}</span>
                </dd>
              </div>
            ))}
          </dl>
          <div className="grid grid-cols-2 gap-2.5 mt-4">
            <button type="button" className="btn-secondary" disabled={saving} onClick={() => setConfirming(false)}>{fr ? 'Retour' : 'Back'}</button>
            <button type="button" className="btn-primary" disabled={saving} onClick={save}>
              {saving ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Check size={18} aria-hidden />}{fr ? 'Confirmer' : 'Confirm'}
            </button>
          </div>
        </Modal>
      )}
    </form>
  );
}
