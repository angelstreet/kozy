import { AlertCircle, ArrowRight, Check, Loader2, X } from 'lucide-react';
import { dateText } from '@/components/bookingFormat';
import { fieldLabel, fieldValue, type ProposalItem } from './chat';

/** A change the assistant prepared. Nothing is saved before the owner presses Confirm. */
export default function ProposalCard({ proposal: p, fr, onConfirm, onCancel }: { proposal: ProposalItem; fr: boolean; onConfirm: () => void; onCancel: () => void }) {
  const heading = {
    booking: fr ? 'Modifier la réservation' : 'Change the booking',
    property: fr ? 'Modifier le logement' : 'Change the property',
    price_limits: fr ? 'Modifier les limites des prix Kozy' : 'Change Kozy’s price limits',
  }[p.kind];
  const open = p.state === 'waiting' || p.state === 'saving' || p.state === 'failed';
  return (
    <section className="card p-4 space-y-3" aria-label={heading}>
      <div>
        <h3 className="section-title">{heading}</h3>
        <p className="text-[13px] text-muted">{p.title.replace(/\d{4}-\d\d-\d\d/g, (d) => dateText(d, null, fr))}</p>
      </div>
      <dl className="space-y-2 text-[15px]">
        {p.changes.map((c) => (
          <div key={c.field} className="grid grid-cols-[7rem_1fr] gap-2">
            <dt className="text-muted">{fieldLabel(c.field, fr)}</dt>
            <dd className="min-w-0 flex flex-wrap items-center gap-x-2 break-words">
              <span className="text-muted min-w-0 break-words whitespace-pre-wrap">{fieldValue(c.field, c.before, fr)}</span>
              <ArrowRight size={16} className="text-muted flex-none" aria-label={fr ? 'devient' : 'becomes'} />
              <span className="font-semibold min-w-0 break-words whitespace-pre-wrap">{fieldValue(c.field, c.after, fr)}</span>
            </dd>
          </div>
        ))}
      </dl>
      {p.live && <p className="text-sm">{fr ? 'Ce logement est en direct : Kozy enverra les nouveaux prix sur tous les canaux au prochain passage.' : 'This home is live: Kozy sends the new prices to every channel at its next run.'}</p>}
      <div aria-live="polite">
        {p.state === 'done' && <span className="pill bg-tint text-accent"><Check size={14} aria-hidden />{fr ? 'Enregistré' : 'Saved'}</span>}
        {p.state === 'cancelled' && <span className="pill bg-soft text-muted"><X size={14} aria-hidden />{fr ? 'Annulé' : 'Cancelled'}</span>}
        {p.state === 'failed' && <p className="flex gap-2 text-sm text-danger"><AlertCircle size={18} className="flex-none" aria-hidden />{p.error}</p>}
      </div>
      {open && (
        <div className="flex gap-2">
          <button type="button" className="btn-primary flex-1" onClick={onConfirm} disabled={p.state === 'saving'}>
            {p.state === 'saving' ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Check size={18} aria-hidden />}
            {p.state === 'failed' ? (fr ? 'Réessayer' : 'Try again') : (fr ? 'Confirmer' : 'Confirm')}
          </button>
          <button type="button" className="btn-secondary flex-1" onClick={onCancel} disabled={p.state === 'saving'}>{fr ? 'Annuler' : 'Cancel'}</button>
        </div>
      )}
    </section>
  );
}
