import { AlertCircle, ArrowRight, Check, Clock, Hand, Loader2, X } from 'lucide-react';
import { describe, railName, ruleName } from '@/components/pricing/describe';
import type { Rules } from '@/components/pricing/draft';
import { useText, type Text } from '@/components/pricing/text';
import { settingsAfter, type ProposalItem, type Stopped } from './chat';

/** What was refused, and the limit. */
function stopText({ field, asked, limit }: Stopped, { tr, euro, signed, colon }: Text): string {
  const under = asked < limit;
  if (field === 'price') return under ? tr(`${euro(asked)} is under your lowest price, ${euro(limit)}.`, `${euro(asked)} est sous votre prix le plus bas, ${euro(limit)}.`)
    : tr(`${euro(asked)} is above your highest price, ${euro(limit)}.`, `${euro(asked)} dépasse votre prix le plus haut, ${euro(limit)}.`);
  if (field === 'percent') return tr(`${signed(asked, '%')} is too much. The limit is ${signed(limit, '%')}.`, `${signed(asked, '%')}, c’est trop. La limite est ${signed(limit, '%')}.`);
  if (field === 'season') return under ? tr(`${euro(asked)} is under a season’s lowest price. Its nights stay at ${euro(limit)}.`, `${euro(asked)} est sous le prix le plus bas d’une saison. Ses nuits restent à ${euro(limit)}.`)
    : tr(`${euro(asked)} is above a season’s highest price. Its nights stay at ${euro(limit)}.`, `${euro(asked)} dépasse le prix le plus haut d’une saison. Ses nuits restent à ${euro(limit)}.`);
  const rail = field === 'base' || field === 'min' || field === 'max';
  const name = rail ? railName(field, tr) : field === 'cleaning_fee' ? tr('Cleaning fee', 'Frais de ménage')
    : field === 'min_stay' ? tr('Minimum stay', 'Séjour minimum') : field === 'weekend_min_stay' ? tr('Weekend minimum stay', 'Séjour minimum week-end')
    : field === 'short_gaps_from' ? tr('Sell short gaps', 'Vendre les petits creux') : ruleName(field as keyof Rules, tr);
  const unit = rail || field === 'cleaning_fee' ? euro : field.endsWith('min_stay') || field === 'short_gaps_from' ? String : (v: number) => `${v} %`;
  return `${name}${colon}${unit(asked)}. ${tr(`The limit is ${unit(limit)}.`, `La limite est ${unit(limit)}.`)}`;
}

/** A change of prices the assistant prepared. The new prices are read, then saved or not, on the Prices page. */
export default function PriceCard({ proposal: p, onOpen, onCancel }: { proposal: ProposalItem; onOpen: () => void; onCancel: () => void }) {
  const text = useText(), { tr, signed, colon, nights } = text;
  const change = p.prices!;
  const open = p.state === 'waiting' || p.state === 'saving' || p.state === 'failed';
  const heading = tr('Change the prices', 'Modifier les prix');
  return (
    <section className="card p-4 space-y-3 max-w-xl" aria-label={heading}>
      <div>
        <h3 className="section-title">{heading}</h3>
        <p className="text-[13px] text-muted">{p.title}</p>
      </div>
      {change.stopped.map((s, i) => (
        <p key={i} className="p-3 rounded-xl bg-danger-tint text-danger text-sm flex items-start gap-2"><Hand size={18} className="flex-none" aria-hidden />{tr('Stopped', 'Refusé')}{colon}{stopText(s, text)}</p>))}
      <dl className="space-y-2 text-[15px] tabular-nums">
        {describe(change.before, settingsAfter(change), text).map((c) => (
          <div key={c.name} className="flex flex-wrap items-center justify-between gap-x-3">
            <dt className="text-muted">{c.name}</dt>
            <dd className="flex items-center gap-2 whitespace-nowrap"><span className="text-muted">{c.from}</span>
              <ArrowRight size={16} className="text-muted flex-none" aria-label={tr('becomes', 'devient')} /><span className="font-semibold">{c.to}</span></dd>
          </div>))}
      </dl>
      <p className="text-[13px] text-muted tabular-nums">
        {change.prices ? tr(`${change.prices} prices, ${signed(change.average)} on average`, `${change.prices} prix, ${signed(change.average)} en moyenne`) : tr('No price changes', 'Aucun prix ne change')}
        {change.stays > 0 && `. ${tr('Minimum stay only', 'Séjour minimum seul')}${colon}${nights(change.stays)}`}</p>
      <div aria-live="polite">
        {p.state === 'done' && <span className="pill bg-tint text-accent"><Check size={14} aria-hidden />{tr('Saved', 'Enregistré')}</span>}
        {p.state === 'cancelled' && <span className="pill bg-soft text-muted"><X size={14} aria-hidden />{tr('Cancelled', 'Annulé')}</span>}
        {p.state === 'outdated' && <span className="pill bg-warn-tint text-warn"><Clock size={14} aria-hidden />{tr('Out of date, ask again', 'Dépassé, redemandez')}</span>}
        {p.state === 'failed' && <p className="flex gap-2 text-sm text-danger"><AlertCircle size={18} className="flex-none" aria-hidden />{p.error}</p>}
      </div>
      {open && (
        <div className="flex gap-2 flex-wrap">
          <button type="button" className="btn-primary flex-1 whitespace-nowrap" onClick={onOpen} disabled={p.state === 'saving'}>
            {p.state === 'saving' && <Loader2 size={18} className="animate-spin" aria-hidden />}{tr('See the new prices', 'Voir les nouveaux prix')}</button>
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={p.state === 'saving'}>{tr('Cancel', 'Annuler')}</button>
        </div>
      )}
    </section>
  );
}
