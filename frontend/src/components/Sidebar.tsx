import { NavLink } from 'react-router-dom';
import { Github } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useApp } from '@/contexts/AppContext';
import { t } from '@/i18n';
import { ownerNav, cleanerNav } from './navItems';
import Logo from './Logo';
import { REPO_URL } from '@/lib/repo';

export default function Sidebar() {
  const { role } = useAuth();
  const { lang } = useApp();
  const items = role === 'owner' ? ownerNav : cleanerNav;

  return (
    <aside className="fixed left-0 top-0 h-screen w-16 xl:w-60 bg-surface border-r border-line z-40 hidden lg:flex flex-col">
      <div className="h-16 px-4 flex items-center"><Logo compact /></div>
      <nav aria-label="Main" className="flex-1 px-2 xl:px-3 space-y-1">
        {items.map(({ to, icon: Icon, label }) => (
          <NavLink key={to} to={to} title={t(label, lang)} className={({ isActive }) =>
            `flex items-center gap-3 h-11 px-3 rounded-xl text-sm ${isActive ? 'bg-tint text-accent font-semibold' : 'text-muted hover:bg-soft hover:text-ink'}`
          }>
            <span className="relative">
              <Icon size={20} strokeWidth={1.75} aria-hidden />
            </span>
            <span className="hidden xl:block">{t(label, lang)}</span>
          </NavLink>
        ))}
      </nav>
      <div className="px-2 xl:px-3 pb-3">
        <a href={REPO_URL} target="_blank" rel="noreferrer" title="GitHub" aria-label="GitHub" className="flex items-center gap-3 h-11 px-3 rounded-xl text-sm text-muted hover:bg-soft hover:text-ink">
          <Github size={20} strokeWidth={1.75} aria-hidden />
          <span className="hidden xl:block">GitHub</span>
        </a>
      </div>
    </aside>
  );
}
