import { createContext, useContext, useState, useEffect, ReactNode, useCallback } from 'react';

interface AppCtx {
  lang: string; setLang: (l: string) => void;
  dark: boolean; toggleDark: () => void;
  /** Goes up when the assistant saved a change: the page behind it loads its data again. */
  saves: number; dataSaved: () => void;
}

const AppContext = createContext<AppCtx>({} as AppCtx);

export function AppProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState(() => localStorage.getItem('kozy_lang') || 'en');
  // Stored choice wins; otherwise follow the system theme.
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem('kozy_dark');
    if (saved === 'true' || saved === 'false') return saved === 'true';
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });
  const [saves, setSaves] = useState(0);
  const dataSaved = useCallback(() => setSaves((n) => n + 1), []);

  // Init dark mode on mount
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, []);

  // Android's status bar follows the theme chosen in the app, not only the phone's.
  useEffect(() => {
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute('content', dark ? '#181A1F' : '#FFFFFF'));
  }, [dark]);

  const setLang = (l: string) => { setLangState(l); localStorage.setItem('kozy_lang', l); };

  const toggleDark = () => setDark(d => {
    const next = !d;
    document.documentElement.classList.toggle('dark', next);
    localStorage.setItem('kozy_dark', String(next));
    return next;
  });

  return (
    <AppContext.Provider value={{ lang, setLang, dark, toggleDark, saves, dataSaved }}>
      {children}
    </AppContext.Provider>
  );
}

export const useApp = () => useContext(AppContext);
