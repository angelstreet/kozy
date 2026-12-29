import { Home, Sparkles } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { openDemo } from '@/demo/mode';

/** On the login page: opens the demo, as the host or as the cleaner. */
export default function DemoEntry() {
  const fr = useApp().lang === 'fr';
  return (
    <div className="mt-6 pt-5 border-t border-line text-center">
      <p className="text-sm text-muted mb-3">{fr ? 'Essayer sans compte, avec des données fictives' : 'Try it without an account, on made-up data'}</p>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className="btn-secondary justify-center" onClick={() => openDemo('owner')}>
          <Home size={18} strokeWidth={1.75} />{fr ? 'Démo hôte' : 'Host demo'}
        </button>
        <button type="button" className="btn-secondary justify-center" onClick={() => openDemo('cleaner')}>
          <Sparkles size={18} strokeWidth={1.75} />{fr ? 'Démo ménage' : 'Cleaner demo'}
        </button>
      </div>
    </div>
  );
}
