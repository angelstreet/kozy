import { Loader2, Smartphone } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { APP_VERSION, applyUpdate, checkForUpdate, useUpdate } from '@/lib/appVersion';

const TEXT = {
  en: {
    idle: 'Look for a new version', checking: 'Looking for a new version…', current: 'Up to date', available: 'New version available',
    updating: 'Updating…', failed: 'Could not check or update. Try again.', check: 'Check', update: 'Update',
  },
  fr: {
    idle: 'Chercher une nouvelle version', checking: 'Recherche d’une nouvelle version…', current: 'À jour', available: 'Nouvelle version disponible',
    updating: 'Mise à jour…', failed: 'Vérification ou mise à jour impossible. Réessayez.', check: 'Vérifier', update: 'Mettre à jour',
  },
};

/** The version of Kozy, and the button that installs a newer one. */
export default function VersionRow() {
  const text = TEXT[useApp().lang === 'fr' ? 'fr' : 'en'];
  const { status, latest } = useUpdate();
  const available = status === 'available';
  const busy = status === 'checking' || status === 'updating';
  const newer = available && latest && latest !== APP_VERSION.label ? `${text === TEXT.fr ? ' : ' : ': '}${latest}` : '';

  return (
    <div className="card px-4 py-3 flex items-center gap-3">
      <span className="tile"><Smartphone size={20} strokeWidth={1.75} aria-hidden /></span>
      <span className="flex-1 min-w-0">
        <span className="block text-[15px] font-semibold">Kozy {APP_VERSION.label}</span>
        <span className="block text-[13px] text-muted mt-0.5" role="status">{text[status]}{newer}</span>
      </span>
      <button type="button" className={available ? 'btn-primary' : 'btn-secondary'} disabled={busy} onClick={() => void (available ? applyUpdate() : checkForUpdate())}>
        {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}
        {available || status === 'updating' ? text.update : text.check}
      </button>
    </div>
  );
}
