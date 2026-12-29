import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AlertCircle, ArrowDown, ArrowLeft, ArrowUp, Bot, Loader2, Settings, Square, SquarePen, X } from 'lucide-react';
import { apiFetch } from '@/api';
import AssistantSetup, { type AssistantConfig } from './AssistantSetup';
import ProposalCard from './ProposalCard';
import RichText from './RichText';
import { applyEvent, compare, errorText, readEvents, saveError, saveRequest, toHistory, toolLabel, type Item, type ProposalItem } from './chat';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { demoKey } from '@/demo/mode';

const MAX_LENGTH = 4000;
const IDEAS: [string, string][] = [
  ['Who arrives this week?', 'Qui arrive cette semaine ?'],
  ['How much did I earn this month?', 'Combien ai-je gagné ce mois-ci ?'],
  ['Which nights are still free next month?', 'Quelles nuits sont libres le mois prochain ?'],
  ['Which guests are waiting for a reply?', 'Quels voyageurs attendent une réponse ?'],
];

/** The conversation lasts as long as the browser tab. A save that was cut by a reload may or may not have worked. */
function stored(key: string): Item[] {
  try {
    const items = JSON.parse(sessionStorage.getItem(key) || '[]') as Item[];
    return items.map((i) => (i.role === 'user' ? i : { ...i, proposals: i.proposals.map((p) => (p.state === 'saving' ? { ...p, state: 'waiting' } : p)) }));
  } catch { return []; }
}

/** Same header for the chat, its settings and the first visit. The title stays centred whatever the buttons around it. */
function Header({ title, fr, back, onClose, children }: { title: string; fr: boolean; back?: () => void; onClose: () => void; children?: ReactNode }) {
  return (
    <header className="flex-none grid grid-cols-[1fr_auto_1fr] items-center h-14 px-2 border-b border-line">
      <div className="flex">
        {back && <button type="button" className="icon-btn" onClick={back} title={fr ? 'Retour' : 'Back'} aria-label={fr ? 'Retour' : 'Back'}><ArrowLeft size={20} strokeWidth={1.75} /></button>}
      </div>
      <h2 className="flex items-center gap-2 text-[15px] font-semibold whitespace-nowrap"><Bot size={20} strokeWidth={1.75} className="text-accent" aria-hidden />{title}</h2>
      <div className="flex justify-end">
        {children}
        <button type="button" className="icon-btn" onClick={onClose} title={fr ? 'Fermer l’assistant' : 'Close the assistant'} aria-label={fr ? 'Fermer l’assistant' : 'Close the assistant'}><X size={20} strokeWidth={1.75} /></button>
      </div>
    </header>
  );
}

/** What the floating button opens. `open` is false while it is hidden: the conversation and a running answer carry on. */
export default function AssistantPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { lang } = useApp();
  const { userId } = useAuth();
  const fr = lang === 'fr';
  const [config, setConfig] = useState<AssistantConfig | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [settings, setSettings] = useState(false);

  const load = useCallback(() => {
    setStatus('loading');
    apiFetch('/assistant/config').then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((d) => { setConfig(d.config); setStatus('ready'); })
      .catch(() => setStatus('error'));
  }, []);
  useEffect(load, [load]);

  if (status === 'loading') {
    return (
      <>
        <Header title="Assistant" fr={fr} onClose={onClose} />
        <div className="flex-1 flex items-center justify-center" role="status" aria-label={fr ? 'Chargement' : 'Loading'}><Loader2 className="animate-spin text-muted" size={32} aria-hidden /></div>
      </>
    );
  }
  if (status === 'error') {
    return (
      <>
        <Header title="Assistant" fr={fr} onClose={onClose} />
        <div className="p-4 space-y-4">
        <p className="flex gap-2 text-danger"><AlertCircle size={20} className="flex-none" aria-hidden />{fr ? 'Chargement impossible.' : 'Could not load.'}</p>
        <button type="button" className="btn-secondary" onClick={load}>{fr ? 'Réessayer' : 'Try again'}</button>
        </div>
      </>
    );
  }
  if (!config || settings) {
    return (
      <>
        <Header title={config ? (fr ? 'Réglages' : 'Settings') : 'Assistant'} fr={fr} onClose={onClose} back={config ? () => setSettings(false) : undefined} />
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-5">
        {!config && (
          <p className="flex items-center gap-3 text-[15px]">
            <span className="tile"><Bot size={20} strokeWidth={1.75} aria-hidden /></span>
            {fr ? 'Posez vos questions sur vos réservations, vos revenus et vos ménages. Ajoutez votre clé IA pour commencer.' : 'Ask about your bookings, income and cleanings. Add your AI key to start.'}
          </p>
        )}
        <AssistantSetup config={config} fr={fr} onSaved={(c) => { setConfig(c); setSettings(false); }} />
        </div>
      </>
    );
  }
  return <Chat key={userId ?? ''} storageKey={demoKey(`kozy_assistant:${userId ?? ''}`)} fr={fr} open={open} onClose={onClose} onSettings={() => setSettings(true)} />;
}

