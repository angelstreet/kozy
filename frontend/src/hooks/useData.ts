import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/api';
import { useApp } from '@/contexts/AppContext';
import { cachedData, loadData } from '@/lib/dataCache';

/**
 * GET `path`: the last known answer at once, then the new one. Loads again when the assistant saved a change, and each
 * time `enabled` turns true (a page that stays mounted while hidden). `loading` is true only when there is nothing to show.
 */
export function useData<T>(path: string, enabled = true) {
  const { saves } = useApp();
  const [state, setState] = useState<{ data?: T; failed: boolean }>(() => ({ data: cachedData<T>(path), failed: false }));
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const turn = ++latest.current; // an older, slower answer must not replace a newer one
    try {
      const data = await loadData<T>(path, () => apiFetch(path));
      if (turn === latest.current) setState({ data, failed: false });
    } catch {
      if (turn === latest.current) setState((s) => ({ ...s, failed: true }));
    }
  }, [path]);

  useEffect(() => {
    if (!enabled) return;
    const known = cachedData<T>(path);
    if (known !== undefined) setState((s) => ({ ...s, data: known }));
    refresh();
  }, [enabled, path, refresh, saves]);

  /** Shows a saved change at once. An answer still on its way is from before it, so it is dropped. */
  const update = useCallback((change: (data: T) => T) => {
    latest.current++;
    setState((s) => (s.data === undefined ? s : { ...s, data: change(s.data) }));
  }, []);

  return { data: state.data, failed: state.failed, loading: state.data === undefined && !state.failed, refresh, update };
}
