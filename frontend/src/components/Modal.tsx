import { useEffect, useRef, type ReactNode } from 'react';

/** Pop-up in the middle of the screen, above the header and the bottom menu. Closes on Escape or a click outside; `sticky` (forms) ignores the click; `wide` is for tables. */
export default function Modal({ label, onClose, sticky, wide, children }: { label: string; onClose: () => void; sticky?: boolean; wide?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return close.current();
      if (e.key !== 'Tab' || !box.current) return;
      const items = box.current.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]');
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); before?.focus?.(); };
  }, []);

  return (
    <div className="fixed inset-0 !m-0 z-[60] flex items-center justify-center p-4 bg-black/60" onClick={sticky ? undefined : onClose}>
      <div
        ref={box} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
        className={`card w-full ${wide ? 'max-w-lg' : 'max-w-sm'} max-h-full overflow-y-auto shadow-2xl p-4 focus:outline-none`}
        onClick={e => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
