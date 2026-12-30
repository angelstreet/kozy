import { useState } from 'react';
import { AlertTriangle, Loader2, Send } from 'lucide-react';
import Modal from '@/components/Modal';
import { isJump } from '@/components/pricing/draft';
import { messageOf } from '@/components/pricing/messages';
import { useText } from '@/components/pricing/text';
import type { Answer } from '@/components/pricing/usePrices';
import type { PushChange, PushPlan } from '@/components/pricingView';

// The exact list Smoobu would get. Nothing leaves without this yes, or the one of "Before and after".

export default function SendDialog({ plan: first, live, note: opening, onSend, onClose }: {
  plan: PushPlan; live: boolean; note?: string; onSend: (plan: PushPlan, dates: string[] | null) => Promise<Answer>; onClose: (sent?: number, error?: string) => void;
}) {
  const { fr, tr, euro, date } = useText();
  // A price someone set by hand stays, unless the owner ticks it.
  const byHand = (p: PushPlan) => new Set(p.changes.filter((c) => c.held === 'changed_elsewhere').map((c) => c.date));
  const [plan, setPlan] = useState(first);
  const [skipped, setSkipped] = useState(() => byHand(first));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(opening ?? '');
  const chosen = plan.changes.length - skipped.size, blocked = plan.blockers.length > 0;
  /** The settings alone can be confirmed when none of their nights waits. */
  const confirms = live && plan.new_rules && !plan.changes.some((c) => c.held === 'new_rules');
  /** The nights moved by new settings are ticked together: half a rule is never sent. */
  const tick = (c: PushChange, on: boolean) => setSkipped((s) => {
    const next = new Set(s);
    for (const { date: d } of c.held === 'new_rules' ? plan.changes.filter((o) => o.held === 'new_rules') : [c]) { if (on) next.delete(d); else next.add(d); }
    return next;
  });
  const send = async () => {
    setBusy(true);
    setNote('');
    // On a live home an empty list says yes to the settings themselves: they move no price today.
    const dates = skipped.size || (live && !plan.changes.length) ? plan.changes.filter((c) => !skipped.has(c.date)).map((c) => c.date) : null;
    const a = await onSend(plan, dates);
    setBusy(false);
    if (a.error === 'plan_changed' && a.plan) { setPlan(a.plan); setSkipped(byHand(a.plan)); setNote(messageOf(a.error, fr)); return; }
    onClose(a.sent ?? 0, a.error);
  };
  const why = (c: PushChange) => ({ changed_elsewhere: tr('Changed by hand', 'Changé à la main'), new_rules: tr('New settings', 'Nouveaux réglages'), big_change: tr('Big change', 'Gros écart') } as Record<string, string>)[c.held!];
  return (
    <Modal label={tr('Prices to send', 'Prix à envoyer')} onClose={() => { if (!busy) onClose(); }} sticky wide>
      <div className="space-y-3">
        <h3 className="section-title">{tr('Prices to send', 'Prix à envoyer')}</h3>
        <p className="text-[13px] text-muted">{tr('Smoobu passes them on to every channel at once.', 'Smoobu les transmet aussitôt à tous les canaux.')}
          {!live && ` ${tr('After this, Kozy sends by itself each day.', 'Ensuite, Kozy envoie tout seul chaque jour.')}`}</p>
        {note && <p className="text-[13px] text-danger" role="alert">{note}</p>}
        {plan.changes.length > 0 ? (
          <ul className="divide-y divide-line text-[13px] sm:text-[14px] max-h-[45vh] overflow-y-auto border-y border-line">
            {plan.changes.map((c) => (
              <li key={c.date}><label className="flex items-center gap-2 min-h-[44px]">
                <span className="w-5 flex-none">{c.held && <input type="checkbox" className="w-5 h-5 block accent-accent" checked={!skipped.has(c.date)} disabled={busy} onChange={(e) => tick(c, e.target.checked)} />}</span>
                <span className="whitespace-nowrap">{date(c.date, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                <span className="flex-1 min-w-0 truncate text-xs text-muted" title={c.held ? why(c) : undefined}>{c.held && why(c)}</span>
                {isJump(c) && <AlertTriangle size={14} className="flex-none text-warn" role="img" aria-label={tr('Above 25 %', 'Plus de 25 %')} />}
                <span className="tabular-nums whitespace-nowrap">{c.old_price === null ? '–' : euro(c.old_price)} → <strong>{euro(c.new_price)}</strong>
                  {c.new_min_stay !== null && c.new_min_stay !== c.old_min_stay && <span className="text-muted" title={tr('Minimum nights', 'Nuits minimum')}> · min. {c.new_min_stay}</span>}</span>
              </label></li>
            ))}
          </ul>
        ) : <p>{live ? tr('Your new settings move no price today.', 'Vos nouveaux réglages ne changent aucun prix aujourd’hui.') : tr('Smoobu already shows these prices.', 'Smoobu affiche déjà ces prix.')}</p>}
        {blocked && <p className="text-[13px] text-danger">{messageOf(plan.blockers[0], fr)}</p>}
        <div className="flex gap-2 justify-end flex-wrap">
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => onClose()}>{tr('Close', 'Fermer')}</button>
          <button type="button" className="btn-primary" disabled={busy || blocked || (plan.changes.length > 0 && !chosen && !confirms)} onClick={send}>
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Send size={18} aria-hidden />}
            {chosen ? tr(`Send ${chosen} prices`, `Envoyer ${chosen} prix`) : live || plan.changes.length ? tr('Confirm', 'Confirmer') : tr('Go live', 'Passer en direct')}</button>
        </div>
      </div>
    </Modal>
  );
}
