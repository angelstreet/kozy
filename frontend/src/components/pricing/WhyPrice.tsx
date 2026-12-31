import { useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import FormField from '@/components/FormField';
import { dateRuleOf, gapsOf, limitsOf, MAX_DATES, withOwnPrice, type DateRule, type Night, type Settings } from '@/components/pricing/draft';
import { useText } from '@/components/pricing/text';

// One night: from last year's price to Kozy's, step by step in euros, and the owner's own price.

export default function WhyPrice({ night: n, nights, settings, onDates }: { night: Night; nights: Night[]; settings: Settings; onDates: (dates: DateRule[]) => void }) {
  const { tr, euro, signed, night, nights: count, period, step } = useText();
  const own = dateRuleOf(n.date, settings.dates), alone = own && own.from === own.to;
  const [typed, setTyped] = useState(alone && own.price ? String(own.price) : '');
  const [error, setError] = useState('');
  const title = <h2 className="section-title">{tr('Why this price?', 'Pourquoi ce prix ?')} <span className="whitespace-nowrap">{night(n.date)}</span></h2>;
  if (n.sold) {
    return <section className="card p-4 space-y-1">{title}<p className="text-muted">{tr('Booked: its price never changes.', 'Réservée : son prix ne change plus.')}</p></section>;
  }
  const p = n.next ?? n.now, stay = p.min_stay ?? n.shown_min_stay, gap = gapsOf(nights).get(n.date);
  const { min, max } = limitsOf(n.date, settings);
  const from = p.from_year_end ? tr('Christmas weeks of the last three years', 'Semaines de Noël des trois dernières années')
    : n.last_year !== null && n.last_year === p.base ? tr('Paid the same night last year', 'Payé la même nuit l’an dernier')
    : p.from_last_year ? tr('Around the same date last year', 'Autour de la même date l’an dernier') : tr('Your usual price', 'Votre prix habituel');
  const put = () => {
    const v = Number(typed);
    if (!/^\d+$/.test(typed.trim()) || v < min || v > max) return setError(tr(`Whole euros, from ${min} to ${max}.`, `En euros entiers, de ${min} à ${max}.`));
    const dates = withOwnPrice(settings.dates, n.date, v);
    if (dates.length > MAX_DATES) return setError(tr(`${MAX_DATES} dates at most: remove one first.`, `${MAX_DATES} dates au plus : retirez-en une d’abord.`));
    setError('');
    onDates(dates);
  };
  return (
    <section className="card p-4" aria-live="polite">
      {title}
      <p className="text-[28px] font-semibold tabular-nums mt-1">{euro(p.price)}</p>
      {!n.free && <p className="text-[13px] text-muted">{tr('Closed now: guests get this price if you open it.', 'Fermée pour l’instant : ce sera son prix si vous l’ouvrez.')}</p>}
      <dl className="tabular-nums my-3 space-y-1.5">
        <div className="flex justify-between gap-4"><dt>{from}</dt><dd>{euro(p.base)}</dd></div>
        {p.steps.map(([key, by]) => <div key={key} className="flex justify-between gap-4"><dt>{step(key)}</dt><dd className="whitespace-nowrap">{signed(by)}</dd></div>)}
        <div className="flex justify-between gap-4 border-t border-line pt-2 font-semibold"><dt>{tr('Kozy’s price', 'Prix Kozy')}</dt><dd>{euro(p.price)}</dd></div>
      </dl>
      {gap !== undefined && stay !== null && gap < stay && (
        <p className="pill bg-warn-tint text-warn !whitespace-normal" title={tr('The free gap is shorter than the minimum stay', 'Le creux est plus court que le séjour minimum')}>
          <AlertTriangle size={14} className="flex-none" aria-hidden />{tr(`Not bookable: ${gap} free, minimum ${stay}`, `Pas réservable : ${count(gap)}, minimum ${stay}`)}</p>
      )}
      {own && !alone && <p className="text-[13px] text-muted">{tr('Part of your dates', 'Dans vos dates')} {period(own.from, own.to)}</p>}
      <form className="border-t border-line pt-3 mt-3" onSubmit={(e) => { e.preventDefault(); put(); }}>
        <FormField label={tr('Your own price (€)', 'Votre prix (€)')} inputMode="numeric" value={typed} placeholder={String(p.price)} autoComplete="off"
          onValue={(v) => { setTyped(v); setError(''); }} aria-invalid={error ? true : undefined} hint={error || undefined}>
          <button type="submit" className="btn-secondary" disabled={!typed.trim()}>{tr('Try', 'Essayer')}</button>
          {alone && <button type="button" className="icon-btn flex-none" onClick={() => { setTyped(''); setError(''); onDates(withOwnPrice(settings.dates, n.date, null)); }}
            title={tr('Remove your price', 'Retirer votre prix')} aria-label={tr('Remove your price', 'Retirer votre prix')}><Trash2 size={18} aria-hidden /></button>}
        </FormField>
      </form>
    </section>
  );
}
