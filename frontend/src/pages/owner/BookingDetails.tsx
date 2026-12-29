import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Brush, CheckCircle2, ChevronRight, Circle, CircleDot, Clock, Loader2, MessageSquare, Pencil, Phone, XCircle } from 'lucide-react';
import { apiFetch } from '@/api';
import { useApp } from '@/contexts/AppContext';
import { dateText, DASH, guestsText, guestTitle, languageText, moneyText, nightsBetween, nightsText, telHref, type BookingRecord } from '@/components/bookingFormat';
import { isOwnerBlock } from '@/components/owner/bookingActivityUtils';
import SourcePill, { sourceLook } from '@/components/SourcePill';

export interface BookingDetail extends BookingRecord {
  cleaning: { id: number; date: string; status: string; start_time: string | null; cleaner_name: string | null } | null;
}

/** Loads one booking; `error` is true when it does not exist, is not the owner's, or cannot be read. */
export function useBooking(id: string | undefined, saves = 0) {
  const [booking, setBooking] = useState<BookingDetail | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let current = true;
    setBooking(null);
    setError(false);
    apiFetch(`/bookings/${id}`)
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(b => { if (current) setBooking(b); })
      .catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [id, saves]);
  return { booking, error };
}

/** Page frame shared by the reservation and its edit form: back arrow, title, loading and not found. */
export function BookingPage({ title, booking, error, fr, children }: { title: string; booking: BookingDetail | null; error: boolean; fr: boolean; children: ReactNode }) {
  const navigate = useNavigate();
  const { key } = useLocation();
  return (
    <div className="max-w-[720px] mx-auto px-4 pt-2 space-y-3">
      <div className="flex items-center gap-1 -ml-2.5">
        <button className="icon-btn" onClick={() => (key === 'default' ? navigate('/calendar') : navigate(-1))} aria-label={fr ? 'Retour' : 'Back'}>
          <ArrowLeft size={20} aria-hidden />
        </button>
        <h1 className="text-xl font-semibold">{title}</h1>
      </div>
      {error
        ? <p className="card p-4 text-sm text-danger flex items-center gap-2"><AlertCircle size={18} aria-hidden />{fr ? 'Réservation introuvable.' : 'Booking not found.'}</p>
        : booking
          ? children
          : <div className="flex justify-center pt-16"><Loader2 className="animate-spin text-muted" size={28} aria-label={fr ? 'Chargement' : 'Loading'} /></div>}
    </div>
  );
}

function PaidPill({ paid, fr }: { paid: boolean; fr: boolean }) {
  return paid
    ? <span className="pill bg-tint text-accent"><CheckCircle2 size={14} aria-hidden />{fr ? 'Payé' : 'Paid'}</span>
    : <span className="pill bg-warn-tint text-warn"><Clock size={14} aria-hidden />{fr ? 'Non payé' : 'Not paid'}</span>;
}

const CLEANING = {
  pending: { icon: Circle, en: 'Not started', fr: 'Pas commencé' },
  confirmed: { icon: CheckCircle2, en: 'Confirmed', fr: 'Confirmé' },
  in_progress: { icon: CircleDot, en: 'In progress', fr: 'En cours' },
  done: { icon: CheckCircle2, en: 'Done', fr: 'Terminé' },
};

export default function BookingDetails() {
  const { id } = useParams<{ id: string }>();
  const { lang, saves } = useApp();
  const fr = lang === 'fr';
  const saved = Boolean((useLocation().state as { saved?: boolean } | null)?.saved);
  const { booking, error } = useBooking(id, saves);
  return (
    <BookingPage title={fr ? 'Réservation' : 'Reservation'} booking={booking} error={error} fr={fr}>
      {booking && <Details b={booking} fr={fr} saved={saved} />}
    </BookingPage>
  );
}

