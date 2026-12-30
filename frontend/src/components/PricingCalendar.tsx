import { useState } from 'react';
import { useApp } from '@/contexts/AppContext';
import { blanksBefore, percent, ROOM, signed, yearRows, type PricingNight, type Reason } from '@/components/pricingView';

// Kozy's price for each night on a month calendar, with what guests paid last year under it, and the year month by month.

interface Props { nights: PricingNight[]; month: string; onMonth: (m: string) => void; reasons: Record<Reason, [string, string]> }

/** The base is what the nights around this one were paid last year. Below this many per cent the price is that, give or take. */
const SAME = 3;

export default function PricingCalendar({ nights, month, onMonth, reasons }: Props) {
  const { lang } = useApp();
  const fr = lang === 'fr';
  const tr = (en: string, f: string) => (fr ? f : en);
  const locale = fr ? 'fr-FR' : 'en-GB';
  const [picked, setPicked] = useState('');
  const euro = (v: number | null) => (v === null ? '–' : `${Math.round(v).toLocaleString(locale)} €`);
  const label = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, o);

  const own = nights.filter((n) => n.date.startsWith(month));
  const night = own.find((n) => n.date === picked) ?? null;
  const tint = (n: PricingNight) => {
    const p = percent(n.kozy, n.base) ?? 0;
    return p >= SAME ? 'bg-tint' : p <= -SAME ? 'bg-warn-tint' : 'bg-surface';
  };
  const weekdays = Array.from({ length: 7 }, (_, i) => label(`2024-01-0${i + 1}`, { weekday: 'short' }));

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start">
      <div className="card p-2 sm:p-4 space-y-3">
        <div className="grid grid-cols-7 gap-1" role="group" aria-label={label(`${month}-15`, { month: 'long', year: 'numeric' })}>
          {weekdays.map((w) => <span key={w} className="text-[12px] text-muted text-center capitalize" aria-hidden>{w}</span>)}
          {own.length > 0 && Array.from({ length: blanksBefore(own[0].date) }, (_, i) => <span key={`b${i}`} />)}
          {own.map((n) => (
            <button key={n.date} type="button" onClick={() => setPicked(n.date === picked ? '' : n.date)} aria-pressed={n.date === picked}
              aria-label={`${label(n.date, { weekday: 'long', day: 'numeric', month: 'long' })}, ${euro(n.kozy)}, ${n.last_year === null
                ? tr('not sold last year', 'non vendue l’an dernier') : `${tr('last year', 'l’an dernier')} ${euro(n.last_year)}`}${n.available ? '' : `, ${tr('taken', 'prise')}`}`}
              className={`min-h-[58px] rounded-lg border px-0.5 py-1 flex flex-col items-center leading-tight tabular-nums ${tint(n)} ${n.date === picked ? 'border-accent ring-1 ring-accent' : 'border-line'}`}>
              <span className={`text-[11px] text-muted ${n.available ? '' : 'line-through'}`}>{Number(n.date.slice(8))}</span>
              <span className="text-[14px] sm:text-[15px] font-semibold">{Math.round(n.kozy)}</span>
              <span className="text-[11px] text-muted">{n.last_year === null ? '–' : Math.round(n.last_year)}</span>
            </button>
          ))}
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
          <li>{tr('Bold: Kozy. Under it: paid last year (– = not sold)', 'En gras : Kozy. Dessous : payé l’an dernier (– = non vendue)')}</li>
          <li className="flex items-center gap-1.5"><span className="w-3 h-3 rounded border border-line bg-tint" aria-hidden />{tr('Raised from the base', 'Au-dessus de la base')}</li>
          <li className="flex items-center gap-1.5"><span className="w-3 h-3 rounded border border-line bg-warn-tint" aria-hidden />{tr('Lowered from the base', 'Sous la base')}</li>
          <li><span className="line-through">12</span> {tr('Taken or blocked', 'Prise ou bloquée')}</li>
        </ul>
        {night && (
          <div className="border-t border-line pt-3 space-y-2 text-sm" aria-live="polite">
            <p className="font-semibold capitalize">{label(night.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 tabular-nums">
              <dt className="text-muted">{tr('Same night last year', 'Même nuit l’an dernier')}</dt><dd className="text-right">{night.last_year === null ? tr('Not sold', 'Non vendue') : euro(night.last_year)}</dd>
              {night.base === null ? <><dt className="text-muted">{tr('Base', 'Base')}</dt>
                <dd className="text-right">{tr('Month’s usual price: too little sold around it', 'Prix habituel du mois : trop peu de ventes autour')}</dd></> : <>
                <dt className="text-muted">{night.last_year !== null && Math.round(night.base) === Math.round(night.last_year)
                  ? tr('Base: that same price', 'Base : ce même prix') : tr('Base: nights around it last year', 'Base : nuits autour, l’an dernier')}</dt><dd className="text-right">{euro(night.base)}</dd>
                <dt className="text-muted">{tr('Room, 20 % each way', 'Marge, 20 % de chaque côté')}</dt>
                <dd className="text-right">{euro(night.base * (1 - ROOM))} – {euro(night.base * (1 + ROOM))}</dd>
              </>}
              <dt className="font-semibold">Kozy</dt>
              <dd className="text-right font-semibold">{euro(night.kozy)}{night.base !== null && <span className="text-muted font-normal ml-2">{signed(percent(night.kozy, night.base)!)}</span>}</dd>
              <dt className="text-muted">{tr('Shown in Smoobu today', 'Affiché dans Smoobu aujourd’hui')}</dt><dd className="text-right">{euro(night.now)}</dd>
            </dl>
            {night.reasons.length > 0 && <p className="flex flex-wrap gap-1.5">{night.reasons.map((r) => (
              <span key={r} className="pill bg-soft text-ink border border-line">{reasons[r][fr ? 1 : 0]}</span>))}</p>}
          </div>
        )}
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-[14px] tabular-nums">
          <thead>
            <tr className="text-[13px] text-muted border-b border-line text-right">
              <th scope="col" className="px-2 sm:px-3 py-2.5 font-semibold text-left">{tr('Month', 'Mois')}</th>
              <th scope="col" className="px-2 sm:px-3 py-2.5 font-semibold">{tr('Sold last year', 'Vendues an dernier')}</th>
              <th scope="col" className="px-2 sm:px-3 py-2.5 font-semibold">{tr('Paid', 'Payé')}</th>
              <th scope="col" className="px-2 sm:px-3 py-2.5 font-semibold">{tr('Kozy, same nights', 'Kozy, mêmes nuits')}</th>
              <th scope="col" className="px-2 sm:px-3 py-2.5 font-semibold">{tr('Change', 'Écart')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {yearRows(nights).map((r) => (
              <tr key={r.month} className={`text-right ${r.month === month ? 'bg-soft' : ''}`}>
                <th scope="row" className="text-left font-normal">
                  <button type="button" onClick={() => onMonth(r.month)} className="min-h-[44px] w-full px-2 sm:px-3 text-left capitalize whitespace-nowrap hover:underline">
                    {label(`${r.month}-15`, { month: 'short', year: '2-digit' })}</button>
                </th>
                <td className="px-2 sm:px-3">{r.sold}/{r.nights}</td>
                <td className="px-2 sm:px-3 whitespace-nowrap">{euro(r.lastYear)}</td>
                <td className="px-2 sm:px-3 whitespace-nowrap font-semibold">{euro(r.kozy)}</td>
                <td className="px-2 sm:px-3 whitespace-nowrap text-muted">{r.change === null ? '–' : signed(r.change)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
