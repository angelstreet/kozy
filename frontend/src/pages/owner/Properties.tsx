import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Building2, CheckCircle2, Clock, Eye, EyeOff, MoreVertical, PauseCircle, Pencil, Plus, Trash2 } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { t } from '@/i18n';
import { missingIncomeHint, monthlyCashflow } from '@/lib/cashflow';
import { useData } from '@/hooks/useData';
import { useProperties, Property } from '@/hooks/useProperties';
import EmptyState from '@/components/EmptyState';
import { isBlock } from './Dashboard';

interface Stay {
  property_id: number;
  checkin_date: string;
  checkout_date: string;
  channel_name?: string | null;
  source?: string | null;
  price?: number | null;
  status?: string | null;
}

export default function Properties() {
  const { lang } = useApp();
  const fr = lang === 'fr';
  const locale = fr ? 'fr-FR' : 'en-GB';
  const { properties, loading, isEmpty, deleteProperty, toggleEnabled } = useProperties();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Property | null>(null);
  const [notDeleted, setNotDeleted] = useState('');

  const { data: bookings } = useData<Stay[]>('/bookings');
  const stays = useMemo(() => (Array.isArray(bookings) ? bookings.filter(b => !isBlock(b) && !/^cancell?ed$/i.test(b.status || '')) : null), [bookings]);

  useEffect(() => {
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenuOpen(null); setConfirmDelete(null); } };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, []);

  if (loading && !properties.length) return <div className="p-4 text-center text-muted" role="status">{fr ? 'Chargement…' : 'Loading…'}</div>;

  if (isEmpty) {
    return (
      <div className="px-4 lg:px-8 pt-2">
        <h1 className="page-title mb-4">{t('properties', lang)}</h1>
        <EmptyState
          emoji="🏘️"
          title={fr ? 'Aucun logement' : 'No properties yet'}
          subtitle={fr ? 'Ajoutez votre premier logement pour commencer avec Kozy.' : 'Add your first rental property to get started with Kozy.'}
          ctaLabel={fr ? 'Ajouter un logement' : 'Add a property'}
          ctaTo="/add-property"
        />
      </div>
    );
  }

  const today = new Date().toLocaleDateString('sv-SE');
  const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric' });
  const money = (n: number) => n.toLocaleString(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

  const status = (p: Property) => {
    if (!stays) return null;
    const mine = stays.filter(b => b.property_id === p.id);
    const current = mine.find(b => b.checkin_date <= today && b.checkout_date > today);
    if (current) {
      return <span className="flex items-center gap-1.5 text-accent"><CheckCircle2 size={14} className="flex-none" aria-hidden />{fr ? 'Occupé jusqu’au' : 'Occupied until'} {short(current.checkout_date)}</span>;
    }
    const next = mine.filter(b => b.checkin_date > today).sort((x, y) => x.checkin_date.localeCompare(y.checkin_date))[0];
    return (
      <span className="flex items-center gap-1.5 text-muted"><Clock size={14} className="flex-none" aria-hidden />
        {next ? `${fr ? 'Libre jusqu’au' : 'Free until'} ${short(next.checkin_date)}` : (fr ? 'Libre' : 'Free')}
      </span>
    );
  };

  const handleDelete = async (p: Property) => {
    const status = await deleteProperty(p.id).catch(() => 0);
    setConfirmDelete(null);
    setNotDeleted(status === 200 ? '' : status === 409 ? (fr ? `${p.name} : un voyageur a payé ou est en train de payer.` : `${p.name}: a guest has paid or is paying.`)
      : (fr ? `${p.name} n’a pas été supprimé. Réessayez.` : `${p.name} was not deleted. Try again.`));
  };

  const handleToggle = async (p: Property) => {
    setMenuOpen(null);
    await toggleEnabled(p.id, !p.enabled);
  };

  const item = 'w-full min-h-[44px] px-4 text-left text-sm flex items-center gap-3 hover:bg-soft';

  return (
    <div className="px-4 lg:px-8 pt-2 lg:pt-4 pb-6 space-y-4 max-w-3xl">
      <div className="top-row flex items-center justify-between">
        <h1 className="page-title">{t('properties', lang)}</h1>
        <Link to="/add-property" className="w-11 h-11 rounded-xl bg-accent text-accent-ink hover:bg-accent-hover flex items-center justify-center"
          aria-label={fr ? 'Ajouter un logement' : 'Add a property'} title={fr ? 'Ajouter un logement' : 'Add a property'}>
          <Plus size={20} aria-hidden />
        </Link>
      </div>
      {notDeleted && <p className="text-sm text-danger" role="alert">{notDeleted}</p>}

      <div className="card divide-y divide-line">
        {properties.map(p => {
          const cashflow = monthlyCashflow(p.monthly_revenue, p.monthly_charges, p.credit_mensuel);
          return (
            <div key={p.id} className="pl-4 pr-2 py-3 flex items-start gap-3">
              <span className="tile" style={{ color: `color-mix(in srgb, ${p.color} 65%, rgb(var(--ink)))`, backgroundColor: `color-mix(in srgb, ${p.color} 15%, transparent)` }}>
                <Building2 size={20} strokeWidth={1.75} aria-hidden />
              </span>
              <div className="flex-1 min-w-0 text-[13px] space-y-1">
                <h2 className="text-[15px] font-semibold flex items-center gap-2">
                  <span className="truncate">{p.name}</span>
                  {!p.enabled && <span className="pill bg-soft text-muted"><PauseCircle size={14} aria-hidden />{fr ? 'Désactivé' : 'Off'}</span>}
                </h2>
                {status(p)}
                <p className="text-muted">
                  {p.address && <>{p.address} · </>}{fr ? 'Ménage' : 'Cleaning'} {money(Number(p.rate) || 0)}
                </p>
                {(p.ical_airbnb || p.ical_booking || (cashflow !== 'empty' && cashflow !== 0)) && (
                  <p className="flex flex-wrap gap-1.5 pt-0.5">
                    {p.ical_airbnb && <span className="pill bg-air-tint text-air">Airbnb</span>}
                    {p.ical_booking && <span className="pill bg-info-tint text-info">Booking.com</span>}
                    {cashflow === 'missing-income' && <span className="pill bg-soft text-muted">{missingIncomeHint(fr)}</span>}
                    {typeof cashflow === 'number' && cashflow !== 0 && (
                      <span className={`pill ${cashflow > 0 ? 'bg-tint text-accent' : 'bg-danger-tint text-danger'}`}>
                        {cashflow > 0 ? '+' : ''}{money(cashflow)} / {fr ? 'mois' : 'month'}
                      </span>
                    )}
                  </p>
                )}
              </div>

              <div className="relative flex-none">
                <button type="button" className="icon-btn" aria-haspopup="menu" aria-expanded={menuOpen === p.id}
                  aria-label={fr ? `Actions pour ${p.name}` : `Actions for ${p.name}`}
                  onClick={() => setMenuOpen(menuOpen === p.id ? null : p.id)}>
                  <MoreVertical size={20} className="text-muted" aria-hidden />
                </button>
                {menuOpen === p.id && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(null)} aria-hidden />
                    <div role="menu" className="card absolute right-0 top-11 shadow-lg py-1 z-20 min-w-[180px]">
                      <button type="button" role="menuitem" className={item} onClick={() => navigate(`/edit-property/${p.id}`)}>
                        <Pencil size={16} aria-hidden />{fr ? 'Modifier' : 'Edit'}
                      </button>
                      <button type="button" role="menuitem" className={item} onClick={() => handleToggle(p)}>
                        {p.enabled ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
                        {p.enabled ? (fr ? 'Désactiver' : 'Disable') : (fr ? 'Activer' : 'Enable')}
                      </button>
                      <button type="button" role="menuitem" className={`${item} text-danger border-t border-line`}
                        onClick={() => { setMenuOpen(null); setConfirmDelete(p); }}>
                        <Trash2 size={16} aria-hidden />{fr ? 'Supprimer' : 'Delete'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {confirmDelete && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4" onClick={() => setConfirmDelete(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="delete-title" className="card p-6 max-w-sm w-full space-y-4" onClick={e => e.stopPropagation()}>
            <h2 id="delete-title" className="text-lg font-semibold">{fr ? `Supprimer ${confirmDelete.name} ?` : `Delete ${confirmDelete.name}?`}</h2>
            <p className="text-sm text-danger">
              {fr
                ? 'Le logement et toutes ses réservations, tâches et paiements seront supprimés définitivement.'
                : 'This will permanently remove the property and all associated bookings, tasks, and payments.'}
            </p>
            <div className="flex gap-3">
              <button type="button" autoFocus onClick={() => setConfirmDelete(null)} className="btn-secondary flex-1">{fr ? 'Annuler' : 'Cancel'}</button>
              <button type="button" onClick={() => handleDelete(confirmDelete)} className="btn bg-danger text-accent-ink flex-1">{fr ? 'Supprimer' : 'Delete'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