function Details({ b, fr, saved }: { b: BookingDetail; fr: boolean; saved: boolean }) {
  const { icon: Icon, tone } = sourceLook(b, fr);
  const tel = telHref(b.phone);
  // Airbnb collects the money itself, so Smoobu's "not paid" says nothing there.
  const airbnb = /airbnb/i.test(b.channel_name || '');
  const amount = (value: number | null | undefined, paid: number | null | undefined) => (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">{moneyText(value, fr)}{value && (paid || !airbnb) ? <PaidPill paid={Boolean(paid)} fr={fr} /> : null}</span>
  );

  const rows: Array<[string, ReactNode] | false> = [
    [fr ? 'Arrivée' : 'Check-in', dateText(b.checkin_date, b.checkin_time, fr)],
    [fr ? 'Départ' : 'Check-out', dateText(b.checkout_date, b.checkout_time, fr)],
    [fr ? 'Durée' : 'Length', nightsText(nightsBetween(b), fr)],
    [fr ? 'Voyageurs' : 'Guests', guestsText(b, fr)],
    [fr ? 'Prix' : 'Price', amount(b.price, b.price_paid)],
    Boolean(b.prepayment) && [fr ? 'Acompte' : 'Prepayment', amount(b.prepayment, b.prepayment_paid)],
    Boolean(b.deposit) && [fr ? 'Caution' : 'Deposit', amount(b.deposit, b.deposit_paid)],
    [fr ? 'Téléphone' : 'Phone', b.phone || DASH],
    ['E-mail', b.email ? <a className="inline-flex items-center min-h-[44px] -my-3 text-accent underline break-all" href={`mailto:${b.email}`}>{b.email}</a> : DASH],
    [fr ? 'Langue' : 'Language', languageText(b.language, fr)],
    [fr ? 'Référence' : 'Reference', b.reference_id?.replace(/^smoobu-/, 'Smoobu ') || DASH],
    ['Note', b.notice || DASH],
  ];
  const cleaning = b.cleaning;
  const state = cleaning && CLEANING[cleaning.status as keyof typeof CLEANING];

  return (
    <>
      {saved && (
        <p role="status" className="card p-3 bg-tint text-accent text-sm font-semibold flex items-center gap-2">
          <CheckCircle2 size={18} aria-hidden />{fr ? 'Enregistré dans Smoobu.' : 'Saved in Smoobu.'}
        </p>
      )}
      <div className="card p-4 flex items-center gap-3">
        <span className={`w-10 h-10 rounded-[10px] flex items-center justify-center flex-none ${tone}`}><Icon size={20} strokeWidth={1.75} aria-hidden /></span>
        <div className="flex-1 min-w-0">
          <h2 className="font-semibold break-words">{guestTitle(b, fr)}</h2>
          <p className="text-sm text-muted truncate">{b.property_name}</p>
        </div>
        {b.status === 'cancelled'
          ? <span className="pill bg-danger-tint text-danger"><XCircle size={14} aria-hidden />{fr ? 'Annulée' : 'Cancelled'}</span>
          : <SourcePill booking={b} fr={fr} />}
      </div>

      <dl className="card px-4 divide-y divide-line">
        {rows.filter((r): r is [string, ReactNode] => Boolean(r)).map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 py-3 text-[15px]">
            <dt className="text-muted flex-none">{label}</dt>
            <dd className="font-semibold text-right min-w-0 break-words whitespace-pre-line">{value}</dd>
          </div>
        ))}
      </dl>

      {cleaning && (
        <section className="space-y-2">
          <h2 className="section-title pt-1">{fr ? 'Ménage' : 'Cleaning'}</h2>
          <Link to={`/cleaning/${cleaning.id}`} className="card p-4 flex items-center gap-3 hover:border-accent">
            <span className="tile bg-warn-tint text-warn"><Brush size={20} strokeWidth={1.75} aria-hidden /></span>
            <span className="flex-1 min-w-0">
              <span className="block font-semibold truncate">{cleaning.cleaner_name || (fr ? 'Pas encore attribué' : 'Nobody assigned')}</span>
              <span className="block text-sm text-muted">
                {state && <><state.icon size={14} className="inline -mt-0.5 mr-1.5" aria-hidden />{fr ? state.fr : state.en} · </>}{dateText(cleaning.date, cleaning.start_time, fr)}
              </span>
            </span>
            <ChevronRight size={18} className="text-muted flex-none" aria-hidden />
          </Link>
        </section>
      )}

      <div className="grid grid-cols-2 gap-2.5">
        {(!isOwnerBlock(b) || tel) && (
          <Link to={`/messages?booking=${b.id}`} className={`btn-secondary bg-surface ${tel ? '' : 'col-span-2'}`}><MessageSquare size={18} aria-hidden />Message</Link>
        )}
        {tel && <a href={tel} className="btn-secondary bg-surface"><Phone size={18} aria-hidden />{fr ? 'Appeler' : 'Call'}</a>}
        <Link to={`/booking/${b.id}/edit`} className="btn-primary col-span-2"><Pencil size={18} aria-hidden />{fr ? 'Modifier la réservation' : 'Edit booking'}</Link>
      </div>
    </>
  );
}
