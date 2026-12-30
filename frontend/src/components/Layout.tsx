import type { CSSProperties } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { UserButton } from '@clerk/clerk-react';
import { ArrowLeftRight, LogOut, Moon, Sun } from 'lucide-react';
import Sidebar from './Sidebar';
import BottomNav from './BottomNav';
import Logo from './Logo';
import WhatsAppBanner from './WhatsAppBanner';
import OutdatedNotice from './OutdatedNotice';
import AssistantChat from './assistant/AssistantChat';
import { clerkEnabled } from '@/clerk';
import { isDemo } from '@/demo/mode';
import { useAuth } from '@/contexts/AuthContext';
import { useApp } from '@/contexts/AppContext';
import Calendar from '@/pages/owner/Calendar';
import Analytics from '@/pages/owner/Analytics';

export default function Layout() {
  const { role, logout, setRole } = useAuth();
  const { lang, setLang, dark, toggleDark } = useApp();
  const path = useLocation().pathname;
  const isCalendar = path.endsWith('/calendar');
  const isAnalytics = path.endsWith('/analytics');
  const fr = lang === 'fr';
  const otherRole = role === 'owner' ? 'cleaner' : 'owner';
  const switchLabel = fr
    ? (otherRole === 'cleaner' ? 'Passer en vue ménage' : 'Passer en vue propriétaire')
    : (otherRole === 'cleaner' ? 'Switch to cleaner view' : 'Switch to owner view');

  // On desktop the top buttons sit on the page's first line: this is the width that line leaves free for them.
  const buttons = 2 + (!clerkEnabled && !isDemo() ? 1 : 0) + (!isDemo() ? 1 : 0);
  const tools = `${buttons * 2.75 + 2 + (isDemo() ? 4 : 0)}rem`;

  return (
    <div className="min-h-screen bg-page text-ink">
      <Sidebar />
      <div className="relative lg:ml-16 xl:ml-60 overflow-x-clip" style={{ '--tools': tools } as CSSProperties}>
        {/* Desktop: the bar takes no room (negative margin) and only its buttons catch clicks. */}
        <header className="sticky top-0 z-30 h-14 flex items-center justify-between px-2 bg-page/90 backdrop-blur border-b border-line lg:h-[4.75rem] lg:-mb-[4.75rem] lg:justify-end lg:px-6 lg:bg-transparent lg:backdrop-blur-none lg:border-0 lg:pointer-events-none">
          <span className="flex items-center gap-2">
            <span className="lg:hidden pl-2"><Logo /></span>
            {isDemo() && <span className="rounded-full bg-accent text-accent-ink px-2 py-0.5 text-xs font-semibold">{fr ? 'Démo' : 'Demo'}</span>}
          </span>
          <div className="flex items-center lg:pointer-events-auto lg:rounded-xl lg:bg-page/90 lg:backdrop-blur">
            <button className="icon-btn" onClick={() => setLang(fr ? 'en' : 'fr')} title={fr ? 'English' : 'Français'} aria-label={fr ? 'Switch to English' : 'Passer en français'}>
              <span className="text-xs leading-none font-semibold">{lang.toUpperCase()}</span>
            </button>
            <button className="icon-btn" onClick={toggleDark} title={dark ? (fr ? 'Thème clair' : 'Light theme') : (fr ? 'Thème sombre' : 'Dark theme')} aria-label={dark ? 'Light theme' : 'Dark theme'}>
              {dark ? <Sun size={20} strokeWidth={1.75} /> : <Moon size={20} strokeWidth={1.75} />}
            </button>
            {!clerkEnabled && !isDemo() && (
              <button className="icon-btn" onClick={() => setRole(otherRole)} title={switchLabel} aria-label={switchLabel}>
                <ArrowLeftRight size={20} strokeWidth={1.75} />
              </button>
            )}
            {!isDemo() && <span className="w-11 h-11 flex items-center justify-center">
              {clerkEnabled
                ? <UserButton afterSignOutUrl="/" />
                : <button className="icon-btn" onClick={logout} title={fr ? 'Se déconnecter' : 'Sign out'} aria-label="Sign out"><LogOut size={20} strokeWidth={1.75} /></button>}
            </span>}
          </div>
        </header>
        <OutdatedNotice />
        {role === 'owner' && <WhatsAppBanner />}
        {/* The owner's pages end above the assistant button. */}
        <main className={role === 'owner' ? 'pb-36 lg:pb-24' : 'pb-24 lg:pb-8'}>
          {role === 'owner' && (
            <>
              <div style={{ display: isCalendar ? 'block' : 'none' }}><Calendar /></div>
              <div style={{ display: isAnalytics ? 'block' : 'none' }}><Analytics /></div>
            </>
          )}
          {!(isCalendar || isAnalytics) && <div className="max-w-[1120px] mx-auto"><Outlet /></div>}
        </main>
        <BottomNav />
        {role === 'owner' && <AssistantChat />}
      </div>
    </div>
  );
}
