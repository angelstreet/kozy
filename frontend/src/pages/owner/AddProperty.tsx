import { apiFetch } from '@/api';
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Loader2 } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { API_BASE } from '@/apiBase';
import FormField from '@/components/FormField';

interface FormData {
  name: string;
  ical_airbnb: string;
  ical_booking: string;
  color: string;
  cleaner_option: 'skip' | 'invite' | 'existing';
  cleaner_name: string;
  cleaner_email: string;
  cleaner_id: number | null;
}

export default function AddProperty() {
  const navigate = useNavigate();
  const { invalidateCache, lang } = useApp();
  const fr = lang === 'fr';
  const [saveFailed, setSaveFailed] = useState(false);
  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [airbnbValid, setAirbnbValid] = useState<boolean | null>(null);
  const [bookingValid, setBookingValid] = useState<boolean | null>(null);
  const [testingAirbnb, setTestingAirbnb] = useState(false);
  const [testingBooking, setTestingBooking] = useState(false);
  const [airbnbPreview, setAirbnbPreview] = useState<any[] | null>(null);
  const [bookingPreview, setBookingPreview] = useState<any[] | null>(null);
  const [existingCleaners, setExistingCleaners] = useState<any[]>([]);
  const [smoobuKeyExists, setSmoobuKeyExists] = useState(false);
  const [form, setForm] = useState<FormData>({
    name: '', ical_airbnb: '', ical_booking: '', color: '#3B82F6',
    cleaner_option: 'skip', cleaner_name: '', cleaner_email: '', cleaner_id: null,
  });

  const upd = (k: keyof FormData, v: any) => setForm(f => ({ ...f, [k]: v }));

  const testIcal = async (url: string, type: 'airbnb' | 'booking') => {
    const setTesting = type === 'airbnb' ? setTestingAirbnb : setTestingBooking;
    const setValid = type === 'airbnb' ? setAirbnbValid : setBookingValid;
    const setPreview = type === 'airbnb' ? setAirbnbPreview : setBookingPreview;
    setTesting(true);
    setPreview(null);
    try {
      const res = await apiFetch(`/ical-preview`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      });
      const data = await res.json();
      setValid(data.valid);
      if (data.valid && data.bookings) setPreview(data.bookings);
    } catch { setValid(false); }
    setTesting(false);
  };

  useEffect(() => {
    apiFetch(`/cleaners`).then(r => r.json()).then(setExistingCleaners).catch(() => {});
    apiFetch(`/settings/smoobu-key-exists`).then(r => r.json()).then(data => setSmoobuKeyExists(data.exists)).catch(() => {});
  }, []);

  const submit = async () => {
    setSaving(true);
    setSaveFailed(false);
    try {
      let cleanerId = form.cleaner_id;
      if (form.cleaner_option === 'invite' && form.cleaner_name && form.cleaner_email) {
        const res = await apiFetch(`/cleaners/invite`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: form.cleaner_name, email: form.cleaner_email })
        });
        if (!res.ok) throw new Error('invite failed');
        const cleaner = await res.json();
        cleanerId = cleaner.id;
      }

      const saved = await apiFetch(`/properties`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name, address: '',
          ical_airbnb: form.ical_airbnb || null,
          ical_booking: form.ical_booking || null,
          color: form.color,
          cleaner_id: cleanerId,
        })
      });
      if (!saved.ok) throw new Error('save failed');

      invalidateCache(`${API_BASE}/properties`);
      navigate('/dashboard');
    } catch { setSaveFailed(true); }
    setSaving(false);
  };

  const ical = [
    { type: 'airbnb' as const, field: 'ical_airbnb' as const, name: 'Airbnb', placeholder: 'https://www.airbnb.com/calendar/ical/...', valid: airbnbValid, setValid: setAirbnbValid, testing: testingAirbnb, preview: airbnbPreview },
    { type: 'booking' as const, field: 'ical_booking' as const, name: 'Booking.com', placeholder: 'https://admin.booking.com/...', valid: bookingValid, setValid: setBookingValid, testing: testingBooking, preview: bookingPreview },
  ];
  const options = [
    { id: 'skip' as const, title: fr ? 'Plus tard' : 'Skip for now', detail: fr ? 'Vous pourrez choisir quelqu’un ensuite' : 'You can assign cleaners later' },
    { id: 'invite' as const, title: fr ? 'Inviter par e-mail' : 'Invite by email', detail: fr ? 'Envoyer une invitation à une nouvelle personne' : 'Send an invite to a new cleaner' },
    ...(existingCleaners.length > 0 ? [{ id: 'existing' as const, title: fr ? 'Choisir dans l’équipe' : 'Select existing cleaner', detail: fr ? 'Une personne déjà enregistrée' : 'Choose from your team' }] : []),
  ];

  return (
    <div className="min-h-screen bg-page text-ink">
      <header className="flex items-center gap-1 px-2 py-1.5 bg-surface border-b border-line">
        <button type="button" className="icon-btn" aria-label={fr ? 'Retour' : 'Back'} onClick={() => (step > 1 ? setStep(s => s - 1) : navigate(-1))}><ArrowLeft size={20} aria-hidden /></button>
        <h1 className="font-semibold text-lg flex-1">{fr ? 'Ajouter un logement' : 'Add property'}</h1>
        <span className="top-row text-sm text-muted pr-2">{fr ? 'Étape' : 'Step'} {step}/2</span>
      </header>

      <div className="flex gap-1 px-4 pt-3 max-w-2xl" aria-hidden>
        {[1, 2].map(s => <div key={s} className={`h-1 flex-1 rounded-full ${s <= step ? 'bg-accent' : 'bg-line'}`} />)}
      </div>

      <div className="p-4 max-w-2xl">
        {/* Step 1: name and iCal links */}
        {step === 1 && (
          <div className="space-y-4">
            <FormField label={fr ? 'Nom du logement *' : 'Property name *'} value={form.name} onValue={v => upd('name', v)}
              placeholder={fr ? 'ex. Studio Montmartre' : 'e.g. Studio Montmartre'} />

            {!smoobuKeyExists && (
              <>
                <div className="bg-tint text-accent rounded-xl p-4 text-sm">
                  <p className="font-semibold mb-1">{fr ? 'Connectez vos calendriers' : 'Connect your calendars'}</p>
                  <p>{fr ? 'Importez les réservations d’Airbnb et de Booking.com. Les deux sont facultatifs.' : 'Import bookings from Airbnb and/or Booking.com. Both optional.'}</p>
                </div>

                {ical.map(c => (
                  <div key={c.type}>
                    <FormField label={fr ? `Lien iCal ${c.name}` : `${c.name} iCal URL`} value={form[c.field]}
                      onValue={v => { upd(c.field, v); c.setValid(null); }} placeholder={c.placeholder}>
                      <button type="button" disabled={!form[c.field].trim() || c.testing} onClick={() => testIcal(form[c.field], c.type)} className="btn-secondary">
                        {c.testing ? <Loader2 size={16} className="animate-spin" aria-label={fr ? 'Test en cours' : 'Testing'} /> : (fr ? 'Tester' : 'Test')}
                      </button>
                    </FormField>
                    <div aria-live="polite">
                      {c.valid === true && <p className="text-accent text-sm mt-1">{fr ? 'Lien iCal valide' : 'Valid iCal feed'}</p>}
                      {c.valid === false && <p className="text-danger text-sm mt-1">{fr ? 'Lien impossible à vérifier' : 'Could not validate URL'}</p>}
                    </div>
                    {c.preview && c.preview.length > 0 && (
                      <div className="card mt-2 p-3 max-h-40 overflow-y-auto">
                        <p className="text-xs font-semibold text-muted mb-2">{c.preview.length} {fr ? 'réservation(s) trouvée(s) :' : 'booking(s) found:'}</p>
                        {c.preview.slice(0, 5).map((b: any, i: number) => (
                          <div key={i} className="text-xs py-1 border-b border-line last:border-0">
                            <span className="font-semibold">{b.guest_name || (fr ? 'Inconnu' : 'Unknown')}</span> · {b.checkin_date} → {b.checkout_date}
                          </div>
                        ))}
                        {c.preview.length > 5 && <p className="text-xs text-muted mt-1">{fr ? `… et ${c.preview.length - 5} de plus` : `… and ${c.preview.length - 5} more`}</p>}
                      </div>
                    )}
                  </div>
                ))}
              </>
            )}

            {smoobuKeyExists && (
              <div className="bg-tint text-accent rounded-xl p-4 text-sm">
                <p className="font-semibold mb-1">{fr ? 'Smoobu est connecté' : 'Smoobu is connected'}</p>
                <p>{fr ? 'Les réservations arriveront de Smoobu avec les informations des voyageurs.' : 'Bookings will be synced from Smoobu with full guest details.'}</p>
              </div>
            )}

            <button type="button" disabled={!form.name.trim()} onClick={() => setStep(2)} className="btn-primary w-full">
              {fr ? 'Suivant' : 'Next'} <ArrowRight size={18} aria-hidden />
            </button>
          </div>
        )}

        {/* Step 2: who cleans */}
        {step === 2 && (
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold">{fr ? 'Qui fait le ménage ?' : 'Assign a cleaner'}</h2>
              <p className="text-sm text-muted mt-1">{fr ? 'Facultatif : vous pouvez le faire maintenant ou plus tard.' : 'Optionally assign a cleaner to this property now, or do it later.'}</p>
            </div>

            <div className="space-y-3">
              {options.map(o => (
                <button key={o.id} type="button" onClick={() => upd('cleaner_option', o.id)} aria-pressed={form.cleaner_option === o.id}
                  className={`w-full p-4 rounded-xl border-2 text-left ${form.cleaner_option === o.id ? 'border-accent bg-tint' : 'border-line'}`}>
                  <p className="font-semibold">{o.title}</p>
                  <p className="text-sm text-muted">{o.detail}</p>
                </button>
              ))}

              {form.cleaner_option === 'invite' && (
                <div className="pl-4 space-y-3">
                  <FormField label={fr ? 'Nom' : 'Name'} value={form.cleaner_name} onValue={v => upd('cleaner_name', v)} />
                  <FormField label="E-mail" type="email" value={form.cleaner_email} onValue={v => upd('cleaner_email', v)} placeholder="cleaner@email.com" />
                </div>
              )}

              {form.cleaner_option === 'existing' && (
                <div className="pl-4 space-y-2">
                  {existingCleaners.map(c => (
                    <button key={c.id} type="button" onClick={() => upd('cleaner_id', c.id)} aria-pressed={form.cleaner_id === c.id}
                      className={`w-full p-3 rounded-xl border text-left ${form.cleaner_id === c.id ? 'border-accent bg-tint' : 'border-line'}`}>
                      <p className="font-semibold">{c.name}</p>
                      <p className="text-sm text-muted">{c.email}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {saveFailed && <p role="alert" className="bg-danger-tint text-danger rounded-xl p-3 text-sm">{fr ? 'Enregistrement impossible. Réessayez.' : 'Could not save. Try again.'}</p>}

            <button type="button" disabled={saving} onClick={submit} className="btn-primary w-full">
              {saving ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Check size={18} aria-hidden />}
              {saving ? (fr ? 'Enregistrement…' : 'Saving…') : (fr ? 'Créer le logement' : 'Create property')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
