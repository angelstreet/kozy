import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/api';
import { addPatch, changesOf, isListSeen, withoutStale, withPatch, type Night, type Patch, type Preview } from '@/components/pricing/draft';
import type { PushPlan, PushState } from '@/components/pricingView';

// One home's settings while they are edited, what they give, and what waits to be sent.

export type Source = 'page' | 'chat' | 'undo';
export interface Answer { ok: boolean; error?: string; [k: string]: any }

export async function call(path: string, method = 'GET', body?: unknown): Promise<Answer> {
  const res = await apiFetch(path, { method, ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }).catch(() => null);
  const answer = await res?.json().catch(() => null);
  if (!answer || typeof answer !== 'object') return { ok: false, error: 'failed' };
  return { ...answer, ok: Boolean(res?.ok) && !answer.error, ...(!res?.ok && !answer.error && { error: 'failed' }) };
}

/** `propertyId` never changes for one use of this hook: the page gives each home its own (key). */
export function usePrices(propertyId: number, saves: number) {
  const url = `/properties/${propertyId}/pricing`;
  const [data, setData] = useState<Preview | null>(null);
  const [draft, setDraft] = useState<{ key: string; preview: Preview } | null>(null);
  const [patch, setPatch] = useState<Patch>({});
  // Raised at each reading: the draft is then priced again, as bookings may have moved.
  const [round, setRound] = useState(0);
  const [stale, setStale] = useState(false);
  const [push, setPush] = useState<PushState | null>(null);
  const [error, setError] = useState('');
  const [draftError, setDraftError] = useState('');
  const [loading, setLoading] = useState(true);
  const latest = useRef({ data, patch });
  latest.current = { data, patch };
  // Only the latest answer counts, and none after the page is left.
  const asked = useRef({ data: 0, draft: 0, push: 0 });
  useEffect(() => () => { asked.current = { data: -1, draft: -1, push: -1 }; }, []);

  const loadPush = useCallback(async (): Promise<PushState | null> => {
    const mine = ++asked.current.push;
    const a = await call(`${url}/push`);
    const state = a.mode ? a as unknown as PushState : null;
    if (mine === asked.current.push) setPush(state);
    return state;
  }, [url]);

  const load = useCallback(async (refresh = false) => {
    const mine = ++asked.current.data;
    setLoading(true);
    setError('');
    // Reads Smoobu again; without it the prices of the day are used.
    const read = refresh ? await call(`${url}?refresh=1`) : { ok: true } as Answer;
    const a = read.ok ? await call(`${url}/preview`, 'POST', {}) : read;
    if (mine !== asked.current.data) return;
    setLoading(false);
    if (!a.ok) { setError(a.error!); return; }
    const fresh = a as unknown as Preview, was = latest.current;
    const kept = was.data ? withoutStale(was.patch, was.data.settings, fresh.settings) : was.patch;
    if (kept !== was.patch) { setPatch(kept); setStale(true); }
    setData(fresh);
    setRound((r) => r + 1);
  }, [url]);

  useEffect(() => { load(); loadPush(); }, [load, loadPush, saves]);

  const changes = data && changesOf(data.settings, patch);
  const key = changes ? JSON.stringify([data!.version, changes, round]) : '';
  useEffect(() => {
    const mine = ++asked.current.draft;
    setDraftError('');
    if (!key) { setDraft(null); return; }
    // One question for a run of quick taps.
    const timer = setTimeout(async () => {
      const a = await call(`${url}/preview`, 'POST', JSON.parse(key)[1]);
      if (mine !== asked.current.draft) return;
      if (a.ok) setDraft({ key, preview: a as unknown as Preview }); else setDraftError(a.error!);
    }, 250);
    return () => clearTimeout(timer);
  }, [key, url]);

  // Where the draft comes from, for the list of changes: once edited by hand it is the page's.
  const [source, setSource] = useState<{ from: Source; undoes?: number }>({ from: 'page' });
  const edit = useCallback((more: Patch) => { setStale(false); setSource({ from: 'page' }); setPatch((p) => addPatch(p, more)); }, []);
  /** A whole draft made elsewhere (an undo, the chat), in place of the one there was. `undoes`: the change an undo takes back. */
  const propose = useCallback((whole: Patch, from: Source, undoes?: number) => { setStale(false); setSource({ from, undoes }); setPatch(whole); }, []);
  const discard = useCallback(() => { setStale(false); setSource({ from: 'page' }); setPatch({}); }, []);
  /** The nights shown are those of this very draft. */
  const ready = Boolean(key) && draft?.key === key;

  /** Saves what was previewed, on the very settings it was previewed from. */
  const save = async (seen: Preview): Promise<Answer> => {
    const a = await call(`${url}/settings`, 'PUT', { ...changes, version: seen.version, source: source.from, undoes: source.undoes });
    // An undo overtaken by another change has nothing left to take back.
    if (a.ok || (source.undoes !== undefined && a.error === 'settings_changed')) discard();
    const [, state] = await Promise.all([load(), a.ok ? loadPush() : null]);
    return { ...a, plan: state?.plan ?? null };
  };

  /** Saves, then sends the nights just read, and only if they are still the ones Kozy would send. */
  const saveAndSend = async (seen: Preview): Promise<Answer> => {
    const saved = await save(seen);
    if (!saved.ok) return saved;
    // From here on the settings are saved, whatever happens to the sending.
    const plan = saved.plan as PushPlan | null;
    if (!plan) return { ok: false, saved: true, error: 'not_sent' };
    if (plan.blockers.length) return { ok: false, saved: true, error: plan.blockers[0] };
    if (!plan.new_rules) return { ok: true, sent: 0 };
    const waiting = plan.changes.filter((c) => c.held === 'new_rules');
    if (!isListSeen(seen.nights, waiting)) return { ok: false, saved: true, error: 'plan_changed', plan };
    return { ...await send(plan, waiting.map((c) => c.date)), saved: true };
  };

  /** `dates` null = the whole list. The list changed meanwhile: nothing is sent, and the new one is shown. */
  const send = async (plan: PushPlan, dates: string[] | null): Promise<Answer> => {
    const a = await call(`${url}/push/send`, 'POST', { plan_id: plan.plan_id, ...(dates && { dates }) });
    await loadPush();
    return a;
  };

  const view = (key && draft?.preview) || data;
  const edited = data && withPatch(data.settings, patch);
  // Back to Kozy's own range: only the server knows it.
  const settings = edited && patch.own_range === false && view ? { ...edited, ...view.range } : edited;
  return {
    url, data, view, nights: (view?.nights ?? []) as Night[], settings, changes, ready, error, draftError, stale, loading, push,
    edit, propose, discard, save, saveAndSend, send, load, loadPush,
  };
}
export type Prices = ReturnType<typeof usePrices>;
