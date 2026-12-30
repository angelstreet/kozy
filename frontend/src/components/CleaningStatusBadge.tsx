import { CheckCircle2, Circle, CircleDot } from 'lucide-react';
import { cleaningState, cleaningStatusLabel, type CleaningState } from '../lib/cleaningStatus';

const LOOK: Record<CleaningState, { tone: string; icon: typeof Circle }> = {
  not_started: { tone: 'bg-soft text-muted', icon: Circle },
  in_progress: { tone: 'bg-warn-tint text-warn', icon: CircleDot },
  done: { tone: 'bg-tint text-accent', icon: CheckCircle2 },
};

/** One small badge per cleaning: Not started → Cleaning in progress → Cleaned. */
export default function CleaningStatusBadge({ status, lang, className = '' }: { status: string; lang: string; className?: string }) {
  const state = cleaningState(status);
  const { tone, icon: Icon } = LOOK[state];
  return (
    <span className={`pill ${tone} ${className}`} data-cleaning-status={state}>
      <Icon size={14} aria-hidden />{cleaningStatusLabel(state, lang)}
    </span>
  );
}
