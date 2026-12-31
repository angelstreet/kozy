import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import FormField from '@/components/FormField';
import { Panel } from '@/components/pricing/controls';
import type { Settings } from '@/components/pricing/draft';
import { messageOf } from '@/components/pricing/messages';
import { useText } from '@/components/pricing/text';
import { call, type Prices } from '@/components/pricing/usePrices';
import { planSummary, type PushState } from '@/components/pricingView';

// The switch, what stands in the way of going live, and every price already sent.

type LogRow = { id: number; stay_date: string; old_price: number | null; new_price: number; result: 'sent' | 'unconfirmed' | 'refused'; created_at: string };
const LOG_PAGE = 200;

export default function Sending({ prices, saved, onReview }: { prices: Prices; saved: Settings; onReview: () => void }) {
  const { fr, locale, tr, colon, euro, night } = useText();
  const { url, push, loadPush, load } = prices;
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [key, setKey] = useState('');
  const [log, setLog] = useState<LogRow[] | null>(null);
  // Something was sent or switched: the list read before is out of date.
  useEffect(() => setLog(null), [push]);
  const [more, setMore] = useState(false);
  const title = tr('Sending to Smoobu', 'Envoi à Smoobu');
  if (!push) {
    return <Panel title={title}><div className="flex items-center justify-between gap-3 flex-wrap">
      <p className="text-muted">{tr('Not read yet.', 'Pas encore lu.')}</p>
      <button type="button" className="btn-secondary" onClick={() => loadPush()}>{tr('Try again', 'Réessayer')}</button></div></Panel>;
  }
  const { mode, plan, last_run: last } = push, live = mode === 'live', sum = plan && planSummary(plan.changes);
  const act = async (name: string, path: string, method: string, body?: unknown) => {
    setBusy(name);
    setNote('');
    const a = await call(path, method, body);
    if (!a.ok) setNote(messageOf(a.error, fr));
    await loadPush();
    setBusy('');
    return a.ok;
  };
  const readLog = async (before?: number) => {
    setBusy('log');
    const a = await call(`${url}/push/log${before ? `?before=${before}` : ''}`);
    if (a.rows) { setLog((l) => (before && l ? [...l, ...a.rows] : a.rows)); setMore(a.rows.length === LOG_PAGE); } else setNote(messageOf(a.error, fr));
    setBusy('');
  };
  const spin = (name: string) => busy === name && <Loader2 size={18} className="animate-spin" aria-hidden />;
  const button = (name: string, label: string, run: () => unknown) => (
    <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={run}>{spin(name)}{label}</button>);
  const modes: Array<[PushState['mode'], string, string]> = [
    ['off', tr('Off', 'Arrêté'), tr('Kozy sends nothing.', 'Kozy n’envoie rien.')],
    ['dry_run', tr('Test', 'Test'), tr('Kozy lists its prices each day and sends nothing.', 'Kozy liste ses prix chaque jour, sans rien envoyer.')],
    ['live', tr('Live', 'En direct'), tr('Kozy sends its prices each day. Big changes wait for you.', 'Kozy envoie ses prix chaque jour. Les gros écarts vous attendent.')],
  ];
  const line = 'flex items-center justify-between gap-3 flex-wrap border-t border-line pt-3';
  return (
    <Panel title={title}>
      <div className="space-y-3">
        <div className="flex gap-2 flex-wrap mt-2" role="group" aria-label={title}>
          {modes.map(([m, label]) => (
            // Live is reached by approving a list, never by this button.
            <button key={m} type="button" aria-pressed={mode === m} disabled={Boolean(busy) || (m === 'live' && !live)}
              onClick={() => { if (m !== mode && m !== 'live') act(m, `${url}/push`, 'PUT', { mode: m }); }}
              className={`chip min-h-[44px] px-4 ${mode === m ? 'chip-on' : ''} disabled:opacity-60`}>{label}</button>))}
        </div>
        <p className="text-[13px] text-muted">{modes.find(([m]) => m === mode)![2]}{!live && ` ${tr('Go live from the list below.', 'Passez en direct depuis la liste ci-dessous.')}`}</p>
        {last?.status === 'failed' && <p className="text-danger text-[13px] flex gap-2" role="alert"><AlertTriangle size={18} className="flex-none" aria-hidden />
          <span>{tr('Last run failed.', 'Le dernier envoi a échoué.')} {messageOf(last.error, fr)} {last.detail}</span></p>}
        {plan?.blockers.map((b) => (
          <div key={b} className={line}><p className="flex-1 min-w-[13rem]">{messageOf(b, fr)}</p>
            {b === 'no_range' && button('range', tr(`Keep ${saved.min}–${saved.max} €`, `Garder ${saved.min}–${saved.max} €`), async () => {
              if (await act('range', `${url}/settings`, 'PUT', { base: saved.base, min: saved.min, max: saved.max })) await load(); })}
            {b === 'incomplete_prices' && button('refresh', tr('Read again', 'Relire'), async () => { setBusy('refresh'); await load(true); await loadPush(); setBusy(''); })}
            {b === 'pricelabs_pushing' && button('pricelabs', tr('Stop PriceLabs here', 'Arrêter PriceLabs ici'), () => act('pricelabs', `${url}/pricelabs-push`, 'PUT', { on: false }))}
            {b === 'pricelabs_unknown' && button('key', tr('Remove its key', 'Retirer sa clé'), () => act('key', '/settings/pricelabs-key', 'DELETE'))}
          </div>))}
        {!live && plan?.pricelabs_push === 'off' && (
          <div className={line}><p className="flex-1 min-w-[13rem]">{tr('PriceLabs is stopped: nobody updates these prices.', 'PriceLabs est arrêté : personne ne met ces prix à jour.')}</p>
            {button('pricelabs', tr('Start PriceLabs again', 'Relancer PriceLabs'), () => act('pricelabs', `${url}/pricelabs-push`, 'PUT', { on: true }))}</div>)}
        {!live && plan?.pricelabs_push === 'none' && (
          <form className="border-t border-line pt-3" onSubmit={async (e) => { e.preventDefault(); if (await act('key', '/settings/pricelabs-key', 'POST', { key })) setKey(''); }}>
            <FormField label={tr('Using PriceLabs? Its API key', 'Vous utilisez PriceLabs ? Sa clé API')} type="password" autoComplete="off" value={key} onValue={setKey}
              hint={tr('So that Kozy can stop it before sending.', 'Pour que Kozy l’arrête avant d’envoyer.')}>
              <button type="submit" className="btn-secondary" disabled={!key.trim() || Boolean(busy)}>{spin('key')}{tr('Connect', 'Connecter')}</button></FormField>
          </form>)}
        <div className={line}>
          <p className="flex-1 min-w-[13rem] tabular-nums">{!plan || !sum ? messageOf(push.error, fr)
            : !plan.changes.length ? tr('Smoobu already shows every Kozy price.', 'Smoobu affiche déjà tous les prix Kozy.')
            : `${tr(`${sum.nights} of ${plan.free + plan.closed} nights would change`, `${sum.nights} nuits sur ${plan.free + plan.closed} changeraient`)}${sum.before !== null && sum.after !== null ? `${colon}${euro(sum.before)} → ${euro(sum.after)}` : ''}`}</p>
          {plan && (plan.changes.length > 0 || plan.new_rules || (!live && !plan.blockers.length)) && button('review', plan.changes.length ? tr('See the list', 'Voir la liste') : live ? tr('Confirm', 'Confirmer') : tr('Go live', 'Passer en direct'), onReview)}
        </div>
        <p className="text-[13px] text-danger empty:hidden" aria-live="polite">{note}</p>
        <div className="border-t border-line pt-3 space-y-3">
          <button type="button" className="btn-secondary" disabled={Boolean(busy)} aria-expanded={Boolean(log)} onClick={() => (log ? setLog(null) : readLog())}>
            {spin('log')}{log ? tr('Hide prices sent', 'Masquer les prix envoyés') : tr('Prices sent', 'Prix envoyés')}</button>
          {log && !log.length && <p className="text-muted">{tr('No price sent for this home yet.', 'Aucun prix envoyé pour ce logement.')}</p>}
          {log && log.length > 0 && (
            <ul className="divide-y divide-line text-[13px] max-h-80 overflow-y-auto tabular-nums">
              {log.map((r) => (
                <li key={r.id} className="py-2 flex gap-3 whitespace-nowrap"><span className="w-24">{night(r.stay_date)}</span>
                  <span className="flex-1">{r.old_price === null ? '–' : euro(r.old_price)} → {euro(r.new_price)}</span>
                  <span className={r.result === 'sent' ? 'text-muted' : 'text-danger'}>{{ sent: tr('Sent', 'Envoyé'), unconfirmed: tr('Not confirmed', 'Non confirmé'), refused: tr('Refused', 'Refusé') }[r.result]}
                    {' '}{new Date(`${r.created_at.replace(' ', 'T')}Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}</span></li>))}
              {more && <li className="py-2">{button('log', tr('Older', 'Plus anciens'), () => readLog(log[log.length - 1].id))}</li>}
            </ul>)}
        </div>
      </div>
    </Panel>
  );
}
