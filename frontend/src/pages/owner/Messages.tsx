import { useCallback, useRef, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import AutomaticTab from '@/components/messages/AutomaticTab';
import GuestsTab from '@/components/messages/GuestsTab';
import { useApp } from '@/contexts/AppContext';

const TABS = ['guests', 'automatic'] as const;
type Tab = (typeof TABS)[number];

/**
 * /messages (Guests), /messages?tab=automatic, and /messages?booking=<id> for one conversation, where id is a
 * Kozy booking id or "smoobu-<Smoobu id>". /messages?tab=automatic&booking=<Smoobu id>&template=<key> opens that
 * planned message.
 */
export default function Messages() {
  const { lang } = useApp();
  const fr = lang === 'fr';
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'automatic' ? 'automatic' : 'guests';
  const booking = tab === 'guests' ? params.get('booking') : null;
  const planned = params.get('template') ? `${params.get('booking')}:${params.get('template')}` : '';
  const buttons = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});

  const choose = (t: Tab) => setParams(t === 'automatic' ? { tab: t } : {});
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = tab === 'guests' ? 'automatic' : 'guests';
    choose(next);
    buttons.current[next]?.focus();
  };
  const open = useCallback((ref: string) => setParams({ booking: ref }), [setParams]);
  const close = useCallback(() => setParams({}), [setParams]);

  return (
    <div className="px-4 lg:px-8 pt-2 lg:pt-4 pb-6">
      {/* On a phone an open conversation takes the whole screen. */}
      <div className={booking ? 'hidden lg:block' : ''}>
        <h1 className="page-title">Messages</h1>
        <div role="tablist" aria-label="Messages" onKeyDown={onKey} className="mt-3 mb-5 grid grid-cols-2 gap-1 p-1 rounded-xl bg-surface border border-line max-w-[720px]">
          {TABS.map(t => (
            <button key={t} ref={el => { buttons.current[t] = el; }} type="button" role="tab" id={`tab-${t}`} aria-controls="messages-panel"
              aria-selected={tab === t} tabIndex={tab === t ? 0 : -1} onClick={() => choose(t)}
              className={`min-h-[44px] rounded-[9px] text-sm font-semibold ${tab === t ? 'bg-tint text-accent' : 'text-muted'}`}>
              {t === 'guests' ? (fr ? 'Voyageurs' : 'Guests') : (fr ? 'Automatiques' : 'Automatic')}
            </button>
          ))}
        </div>
      </div>
      <div role="tabpanel" id="messages-panel" aria-labelledby={`tab-${tab}`}>
        {tab === 'automatic' ? <AutomaticTab fr={fr} planned={planned} /> : <GuestsTab fr={fr} bookingRef={booking} onOpen={open} onClose={close} />}
      </div>
    </div>
  );
}
