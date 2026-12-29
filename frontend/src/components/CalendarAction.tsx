import { useEffect, useId, useState, type FormEvent } from 'react';
import { AlertCircle, ArrowLeft, Ban, Check, CheckCircle2, Info, Loader2, Tag, UserPlus, X, type LucideIcon } from 'lucide-react';
import { apiFetch } from '@/api';
import { useApp } from '@/contexts/AppContext';
import type { Property } from '@/hooks/useProperties';
import { dateText, guestsText, moneyText, nightsBetween, nightsText } from './bookingFormat';
import FormField from './FormField';
import Modal from './Modal';
import { addDays, defaultStay, isDate, localDate, minStayRange, priceRange, stayTotal, type Night } from './nightRates';
import { smoobuFailure } from './smoobuFailure';

type Kind = 'booking' | 'block' | 'price';
const KINDS: Array<{ kind: Kind; icon: LucideIcon; label: [string, string]; title: [string, string]; path: string; done: [string, string]; confirm: [string, string] }> = [
  { kind: 'booking', icon: UserPlus, label: ['Booking', 'Réserver'], title: ['Add a booking', 'Ajouter une réservation'], path: 'reservations',
    done: ['Booking added', 'Réservation ajoutée'], confirm: ['Add this booking?', 'Ajouter cette réservation ?'] },
  { kind: 'block', icon: Ban, label: ['Block', 'Bloquer'], title: ['Block dates', 'Bloquer des dates'], path: 'blocks',
    done: ['Dates blocked', 'Dates bloquées'], confirm: ['Block these dates?', 'Bloquer ces dates ?'] },
  { kind: 'price', icon: Tag, label: ['Price', 'Prix'], title: ['Change the price', 'Changer le prix'], path: 'rates',
    done: ['Price changed', 'Prix modifié'], confirm: ['Change this price?', 'Changer ce prix ?'] },
];

const EMPTY = { first_name: '', last_name: '', adults: '2', children: '0', phone: '', email: '', notice: '', total: '', nightly: '', min_stay: '' };
type Field = keyof typeof EMPTY;
const number = (v: string) => Number(v.trim().replace(',', '.'));
const isWhole = (v: string, min: number, max: number) => /^\d+$/.test(v.trim()) && Number(v) >= min && Number(v) <= max;

/** The fields that cannot be sent, by the same rules as the server. */
function wrongFields(kind: Kind, f: typeof EMPTY): Field[] {
  const wrong: Field[] = [];
  if (kind === 'booking') {
    if (!f.first_name.trim()) wrong.push('first_name');
    if (!f.last_name.trim()) wrong.push('last_name');
    if (!isWhole(f.adults, 1, 50)) wrong.push('adults');
    if (!isWhole(f.children, 0, 50)) wrong.push('children');
    if (!(number(f.total) >= 1 && number(f.total) <= 100000)) wrong.push('total');
    if (f.phone.trim() && !/^\+?[\d\s().\-/]{4,30}$/.test(f.phone.trim())) wrong.push('phone');
    if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) wrong.push('email');
  }
  if (kind === 'price') {
    if (!isWhole(f.nightly, 10, 10000)) wrong.push('nightly');
    if (f.min_stay.trim() && !isWhole(f.min_stay, 1, 50)) wrong.push('min_stay');
  }
  return wrong;
}

