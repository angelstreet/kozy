import { useEffect } from 'react';

/** Calls `load` now, then every `ms` while the page is on screen, and again when it comes back. */
export function useVisiblePolling(load: () => Promise<void>, ms: number) {
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') void load(); };
    tick();
    const timer = setInterval(tick, ms);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [load, ms]);
}
