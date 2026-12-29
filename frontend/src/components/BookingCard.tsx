import { Link } from 'react-router-dom';
import { Eye, MessageSquare, Pencil, Phone, X } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { dateText, DASH, guestsText, guestTitle, moneyText, nightsBetween, nightsText, telHref, type BookingRecord } from './bookingFormat';
import { isOwnerBlock } from './owner/bookingActivityUtils';
import Modal from './Modal';
import SourcePill from './SourcePill';

/** One booking as a pop-up in the middle of the screen. Opened from the calendar and from Today. */
export default function BookingCard({ booking, onClose }: { booking: BookingRecord; onClose: () => void }) {
  const { lang } = useApp();
  const fr = lang === 'fr';
  const title = guestTitle(booking, fr);
  const tel = telHref(booking.phone);
  const price = moneyText(booking.price, fr);
  const nights = nightsText(nightsBetween(booking), fr);
  const button = 'whitespace-nowrap !px-2';

  const rows: Array<[string, string]> = [
    [fr ? 'Voyageurs' : 'Guests', guestsText(booking, fr)],
    [fr ? 'Arrivée' : 'Check-in', dateText(booking.checkin_date, booking.checkin_time, fr)],
    [fr ? 'Départ' : 'Check-out', dateText(booking.checkout_date, booking.checkout_time, fr)],
    [fr ? 'Prix' : 'Price', `${price} · ${nights}`],
  ];

  return (
    <Modal label={title} onClose={onClose}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-xl font-semibold pt-1.5 min-w-0 break-words">{title}</h2>
        <button onClick={onClose} className="icon-btn flex-none -mr-2" aria-label={fr ? 'Fermer' : 'Close'}><X size={20} aria-hidden /></button>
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
      </div>
    </Modal>
  );
}