function Chat({ storageKey, fr, open, onClose, onSettings }: { storageKey: string; fr: boolean; open: boolean; onClose: () => void; onSettings: () => void }) {
  const { invalidateCache, dataSaved } = useApp();
  const [items, setItems] = useState<Item[]>(() => stored(storageKey));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { sessionStorage.setItem(storageKey, JSON.stringify(items)); }, [items, storageKey]);
  // Follow the answer as it grows, unless the owner scrolled up to read. Reopening the panel also goes back to the end.
  const toEnd = () => { if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight; };
  const onScroll = () => {
    const el = scroller.current;
    if (!el || !el.clientHeight) return; // hidden
    follow.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 80;
    setAtEnd(follow.current);
  };
  useEffect(() => { if (open && follow.current) toEnd(); }, [items, busy, step, open]);
  useEffect(() => () => request.current?.abort(), []);

  const ask = async (question: string) => {
    const asked: Item[] = [...items, { role: 'user', text: question }];
    setItems([...asked, { role: 'assistant', text: '', proposals: [] }]);
    setText('');
    follow.current = true;
    setBusy(true);
    setStep(null);
    const abort = new AbortController();
    request.current = abort;
    const add = (e: Parameters<typeof applyEvent>[1]) => { if (!abort.signal.aborted) setItems((now) => applyEvent(now, e)); };
    try {
      const res = await apiFetch('/assistant/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: abort.signal,
        body: JSON.stringify({ messages: toHistory(asked), lang: fr ? 'fr' : 'en' }),
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        add({ type: 'error', code: data.error === 'not_configured' ? 'not_configured' : 'failed' });
      } else {
        await readEvents(res.body, (e) => { if (e.type === 'tool') setStep(e.name); else add(e); });
      }
    } catch { add({ type: 'error', code: 'failed' }); }
    if (request.current !== abort) return;
    setBusy(false);
    setStep(null);
  };

  const submit = () => { const question = text.trim(); if (question && !busy) ask(question); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
  };
  const clear = () => { request.current?.abort(); request.current = null; setItems([]); setBusy(false); setStep(null); box.current?.focus(); };

  const update = (item: number, index: number, change: Partial<ProposalItem>) => setItems((now) => now.map((it, i) => (
    i !== item || it.role === 'user' ? it : { ...it, proposals: it.proposals.map((p, j) => (j === index ? { ...p, ...change } : p)) })));

  const confirm = async (item: number, index: number, proposal: ProposalItem) => {
    update(item, index, { state: 'saving', error: undefined });
    const { path, method, body } = saveRequest(proposal);
    let error: string;
    try {
      // A card can be old: do not write over a newer edit.
      if (proposal.kind !== 'price_limits') {
        const now = await apiFetch(proposal.kind === 'booking' ? path : '/properties');
        if (!now.ok) return update(item, index, { state: 'failed', error: saveError(now.status === 404 ? 'not_found' : undefined, undefined, fr) });
        const data = await now.json();
        const row = proposal.kind === 'booking' ? data : (Array.isArray(data) ? data : data.properties).find((x: { id: number }) => x.id === proposal.id);
        if (!row) return update(item, index, { state: 'failed', error: saveError('not_found', undefined, fr) });
        const state = compare(proposal, row);
        if (state === 'saved') return update(item, index, { state: 'done' });
        if (state === 'changed') return update(item, index, { state: 'failed', error: saveError('changed', undefined, fr) });
      }
      const res = await apiFetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (res.ok) {
        invalidateCache('/properties');
        invalidateCache('/bookings');
        dataSaved();
        return update(item, index, { state: 'done' });
      }
      const data = await res.json().catch(() => ({}));
      error = saveError(String(data.error ?? '').toLowerCase().replace(' ', '_'), data.detail, fr);
    } catch { error = saveError(undefined, undefined, fr); }
    update(item, index, { state: 'failed', error });
  };
  const saving = items.some((i) => i.role === 'assistant' && i.proposals.some((p) => p.state === 'saving'));

  return (
    <>
      <Header title="Assistant" fr={fr} onClose={onClose}>
          {items.length > 0 && <button type="button" className="icon-btn disabled:opacity-50" onClick={clear} disabled={saving} title={fr ? 'Nouvelle conversation' : 'New conversation'} aria-label={fr ? 'Nouvelle conversation' : 'New conversation'}><SquarePen size={20} strokeWidth={1.75} /></button>}
          <button type="button" className="icon-btn disabled:opacity-50" onClick={onSettings} disabled={busy || saving} title={fr ? 'Réglages de l’assistant' : 'Assistant settings'} aria-label={fr ? 'Réglages de l’assistant' : 'Assistant settings'}><Settings size={20} strokeWidth={1.75} /></button>
      </Header>

      <div ref={scroller} onScroll={onScroll} className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-5" role="log" aria-label="Conversation" tabIndex={0}>
        {!items.length && (
          <div className="space-y-2">
            <p className="text-[15px] text-muted">{fr ? 'Que voulez-vous savoir ?' : 'What would you like to know?'}</p>
            <div className="flex flex-col items-start gap-2">
              {IDEAS.map(([enText, frText]) => (
                <button key={enText} type="button" className="chip min-h-[44px] hover:bg-soft whitespace-normal text-left" onClick={() => ask(fr ? frText : enText)}>{fr ? frText : enText}</button>
              ))}
            </div>
          </div>
        )}
        {items.map((item, i) => (item.role === 'user' ? (
          <p key={i} className="ml-auto w-fit max-w-[85%] px-4 py-2.5 rounded-xl bg-tint text-ink text-[15px] whitespace-pre-wrap break-words">{item.text}</p>
        ) : (
          <div key={i} className="space-y-3">
            {item.text && <RichText text={item.text} />}
            {item.proposals.map((p, j) => (
              <ProposalCard key={j} proposal={p} fr={fr} onConfirm={() => confirm(i, j, p)} onCancel={() => update(i, j, { state: 'cancelled', error: undefined })} />
            ))}
            {item.error && <p className="flex gap-2 text-sm text-danger"><AlertCircle size={18} className="flex-none" aria-hidden />{errorText(item.error.code, item.error.detail, fr)}</p>}
            {!item.text && !item.proposals.length && !item.error && !(busy && i === items.length - 1) && <p className="text-sm text-muted">{fr ? 'Réponse arrêtée.' : 'Answer stopped.'}</p>}
          </div>
        )))}
        {busy && <p className="flex items-center gap-2 text-sm text-muted" role="status"><Loader2 size={18} className="animate-spin" aria-hidden />{toolLabel(step, fr)}…</p>}
      </div>

      <form className="relative flex-none flex items-end gap-2 px-4 pt-2 pb-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {!atEnd && items.length > 0 && (
          <button type="button" onClick={toEnd} className="absolute -top-12 left-1/2 -translate-x-1/2 w-11 h-11 rounded-full flex items-center justify-center bg-surface border border-line text-ink shadow-lg hover:bg-soft"
            title={fr ? 'Derniers messages' : 'Latest messages'} aria-label={fr ? 'Derniers messages' : 'Latest messages'}><ArrowDown size={20} strokeWidth={1.75} aria-hidden /></button>
        )}
        <textarea ref={box} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} rows={Math.min(5, text.split('\n').length)} maxLength={MAX_LENGTH}
          aria-label={fr ? 'Votre question' : 'Your question'} placeholder={fr ? 'Votre question' : 'Your question'}
          className="flex-1 min-w-0 min-h-[44px] px-3 py-2.5 rounded-xl border border-line bg-surface text-ink text-base leading-6 placeholder:text-muted resize-none outline-none focus:ring-2 focus:ring-accent" />
        {busy
          ? <button type="button" className="btn-secondary w-11 px-0" onClick={() => { request.current?.abort(); request.current = null; setBusy(false); setStep(null); }} title={fr ? 'Arrêter' : 'Stop'} aria-label={fr ? 'Arrêter' : 'Stop'}><Square size={18} aria-hidden /></button>
          : <button type="submit" className="btn-primary w-11 px-0" disabled={!text.trim()} title={fr ? 'Envoyer' : 'Send'} aria-label={fr ? 'Envoyer' : 'Send'}><ArrowUp size={20} aria-hidden /></button>}
      </form>
    </>
  );
}