/** Add a booking, block dates or change prices: a form, then a confirmation, then Smoobu. */
export default function CalendarAction({ properties, propertyId, date, onClose, onDone }: {
  properties: Property[]; propertyId: number | null; date: string | null; onClose: () => void; onDone: () => void;
}) {
  const { lang } = useApp();
  const fr = lang === 'fr';
  const L = (pair: [string, string]) => pair[fr ? 1 : 0];
  const ids = useId();
  const today = localDate(new Date());
  const linked = properties.filter(p => p.smoobu_apartment_id);

  const [kind, setKind] = useState<Kind>(date ? 'price' : 'booking');
  const [property, setProperty] = useState(() => linked.find(p => p.id === propertyId)?.id ?? linked[0]?.id);
  // The dates the owner typed; until then they are chosen from the property's free nights.
  const [picked, setPicked] = useState<{ from: string; to: string } | null>(null);
  const [year, setYear] = useState<{ property: number; nights: Night[] | 'error' } | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [ownTotal, setOwnTotal] = useState(false);
  const [nights, setNights] = useState<Night[] | 'loading' | 'error'>('loading');
  const [checked, setChecked] = useState(false);
  const [step, setStep] = useState<'form' | 'confirm' | 'saving' | 'done'>('form');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!property) return;
    let current = true;
    apiFetch(`/properties/${property}/rates?from=${today}&to=${addDays(today, 366)}`)
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(d => { if (current) setYear({ property, nights: d.nights }); })
      .catch(() => { if (current) setYear({ property, nights: 'error' }); });
    return () => { current = false; };
  }, [property, today]);
  const calendar = year && year.property === property ? year.nights : 'loading';
  // From the clicked day, else from tonight; a clicked day with nothing free after it falls back to tonight.
  const stay = Array.isArray(calendar) ? defaultStay(calendar, date ?? today, !!date) ?? defaultStay(calendar, today, false) : null;
  // A price is changed on one night by default; a booking or a block starts at the minimum stay.
  const { from, to } = picked ?? (stay ? { from: stay.from, to: kind === 'price' ? addDays(stay.from, 1) : stay.to } : { from: '', to: '' });

  const okDates = isDate(from) && isDate(to) && from >= today && to > from && to <= addDays(from, 366);
  useEffect(() => {
    if (!okDates || !property) return;
    let current = true;
    setNights('loading');
    apiFetch(`/properties/${property}/rates?from=${from}&to=${to}`)
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(d => { if (current) setNights(d.nights.length === nightsBetween({ checkin_date: from, checkout_date: to }) ? d.nights : 'error'); })
      .catch(() => { if (current) setNights('error'); });
    return () => { current = false; };
  }, [okDates, property, from, to]);
  // A total typed for other nights would be wrong: start again from their price.
  useEffect(() => setOwnTotal(false), [property, from, to]);

  const known = okDates && Array.isArray(nights) ? nights : [];
  const taken = known.filter(n => !n.available).length;
  const suggested = stayTotal(known);
  // Until the owner types a total, it is what these nights cost.
  const values = { ...form, total: ownTotal ? form.total : suggested ? String(suggested) : '' };
  const wrong = wrongFields(kind, values);
  const action = KINDS.find(k => k.kind === kind)!;
  const name = linked.find(p => p.id === property)?.name ?? '';
  const count = okDates ? nightsBetween({ checkin_date: from, checkout_date: to }) : 0;

  const set = (f: Field) => (v: string) => {
    if (f === 'total') setOwnTotal(true);
    setForm(prev => ({ ...prev, [f]: v }));
  };
  const changeFrom = (v: string) => {
    const length = isDate(to) && isDate(from) && to > from ? nightsBetween({ checkin_date: from, checkout_date: to }) : 1;
    setPicked({ from: v, to: isDate(v) ? addDays(v, length) : to });
  };
  const changeTo = (v: string) => setPicked({ from, to: v });
  // The minimum stay is the one of the arrival night.
  const minStay = known[0]?.min_stay ?? 0;
  const tooShort = kind === 'booking' && count < minStay;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    setError('');
    if (okDates && !wrong.length && !(kind !== 'price' && taken)) setStep('confirm');
  };

  const send = async () => {
    setStep('saving');
    const body = {
      from, to,
      ...(kind === 'booking' && {
        first_name: values.first_name, last_name: values.last_name, adults: Number(values.adults), children: Number(values.children),
        price: number(values.total), phone: values.phone, email: values.email,
      }),
      ...(kind !== 'price' && values.notice.trim() && { notice: values.notice }),
      ...(kind === 'price' && { price: Number(values.nightly), ...(values.min_stay.trim() && { min_stay: Number(values.min_stay) }) }),
    };
    try {
      const res = await apiFetch(`/properties/${property}/${action.path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (res.ok) { onDone(); return setStep('done'); }
      const answer = await res.json().catch(() => ({}));
      setError(smoobuFailure(answer.error, answer.detail, fr));
    } catch {
      setError(smoobuFailure(undefined, undefined, fr));
    }
    setStep('form');
  };

  const nightly = (text: string) => `${text} / ${fr ? 'nuit' : 'night'}`;
  const summary: Array<[string, string]> = [
    [fr ? 'Logement' : 'Property', name],
    [fr ? 'Du' : 'From', okDates ? dateText(from, null, fr) : ''],
    [fr ? 'Au' : 'To', okDates ? `${dateText(to, null, fr)} · ${nightsText(count, fr)}` : ''],
    ...(kind === 'booking' ? [
      [fr ? 'Voyageur' : 'Guest', `${values.first_name.trim()} ${values.last_name.trim()}`],
      [fr ? 'Voyageurs' : 'Guests', guestsText({ adults: Number(values.adults), children: Number(values.children) }, fr)],
      [fr ? 'Prix total' : 'Total price', moneyText(number(values.total), fr)],
      ...(values.phone.trim() ? [[fr ? 'Téléphone' : 'Phone', values.phone.trim()]] : []),
      ...(values.email.trim() ? [['E-mail', values.email.trim()]] : []),
    ] as Array<[string, string]> : []),
    ...(kind !== 'price' && values.notice.trim() ? [['Note', values.notice.trim()]] as Array<[string, string]> : []),
    ...(kind === 'price' ? [
      [fr ? 'Prix actuel' : 'Price now', nightly(priceRange(known, fr))],
      [fr ? 'Nouveau prix' : 'New price', nightly(moneyText(Number(values.nightly), fr))],
      ...(values.min_stay.trim() ? [[fr ? 'Séjour minimum' : 'Minimum stay', nightsText(Number(values.min_stay), fr)]] : []),
    ] as Array<[string, string]> : []),
  ];
  const effect = kind === 'price'
    ? (fr ? 'Envoyé à tous les sites. Si PriceLabs gère ce logement, il peut remplacer ce prix.' : 'Sent to every site. If PriceLabs manages this property, it may replace this price.')
    : (fr ? 'Smoobu ferme ces dates sur Airbnb et Booking.com.' : 'Smoobu closes these dates on Airbnb and Booking.com.');

  const title = step === 'form' ? L(action.title) : step === 'done' ? L(action.done) : L(action.confirm);
  const box = 'w-full min-h-[44px] px-3 rounded-xl border border-line bg-surface text-base text-ink';
  const alert = (text: string) => (
    <p role="alert" className="p-3 rounded-xl bg-danger-tint text-danger text-sm flex items-start gap-2"><AlertCircle size={18} className="flex-none" aria-hidden />{text}</p>
  );
  const field = (f: Field, label: string, hint: string, extra: Record<string, unknown> = {}) => {
    const bad = checked && wrong.includes(f);
    return <FormField label={label} value={values[f]} onValue={set(f)} hint={bad ? hint : undefined} aria-invalid={bad} autoComplete="off" {...extra} />;
  };

  return (
    <Modal label={title} sticky onClose={() => { if (step !== 'saving') onClose(); }}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h2 className="text-xl font-semibold min-w-0">{title}</h2>
        {step !== 'saving' && <button type="button" onClick={onClose} className="icon-btn flex-none -mr-2" aria-label={fr ? 'Fermer' : 'Close'}><X size={20} aria-hidden /></button>}
      </div>

      {!linked.length && (
        <p className="flex gap-2 text-[15px]"><Info size={20} className="text-info flex-none mt-0.5" aria-hidden />{fr ? 'Reliez d’abord un logement à Smoobu, dans Plus.' : 'Link a property to Smoobu first, in More.'}</p>
      )}

      {!!linked.length && step === 'form' && (
        <form onSubmit={submit} noValidate className="space-y-3">
          <div role="group" aria-label={fr ? 'Action' : 'Action'} className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-soft">
            {KINDS.map(k => (
              <button key={k.kind} type="button" aria-pressed={k.kind === kind} onClick={() => { setKind(k.kind); setChecked(false); setError(''); }}
                className={`min-h-[44px] rounded-lg text-sm font-semibold flex items-center justify-center gap-1.5 ${k.kind === kind ? 'bg-surface text-accent shadow-sm' : 'text-muted'}`}>
                <k.icon size={16} aria-hidden />{L(k.label)}
              </button>
            ))}
          </div>

          <div>
            <label htmlFor={`${ids}p`} className="block text-sm font-medium mb-1">{fr ? 'Logement' : 'Property'}</label>
            <select id={`${ids}p`} value={property} onChange={e => setProperty(Number(e.target.value))} className={box}>
              {linked.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <FormField label={kind === 'booking' ? (fr ? 'Arrivée' : 'Check-in') : (fr ? 'Du' : 'From')} type="date" value={from} min={today} onValue={changeFrom} className="min-w-0" />
            <FormField label={kind === 'booking' ? (fr ? 'Départ' : 'Check-out') : (fr ? 'Au (matin)' : 'To (morning)')} type="date" value={to} min={isDate(from) ? addDays(from, 1) : today} onValue={changeTo} className="min-w-0" />
          </div>

          <p aria-live="polite" className={`text-sm flex items-start gap-2 min-h-[40px] ${!okDates || (taken && kind !== 'price') ? 'text-danger' : 'text-muted'}`}>
            {!picked && calendar === 'loading' ? <><Loader2 size={16} className="animate-spin flex-none mt-0.5" aria-hidden />{fr ? 'Recherche des dates libres…' : 'Looking for free dates…'}</>
              : !picked && !stay ? <><Info size={16} className="flex-none mt-0.5" aria-hidden />{calendar === 'error'
                ? (fr ? 'Disponibilités illisibles : choisissez les dates.' : 'Availability could not be read: choose the dates.')
                : (fr ? 'Aucune nuit libre dans les 12 prochains mois.' : 'No free night in the next 12 months.')}</>
              : !okDates ? <><AlertCircle size={16} className="flex-none mt-0.5" aria-hidden />{fr ? 'Choisissez des dates à venir, un an au maximum.' : 'Choose future dates, one year at most.'}</>
              : nights === 'loading' ? <><Loader2 size={16} className="animate-spin flex-none mt-0.5" aria-hidden />{fr ? 'Lecture de Smoobu…' : 'Reading Smoobu…'}</>
              : nights === 'error' ? <><Info size={16} className="flex-none mt-0.5" aria-hidden />{fr ? 'Prix actuels indisponibles.' : 'Current prices unavailable.'}</>
              : <>
                {taken ? <Ban size={16} className="flex-none mt-0.5" aria-hidden /> : <CheckCircle2 size={16} className="flex-none mt-0.5 text-accent" aria-hidden />}
                <span>
                  {taken
                    ? (fr ? `${nightsText(taken, fr)} déjà prise${taken > 1 ? 's' : ''} sur ${count}` : `${taken} of ${nightsText(count, fr)} already taken`)
                    : (fr ? `${nightsText(count, fr)} libre${count > 1 ? 's' : ''}` : `${nightsText(count, fr)} free`)}
                  {' · '}{nightly(priceRange(known, fr))}
                  {kind !== 'price' && !taken && count > 1 && suggested ? ` · ${moneyText(suggested, fr)} ${fr ? 'au total' : 'total'}` : ''}
                  {minStayRange(known) && ` · minimum ${minStayRange(known)}`}
                </span>
              </>}
          </p>
          {okDates && tooShort && (
            <p className="text-sm flex items-start gap-2 text-info"><Info size={16} className="flex-none mt-0.5" aria-hidden />
              {fr ? `Séjour minimum de ${nightsText(minStay, fr)} pour cette arrivée. Vous pouvez quand même l’ajouter.`
                : `The minimum stay for this arrival is ${nightsText(minStay, fr)}. You can still add it.`}
            </p>
          )}

          {kind === 'booking' && <>
            <div className="grid grid-cols-2 gap-2.5">
              {field('first_name', fr ? 'Prénom' : 'First name', fr ? 'À remplir.' : 'Required.', { maxLength: 80 })}
              {field('last_name', fr ? 'Nom' : 'Last name', fr ? 'À remplir.' : 'Required.', { maxLength: 80 })}
              {field('adults', fr ? 'Adultes' : 'Adults', fr ? 'De 1 à 50.' : '1 to 50.', { inputMode: 'numeric' })}
              {field('children', fr ? 'Enfants' : 'Children', fr ? 'De 0 à 50.' : '0 to 50.', { inputMode: 'numeric' })}
            </div>
            {field('total', fr ? 'Prix total (€)' : 'Total price (€)', fr ? 'Indiquez un prix.' : 'Enter a price.', { inputMode: 'decimal' })}
            {field('phone', fr ? 'Téléphone (facultatif)' : 'Phone (optional)', fr ? 'Numéro non valable.' : 'Not a valid number.', { type: 'tel', maxLength: 30 })}
            {field('email', fr ? 'E-mail (facultatif)' : 'Email (optional)', fr ? 'Adresse non valable.' : 'Not a valid address.', { type: 'email', maxLength: 200 })}
          </>}
          {kind !== 'price' && field('notice', fr ? 'Note (facultatif)' : 'Note (optional)', '', { maxLength: 2000 })}
          {kind === 'price' && (
            <div className="grid grid-cols-2 gap-2.5">
              {field('nightly', fr ? 'Prix par nuit (€)' : 'Price per night (€)', fr ? 'De 10 à 10 000, sans centimes.' : '10 to 10,000, no cents.', { inputMode: 'numeric' })}
              {field('min_stay', fr ? 'Nuits minimum' : 'Minimum nights', fr ? 'De 1 à 50, ou vide.' : '1 to 50, or empty.', { inputMode: 'numeric', placeholder: minStayRange(known) })}
            </div>
          )}

          {error && alert(error)}
          <button type="submit" className="btn-primary w-full !mt-5" disabled={!okDates || (kind !== 'price' && taken > 0)}>{fr ? 'Continuer' : 'Continue'}</button>
          {okDates && kind !== 'price' && taken > 0 && <p className="text-sm text-muted text-center">{fr ? 'Choisissez d’abord des dates libres.' : 'Choose free dates first.'}</p>}
        </form>
      )}

      {(step === 'confirm' || step === 'saving') && <>
        <dl className="px-3 rounded-xl border border-line divide-y divide-line">
          {summary.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3 py-2.5 text-[15px]">
              <dt className="text-muted flex-none">{label}</dt>
              <dd className="font-semibold text-right tabular-nums min-w-0 break-words">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm text-muted flex items-start gap-2"><Info size={16} className="flex-none mt-0.5" aria-hidden />{effect}</p>
        <div className="grid grid-cols-2 gap-2.5 mt-5">
          <button type="button" className="btn-secondary" disabled={step === 'saving'} onClick={() => setStep('form')}><ArrowLeft size={18} aria-hidden />{fr ? 'Retour' : 'Back'}</button>
          <button type="button" className="btn-primary" disabled={step === 'saving'} onClick={send}>
            {step === 'saving' ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Check size={18} aria-hidden />}{fr ? 'Confirmer' : 'Confirm'}
          </button>
        </div>
      </>}

      {step === 'done' && <>
        <p role="status" className="flex items-start gap-2 text-[15px]"><CheckCircle2 size={20} className="text-accent flex-none mt-0.5" aria-hidden />
          <span>{name} · {dateText(from, null, fr)} → {dateText(to, null, fr)}</span></p>
        <button type="button" className="btn-primary w-full mt-5" onClick={onClose}>{fr ? 'Fermer' : 'Close'}</button>
      </>}
    </Modal>
  );
}
