import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ChevronRight, Clock, Eye, LogIn, LogOut, MessageCircle, MessageSquare, PauseCircle, Send, type LucideIcon } from 'lucide-react';
import { apiFetch } from '@/api';
import { useApp } from '@/contexts/AppContext';
import { useData } from '@/hooks/useData';
import { useProperties } from '@/hooks/useProperties';
import { whatsAppBroken, whatsAppToLink, type WhatsAppState } from '@/components/WhatsAppLink';
import EmptyState from '@/components/EmptyState';
import { reportLabel } from '@/components/visit';
import { cleanGuestName } from '@/components/owner/bookingActivityUtils';
import { guestStays, nightsBetween as nights, occupancyRate, totalRevenue, ymd } from '@/lib/stays';

interface Booking {
  id: number;
  property_id: number;
  property_name: string;
  checkin_date: string;
  checkout_date: string;
  checkin_time?: string | null;
  checkout_time?: string | null;
  guest_name: string;
  channel_name?: string | null;
  source?: string | null;
  price?: number | null;
  adults?: number | null;
  children?: number | null;
}

interface PlannedMessage { bookingId: number; templateKey: string; guestName: string; sendAt: string; due: boolean }
interface OpenReport { id: number; type: string; what: string | null; taskId: number | null; property: string; cleaner: string | null }
interface MessagingPreview { settings: { mode: 'off' | 'dry_run' | 'live' }; messages: PlannedMessage[] }

export { isBlock } from '@/lib/stays';

const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

export const TEMPLATE_LABELS: Record<string, [string, string]> = {
  confirmation: ['Welcome', 'Bienvenue'],
  pre_arrival: ['Before arrival', 'Avant l’arrivée'],
  checkin: ['Arrival day', 'Jour d’arrivée'],
  checkout_reminder: ['Check-out reminder', 'Rappel de départ'],
  checkout_day: ['Check-out day', 'Jour de départ'],
  review: ['Review request', 'Demande d’avis'],
};

function shortName(name: string) {
  const parts = cleanGuestName(name).split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] || '—';
  const first = parts[0].charAt(0).toUpperCase() + parts[0].slice(1).toLowerCase();
  return `${first} ${parts[parts.length - 1].charAt(0).toUpperCase()}.`;
}

function Kpi({ label, period, value, tone }: { label: string; period?: string; value: string; tone?: string }) {
  return (
    <div className="card p-3 text-center">
      <div className="text-xs text-muted truncate" title={label}>{label}</div>
      {period && <div className="text-[11px] text-muted">{period}</div>}
      <div className={`text-xl font-semibold mt-1 tabular-nums ${tone || ''}`}>{value}</div>
    </div>
  );
}

/** One line of a card: opens `to`. */
function Row({ to, icon: Icon, tone = '', title, detail, end }: { to: string; icon: LucideIcon; tone?: string; title: string; detail: string; end?: React.ReactNode }) {
  return (
    <Link to={to} className="p-4 flex items-center gap-3 hover:bg-soft">
      <span className={`tile ${tone}`}><Icon size={20} strokeWidth={1.75} aria-hidden /></span>
      <span className="flex-1 min-w-0">
        <span className="block text-[15px] font-semibold truncate">{title}</span>
        <span className="block text-[13px] text-muted mt-0.5 truncate">{detail}</span>
      </span>
      {end ?? <ChevronRight size={20} className="text-muted flex-none" aria-hidden />}
    </Link>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="section-title">{title}</h2>
      <div className="card divide-y divide-line overflow-hidden">{children}</div>
    </section>
  );
}

const WARN = 'bg-warn-tint text-warn';

