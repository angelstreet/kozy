import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Bot, CalendarDays, Clock, EyeOff, Loader2, RefreshCw, Send, SlidersHorizontal, X } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { useProperties } from '@/hooks/useProperties';
import type { Outcome, PricesLink } from '@/components/assistant/AssistantPanel';
import { draftOf, type ProposalItem } from '@/components/assistant/chat';
import { useChatHere } from '@/components/assistant/dock';
import EmptyState from '@/components/EmptyState';
import PricingSeasons from '@/components/PricingSeasons';
import BeforeAfter from '@/components/pricing/BeforeAfter';
import { changesOf, soldShare, sumUp, type Preview } from '@/components/pricing/draft';
import LastChanges from '@/components/pricing/LastChanges';
import { messageOf } from '@/components/pricing/messages';
import PriceCalendar from '@/components/pricing/PriceCalendar';
import RulesView from '@/components/pricing/RulesView';
import SendDialog from '@/components/pricing/SendDialog';
import Sending from '@/components/pricing/Sending';
import type { Editing } from '@/components/pricing/SettingRows';
import SimpleView from '@/components/pricing/SimpleView';
import { useText } from '@/components/pricing/text';
import { usePrices } from '@/components/pricing/usePrices';
import WhyPrice from '@/components/pricing/WhyPrice';
import type { PushChange, PushPlan } from '@/components/pricingView';

// Kozy's own prices. Every edit is a draft: seen on the calendar first, saved and sent only from the window that lists its nights.

export default function Pricing() {
  const { tr } = useText();
  const { properties, loading, isEmpty } = useProperties();
  const linked = useMemo(() => properties.filter((p) => p.smoobu_apartment_id), [properties]);
  const [chosen, setChosen] = useState<number | null>(null);
  const home = linked.find((p) => p.id === chosen) ?? linked[0];
  // The chat, here or on another page, opens a proposal or a night. Taken off the address at once: a reload must not open it again.
  const { pathname, search, state } = useLocation(), navigate = useNavigate();
  const asked = (state as { prices?: PricesLink } | null)?.prices;
  const [link, setLink] = useState<PricesLink | null>(null);
  useEffect(() => {
    if (!asked) return;
    setChosen(asked.home);
    setLink(asked);
    navigate(pathname + search, { replace: true, state: null });
  }, [asked, pathname, search, navigate]);

  if (loading) return <div className="p-4 text-center text-muted" role="status">{tr('Loading…', 'Chargement…')}</div>;
  if (isEmpty || !home) {
    return (
      <div className="p-4">
        <h1 className="page-title mb-4">{tr('Prices', 'Prix')}</h1>
        <EmptyState emoji="🏠" title={tr('No home linked to Smoobu yet', 'Aucun logement relié à Smoobu')}
          subtitle={tr('Prices are worked out for homes linked to Smoobu.', 'Les prix sont calculés pour les logements reliés à Smoobu.')}
          ctaLabel={tr('See your homes', 'Voir vos logements')} ctaTo="/properties" />
      </div>
    );
  }
  const homes = linked.length > 1 && (
    <div className="flex gap-2 overflow-x-auto -mx-4 px-4 lg:mx-0 lg:px-0" role="group" aria-label={tr('Home', 'Logement')}>
      {linked.map((p) => <button key={p.id} type="button" onClick={() => setChosen(p.id)} aria-pressed={p.id === home.id} className={`chip min-h-[44px] px-4 ${p.id === home.id ? 'chip-on' : ''}`}>{p.name}</button>)}
    </div>
  );
  return <HomePrices key={home.id} id={home.id} homes={homes} link={link?.home === home.id ? link : null} onLink={() => setLink(null)} />;
}

const TABS = ['simple', 'rules', 'chat'] as const;

/** A proposal being shown. `drawn`: its draft is on the page. `failure`: why its save failed, until the settings are read again. */
interface Proposed { proposal: ProposalItem; end: (o: Outcome) => void; drawn?: boolean; reread?: boolean; failure?: string }

