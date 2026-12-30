import { useSyncExternalStore } from 'react';
import { CloudOff } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { isOutdated, onOutdated } from '@/lib/dataCache';

/** Kozy could not load the latest data: what is on screen is from last time. */
export default function OutdatedNotice() {
  const fr = useApp().lang === 'fr';
  if (!useSyncExternalStore(onOutdated, isOutdated)) return null;
  return (
    <div role="status" className="flex items-center gap-2 px-4 lg:px-6 beside-actions-full min-h-[48px] lg:min-h-[64px] text-sm bg-warn-tint text-warn">
      <CloudOff size={20} strokeWidth={1.75} className="flex-none" aria-hidden />
      <span className="flex-1">{fr ? 'Mise à jour impossible. Voici les dernières données connues.' : 'Could not update. This is the last known data.'}</span>
      <button className="font-semibold min-h-[44px] px-2" onClick={() => window.location.reload()}>{fr ? 'Réessayer' : 'Try again'}</button>
    </div>
  );
}
