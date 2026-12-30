import { t } from '../i18n';

/** The three badge states of a cleaning: not started, in progress, cleaned. */
export type CleaningState = 'not_started' | 'in_progress' | 'done';

/** `pending` and `confirmed` both mean the cleaner has not started yet. */
export function cleaningState(status: string): CleaningState {
  if (status === 'done') return 'done';
  if (status === 'in_progress') return 'in_progress';
  return 'not_started';
}

const LABEL_KEY: Record<CleaningState, string> = {
  not_started: 'cleaning_not_started',
  in_progress: 'cleaning_in_progress',
  done: 'cleaning_done',
};

export const cleaningStatusLabel = (state: CleaningState, lang: string): string => t(LABEL_KEY[state], lang);
