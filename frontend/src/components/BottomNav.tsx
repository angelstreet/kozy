import { NavLink } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useApp } from '@/contexts/AppContext';
import { t } from '@/i18n';
import { useUpdateStatus } from '@/lib/appVersion';
import { ownerNav, cleanerNav } from './navItems';

export default function BottomNav() {
  const { role } = useAuth();
  const { lang } = useApp();
  const update = useUpdateStatus() === 'available';
  const tabs = (role === 'owner' ? ownerNav : cleanerNav).filter(i => !i.desktopOnly);

  return (
    <nav aria-label="Main" className="lg:hidden fixed bottom-0 inset-x-0 z-50 bg-surface border-t border-line flex px-2 pb-[max(8px,env(safe-area-inset-bottom))]">
      {tabs.map(({ to, icon: Icon, label }) => (
        <NavLink key={to} to={to} className={({ isActive }) =>
          `flex-1 flex flex-col items-center gap-1 pt-2 pb-1 text-[11px] ${isActive ? 'text-accent font-semibold' : 'text-muted'}`
        }>
          <span className="relative">
            <Icon size={20} strokeWidth={1.75} aria-hidden />
            {update && to === '/more' && (
              <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-accent" role="img" aria-label={lang === 'fr' ? 'Mise à jour disponible' : 'Update available'} />
            )}
          </span>
          {t(label, lang)}
        </NavLink>
      ))}
    </nav>
  );
}
