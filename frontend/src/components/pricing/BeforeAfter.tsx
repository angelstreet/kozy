import { useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import Modal from '@/components/Modal';
import { changed, isBig, sumUp, type Preview } from '@/components/pricing/draft';
import { useText } from '@/components/pricing/text';

// Every night a change of settings moves, before and after, and the owner's yes.

export default function BeforeAfter({ preview, live: sending, ownRange, onSave, onClose }: { preview: Preview; live: boolean | null; ownRange: boolean; onSave: (send: boolean) => Promise<void>; onClose: () => void }) {
  const { tr, colon, euro, signed, night, nights: count } = useText();
  // Kozy sends nothing without the owner's own limits: saving is all there is.
  const live = sending && ownRange;
  const [busy, setBusy] = useState('');
  const rows = changed(preview.nights), sum = sumUp(preview.nights);
  const stays = rows.some((n) => n.next.min_stay !== n.now.min_stay);
  const run = async (send: boolean) => { setBusy(send ? 'send' : 'save'); await onSave(send); };
  const cell = 'py-2 pl-2 text-right whitespace-nowrap';
  const button = (send: boolean, main: boolean, label: string) => (
    <button type="button" className={main ? 'btn-primary' : 'btn-secondary'} disabled={Boolean(busy)} onClick={() => run(send)}>
      {busy === (send ? 'send' : 'save') && <Loader2 size={18} className="animate-spin" aria-hidden />}{label}</button>
  );
  return (
    <Modal label={tr('Before and after', 'Avant et après')} onClose={() => { if (!busy) onClose(); }} sticky wide>
      <div className="space-y-3">
        <div>
          <h3 className="section-title">{tr('Before and after', 'Avant et après')}</h3>
          {rows.length > 0 && <p className="text-[13px] text-muted tabular-nums">{tr(`${sum.prices} prices, ${signed(sum.average)} on average`, `${sum.prices} prix, ${signed(sum.average)} en moyenne`)}
            {sum.stays > 0 && `. ${tr('Minimum stay only', 'Séjour minimum seul')}${colon}${count(sum.stays)}`}</p>}
        </div>
        {sum.big > 0 && <p className="text-warn text-[13px] flex gap-2"><AlertTriangle size={16} className="flex-none mt-0.5" aria-hidden />
          {tr(`${count(sum.big)} above 25 %: look twice.`, `${count(sum.big)} au-dessus de 25 % : à vérifier.`)}</p>}
        {rows.length > 0 ? (
          <div className="max-h-[50vh] overflow-y-auto border-y border-line" tabIndex={0} role="region" aria-label={tr('List of nights', 'Liste des nuits')}>
            <table className="w-full text-[13px] sm:text-[14px] tabular-nums">
              <thead className="sticky top-0 bg-surface text-xs text-muted"><tr>
                <th className="py-2 text-left font-semibold">{tr('Night', 'Nuit')}</th><th className={cell}>{tr('Now', 'Actuel')}</th><th className={cell}>{tr('New', 'Nouveau')}</th>
                <th className={cell}>{tr('Change', 'Écart')}</th>{stays && <th className={cell} title={tr('Minimum nights', 'Nuits minimum')}>Min.</th>}</tr></thead>
              <tbody>{rows.map((n) => (
                <tr key={n.date} className="border-t border-line">
                  <td className="py-2 whitespace-nowrap">{night(n.date)}{isBig(n) && <AlertTriangle size={13} className="inline ml-1 text-warn" aria-label={tr('Above 25 %', 'Plus de 25 %')} />}</td>
                  <td className={cell}>{euro(n.now.price)}</td><td className={`${cell} font-semibold`}>{euro(n.next.price)}</td>
                  <td className={cell}>{n.next.price === n.now.price ? '–' : signed(n.next.price - n.now.price)}</td>
                  {stays && <td className={cell}>{n.next.min_stay === n.now.min_stay ? n.now.min_stay ?? '–' : `${n.now.min_stay ?? '–'} → ${n.next.min_stay ?? '–'}`}</td>}
                </tr>))}</tbody>
            </table>
          </div>
        ) : <p>{tr('No free night changes.', 'Aucune nuit libre ne change.')}</p>}
        <p className="text-[13px] text-muted">{sending && !ownRange ? tr('Without your own lowest and highest price, sending stops.', 'Sans vos propres prix minimum et maximum, l’envoi s’arrête.')
          : live ? tr('Smoobu passes new prices on to every channel at once.', 'Smoobu transmet les nouveaux prix à tous les canaux aussitôt.')
          : live === null ? tr('Saving sends nothing.', 'Enregistrer n’envoie rien.')
          : tr('This home is not live: nothing is sent.', 'Ce logement n’est pas en direct : rien n’est envoyé.')}</p>
        <div className="flex gap-2 justify-end flex-wrap">
          <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={onClose}>{tr('Close', 'Fermer')}</button>
          {button(false, !live, live ? tr('Save only', 'Enregistrer seulement') : tr('Save', 'Enregistrer'))}
          {live && button(true, true, tr('Save and send', 'Enregistrer et envoyer'))}
        </div>
      </div>
    </Modal>
  );
}
