import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, CircleDot, Clock, EyeOff, Loader2, Lock, RefreshCw, Send, X } from 'lucide-react';
import { apiFetch } from '@/api';
import { useApp } from '@/contexts/AppContext';
import { useProperties } from '@/hooks/useProperties';
import EmptyState from '@/components/EmptyState';
import FormField from '@/components/FormField';
import PricingCalendar from '@/components/PricingCalendar';
import PricingPush from '@/components/PricingPush';
import PricingSeasons from '@/components/PricingSeasons';
import { gap, monthsOf, settingsToSave, showsPriceLabs, summarise, type Pricing as PricingData, type PushState, type Reason } from '@/components/pricingView';
import { isDemo } from '@/demo/mode';

// Kozy's own prices next to the price shown today, PriceLabs' and the market. Sending them is PricingPush.

const WINDOW_DAYS = 90;

const REASONS: Record<Reason, [string, string]> = {
  weekend: ['Weekend', 'Week-end'], holiday: ['Holiday', 'Jour férié'], last_minute: ['Last minute', 'Dernière minute'],
  far_out: ['Far ahead', 'Longtemps avant'], in_time: ['No last-minute cut', 'Sans rabais de dernière minute'], gap: ['Short gap', 'Petit creux'], busy: ['Busy weeks', 'Semaines chargées'],
  full_month: ['Full last year', 'Rempli l’an dernier'], quiet_month: ['Quiet last year', 'Calme l’an dernier'],
  ahead: ['Selling fast', 'Se vend vite'], behind: ['Selling slowly', 'Se vend lentement'],
  floor: ['At lowest', 'Au plus bas'], ceiling: ['At highest', 'Au plus haut'],
  own_price: ['Your price', 'Votre prix'], own_percent: ['Your dates', 'Vos dates'],
};
const ERRORS: Record<string, [string, string]> = {
  no_smoobu_key: ['Add your Smoobu key first, in More.', 'Ajoutez d’abord votre clé Smoobu, dans Plus.'],
  no_prices: ['Smoobu shows no price for this home yet.', 'Smoobu n’affiche pas encore de prix pour ce logement.'],
  smoobu_refused: ['Smoobu refused the request. Try again in a minute.', 'Smoobu a refusé la demande. Réessayez dans une minute.'],
  smoobu_unreachable: ['Smoobu did not answer. Try again in a minute.', 'Smoobu ne répond pas. Réessayez dans une minute.'],
  not_found: ['This home is not yours to price.', 'Ce logement n’est pas à votre nom.'],
  not_in_smoobu: ['This home is not linked to Smoobu.', 'Ce logement n’est pas relié à Smoobu.'],
  failed: ['Kozy could not read the prices. Try again in a minute.', 'Kozy n’a pas pu lire les prix. Réessayez dans une minute.'],
  key_refused: ['PriceLabs refused this key.', 'PriceLabs a refusé cette clé.'],
  pricelabs_unreachable: ['PriceLabs did not answer. Try again in a minute.', 'PriceLabs ne répond pas. Réessayez dans une minute.'],
  key_required: ['Enter the key.', 'Saisissez la clé.'],
};