function HomePrices({ id, homes, link, onLink }: { id: number; homes: React.ReactNode; link: PricesLink | null; onLink: () => void }) {
  const { saves } = useApp();
  const { fr, tr, colon, signed, euro, date, nights: count } = useText();
  const prices = usePrices(id, saves);
  const { data, view, nights, settings, push, ready, error, draftError } = prices;
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t === params.get('tab')) ?? 'simple';
  const setTab = (t: string) => setParams((p) => { p.set('tab', t); return p; }, { replace: true });
  const [pick, setPick] = useState('');
  const [month, setMonth] = useState('');
  const [reading, setReading] = useState<Preview | null>(null);
  const [sending, setSending] = useState<{ plan: PushPlan; note?: string } | null>(null);
  // A change made elsewhere on the page is shown in the window as soon as its prices are known.
  const [opening, setOpening] = useState(false);
  useEffect(() => { if (opening && ready) { setOpening(false); setReading(view); } }, [opening, ready, view]);

  useEffect(() => { if (link?.night) { setPick(link.night); setMonth(link.night.slice(0, 7)); onLink(); } }, [link, onLink]);
  // A proposal of the chat: its draft lives as long as the window, and the chat is told how it ended.
  const [proposed, setProposed] = useState<Proposed | null>(null);
  const job = useRef<Proposed | null>(null), saving = useRef(false), left = useRef(false);
  const follow = (next: Proposed | null) => { job.current = next; setProposed(next); };
  const endProposal = (o: Outcome) => {
    const { current } = job;
    if (!current) return;
    follow(null);
    setOpening(false);
    if (current.drawn) prices.discard();
    current.end(o);
  };
  useEffect(() => {
    left.current = false;
    // Gone to another home or page: the card waits again. A save on its way still tells how it went.
    return () => { left.current = true; if (!saving.current) job.current?.end({ state: 'waiting' }); };
  }, []);
  useEffect(() => {
    if (!proposed || saving.current || reading) return;
    const change = proposed.proposal.prices!, draft = draftOf(change);
    const settled = () => Boolean(data && !changesOf(data.settings, draft));
    if (proposed.drawn) {
      if (draftError) endProposal({ state: 'failed', error: messageOf(draftError, fr) });
      else if (!prices.changes) endProposal({ state: settled() ? 'done' : 'outdated' }); // nothing left to show
      return;
    }
    if (prices.changes) return endProposal({ state: 'failed', error: tr('Save or discard your own changes first.', 'Enregistrez ou annulez d’abord vos changements.') });
    if (prices.loading) return;
    if (error) return endProposal({ state: 'failed', error: messageOf(error, fr) });
    if (!data) return;
    // A save whose answer was lost, or cut by a reload, may well have worked: the settings themselves tell.
    if ((proposed.failure || data.version !== change.version) && settled()) { prices.loadPush(); return endProposal({ state: 'done' }); }
    if (data.version !== change.version) {
      if (proposed.reread) return endProposal({ state: 'outdated' });
      // Changed on another screen: this page may be the one that is behind.
      follow({ ...proposed, reread: true });
      prices.load();
      return;
    }
    if (proposed.failure) return endProposal({ state: 'failed', error: messageOf(proposed.failure, fr) });
    setNote(null);
    follow({ ...proposed, drawn: true });
    setOpening(true);
    prices.propose(draft, 'chat');
  }, [proposed, reading, data, prices.loading, prices.changes, error, draftError]);
  const openProposal = (proposal: ProposalItem) => new Promise<Outcome>((end) => {
    endProposal({ state: 'waiting' }); // one at a time: the card opened before waits again
    follow({ proposal, end });
  });
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const tabs = useRef<HTMLDivElement>(null);

  const live = push?.mode === 'live', plan = push?.plan ?? null;
  const night = nights.find((n) => n.date === pick) ?? nights.find((n) => n.free) ?? nights[0];
  const waiting = live && plan ? plan.changes.filter((c) => c.held).length : 0;
  const held = plan?.changes.filter((c) => c.held === 'new_rules').length ?? 0;
  const say = (text: string, bad = false) => setNote({ text, bad });
  const sent = (n: number) => say(n ? tr(`${n} prices sent.`, `${n} prix envoyés.`) : tr('Saved. No price to send.', 'Enregistré. Aucun prix à envoyer.'));

  const onSave = async (alsoSend: boolean) => {
    saving.current = true;
    const a = alsoSend ? await prices.saveAndSend(reading!) : await prices.save(reading!);
    saving.current = false;
    setReading(null);
    if (proposed) {
      if (a.ok || a.saved) endProposal({ state: 'done' });
      else if (left.current) return endProposal({ state: 'waiting' });
      else {
        prices.discard();
        return follow({ ...proposed, drawn: false, failure: a.error });
      }
    }
    if (a.error === 'plan_changed' && a.plan) return setSending({ plan: a.plan, note: messageOf(a.error, fr) });
    if (a.error) return say(messageOf(a.error, fr), true);
    if (alsoSend) return sent(a.sent ?? 0);
    // On a live home the bar then says what still waits to be sent: a "Saved" on top would hide it.
    if (live && a.plan && (a.plan.new_rules || a.plan.changes.some((c: PushChange) => c.held))) return setNote(null);
    if (proposed && a.recalculated !== false) return; // its card says so
    say(a.recalculated === false ? tr('Saved. Smoobu is not answering: prices follow later.', 'Enregistré. Smoobu ne répond pas : les prix suivront.') : tr('Saved.', 'Enregistré.'));
  };
  const arrows = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    const next = TABS[(TABS.indexOf(tab) + by + TABS.length) % TABS.length];
    setTab(next);
    tabs.current?.querySelector<HTMLElement>(`#tab-${next}`)?.focus();
  };
  const label = { simple: [CalendarDays, tr('Simple', 'Simple')], rules: [SlidersHorizontal, tr('All rules', 'Toutes les règles')], chat: [Bot, tr('Ask Kozy', 'Demander à Kozy')] } as const;
  const state = push && (live ? [Send, tr('Live: sent every day', 'En direct : envoi chaque jour')] as const
    : [EyeOff, push.mode === 'dry_run' ? tr('Test: nothing is sent', 'Test : rien n’est envoyé') : tr('Off: nothing is sent', 'Arrêté : rien n’est envoyé')] as const);
  const StateIcon = state?.[0];
  const editing: Editing | null = data && settings && { saved: data.settings, settings, learnt: view!.learnt, nights, edit: (p) => { endProposal({ state: 'waiting' }); setNote(null); prices.edit(p); } };
  const sum = sumUp(nights);
  // Questions with real dates and prices of this home. The price under the lowest one shows how Kozy answers when a limit stops it.
  const ideas = useMemo(() => {
    const today = data?.snapshot_date ?? new Date().toISOString().slice(0, 10), year = Number(today.slice(0, 4));
    const next = (day: string) => `${`${year}-${day}` >= today ? year : year + 1}-${day}`;
    const base = data ? Math.round(data.settings.base / 10) * 10 : 100, low = data ? Math.max(10, data.settings.min - 10) : 50;
    const named = (d: string) => date(d, { day: 'numeric', month: 'long' }), day = (d: string) => named(next(d));
    const free = nights.find((n) => n.free && n.date >= next('05-14'))?.date ?? next('05-14');
    return [
      tr(`Why this price on ${named(free)}?`, `Pourquoi ce prix le ${named(free)} ?`),
      tr('Cut less at the last minute', 'Moins de rabais en dernière minute'),
      tr(`Put ${euro(base)} from 14 to ${day('05-16')}`, `Mets ${euro(base)} du 14 au ${day('05-16')}`),
      tr('Fill the short gaps between bookings', 'Remplis les petits creux entre les réservations'),
      tr(`Rent it at ${euro(low)} in February`, `Loue à ${euro(low)} en février`),
      tr('Double the prices in July', 'Double les prix en juillet'),
    ];
  }, [data, nights, tr, date, euro]);
  const chat = useChatHere(tab === 'chat', { home: id, ideas, open: openProposal, card: link?.card, onCard: onLink });
  const problem = note?.bad ? note.text : prices.stale ? messageOf('dates_changed', fr) : '';
  // At the bottom of the screen; on the chat above it, where it hides neither the answer nor the question box.
  const bar = (
    <div className={`${tab === 'chat' ? '' : 'sticky bottom-[calc(76px+env(safe-area-inset-bottom))] lg:bottom-4 z-20'} empty:hidden`} aria-live="polite">
      {/* Above the draft: a failed save keeps the draft, and must not look like a saved one. */}
      {problem && (
        <div className="card shadow-lg p-3 mb-2 text-[14px] text-danger flex items-center gap-2"><AlertTriangle size={16} className="flex-none" aria-hidden /><p className="flex-1" role="alert">{problem}</p>
          {note?.bad && <button type="button" className="icon-btn" onClick={() => setNote(null)} title={tr('Close', 'Fermer')} aria-label={tr('Close', 'Fermer')}><X size={18} aria-hidden /></button>}</div>)}
      {prices.changes && !proposed ? (
        <div className="card shadow-lg p-3 flex items-center gap-2 flex-wrap">
          <p className="flex-1 min-w-[9rem] text-[14px] font-semibold tabular-nums">{draftError ? <span className="text-danger">{messageOf(draftError, fr)}</span>
            : !ready ? <span className="inline-flex items-center gap-2"><Loader2 size={16} className="animate-spin" aria-hidden />{tr('Working out…', 'Calcul…')}</span>
            : sum.prices ? tr(`${sum.prices} prices, ${signed(sum.average)} on average`, `${sum.prices} prix, ${signed(sum.average)} en moyenne`)
            : sum.stays ? `${tr('Minimum stay', 'Séjour minimum')}${colon}${count(sum.stays)}` : tr('No price changes', 'Aucun prix ne change')}</p>
          <button type="button" className="btn-secondary" onClick={() => { setNote(null); setOpening(false); prices.discard(); }}>{tr('Discard', 'Annuler')}</button>
          {draftError ? <button type="button" className="btn-primary" disabled={prices.loading} onClick={() => prices.load()}>{tr('Try again', 'Réessayer')}</button>
            : <button type="button" className="btn-primary" disabled={!ready} onClick={() => setReading(view)}>{tr('Preview', 'Aperçu')}</button>}
        </div>
      ) : note && !note.bad ? (
        <div className="card shadow-lg p-3 flex items-center gap-2 text-[14px]"><p className="flex-1">{note.text}</p>
          <button type="button" className="icon-btn" onClick={() => setNote(null)} title={tr('Close', 'Fermer')} aria-label={tr('Close', 'Fermer')}><X size={18} aria-hidden /></button></div>
      ) : live && plan && (plan.new_rules || waiting > 0) ? (
        <div className="card shadow-lg p-3 flex items-center gap-2 flex-wrap bg-warn-tint">
          <p className="flex-1 min-w-[9rem] text-[14px] font-semibold tabular-nums text-warn">{plan.new_rules && !held ? tr('Settings saved, to confirm', 'Réglages enregistrés, à confirmer')
            : plan.new_rules ? tr(`${count(held)} saved, not sent yet`, `${count(held)} enregistrées, pas encore envoyées`) : tr(`${count(waiting)} need your eye`, `${count(waiting)} à vérifier`)}</p>
          <button type="button" className="btn-primary" onClick={() => setSending({ plan })}>{tr('See and send', 'Voir et envoyer')}</button>
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="px-4 lg:px-8 pt-2 lg:pt-4 pb-6 space-y-4 max-w-6xl">
      <header className="top-row flex items-center gap-3 flex-wrap">
        <h1 className="page-title">{tr('Prices', 'Prix')}</h1>
        {state && StateIcon && <span className="pill bg-info-tint text-info"><StateIcon size={14} aria-hidden />{state[1]}</span>}
        <button type="button" className="icon-btn ml-auto" disabled={prices.loading} onClick={() => { prices.load(true).then(() => prices.loadPush()); }}
          title={tr('Read Smoobu again', 'Relire Smoobu')} aria-label={tr('Read Smoobu again', 'Relire Smoobu')}><RefreshCw size={18} className={prices.loading ? 'animate-spin' : ''} aria-hidden /></button>
      </header>
      {homes}
      <div ref={tabs} role="tablist" aria-label={tr('Views', 'Vues')} onKeyDown={arrows} className="flex sm:gap-1 border-b border-line">
        {TABS.map((t) => { const [Icon, name] = label[t]; return (
          <button key={t} id={`tab-${t}`} type="button" role="tab" aria-selected={t === tab} aria-controls="prices-panel" tabIndex={t === tab ? 0 : -1} onClick={() => setTab(t)}
            className={`inline-flex items-center gap-2 min-h-[44px] px-1.5 sm:px-3 -mb-px border-b-2 font-semibold text-[14px] whitespace-nowrap ${t === tab ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-ink'}`}>
            <Icon size={16} className="hidden sm:block" aria-hidden />{name}</button>); })}
      </div>

      {error && (
        <div className="bg-danger-tint text-danger rounded-xl p-4 flex items-center gap-3" role="alert">
          <X size={18} className="flex-none" aria-hidden /><p className="flex-1 text-sm">{messageOf(error, fr)}</p>
          {error === 'no_smoobu_key' ? <Link to="/more" className="btn-secondary">{tr('Open', 'Ouvrir')}</Link>
            : <button type="button" className="btn-secondary" onClick={() => prices.load()}>{tr('Try again', 'Réessayer')}</button>}
        </div>
      )}
      {tab === 'chat' && bar}
      <div id="prices-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="space-y-4">
        {!editing && !error && tab !== 'chat' && (
          <div className="grid gap-4 lg:grid-cols-[3fr_2fr]" role="status" aria-label={tr('Working out the prices…', 'Calcul des prix…')}>
            <div className="card h-[480px] animate-pulse bg-soft" /><div className="card h-[480px] animate-pulse bg-soft" /></div>
        )}
        {editing && view && !view.complete && tab !== 'chat' && <p className="text-[13px] text-muted flex gap-2"><Clock size={14} className="flex-none mt-0.5" aria-hidden />
          {tr('Smoobu gave no booking dates: selling speed is left out for now.', 'Smoobu n’a pas donné les dates de réservation : le rythme des ventes est ignoré.')}</p>}
        {editing && night && tab === 'simple' && (
          <>
            <p className="text-[13px] text-muted tabular-nums">{tr('Sold', 'Vendu')}{colon}{[7, 30, 60].map((d) => `${soldShare(nights, d)} % ${tr(`next ${d} days`, `sur ${d} jours`)}`).join(' · ')}</p>
            <SimpleView e={editing}
              calendar={<PriceCalendar nights={nights} settings={editing.settings} month={month || night.date.slice(0, 7)} onMonth={setMonth} pick={night.date} busy={Boolean(prices.changes) && !ready && !draftError}
                onPick={(d) => { setPick(d); setMonth(d.slice(0, 7)); }} />}
              why={<WhyPrice key={night.date} night={night} nights={nights} settings={editing.settings} onDates={(dates) => editing.edit({ dates })} />} />
          </>
        )}
        {editing && view && tab === 'rules' && (
          <RulesView e={editing} today={view.snapshot_date}
            seasons={<PricingSeasons seasons={editing.settings.seasons} onTry={(seasons) => editing.edit({ seasons })} />}
            sending={<Sending prices={prices} saved={data!.settings} onReview={() => plan && setSending({ plan })} />}
            log={<LastChanges url={prices.url} data={data!} busy={Boolean(prices.changes)} onUndo={(p, id) => { endProposal({ state: 'waiting' }); setNote(null); setOpening(true); prices.propose(p, 'undo', id); }} />} />
        )}
        <div ref={chat} className={`${tab === 'chat' ? 'flex' : 'hidden'} card overflow-hidden flex-col min-h-[380px] h-[calc(100dvh-22.75rem)] lg:h-[calc(100dvh-17.5rem)]`} />
      </div>

      {tab !== 'chat' && bar}

      {reading && <BeforeAfter ownRange={Boolean(settings?.own_range)} preview={reading} live={push && live} onSave={onSave} onClose={() => { setReading(null); endProposal({ state: 'waiting' }); }} />}
      {sending && <SendDialog plan={sending.plan} note={sending.note} live={live} onSend={prices.send} onClose={(n, failed) => {
        setSending(null);
        if (failed) say(messageOf(failed, fr), true); else if (n !== undefined) sent(n);
      }} />}
    </div>
  );
}
