import { apiFetch } from '@/api';
import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, Loader2 } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { API_BASE } from '@/apiBase';
import FormField, { PROPERTY_COLORS } from '@/components/FormField';
import { missingIncomeHint, monthlyCashflow } from '@/lib/cashflow';

export default function EditProperty() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { invalidateCache, lang } = useApp();
  const fr = lang === 'fr';
  const locale = fr ? 'fr-FR' : 'en-GB';
  const money = (n: number) => n.toLocaleString(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [smoobuKeyExists, setSmoobuKeyExists] = useState(false);
  const [form, setForm] = useState({
    name: '', address: '', ical_airbnb: '', ical_booking: '',
    checkout_time: '10:00', checkin_time: '16:00', cleaning_mins: 120,
    rate: 50, sunday_rate: 70, color: '#3B82F6',
    purchase_price: 0, travaux: 0, monthly_charges: 0, monthly_revenue: 0, credit_mensuel: 0,
  });

  const upd = (k: string, v: any) => setForm(f => ({ ...f, [k]: v }));

  useEffect(() => {
    apiFetch(`/properties`).then(r => r.json()).then(data => {
      const p = (Array.isArray(data) ? data : []).find((x: any) => x.id === Number(id));
      if (p) {
        setForm({
          name: p.name || '', address: p.address || '',
          ical_airbnb: p.ical_airbnb || '', ical_booking: p.ical_booking || '',
          checkout_time: p.checkout_time || '10:00', checkin_time: p.checkin_time || '16:00',
          cleaning_mins: p.cleaning_mins || 120, rate: p.rate || 50,
          sunday_rate: p.sunday_rate || 70, color: p.color || '#3B82F6',
          purchase_price: p.purchase_price || 0, travaux: p.travaux || 0,
          monthly_charges: p.monthly_charges || 0, monthly_revenue: p.monthly_revenue || 0,
          credit_mensuel: p.credit_mensuel || 0,
        });
      }
      setLoading(false);
    }).catch(() => setLoading(false));
    apiFetch(`/settings/smoobu-key-exists`).then(r => r.json()).then(data => setSmoobuKeyExists(data.exists)).catch(() => {});
  }, [id]);

  const submit = async () => {
    setSaving(true);
    setSaveFailed(false);
    try {
      const res = await apiFetch(`/properties/${id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (!res.ok) throw new Error('save failed');
      invalidateCache(`${API_BASE}/properties`);
      navigate('/properties');
    } catch { setSaveFailed(true); }
    setSaving(false);
  };

  if (loading) return <div className="p-4 text-center text-muted" role="status">{fr ? 'Chargement…' : 'Loading…'}</div>;

  return (
    <div className="min-h-screen bg-page text-ink">
      <header className="flex items-center gap-1 px-2 py-1.5 bg-surface border-b border-line">
        <button type="button" className="icon-btn" aria-label={fr ? 'Retour' : 'Back'} onClick={() => navigate(-1)}><ArrowLeft size={20} aria-hidden /></button>
        <h1 className="font-semibold text-lg flex-1">{fr ? 'Modifier le logement' : 'Edit property'}</h1>
      </header>

      <div className="p-4 space-y-4 max-w-2xl">
        <FormField label={fr ? 'Nom du logement *' : 'Property name *'} value={form.name} onValue={v => upd('name', v)} />

        <FormField label={fr ? 'Adresse' : 'Address'} value={form.address} onValue={v => upd('address', v)} />

        <div className="grid grid-cols-2 gap-3">
          <FormField label={fr ? 'Heure de départ' : 'Check-out time'} type="time" value={form.checkout_time} onValue={v => upd('checkout_time', v)} />
          <FormField label={fr ? 'Heure d’arrivée' : 'Check-in time'} type="time" value={form.checkin_time} onValue={v => upd('checkin_time', v)} />
        </div>

        <div className="grid grid-cols-3 gap-3">
          <FormField label={fr ? 'Ménage (€)' : 'Cleaning (€)'} type="number" value={form.rate} onValue={v => upd('rate', Number(v))} />
          <FormField label={fr ? 'Dimanche (€)' : 'Sunday (€)'} type="number" value={form.sunday_rate} onValue={v => upd('sunday_rate', Number(v))} />
          <FormField label={fr ? 'Durée (min)' : 'Length (min)'} type="number" value={form.cleaning_mins} onValue={v => upd('cleaning_mins', Number(v))} />
        </div>

        {/* Financial section */}
        <div className="border-t pt-4 mt-2">
          <h2 className="section-title mb-3">Finances</h2>
          <div className="grid grid-cols-2 gap-3">
            <FormField label={fr ? 'Prix d’achat (€)' : 'Purchase price (€)'} type="number" value={form.purchase_price || ''} onValue={v => upd('purchase_price', Number(v) || 0)} placeholder="150000" />
            <FormField label={fr ? 'Travaux (€)' : 'Renovation (€)'} type="number" value={form.travaux || ''} onValue={v => upd('travaux', Number(v) || 0)} placeholder="20000" />
            <FormField label={fr ? 'Revenus mensuels (€)' : 'Monthly income (€)'} type="number" value={form.monthly_revenue || ''} onValue={v => upd('monthly_revenue', Number(v) || 0)} placeholder="1200" />
            <FormField label={fr ? 'Charges mensuelles (€)' : 'Monthly costs (€)'} type="number" value={form.monthly_charges || ''} onValue={v => upd('monthly_charges', Number(v) || 0)} placeholder="300" />
            <FormField label={fr ? 'Crédit mensuel (€)' : 'Monthly loan (€)'} className="col-span-2" type="number" value={form.credit_mensuel || ''} onValue={v => upd('credit_mensuel', Number(v) || 0)} placeholder="650" />
          </div>
          {/* Cashflow summary */}
          {(() => {
            const cashflow = monthlyCashflow(form.monthly_revenue, form.monthly_charges, form.credit_mensuel);
            if (cashflow === 'empty') return null;
            if (cashflow === 'missing-income') return <p className="mt-3 p-3 rounded-xl bg-soft text-sm text-muted">{missingIncomeHint(fr)}</p>;
            const annualCashflow = cashflow * 12;
            const totalInvestment = (form.purchase_price || 0) + (form.travaux || 0);
            const roi = totalInvestment > 0 ? (annualCashflow / totalInvestment) * 100 : 0;
            return (
              <div className={`mt-3 p-3 rounded-xl ${cashflow >= 0 ? 'bg-tint' : 'bg-danger-tint'}`}>
                <div className="flex justify-between text-sm">
                  <span>{fr ? 'Trésorerie mensuelle' : 'Monthly cash flow'}</span>
                  <span className={`font-semibold ${cashflow >= 0 ? 'text-accent' : 'text-danger'}`}>
                    {cashflow >= 0 ? '+' : ''}{money(cashflow)}
                  </span>
                </div>
                <div className="flex justify-between text-sm mt-1">
                  <span>{fr ? 'Trésorerie annuelle' : 'Yearly cash flow'}</span>
                  <span className={`font-semibold ${annualCashflow >= 0 ? 'text-accent' : 'text-danger'}`}>
                    {annualCashflow >= 0 ? '+' : ''}{money(annualCashflow)}
                  </span>
                </div>
                {totalInvestment > 0 && (
                  <>
                    <div className="flex justify-between text-sm mt-1">
                      <span>{fr ? 'Investissement total' : 'Total investment'}</span>
                      <span className="font-medium">{money(totalInvestment)}</span>
                    </div>
                    <div className="flex justify-between text-sm mt-1">
                      <span>{fr ? 'Rendement' : 'Return'}</span>
                      <span className={`font-semibold ${roi >= 0 ? 'text-accent' : 'text-danger'}`}>{roi.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %</span>
                    </div>
                  </>
                )}
              </div>
            );
          })()}
        </div>

        {!smoobuKeyExists && (
          <>
            <FormField label={fr ? 'Lien iCal Airbnb' : 'Airbnb iCal URL'} value={form.ical_airbnb} onValue={v => upd('ical_airbnb', v)} placeholder="https://www.airbnb.com/calendar/ical/..." />

            <FormField label={fr ? 'Lien iCal Booking.com' : 'Booking.com iCal URL'} value={form.ical_booking} onValue={v => upd('ical_booking', v)} placeholder="https://admin.booking.com/..." />
          </>
        )}

        {smoobuKeyExists && (
          <div className="bg-tint rounded-xl p-4 text-sm">
            <p className="font-medium text-accent mb-1">{fr ? 'Smoobu est connecté' : 'Smoobu is connected'}</p>
            <p className="text-accent">{fr ? 'Les réservations arrivent de Smoobu avec les informations des voyageurs.' : 'Bookings are synced from Smoobu with full guest details.'}</p>
          </div>
        )}

        <fieldset>
          <legend className="text-sm font-medium mb-1">{fr ? 'Couleur' : 'Colour'}</legend>
          <div className="flex flex-wrap">
            {PROPERTY_COLORS.map((c, i) => (
              <button key={c} type="button" onClick={() => upd('color', c)} aria-pressed={form.color === c}
                aria-label={`${fr ? 'Couleur' : 'Colour'} ${i + 1}`} className="w-11 h-11 rounded-full flex items-center justify-center">
                <span className={`w-8 h-8 rounded-full border-2 ${form.color === c ? 'border-ink scale-110' : 'border-transparent'}`} style={{ backgroundColor: c }} />
              </button>
            ))}
          </div>
        </fieldset>

        {saveFailed && <p role="alert" className="bg-danger-tint text-danger rounded-xl p-3 text-sm">{fr ? 'Enregistrement impossible. Réessayez.' : 'Could not save. Try again.'}</p>}

        <button type="button" disabled={saving || !form.name.trim()} onClick={submit} className="btn-primary w-full">
          {saving ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Check size={18} aria-hidden />}
          {saving ? (fr ? 'Enregistrement…' : 'Saving…') : (fr ? 'Enregistrer' : 'Save changes')}
        </button>
      </div>
    </div>
  );
}
