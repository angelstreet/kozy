import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Send } from 'lucide-react';
import { apiFetch } from '@/api';
import { useApp } from '@/contexts/AppContext';
import Modal from '@/components/Modal';
import { gap, planSummary, type PushChange, type PushPlan, type PushState, type Rails } from '@/components/pricingView';

// Sending Kozy's prices to Smoobu for one home: the switch, what stands in the way, the exact list to approve, and what was sent.

type LogRow = { id: number; stay_date: string; old_price: number | null; new_price: number; result: 'sent' | 'unconfirmed' | 'refused'; created_at: string };
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const LOG_PAGE = 200;

/** `version` changes when the prices were read again; `onRange` keeps the range shown as the owner's own. */
export default function PricingPush({ propertyId, version, rails, onRange, onMode }: {
  propertyId: number; version: unknown; rails: Rails; onRange: () => Promise<boolean>; onMode: (mode: PushState['mode'] | null) => void;
}) {
  const { lang } = useApp();
  const fr = lang === 'fr';
  const tr = (en: string, f: string) => (fr ? f : en);
  const locale = fr ? 'fr-FR' : 'en-GB';
  const [state, setState] = useState<PushState | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [log, setLog] = useState<LogRow[] | null>(null);
  const [more, setMore] = useState(false);

  // Only the latest answer counts.
  const request = useRef(0);
  const load = useCallback(async () => {
    const mine = ++request.current;
    const res = await apiFetch(`/properties/${propertyId}/pricing/push`).catch(() => null);
    const body = res?.ok ? await res.json().catch(() => null) : null;
    if (mine !== request.current) return;
    setFailed(!body);
    setState(body);
    onMode(body?.mode ?? null);
  }, [propertyId, onMode]);
  useEffect(() => { load(); return () => { request.current++; }; }, [load, version]);

  const messages: Record<string, string> = {
    no_range: tr('Kozy needs a price range you have confirmed. The one shown was worked out for you.', 'Kozy a besoin d’une fourchette que vous avez confirmée. Celle affichée a été calculée pour vous.'),
    incomplete_prices: tr('Smoobu did not give the booking dates today. Read the prices again in a few minutes.', 'Smoobu n’a pas donné les dates de réservation aujourd’hui. Relisez les prix dans quelques minutes.'),
    pricelabs_pushing: tr('PriceLabs still sends its prices for this home. It must stop first, or the two overwrite each other.', 'PriceLabs envoie encore ses prix pour ce logement. Il doit s’arrêter d’abord, sinon les deux s’écrasent.'),
    pricelabs_unknown: tr('PriceLabs does not say whether it still sends prices. If you cancelled it, remove its key below.', 'PriceLabs ne dit pas s’il envoie encore ses prix. Si vous l’avez résilié, retirez sa clé plus bas.'),
    plan_changed: tr('Something changed since you opened the list. Here is the new one: nothing was sent.', 'Quelque chose a changé depuis l’ouverture de la liste. Voici la nouvelle : rien n’a été envoyé.'),
    smoobu_refused: tr('Smoobu refused the prices.', 'Smoobu a refusé les prix.'),
    smoobu_unreachable: tr('Smoobu did not answer.', 'Smoobu ne répond pas.'),
    unconfirmed: tr('Sent, but Smoobu does not show every price yet. Check again in a few minutes.', 'Envoyé, mais Smoobu n’affiche pas encore tous les prix. Vérifiez dans quelques minutes.'),
    interrupted: tr('It was cut short: some prices may have been sent. Kozy checks at the next run.', 'Il a été interrompu : certains prix sont peut-être partis. Kozy vérifie au prochain passage.'),
    too_slow: tr('Smoobu was too slow, so nothing was sent. Try again in a minute.', 'Smoobu était trop lent, rien n’a été envoyé. Réessayez dans une minute.'),
    no_smoobu_key: tr('Add your Smoobu key first, in More.', 'Ajoutez d’abord votre clé Smoobu, dans Plus.'),
    no_prices: tr('Smoobu shows no price for this home yet.', 'Smoobu n’affiche pas encore de prix pour ce logement.'),
    pricelabs_refused: tr('PriceLabs refused the change.', 'PriceLabs a refusé le changement.'),
    pricelabs_unreachable: tr('PriceLabs did not answer. Try again in a minute.', 'PriceLabs ne répond pas. Réessayez dans une minute.'),
  };
  const say = (code?: string | null) => (code && messages[code]) || tr('It did not work. Try again in a minute.', 'Cela n’a pas marché. Réessayez dans une minute.');
  const euro = (v: number | null) => (v === null ? '–' : `${Math.round(v).toLocaleString(locale)} €`);
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', year: '2-digit' });

  /** One change at a time; the answer's error is told, then the state is read again. */
  const act = async (name: string, path: string, method: string, body: unknown): Promise<any> => {
    setBusy(name);
    setNote('');
    const res = await apiFetch(`/properties/${propertyId}${path}`, { method, headers: JSON_HEADERS, body: JSON.stringify(body) }).catch(() => null);
    const answer = await res?.json().catch(() => null);
    if (answer?.error || !res?.ok) setNote(say(answer?.error));
    setBusy('');
    return res ? { ok: res.ok, ...answer } : null;
  };

  const setMode = async (mode: 'off' | 'dry_run') => { await act(mode, '/pricing/push', 'PUT', { mode }); await load(); };
  const setPriceLabs = async (on: boolean) => { await act('pricelabs', '/pricing/pricelabs-push', 'PUT', { on }); await load(); };
  const keepRange = async () => { setBusy('range'); setNote(await onRange() ? '' : say()); setBusy(''); };
  const review = (plan: PushPlan) => {
    // A price someone set by hand stays, unless the owner ticks it.
    setSkipped(new Set(plan.changes.filter((c) => c.held === 'changed_elsewhere').map((c) => c.date)));
    setNote('');
    setOpen(true);
  };
  /** The nights moved by new settings are ticked together: half a rule is never sent. */
  const tick = (plan: PushPlan, c: PushChange, on: boolean) => setSkipped((s) => {
    const next = new Set(s);
    for (const { date } of c.held === 'new_rules' ? plan.changes.filter((o) => o.held === 'new_rules') : [c]) { if (on) next.delete(date); else next.add(date); }
    return next;
  });
  const send = async (plan: PushPlan) => {
    const dates = plan.changes.filter((c) => !skipped.has(c.date)).map((c) => c.date);
    const answer = await act('send', '/pricing/push/send', 'POST', { plan_id: plan.plan_id, ...(skipped.size && { dates }) });
    if (answer?.error === 'plan_changed' && answer.plan) {
      setState((s) => s && { ...s, plan: answer.plan });
      setSkipped(new Set((answer.plan as PushPlan).changes.filter((c) => c.held === 'changed_elsewhere').map((c) => c.date)));
      return;
    }
    setOpen(false);
    if (answer?.ok && !answer.error) setNote(tr(`${answer.sent} prices sent and shown by Smoobu.`, `${answer.sent} prix envoyés et affichés par Smoobu.`));
    setLog(null);
    await load();
  };
  const readLog = async (before?: number) => {
    setBusy('log');
    const res = await apiFetch(`/properties/${propertyId}/pricing/push/log${before ? `?before=${before}` : ''}`).catch(() => null);
    const rows: LogRow[] | null = res?.ok ? (await res.json().catch(() => null))?.rows ?? null : null;
    if (rows) { setLog((l) => (before && l ? [...l, ...rows] : rows)); setMore(rows.length === LOG_PAGE); } else setNote(say());
    setBusy('');
  };

  if (!state) {
    return (
      <section className="space-y-2">
        <h2 className="section-title">{tr('Sending to Smoobu', 'Envoi à Smoobu')}</h2>
        {failed ? <div className="card p-4 flex items-center justify-between gap-3 flex-wrap"><p>{say()}</p>
          <button type="button" className="btn-secondary" onClick={load}>{tr('Try again', 'Réessayer')}</button></div>
          : <div className="card h-[132px] animate-pulse bg-soft" role="status" aria-label={tr('Loading…', 'Chargement…')} />}
      </section>
    );
  }

  const { mode, plan, last_run: last } = state;
  const blocked = Boolean(plan?.blockers.length);
  const sum = plan && planSummary(plan.changes);
  const chosen = plan ? plan.changes.length - skipped.size : 0;
  const held = (c: PushChange) => c.held && [
    { big_change: tr('Big change', 'Gros écart'), changed_elsewhere: tr('Changed by hand', 'Changé à la main'), new_rules: tr('New settings', 'Nouveaux réglages') }[c.held],
    ...(c.held !== 'big_change' && c.old_price && Math.abs(c.new_price - c.old_price) / c.old_price > 0.25 ? [tr('big change', 'gros écart')] : []),
  ].join(', ');
  const spin = (name: string) => busy === name && <Loader2 size={18} className="animate-spin" aria-hidden />;
  const modes: Array<[PushState['mode'], string, string]> = [
    ['off', tr('Off', 'Arrêté'), tr('Kozy sends nothing.', 'Kozy n’envoie rien.')],
    ['dry_run', tr('Test', 'Test'), tr('Each day Kozy lists what it would send, and sends nothing.', 'Chaque jour, Kozy liste ce qu’il enverrait, sans rien envoyer.')],
    ['live', tr('Live', 'En direct'), tr('Each day Kozy sends its prices. Big changes, prices set by hand and nights moved by new settings wait for you.', 'Chaque jour, Kozy envoie ses prix. Les gros écarts, les prix changés à la main et les nuits modifiées par de nouveaux réglages vous attendent.')],
  ];

  return (
    <section className="space-y-2">
      <h2 className="section-title">{tr('Sending to Smoobu', 'Envoi à Smoobu')}</h2>
      <div className="card p-4 lg:p-5 space-y-4">
        <div className="space-y-2">
          <div className="flex gap-2 flex-wrap" role="group" aria-label={tr('Sending', 'Envoi')}>
            {modes.map(([m, label]) => (
              // Live is reached by approving a list, never by this button.
              <button key={m} type="button" aria-pressed={mode === m} disabled={Boolean(busy) || (m === 'live' && mode !== 'live')}
                onClick={() => { if (m !== mode && m !== 'live') setMode(m); }}
                className={`chip min-h-[44px] px-4 ${mode === m ? 'chip-on' : ''} disabled:opacity-60`}>{label}</button>
            ))}
          </div>
          <p className="text-[13px] text-muted">{modes.find(([m]) => m === mode)![2]}
            {mode !== 'live' && ` ${tr('To go live, approve the list of prices below.', 'Pour passer en direct, approuvez la liste de prix ci-dessous.')}`}</p>
        </div>

        {last?.status === 'failed' && (
          <p className="text-danger flex items-start gap-2" role="alert"><AlertTriangle size={18} className="flex-none mt-0.5" aria-hidden />
            <span>{tr('Last run failed.', 'Le dernier envoi a échoué.')} {say(last.error)} {last.detail}</span></p>
        )}

        {plan?.blockers.map((b) => (
          <div key={b} className="flex items-center justify-between gap-3 flex-wrap border-t border-line pt-4">
            <p className="flex-1 min-w-[14rem]">{messages[b]}</p>
            {b === 'no_range' && <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={keepRange}>{spin('range')}
              {tr(`Keep ${rails.min}–${rails.max} € as mine`, `Garder ${rails.min}–${rails.max} €`)}</button>}
            {b === 'pricelabs_pushing' && <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => setPriceLabs(false)}>{spin('pricelabs')}
              {tr('Stop PriceLabs for this home', 'Arrêter PriceLabs pour ce logement')}</button>}
          </div>
        ))}
        {mode !== 'live' && plan?.pricelabs_push === 'off' && (
          <div className="flex items-center justify-between gap-3 flex-wrap border-t border-line pt-4">
            <p className="flex-1 min-w-[14rem]">{tr('PriceLabs is stopped for this home: nobody updates its prices.', 'PriceLabs est arrêté pour ce logement : personne ne met ses prix à jour.')}</p>
            <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => setPriceLabs(true)}>{spin('pricelabs')}{tr('Start PriceLabs again', 'Relancer PriceLabs')}</button>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 flex-wrap border-t border-line pt-4">
          <p className="flex-1 min-w-[14rem]">
            {!plan || !sum ? say(state.error)
              : !plan.changes.length ? tr('Smoobu already shows Kozy’s price on every free night.', 'Smoobu affiche déjà le prix Kozy sur chaque nuit libre.')
              : <>{tr(`${sum.nights} of ${plan.free} free nights would change`, `${sum.nights} nuits libres sur ${plan.free} changeraient`)}
                {sum.before !== null && `: ${euro(sum.before)} → ${euro(sum.after)} ${tr('on average', 'en moyenne')} (${gap(sum.after, sum.before) || '0'})`}.
                {sum.held > 0 && ` ${tr(`${sum.held} need your eye.`, `${sum.held} à vérifier.`)}`}</>}
          </p>
          {plan && (plan.changes.length > 0 || (mode !== 'live' && !blocked)) && (
            <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={() => review(plan)}>
              {plan.changes.length ? tr('See the list', 'Voir la liste') : tr('Go live', 'Passer en direct')}</button>
          )}
        </div>
        <p className="text-[13px]" aria-live="polite">{!open && note}</p>

        <div className="border-t border-line pt-3 space-y-3">
          <button type="button" className="btn-secondary" disabled={Boolean(busy)} aria-expanded={Boolean(log)} onClick={() => (log ? setLog(null) : readLog())}>
            {spin('log')}{log ? tr('Hide prices sent', 'Masquer les prix envoyés') : tr('Prices sent', 'Prix envoyés')}</button>
          {log && !log.length && <p className="text-muted">{tr('Kozy has not sent any price for this home.', 'Kozy n’a envoyé aucun prix pour ce logement.')}</p>}
          {log && log.length > 0 && (
            <ul className="divide-y divide-line text-[14px] max-h-80 overflow-y-auto">
              {log.map((r) => (
                <li key={r.id} className="py-2 flex justify-between gap-3">
                  <span className="capitalize">{day(r.stay_date)}</span>
                  <span className="text-right tabular-nums">{euro(r.old_price)} → {euro(r.new_price)}
                    <span className={`block text-[13px] ${r.result === 'sent' ? 'text-muted' : 'text-danger'}`}>
                      {{ sent: tr('Sent', 'Envoyé'), unconfirmed: tr('Not confirmed', 'Non confirmé'), refused: tr('Refused', 'Refusé') }[r.result]}
                      {' '}{new Date(`${r.created_at.replace(' ', 'T')}Z`).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></span>
                </li>
              ))}
              {more && <li className="py-2"><button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => readLog(log[log.length - 1].id)}>{tr('Older', 'Plus anciens')}</button></li>}
            </ul>
          )}
        </div>
      </div>

      {open && plan && (
        <Modal label={tr('Prices to send', 'Prix à envoyer')} onClose={() => { if (!busy) setOpen(false); }} sticky>
          <div className="space-y-3">
            <h3 className="section-title">{tr('Prices to send', 'Prix à envoyer')}</h3>
            <p className="text-[13px] text-muted">{tr('Smoobu passes them on to Airbnb, Booking.com and every other channel at once. After this, Kozy sends by itself each day.',
              'Smoobu les transmet aussitôt à Airbnb, Booking.com et aux autres canaux. Ensuite, Kozy envoie tout seul chaque jour.')}</p>
            {plan.changes.length > 0 && (
              <ul className="divide-y divide-line text-[14px] max-h-[45vh] overflow-y-auto border-y border-line">
                {plan.changes.map((c) => (
                  <li key={c.date} className="py-2">
                    <label className="flex items-center gap-3">
                      {c.held && <input type="checkbox" className="w-5 h-5 flex-none accent-accent" checked={!skipped.has(c.date)} disabled={Boolean(busy)}
                        onChange={(e) => tick(plan, c, e.target.checked)} />}
                      <span className="flex-1 capitalize">{day(c.date)}{c.held && <span className="block text-[13px] text-danger normal-case">{held(c)}</span>}</span>
                      <span className="text-right tabular-nums">{euro(c.old_price)} → <strong>{euro(c.new_price)}</strong>
                        {c.new_min_stay !== null && c.new_min_stay !== c.old_min_stay && <span className="block text-[13px] text-muted">
                          {tr('Minimum', 'Minimum')} {c.old_min_stay ?? '–'} → {c.new_min_stay} {tr('nights', 'nuits')}</span>}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            {note && <p className="text-[13px] text-danger" role="alert">{note}</p>}
            {blocked && <p className="text-[13px] text-danger">{messages[plan.blockers[0]]}</p>}
            <div className="flex gap-2 justify-end flex-wrap">
              <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => setOpen(false)}>{tr('Close', 'Fermer')}</button>
              <button type="button" className="btn-primary" disabled={Boolean(busy) || blocked || (plan.changes.length > 0 && !chosen)} onClick={() => send(plan)}>
                {spin('send') || <Send size={18} aria-hidden />}
                {plan.changes.length ? tr(`Send ${chosen} prices`, `Envoyer ${chosen} prix`) : tr('Go live', 'Passer en direct')}</button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
