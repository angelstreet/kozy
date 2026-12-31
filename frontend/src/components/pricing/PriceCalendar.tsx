import { ChevronLeft, ChevronRight, Moon, Pencil } from 'lucide-react';
import { blanksBefore, monthsOf } from '@/components/pricingView';
import { dateRuleOf, type Night, type Settings } from '@/components/pricing/draft';
import { useText } from '@/components/pricing/text';

// A month of prices under the settings being edited: tinted against last year, outlined where the draft changes them.

export default function PriceCalendar({ nights, settings, month, onMonth, pick, onPick, busy }: {
  nights: Night[]; settings: Settings; month: string; onMonth: (m: string) => void; pick: string; onPick: (d: string) => void; busy: boolean;
}) {
  const { tr, date, euro, nights: count, night } = useText();
  const months = monthsOf(nights), i = months.indexOf(month), days = nights.filter((n) => n.date.startsWith(month));
  const arrow = (by: 1 | -1, label: string) => {
    const Icon = by < 0 ? ChevronLeft : ChevronRight;
    return <button type="button" className="icon-btn disabled:opacity-40" disabled={!months[i + by]} onClick={() => onMonth(months[i + by])} title={label} aria-label={label}><Icon size={20} aria-hidden /></button>;
  };
  return (
    <section className="card p-2 sm:p-4 min-w-0" aria-label={tr('Calendar of prices', 'Calendrier des prix')} aria-busy={busy}>
      <div className="flex items-center justify-between">
        {arrow(-1, tr('Month before', 'Mois précédent'))}
        <h2 className="section-title first-letter:uppercase" aria-live="polite">{date(`${month}-15`, { month: 'long', year: 'numeric' })}</h2>
        {arrow(1, tr('Month after', 'Mois suivant'))}
      </div>
      <div className={`grid grid-cols-7 gap-[3px] sm:gap-1 mt-2 transition-opacity motion-reduce:transition-none ${busy ? 'opacity-60' : ''}`}>
        {/* 1 to 7 January 2024: Monday to Sunday. */}
        {Array.from({ length: 7 }, (_, d) => <span key={`h${d}`} className="text-center text-xs text-muted" aria-hidden>{date(`2024-01-0${d + 1}`, { weekday: 'short' })}</span>)}
        {days.length > 0 && Array.from({ length: blanksBefore(days[0].date) }, (_, b) => <span key={`b${b}`} />)}
        {days.map((n) => {
          const p = n.next ?? n.now, open = !n.sold, moved = open && Boolean(n.next), share = p.price / p.base - 1;
          const stay = p.min_stay ?? n.shown_min_stay;
          const tint = !n.free ? 'bg-soft text-muted' : share >= 0.03 ? 'bg-tint' : share <= -0.03 ? 'bg-warn-tint' : '';
          const state = n.sold ? tr('Sold', 'Vendu') : n.free ? '' : tr('Shut', 'Fermé');
          return (
            <button key={n.date} type="button" aria-pressed={pick === n.date} onClick={() => onPick(n.date)}
              aria-label={`${night(n.date)}, ${state}${state && open ? ', ' : ''}${open ? `${euro(p.price)}${stay ? `, ${tr('minimum', 'minimum')} ${count(stay)}` : ''}` : ''}${moved ? `, ${tr('changed', 'modifié')}` : ''}`}
              className={`relative min-w-0 min-h-[60px] lg:min-h-[68px] rounded-lg p-1 grid grid-rows-[auto_1fr] tabular-nums border hover:border-accent ${tint}
                ${moved ? 'border-info ring-1 ring-inset ring-info' : 'border-line'} ${pick === n.date ? 'outline outline-2 -outline-offset-1 outline-accent' : ''}`}>
              <span className="text-left text-[11px] leading-tight text-muted">{Number(n.date.slice(8))}</span>
              {/* Beside the day where there is room, under the price on a phone. */}
              {open && stay !== null && <span className="absolute inset-x-0 bottom-1 sm:inset-x-auto sm:bottom-auto sm:right-1 sm:top-1 inline-flex items-center justify-center gap-px text-[11px] leading-tight text-muted">{stay}<Moon size={9} aria-hidden /></span>}
              <span className={`self-center text-center ${open ? 'font-semibold text-[14px] sm:text-[15px] pb-2.5 sm:pb-0' : 'text-[11px] sm:text-xs'}`}>{open ? p.price : state}{open && state && <span className="block font-normal text-[11px] leading-none">{state}</span>}</span>
              {open && dateRuleOf(n.date, settings.dates) && <Pencil size={11} className="absolute right-1 bottom-1 text-accent" aria-hidden />}
            </button>
          );
        })}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted mt-3">
        {([['bg-tint border-line', tr('Above last year', 'Au-dessus de l’an dernier')], ['bg-warn-tint border-line', tr('Below', 'En dessous')],
          ...(nights.some((n) => n.free && n.next) ? [['border-2 border-info', tr('Changed', 'Modifié')]] : [])]).map(([cls, label]) => (
          <li key={label} className="inline-flex items-center gap-1.5"><span className={`w-3 h-3 rounded-[3px] border ${cls}`} aria-hidden />{label}</li>))}
        <li className="inline-flex items-center gap-1.5"><Moon size={12} aria-hidden />{tr('Minimum nights', 'Nuits minimum')}</li>
      </ul>
    </section>
  );
}
