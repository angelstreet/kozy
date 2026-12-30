/** Porch light and lettering, aligned to the navigation bar's pixel grid. */
export default function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="kozy-logo flex items-center gap-[6px] text-ink" role="img" aria-label="Kozy">
      <svg aria-hidden="true" viewBox="0 0 28 28" width="28" height="28" className="shrink-0 fill-accent">
        <path d="M1 12Q1 9.8 3 8L10.6 2Q14 -.6 17.4 2L25 8Q27 9.8 27 12V22Q27 26 23 26H19V18.5A5 5 0 0 0 9 18.5V26H5Q1 26 1 22Z" />
        <circle cx="14" cy="18.5" r="3.15" fill="#FFAC40" />
      </svg>
      <svg aria-hidden="true" viewBox="0 0 76 38" width="76" height="38" className={compact ? 'hidden xl:block' : ''}
        fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.5 7V28M4 23L14.5 14.5M8.5 19.5L15.5 28" />
        <circle cx="29.5" cy="21.5" r="7" />
        <path d="M43 14.5H53.5L42.5 28.5H54M60 14.5L66 28M73 14.5L65 32Q63.5 35 59 34.5" />
      </svg>
    </span>
  );
}
