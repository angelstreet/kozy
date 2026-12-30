import type { ReactNode } from 'react';
import { Minus, Plus, type LucideIcon } from 'lucide-react';

// The rows of settings: a name, what it does, and its control on the right.

export function Row({ icon: Icon, title, detail, edited, children }: { icon?: LucideIcon; title: string; detail?: ReactNode; edited?: boolean; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-2.5 border-t border-line first:border-t-0">
      {Icon && <Icon size={18} className="hidden sm:block flex-none text-muted" aria-hidden />}
      <div className="flex-1 min-w-0">
        <p className="font-semibold leading-snug">{title}{edited && <span className="inline-block w-2 h-2 rounded-full bg-info ml-1.5 align-middle" aria-hidden />}</p>
        {detail && <p className="text-[13px] text-muted tabular-nums">{detail}</p>}
      </div>
      {children}
    </div>
  );
}

const STEP = 'w-11 h-[42px] flex items-center justify-center rounded-xl hover:bg-soft disabled:opacity-40 disabled:cursor-not-allowed';
export function Stepper({ name, value, less, more, onLess, onMore }: {
  name: string; value: string; less: string; more: string; onLess: (() => void) | null; onMore: (() => void) | null;
}) {
  return (
    <div className="flex items-center border border-line rounded-xl flex-none" role="group" aria-label={name}>
      <button type="button" className={STEP} aria-label={`${name}: ${less}`} disabled={!onLess} onClick={onLess ?? undefined}><Minus size={18} aria-hidden /></button>
      <output className="min-w-[56px] text-center text-[14px] font-semibold tabular-nums whitespace-nowrap">{value}</output>
      <button type="button" className={STEP} aria-label={`${name}: ${more}`} disabled={!onMore} onClick={onMore ?? undefined}><Plus size={18} aria-hidden /></button>
    </div>
  );
}

export function Segments<T extends string | number>({ name, options, value, onChange }: { name: string; options: Array<[T, string]>; value: T | null; onChange: (v: T) => void }) {
  return (
    <div className="flex border border-line rounded-xl overflow-hidden flex-none divide-x divide-line" role="group" aria-label={name}>
      {options.map(([v, label]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}
          className={`min-h-[42px] px-3 text-[14px] font-semibold ${v === value ? 'bg-tint text-accent' : 'hover:bg-soft'}`}>{label}</button>
      ))}
    </div>
  );
}

export function Switch({ name, on, onChange, disabled }: { name: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={name} disabled={disabled} onClick={() => onChange(!on)}
      className="w-[52px] h-11 flex-none flex items-center disabled:opacity-40 disabled:cursor-not-allowed">
      <span className={`w-12 h-7 rounded-full p-[3px] transition-colors motion-reduce:transition-none ${on ? 'bg-accent' : 'bg-muted'}`}>
        <span className={`block w-[22px] h-[22px] rounded-full bg-surface transition-transform motion-reduce:transition-none ${on ? 'translate-x-5' : ''}`} />
      </span>
    </button>
  );
}

export const Panel = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="card p-3 sm:p-4 min-w-0"><h2 className="section-title mb-1">{title}</h2>{children}</section>
);
