import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Bot } from 'lucide-react';
import AssistantPanel from './AssistantPanel';

/** The assistant: a floating button on every owner page, and the chat panel it opens. Same place and size as in Konto. */
export default function AssistantChat() {
  const [open, setOpen] = useState(false);
  // Mounted on first opening, then kept: a half-written question or a running answer is not lost.
  const [opened, setOpened] = useState(false);
  // The Prices page has the chat as a tab of its own, with the same conversation.
  const onPrices = useLocation().pathname === '/pricing';
  useEffect(() => { if (onPrices) { setOpen(false); setOpened(false); } }, [onPrices]);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  const asked = !!(state as { assistant?: boolean } | null)?.assistant;

  const show = () => { setOpened(true); setOpen(true); };
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) panel.current?.focus();
    else if (wasOpen.current) button.current?.focus();
    wasOpen.current = open;
  }, [open]);

  // Escape closes it from inside the panel, or when nothing has the focus (the button just pressed is gone).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement;
      if (e.key === 'Escape' && (at === document.body || panel.current?.contains(at)) && !document.querySelector('[aria-modal=true]')) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // On a phone the panel hides the page, so going back or to another page closes it.
  const previous = useRef(pathname);
  useEffect(() => {
    const moved = previous.current !== pathname;
    previous.current = pathname;
    if (asked) {
      show();
      navigate(pathname, { replace: true, state: null }); // a reload must not open it again
    } else if (moved && !window.matchMedia('(min-width: 768px)').matches) setOpen(false);
  }, [pathname, asked, navigate]);

  if (onPrices) return null;
  return (
    <>
      {!open && (
        <button ref={button} type="button" onClick={show} title="Assistant" aria-label="Assistant" aria-haspopup="dialog"
          className="fixed right-3 bottom-[calc(76px+env(safe-area-inset-bottom))] lg:right-4 lg:bottom-4 z-40 w-14 h-14 rounded-full flex items-center justify-center bg-accent text-accent-ink hover:bg-accent-hover shadow-lg">
          <Bot size={24} strokeWidth={1.75} aria-hidden />
        </button>
      )}
      {opened && (
        <section ref={panel} role="dialog" aria-label="Assistant" tabIndex={-1}
          className={`${open ? 'flex' : 'hidden'} fixed z-[55] inset-0 flex-col bg-page text-ink outline-none pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:inset-auto md:right-4 md:bottom-20 lg:bottom-4 md:w-[28rem] md:h-[min(44rem,calc(100dvh-6rem))] lg:h-[min(44rem,calc(100dvh-2rem))] md:p-0 md:border md:border-line md:rounded-2xl md:shadow-2xl md:overflow-hidden`}>
          <AssistantPanel open={open} onClose={() => setOpen(false)} />
        </section>
      )}
    </>
  );
}

/** Old links to /assistant land on Today with the chat open. */
export const OpenAssistant = () => <Navigate to="/dashboard" replace state={{ assistant: true }} />;
