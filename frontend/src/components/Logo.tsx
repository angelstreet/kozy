/** Porch light and custom lettering. The collapsed sidebar keeps just the house. */
export default function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-1.5 text-ink" role="img" aria-label="Kozy">
      <svg aria-hidden="true" viewBox="0 0 100 100" className="size-7 shrink-0 fill-accent">
        <path d="M4 42Q4 34 11 28L38 7Q50 -2 62 7L89 28Q96 34 96 42V79Q96 94 81 94H68V66A18 18 0 0 0 32 66V94H19Q4 94 4 79Z" />
        <circle cx="50" cy="66" r="11.5" fill="#FFAC40" />
      </svg>
      <svg aria-hidden="true" viewBox="0 -6 200 100" width="76" className={compact ? 'hidden xl:block' : ''}
        fill="none" stroke="currentColor" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10 12V68M11 54L39 32M22 46L41 68" />
        <circle cx="78" cy="50" r="18" />
        <path d="M113 32H141L112 68H142M157 32L173.5 67M191 32L170 77Q166 86 155 85" />
      </svg>
    </span>
  );
}