export default function Pricing() {
  const { lang, saves } = useApp();
  const fr = lang === 'fr';
  const tr = (en: string, f: string) => (fr ? f : en);
  const locale = fr ? 'fr-FR' : 'en-GB';
  const { properties, loading: loadingProperties, isEmpty } = useProperties();
  const linked = useMemo(() => properties.filter((p) => p.smoobu_apartment_id), [properties]);

  const [propertyId, setPropertyId] = useState<number | null>(null);
  const [data, setData] = useState<PricingData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [month, setMonth] = useState('');
  const [view, setView] = useState<'calendar' | 'list'>('calendar');
  const [rails, setRails] = useState({ base: '', min: '', max: '' });
  const [fee, setFee] = useState('');
  const [railsState, setRailsState] = useState<'idle' | 'saving' | 'saved' | 'later' | 'failed'>('idle');
  const [mode, setMode] = useState<PushState['mode'] | null>(null);
  const [key, setKey] = useState('');
  const [keyState, setKeyState] = useState<'idle' | 'saving' | string>('idle');

  useEffect(() => { if (propertyId === null && linked.length) setPropertyId(linked[0].id); }, [linked, propertyId]);

  // Only the latest request may touch the screen: a slow answer for the home shown before is dropped.
  const request = useRef(0);
  const shown = useRef<number | null>(null);
  const load = useCallback(async (id: number, refresh = false, keepForm = false) => {
    const mine = ++request.current;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch(`/properties/${id}/pricing${refresh ? '?refresh=1' : ''}`);
      const body = await res.json().catch(() => null);
      if (mine !== request.current) return;
      if (!res.ok || !body?.nights) { setData(null); setError(res.ok ? 'failed' : body?.error || 'failed'); return; }
      setData(body);
      if (!keepForm) {
        setRails({ base: String(body.rails.base), min: String(body.rails.min), max: String(body.rails.max) });
        setFee(String(body.cleaning_fee ?? 0));
      }
      // Open on the first month that still has a night to sell.
      const firstFree = body.nights.find((n: PricingData['nights'][number]) => n.available)?.date.slice(0, 7);
      setMonth((m) => (monthsOf(body.nights).includes(m) ? m : firstFree || monthsOf(body.nights)[0] || ''));
    } catch {
      if (mine !== request.current) return;
      setData(null);
      setError('failed');
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, []);

  // Another home: its figures and its price range, never the previous home's while it loads.
  useEffect(() => {
    shown.current = propertyId;
    if (propertyId === null) return;
    setData(null);
    setRails({ base: '', min: '', max: '' });
    setFee('');
    setRailsState('idle');
    setMode(null);
    load(propertyId);
  }, [propertyId, load, saves]);

  const { wrongRails, wrongFee, send } = data ? settingsToSave({ rails, fee }, data)
    : { wrongRails: [] as Array<keyof PricingData['rails']>, wrongFee: false, send: null };

  const saveRails = async () => {
    if (propertyId === null || !send) return;
    setRailsState('saving');
    const res = await apiFetch(`/properties/${propertyId}/pricing/settings`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(send),
    }).catch(() => null);
    if (shown.current !== propertyId) return;
    if (!res?.ok) { setRailsState('failed'); return; }
    const recalculated = (await res.json().catch(() => null))?.recalculated !== false;
    if (shown.current !== propertyId) return;
    await load(propertyId);
    if (shown.current === propertyId) setRailsState(recalculated ? 'saved' : 'later');
  };

  /** Saves settings of the home shown, then reads its prices again. What is typed in the range form stays. */
  const saveSettings = async (body: unknown): Promise<boolean> => {
    if (propertyId === null) return false;
    const res = await apiFetch(`/properties/${propertyId}/pricing/settings`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).catch(() => null);
    if (res?.ok && shown.current === propertyId) await load(propertyId, false, true);
    return Boolean(res?.ok);
  };

  const saveKey = async () => {
    setKeyState('saving');
    const res = await apiFetch('/settings/pricelabs-key', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
    }).catch(() => null);
    if (!res?.ok) { setKeyState((await res?.json().catch(() => null))?.error || 'pricelabs_unreachable'); return; }
    setKey('');
    setKeyState('idle');
    if (shown.current !== null) await load(shown.current);
  };

  const removeKey = async () => {
    setKeyState('saving');
    const res = await apiFetch('/settings/pricelabs-key', { method: 'DELETE' }).catch(() => null);
    setKeyState(res?.ok ? 'idle' : 'pricelabs_unreachable');
    if (res?.ok && shown.current !== null) await load(shown.current);
  };

  if (loadingProperties) return <div className="p-4 text-center text-muted" role="status">{tr('Loading…', 'Chargement…')}</div>;
  if (isEmpty || !linked.length) {
    return (
      <div className="p-4">
        <h1 className="page-title mb-4">{tr('Prices', 'Prix')}</h1>
        <EmptyState emoji="🏠" title={tr('No home linked to Smoobu yet', 'Aucun logement relié à Smoobu')}
          subtitle={tr('Prices are worked out for homes linked to Smoobu.', 'Les prix sont calculés pour les logements reliés à Smoobu.')}
          ctaLabel={tr('See your homes', 'Voir vos logements')} ctaTo="/properties" />
      </div>
    );
  }

  const euro = (v: number | null) => (v === null ? '–' : `${Math.round(v).toLocaleString(locale)} €`);
  const summary = data ? summarise(data.nights, WINDOW_DAYS) : null;
  const months = data ? monthsOf(data.nights) : [];
  const rows = data ? data.nights.filter((n) => n.date.startsWith(month)) : [];
  const monthLabel = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString(locale, { month: 'short', year: '2-digit' });
  const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric' });
  const hasPriceLabs = Boolean(data) && showsPriceLabs(data!.pricelabs);
  const railsFrom = data && {
    saved: tr('Your values', 'Vos valeurs'), pricelabs: tr('Taken from PriceLabs', 'Reprises de PriceLabs'),
    last_year: tr('Last year’s prices, 20 % each way', 'Prix de l’an dernier, 20 % de chaque côté'),
    smoobu: tr('Taken from today’s prices', 'Tirées des prix du jour'),
  }[data.rails_source];
  const priceLabsNote = data && {
    connected: '', partial: '', missing: '',
    stale: tr('PriceLabs is not answering: its prices are from earlier today.', 'PriceLabs ne répond pas : ses prix datent de plus tôt aujourd’hui.'),
    not_listed: tr('PriceLabs has no prices for this home.', 'PriceLabs n’a pas de prix pour ce logement.'),
    refused: tr('PriceLabs refuses the saved key. Enter a new one.', 'PriceLabs refuse la clé enregistrée. Saisissez-en une nouvelle.'),
    error: tr('PriceLabs did not answer today.', 'PriceLabs n’a pas répondu aujourd’hui.'),
  }[data.pricelabs];
  const keyError = keyState !== 'idle' && keyState !== 'saving';
  const kpis: Array<[string, number | null, string]> = summary ? [
    [tr('Today’s price', 'Prix du jour'), summary.now, ''],
    ['Kozy', summary.kozy, gap(summary.kozy, summary.now)],
    ...(hasPriceLabs ? [['PriceLabs', summary.pricelabs, gap(summary.pricelabs, summary.now)] as [string, number | null, string],
      [tr('Market', 'Marché'), summary.market, gap(summary.market, summary.now)] as [string, number | null, string]] : []),
  ] : [];
  const NUM = 'px-1.5 sm:px-3 py-2.5 text-right tabular-nums whitespace-nowrap';

  return (
    <div className="px-4 lg:px-8 pt-2 pb-6 space-y-5 max-w-5xl">
      <header className="space-y-2">
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="page-title">{tr('Prices', 'Prix')}</h1>
          {mode && <span className="pill bg-info-tint text-info">{mode === 'live' ? <Send size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}
            {mode === 'live' ? tr('Live: sent every day', 'En direct : envoi chaque jour') : mode === 'dry_run' ? tr('Test mode: nothing is sent', 'Mode test : rien n’est envoyé')
              : tr('Off: nothing is sent', 'Arrêté : rien n’est envoyé')}</span>}
        </div>
        <p className="text-muted">{tr('Last year’s prices, moved by up to 20 % with demand and occupancy.', 'Les prix de l’an dernier, ajustés de 20 % au plus selon la demande et le remplissage.')}</p>
      </header>

      {linked.length > 1 && (
        <div className="flex gap-2 overflow-x-auto -mx-4 px-4 lg:mx-0 lg:px-0" role="group" aria-label={tr('Home', 'Logement')}>
          {linked.map((p) => (
            <button key={p.id} type="button" onClick={() => setPropertyId(p.id)} aria-pressed={propertyId === p.id}
              className={`chip min-h-[44px] px-4 ${propertyId === p.id ? 'chip-on' : ''}`}>{p.name}</button>
          ))}
        </div>
      )}

      {error && (
        <div className="bg-danger-tint text-danger rounded-xl p-4 flex items-center gap-3" role="alert">
          <X size={18} className="flex-none" aria-hidden />
          <p className="flex-1 text-sm">{(ERRORS[error] || ERRORS.failed)[fr ? 1 : 0]}</p>
          {error === 'no_smoobu_key'
            ? <Link to="/more" className="btn-secondary">{tr('Open More', 'Ouvrir Plus')}</Link>
            : <button type="button" className="btn-secondary" onClick={() => propertyId !== null && load(propertyId)}>{tr('Try again', 'Réessayer')}</button>}
        </div>
      )}

      {loading && !data && (
        <div className="space-y-5" role="status" aria-label={tr('Loading…', 'Chargement…')}>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[0, 1, 2, 3].map((i) => <div key={i} className="card h-[92px] animate-pulse bg-soft" />)}</div>
          <div className="card h-[420px] animate-pulse bg-soft" />
        </div>
      )}

      {data && summary && (
        <>
          <section aria-label={tr('Next 90 days', '90 prochains jours')} className="space-y-2">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="section-title">{tr('Free nights, next 90 days', 'Nuits libres, 90 prochains jours')}</h2>
              <p className="text-[13px] text-muted whitespace-nowrap">{summary.nights} {tr('nights', 'nuits')}</p>
            </div>
            <div className={`grid grid-cols-2 gap-3 ${hasPriceLabs ? 'lg:grid-cols-4' : ''}`}>
              {kpis.map(([label, value, diff]) => (
                <div key={label} className="card h-[92px] flex flex-col items-center justify-center text-center px-3">
                  <p className="text-[13px] text-muted">{label}</p>
                  <p className="text-2xl font-semibold tabular-nums">
                    {euro(value)}{diff && <span className="text-[13px] font-semibold text-muted ml-2">{diff}</span>}
                  </p>
                </div>
              ))}
            </div>
            {summary.ceiling > 0 && (
              <p className="text-[13px] text-muted flex items-center gap-2">
                <Lock size={14} className="flex-none" aria-hidden />
                {tr(`${summary.ceiling} nights are held down by your highest price.`, `${summary.ceiling} nuits sont retenues par votre prix le plus haut.`)}
              </p>
            )}
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <h2 className="section-title">{tr('Calendar of prices', 'Calendrier des prix')}</h2>
              <div className="flex items-center gap-2">
                <button type="button" className="btn-secondary" onClick={() => setView(view === 'calendar' ? 'list' : 'calendar')}>
                  {view === 'calendar' ? tr('Compare as a list', 'Comparer en liste') : tr('Back to the calendar', 'Revenir au calendrier')}</button>
              <button type="button" className="icon-btn" disabled={loading} onClick={() => propertyId !== null && load(propertyId, true)}
                title={tr('Read the prices again', 'Relire les prix')} aria-label={tr('Read the prices again', 'Relire les prix')}>
                <RefreshCw size={18} className={loading ? 'animate-spin' : ''} aria-hidden />
              </button>
              </div>
            </div>
            <div className="flex gap-2 overflow-x-auto -mx-4 px-4 lg:mx-0 lg:px-0 pb-1" role="group" aria-label={tr('Month', 'Mois')}>
              {months.map((m) => (
                <button key={m} type="button" onClick={() => setMonth(m)} aria-pressed={month === m}
                  className={`chip min-h-[44px] px-4 capitalize ${month === m ? 'chip-on' : ''}`}>{monthLabel(m)}</button>
              ))}
            </div>
            {view === 'calendar' ? <PricingCalendar key={propertyId} nights={data.nights} month={month} onMonth={setMonth} reasons={REASONS} /> : (
            <div className="card overflow-x-auto">
              <table className="w-full text-[14px]">
                <thead>
                  <tr className="text-[13px] text-muted text-left border-b border-line">
                    <th scope="col" className="px-1.5 sm:px-3 py-2.5 font-semibold">{tr('Night', 'Nuit')}</th>
                    <th scope="col" className="px-1.5 sm:px-3 py-2.5 font-semibold"><span className="sr-only sm:not-sr-only">{tr('Status', 'État')}</span></th>
                    <th scope="col" className={`${NUM} font-semibold`}>{tr('Today', 'Du jour')}</th>
                    <th scope="col" className={`${NUM} font-semibold`}>Kozy</th>
                    {hasPriceLabs && <th scope="col" className={`${NUM} font-semibold`}>PriceLabs</th>}
                    {hasPriceLabs && <th scope="col" className={`${NUM} font-semibold hidden sm:table-cell`}>{tr('Market', 'Marché')}</th>}
                    <th scope="col" className="px-1.5 sm:px-3 py-2.5 font-semibold hidden md:table-cell">{tr('Why', 'Pourquoi')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((n) => {
                    const [first, ...more] = n.reasons;
                    const why = n.reasons.map((r) => REASONS[r][fr ? 1 : 0]).join(', ');
                    return (
                      <tr key={n.date} className={`h-12 hover:bg-soft ${n.available ? '' : 'text-muted'}`}>
                        <th scope="row" className="px-1.5 sm:px-3 py-2.5 font-normal text-left whitespace-nowrap capitalize">{dayLabel(n.date)}</th>
                        <td className="px-1.5 sm:px-3 py-2.5 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5" title={n.available ? tr('Free', 'Libre') : tr('Taken', 'Prise')}>
                            {n.available ? <CircleDot size={14} className="text-accent" aria-hidden /> : <Check size={14} aria-hidden />}
                            <span className="sr-only sm:not-sr-only">{n.available ? tr('Free', 'Libre') : tr('Taken', 'Prise')}</span>
                          </span>
                        </td>
                        <td className={NUM}>{euro(n.now)}</td>
                        <td className={`${NUM} font-semibold`} title={n.kozy !== n.kozy_raw ? tr(`${n.kozy_raw} € before your range`, `${n.kozy_raw} € avant votre fourchette`) : undefined}>
                          {euro(n.kozy)}<span className="inline-block w-9 text-[12px] font-normal text-muted">{gap(n.kozy, n.now)}</span>
                        </td>
                        {hasPriceLabs && (
                          <td className={NUM} title={n.pricelabs_raw !== null && n.pricelabs_raw !== n.pricelabs ? tr(`${n.pricelabs_raw} € before your range`, `${n.pricelabs_raw} € avant votre fourchette`) : undefined}>
                            {euro(n.pricelabs)}
                          </td>
                        )}
                        {hasPriceLabs && <td className={`${NUM} hidden sm:table-cell`}>{euro(n.market_p50)}</td>}
                        <td className="px-1.5 sm:px-3 py-2.5 hidden md:table-cell whitespace-nowrap" title={why || undefined}>
                          {first && <span className="pill bg-soft text-ink border border-line">{REASONS[first][fr ? 1 : 0]}</span>}
                          {more.length > 0 && <span className="text-[13px] text-muted ml-2">+{more.length}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            )}
            <p className="text-[13px] text-muted">
              {tr(`Worked out from ${data.history_nights} booked nights of this home, cleaning fee taken out.`, `Calculé à partir de ${data.history_nights} nuits réservées de ce logement, ménage retiré.`)}
            </p>
            {!data.booking_days && (
              <p className="text-[13px] text-muted flex items-center gap-2" role="status">
                <Clock size={14} className="flex-none" aria-hidden />
                {tr('Smoobu did not give the booking dates: these prices leave out how fast nights are selling. Kozy will try again.',
                  'Smoobu n’a pas donné les dates de réservation : ces prix ne tiennent pas compte du rythme des ventes. Kozy réessaiera.')}
              </p>
            )}
          </section>

          <section className="space-y-2">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="section-title">{tr('Your price range', 'Votre fourchette de prix')}</h2>
              <p className="text-[13px] text-muted">{railsFrom}</p>
            </div>
            <form className="card p-4 lg:p-5 space-y-4" onSubmit={(e) => { e.preventDefault(); saveRails(); }}>
              <div className="grid grid-cols-3 gap-3">
                {([['min', tr('Lowest', 'Plus bas')], ['base', tr('Usual', 'Habituel')], ['max', tr('Highest', 'Plus haut')]] as const).map(([k, label]) => (
                  <FormField key={k} label={`${label} (€)`} inputMode="numeric" value={rails[k]} aria-invalid={wrongRails.includes(k) || undefined}
                    onValue={(v) => { setRails((r) => ({ ...r, [k]: v })); setRailsState('idle'); }} />
                ))}
              </div>
              <FormField label={tr('Cleaning fee per stay (€)', 'Frais de ménage par séjour (€)')} inputMode="numeric" value={fee} aria-invalid={wrongFee || undefined}
                onValue={(v) => { setFee(v); setRailsState('idle'); }}
                hint={wrongFee ? tr('Whole euros, 0 to 1000.', 'Euros entiers, de 0 à 1000.')
                  : tr('Taken out of past bookings to find the price per night.', 'Retirés des réservations passées pour trouver le prix par nuit.')} />
              <div className="flex items-center gap-3 flex-wrap">
                <button type="submit" className="btn-primary" disabled={!send || railsState === 'saving'}>
                  {railsState === 'saving' && <Loader2 size={18} className="animate-spin" aria-hidden />}
                  {tr('Recalculate', 'Recalculer')}
                </button>
                <p className="text-[13px] text-muted flex-1 min-w-[12rem]" aria-live="polite">
                  {wrongRails.length > 0 ? tr('Whole prices, lowest ≤ usual ≤ highest.', 'Prix entiers, plus bas ≤ habituel ≤ plus haut.')
                    : railsState === 'failed' ? tr('Not saved. Try again.', 'Non enregistré. Réessayez.')
                    : railsState === 'saved' ? tr('Saved. Kozy prices updated.', 'Enregistré. Prix Kozy mis à jour.')
                    : railsState === 'later' ? tr('Saved. Smoobu is not answering: prices update later.', 'Enregistré. Smoobu ne répond pas : les prix suivront.')
                    : tr('“Usual” serves while there are too few past bookings.', '« Habituel » sert tant qu’il y a trop peu de réservations passées.')}
                </p>
              </div>
            </form>
          </section>

          <PricingSeasons key={`seasons-${propertyId}`} minStay={data.min_stay} seasons={data.seasons} save={saveSettings} />
          <PricingPush key={`push-${propertyId}`} propertyId={propertyId!} version={data} rails={data.rails} onMode={setMode}
            onRange={() => saveSettings(data.rails)} />

          {priceLabsNote && hasPriceLabs && (
            <p className="text-[13px] text-muted flex items-center gap-2"><Clock size={14} className="flex-none" aria-hidden />{priceLabsNote}</p>
          )}

          {!hasPriceLabs && (
            <section className="space-y-2">
              <h2 className="section-title">PriceLabs</h2>
              <form className="card p-4 lg:p-5 space-y-3" onSubmit={(e) => { e.preventDefault(); saveKey(); }}>
                {priceLabsNote && <p className="text-sm flex items-center gap-2"><X size={16} className="flex-none text-danger" aria-hidden />{priceLabsNote}</p>}
                <FormField label={tr('PriceLabs API key', 'Clé API PriceLabs')} type="password" autoComplete="off" value={key} onValue={(v) => { setKey(v); setKeyState('idle'); }}
                  disabled={isDemo()} placeholder={isDemo() ? tr('Not needed in the demo', 'Inutile dans la démo') : data.pricelabs === 'missing' ? undefined : tr('Saved. Type to replace', 'Enregistrée. Saisir pour remplacer')}
                  hint={keyError ? (ERRORS[keyState] || ERRORS.pricelabs_unreachable)[fr ? 1 : 0]
                    : tr('Read only: adds PriceLabs’ prices and the market to compare.', 'Lecture seule : ajoute les prix PriceLabs et le marché pour comparer.')}
                  aria-invalid={keyError || undefined}>
                  <button type="submit" className="btn-secondary flex-none" disabled={!key.trim() || keyState === 'saving'}>
                    {keyState === 'saving' && <Loader2 size={18} className="animate-spin" aria-hidden />}
                    {tr('Connect', 'Relier')}
                  </button>
                </FormField>
                {data.pricelabs !== 'missing' && (
                  <button type="button" className="text-sm font-semibold text-danger min-h-[44px]" disabled={keyState === 'saving'} onClick={removeKey}>
                    {tr('Remove the key', 'Retirer la clé')}
                  </button>
                )}
              </form>
            </section>
          )}
        </>
      )}
    </div>
  );
}
