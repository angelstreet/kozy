import { useState } from 'react';
import { Home, LogOut, RotateCcw, Sparkles } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { demoSession, leaveDemo, openDemo, type DemoRole } from '@/demo/mode';

/** Above every page of the demo: says that it is one, changes side, starts again, leaves. */
export default function DemoBar() {
  const fr = useApp().lang === 'fr';
  const [busy, setBusy] = useState(false);
  const role = demoSession()?.role;
  if (!role) return null;

  const startAgain = async () => {
    setBusy(true);
    const { forgetDemo } = await import('@/demo/server');
    await forgetDemo();
    openDemo(role);
  };
  const side = (to: DemoRole, label: string, Icon: typeof Home) => (
    <button aria-pressed={role === to} onClick={() => role !== to && openDemo(to)}
      className={`flex items-center gap-1.5 rounded-md px-2.5 h-8 text-sm font-medium ${role === to ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'}`}>
      <Icon size={16} strokeWidth={1.75} />{label}
    </button>
  );
  const again = fr ? 'Recommencer la démo' : 'Start the demo again';
  const leave = fr ? 'Quitter la démo' : 'Leave the demo';

  return (
    <div className="lg:pl-16 xl:pl-60 bg-page text-ink border-b border-line">
      <div className="h-12 px-2 lg:px-6 flex items-center gap-2">
        <div role="group" aria-label={fr ? 'Vue' : 'View'} className="flex rounded-lg border border-line p-0.5">
          {side('owner', fr ? 'Hôte' : 'Host', Home)}
          {side('cleaner', fr ? 'Ménage' : 'Cleaner', Sparkles)}
        </div>
        <span className="hidden md:block text-sm text-muted truncate">
          {fr ? 'Démo : données fictives, rien n’est envoyé' : 'Demo: made-up data, nothing is sent'}
        </span>
        <span className="ml-auto flex">
          <button className="icon-btn" disabled={busy} onClick={startAgain} title={again} aria-label={again}>
            <RotateCcw size={18} strokeWidth={1.75} className={busy ? 'animate-spin' : ''} />
          </button>
          <button className="icon-btn" onClick={leaveDemo} title={leave} aria-label={leave}><LogOut size={18} strokeWidth={1.75} /></button>
        </span>
      </div>
    </div>
  );
}