export default function Dashboard() {
  const { lang, saves } = useApp();
  const fr = lang === 'fr';
  const locale = fr ? 'fr-FR' : 'en-GB';
  const { properties, loading, isEmpty } = useProperties();
  // All at once: waiting for one before asking for the next made the page slow.
  const { data: bookingRows, loading: bookingsLoading } = useData<Booking[]>('/bookings');
  const bookings = useMemo(() => (Array.isArray(bookingRows) ? bookingRows : []), [bookingRows]);
  const { data: activity } = useData<{ reports?: OpenReport[] }>('/cleaning/activity');
  const reports = activity?.reports ?? [];
  const { data: planned, failed: previewFailed } = useData<MessagingPreview>('/messaging/preview?days=3');
  const preview = previewFailed ? 'error' : planned ?? null;
  const [whatsapp, setWhatsapp] = useState<WhatsAppState | null>(null);

  // Not kept on the device: it can hold the QR code that opens the owner's WhatsApp.
  useEffect(() => {
    apiFetch('/whatsapp/link').then(r => (r.ok ? r.json() : null)).then(setWhatsapp).catch(() => {});
  }, [saves]);

  const now = new Date();
  const today = ymd(now);

  const view = useMemo(() => {
    const guests = guestStays(bookings);
    const arrivals = guests.filter(b => b.checkin_date === today);
    const departures = guests.filter(b => b.checkout_date === today);
    const in30 = ymd(addDays(now, 30));
    const in7 = ymd(addDays(now, 7));
    const [y, m] = today.split('-').map(Number);
    const revenue = totalRevenue(guests, ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 1)));
    const weekArrivals = guests.filter(b => b.checkin_date > today && b.checkin_date <= in7).length;
    const upcoming = guests
      .flatMap(b => [
        { b, kind: 'in' as const, date: b.checkin_date },
        { b, kind: 'out' as const, date: b.checkout_date },
      ])
      .filter(e => e.date > today)
      .sort((x, y) => x.date.localeCompare(y.date))
      .slice(0, 3);
    return {
      arrivals, departures, upcoming, weekArrivals, revenue,
      occupancy: occupancyRate(guests, properties.length, today, in30),
      byProperty: properties.map(p => {
        const mine = guests.filter(b => b.property_id === p.id);
        const current = mine.find(b => b.checkin_date <= today && b.checkout_date > today);
        const next = mine.filter(b => b.checkin_date > today).sort((x, y) => x.checkin_date.localeCompare(y.checkin_date))[0];
        return { p, current, next };
      }),
    };
  }, [bookings, properties, today]);

  if (loading || (bookingsLoading && !isEmpty)) {
    return (
      <div className="p-4 space-y-4" aria-busy="true">
        <div className="h-8 w-40 rounded-lg bg-line/60" />
        <div className="grid grid-cols-3 gap-2">{[0, 1, 2].map(i => <div key={i} className="card h-[72px]" />)}</div>
        {[0, 1].map(i => <div key={i} className="card h-[76px]" />)}
      </div>
    );
  }

  if (isEmpty) {
    return (
      <EmptyState
        emoji="🏠"
        title={fr ? 'Bienvenue sur Kozy' : 'Welcome to Kozy'}
        subtitle={fr ? 'Ajoutez un logement ou connectez Smoobu dans Plus.' : 'Add a property, or connect Smoobu in More.'}
        ctaLabel={fr ? 'Ajouter un logement' : 'Add a property'}
        ctaTo="/add-property"
      />
    );
  }

  const dateLabel = now.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  const plural = (n: number, en: string, frw: string) => `${n} ${fr ? frw : en}${n === 1 ? '' : 's'}`;
  const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric' });
  const guestsLabel = (b: Booking) => plural((b.adults || 0) + (b.children || 0) || 1, 'guest', 'voyageur');
  const money = (n: number) => n.toLocaleString(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const timeLabel = (t: string | null | undefined, fallback: string) => {
    const [h, m] = (t || fallback).split(':');
    return fr ? `${Number(h)}h${m && m !== '00' ? m : ''}` : `${h}:${m}`;
  };

  const ready = preview && preview !== 'error' ? preview : null;
  const mode = ready?.settings.mode;
  const next = ready?.messages?.[0];
  const modeBadge = mode === 'live'
    ? <span className="pill bg-tint text-accent"><Send size={14} aria-hidden />{fr ? 'Actif' : 'Live'}</span>
    : mode === 'dry_run'
      ? <span className="pill bg-info-tint text-info"><Eye size={14} aria-hidden />{fr ? 'Mode test' : 'Test mode'}</span>
      : <span className="pill bg-soft text-muted"><PauseCircle size={14} aria-hidden />{fr ? 'Arrêté' : 'Off'}</span>;

  return (
    <div className="px-4 lg:px-8 pt-2 pb-6 space-y-5">
      <div>
        <h1 className="page-title">{fr ? 'Aujourd’hui' : 'Today'}</h1>
        <p className="text-sm text-muted mt-1 first-letter:uppercase">
          {dateLabel} · {plural(view.arrivals.length, 'arrival', 'arrivée')}, {plural(view.departures.length, 'departure', 'départ')}
        </p>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Kpi label={fr ? 'Occupation' : 'Occupancy'} period={fr ? '30 prochains jours' : 'next 30 days'} value={`${view.occupancy} %`} />
        <Kpi label={fr ? 'Ce mois-ci' : 'This month'} value={money(view.revenue)} />
        <Kpi label={fr ? 'Arrivées 7 j' : 'Arrivals, 7 d'} value={String(view.weekArrivals)} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <div className="space-y-5">
          {(reports.length > 0 || whatsAppBroken(whatsapp) || whatsAppToLink(whatsapp)) && (
            <Section title={fr ? 'À traiter' : 'Needs you'}>
              {whatsAppBroken(whatsapp) && (
                <Row to="/more#whatsapp" icon={AlertTriangle} tone={WARN}
                  title={fr ? 'WhatsApp ne marche plus' : 'WhatsApp stopped working'}
                  detail={whatsapp?.state === 'logged_out' ? (fr ? 'Scannez à nouveau le code QR' : 'Scan the QR code again') : (fr ? 'Les messages attendent' : 'Messages are waiting')} />
              )}
              {whatsAppToLink(whatsapp) && (
                <Row to="/more#whatsapp" icon={MessageCircle} tone={WARN}
                  title={fr ? 'Liez votre WhatsApp' : 'Link your WhatsApp'}
                  detail={fr ? 'Pour écrire à votre équipe' : 'To message your cleaners'} />
              )}
              {reports.map(r => (
                <Row key={r.id} to={r.taskId ? `/cleaning/${r.taskId}` : '/cleaners'} icon={AlertTriangle} tone={WARN}
                  title={r.what || reportLabel(r.type, fr)} detail={[r.property, r.cleaner].filter(Boolean).join(' · ')} />
              ))}
            </Section>
          )}
          {view.arrivals.length > 0 && (
            <Section title={fr ? 'Arrivées' : 'Arriving'}>
              {view.arrivals.map(b => (
                <Row key={b.id} to={`/booking/${b.id}`} icon={LogIn} title={`${shortName(b.guest_name)} · ${timeLabel(b.checkin_time, '16:00')}`}
                  detail={`${b.property_name} · ${guestsLabel(b)} · ${plural(nights(b.checkin_date, b.checkout_date), 'night', 'nuit')}`} />
              ))}
            </Section>
          )}
          {view.departures.length > 0 && (
            <Section title={fr ? 'Départs' : 'Leaving'}>
              {view.departures.map(b => (
                <Row key={b.id} to={`/booking/${b.id}`} icon={LogOut} tone={WARN} title={`${shortName(b.guest_name)} · ${timeLabel(b.checkout_time, '12:00')}`}
                  detail={`${b.property_name} · ${fr ? 'ménage à prévoir' : 'cleaning to do'}`} />
              ))}
            </Section>
          )}
          {view.arrivals.length + view.departures.length === 0 && (view.upcoming.length ? (
            <Section title={fr ? 'Rien aujourd’hui. Prochainement' : 'Nothing today. Coming up'}>
              {view.upcoming.map(({ b, kind, date }) => (
                <Row key={`${kind}-${b.id}`} to={`/booking/${b.id}`} icon={kind === 'in' ? LogIn : LogOut} tone={kind === 'out' ? WARN : ''}
                  title={`${shortName(b.guest_name)} · ${kind === 'in' ? (fr ? 'arrivée' : 'arrives') : (fr ? 'départ' : 'leaves')}`}
                  detail={`${b.property_name} · ${short(date)}`} />
              ))}
            </Section>
          ) : (
            <p className="text-sm text-muted">{fr ? 'Aucune réservation à venir.' : 'No upcoming bookings.'}</p>
          ))}
        </div>

        <div className="space-y-5">
          <Section title={fr ? 'Messages automatiques' : 'Automatic messages'}>
            <Row to={next ? `/messages?tab=automatic&booking=${next.bookingId}&template=${next.templateKey}` : '/messages?tab=automatic'} icon={MessageSquare} tone="bg-info-tint text-info" end={ready ? modeBadge : undefined}
              title={next
                ? shortName(next.guestName)
                : ready ? (fr ? 'Aucun message prévu' : 'No message planned') : 'Messages'}
              detail={next
                ? `${new Date(next.sendAt).toLocaleString(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · ${(TEMPLATE_LABELS[next.templateKey] || [next.templateKey, next.templateKey])[fr ? 1 : 0]}`
                : preview === 'error'
                  ? (fr ? 'Connectez Smoobu dans Plus.' : 'Connect Smoobu in More.')
                  : ready ? (fr ? 'Dans les 3 jours' : 'In the next 3 days') : (fr ? 'Chargement…' : 'Loading…')} />
          </Section>

          <Section title={fr ? 'Logements' : 'Properties'}>
            {view.byProperty.map(({ p, current, next: nb }) => (
              <div key={p.id} className="px-4 py-3 flex items-center gap-3">
                <span className="w-2.5 h-2.5 rounded-full flex-none" style={{ backgroundColor: p.color }} aria-hidden />
                <span className="flex-1 min-w-0 text-sm font-semibold truncate">{p.name}</span>
                {current ? (
                  <span className="pill bg-tint text-accent"><CheckCircle2 size={14} aria-hidden />{fr ? 'Occupé' : 'Occupied'} · {short(current.checkout_date)}</span>
                ) : (
                  <span className="pill bg-soft text-muted"><Clock size={14} aria-hidden />{fr ? 'Libre' : 'Free'}{nb ? ` · ${short(nb.checkin_date)}` : ''}</span>
                )}
              </div>
            ))}
          </Section>
        </div>
      </div>
    </div>
  );
}
