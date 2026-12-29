import { useId, type InputHTMLAttributes, type ReactNode } from 'react';

export const PROPERTY_COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#06B6D4', '#84CC16'];

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> & { label: string; hint?: string; onValue: (v: string) => void; children?: ReactNode };

/** Label and input, tied together. `children` go next to the input (a Test button for example). */
export default function FormField({ label, hint, onValue, children, className = '', ...input }: Props) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium mb-1">{label}</label>
      <div className="flex gap-2">
        <input id={id} {...input} onChange={e => onValue(e.target.value)}
          className="flex-1 min-w-0 w-full min-h-[44px] px-3 rounded-xl border border-line bg-surface text-ink placeholder:text-muted outline-none focus:ring-2 focus:ring-accent" />
        {children}
      </div>
      {hint && <p className={`text-xs mt-1 ${input['aria-invalid'] ? 'text-danger' : 'text-muted'}`}>{hint}</p>}
    </div>
  );
}
