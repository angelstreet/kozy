import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { OnPrices } from './AssistantPanel';

// There is one chat. It floats over the pages, and moves into the Ask Kozy tab on the Prices page: the same panel, so that a
// running answer and a half-written question come along.

export interface Dock { slot: HTMLElement; open: boolean; prices: OnPrices }
let dock: Dock | null = null;
const listeners = new Set<() => void>();
const put = (next: Dock | null) => { dock = next; listeners.forEach((l) => l()); };
const listen = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export const useDock = () => useSyncExternalStore(listen, () => dock);

/** Where the chat goes while the page is there. `open`: its tab is the one shown. */
export function useChatHere(open: boolean, prices: OnPrices) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (slot.current) put({ slot: slot.current, open, prices }); });
  useLayoutEffect(() => () => put(null), []);
  return slot;
}
