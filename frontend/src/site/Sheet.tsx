import { useCallback, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import Icon from './icons';

const still = () => matchMedia('(prefers-reduced-motion:reduce)').matches;

/** A dialog over the page: Escape, a click outside and the cross close it. `beside` keeps it next to a field on wide screens. */
export default function Sheet({ kind, title, closeLabel, onClose, head, beside, children }: {
  kind: string; title: string; closeLabel: string; onClose: () => void; head?: ReactNode; beside?: RefObject<HTMLElement | null>;
  children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const done = useRef(onClose);
  done.current = onClose;
  const close = useCallback(() => {
    const el = ref.current;
    if (!el || el.classList.contains('out')) return;
    el.classList.add('out');
    setTimeout(() => done.current(), still() ? 0 : 180);
  }, []);

  useEffect(() => {
    const el = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    document.body.style.overflow = 'hidden';
    const place = () => {
      const field = beside?.current;
      const at = window.innerWidth > 980 && !!field?.offsetParent;
      el.classList.toggle('at', at);
      el.style.left = el.style.top = '';
      if (!at) return;
      const box = field!.getBoundingClientRect();
      el.style.left = `${Math.max(12, Math.min(box.right + 24, document.documentElement.clientWidth - 8) - el.offsetWidth)}px`;
      el.style.top = `${Math.max(8, Math.min(box.top - 20, window.innerHeight - el.offsetHeight - 8))}px`;
    };
    place();
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
      document.body.style.overflow = '';
      if (el.open) el.close();
      opener?.focus({ preventScroll: true });
    };
  }, [beside]);

  return (
    <dialog ref={ref} className={`new s-${kind}`} aria-label={title}
      onCancel={(e) => { e.preventDefault(); close(); }} onClick={(e) => { if (e.target === ref.current) close(); }}>
      <div className="dh">
        {head ?? <><h2>{title}</h2><button className="ib" onClick={close} aria-label={closeLabel}><Icon name="x" /></button></>}
      </div>
      <div className="db">{typeof children === 'function' ? children(close) : children}</div>
    </dialog>
  );
}
