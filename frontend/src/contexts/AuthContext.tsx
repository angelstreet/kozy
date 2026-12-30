import { createContext, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { API_BASE } from '@/apiBase';
import { releaseDevice } from '@/devicePush';
import { clerkEnabled } from '@/clerk';
import { demoSession, isDemo, leaveDemo, openDemo } from '@/demo/mode';

type Role = 'owner' | 'cleaner' | null;
interface AuthCtx {
  role: Role;
  userId: string | null;
  cleanerId: number | null;
  login: (u: string, p: string) => Promise<boolean>;
  logout: () => void;
  setRole: (r: Role) => void;
  isLoaded: boolean;
}

const AuthContext = createContext<AuthCtx>({
  role: null, userId: null, cleanerId: null, login: async () => false, logout: () => {}, setRole: () => {}, isLoaded: false,
});

let clerkAuth: any = null;
try {
  // Only use Clerk if available and configured
  const clerkMod = await import('@clerk/clerk-react');
  if (clerkEnabled) {
    clerkAuth = clerkMod;
  }
} catch {}

/**
 * With Clerk (production) the server decides the role: GET /api/me answers 'cleaner' for an account linked from a
 * cleaner invite, 'owner' otherwise. No role picker, no switch. Without Clerk (local dev) the legacy logins below.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  if (isDemo()) return <DemoAuthProvider>{children}</DemoAuthProvider>;
  return clerkAuth ? <ClerkAuthProvider>{children}</ClerkAuthProvider> : <LocalAuthProvider>{children}</LocalAuthProvider>;
}

/** The demo: host or cleaner as chosen, both on the made-up data. */
function DemoAuthProvider({ children }: { children: ReactNode }) {
  const { role, userId } = demoSession()!;
  const [cleanerId, setCleanerId] = useState<number | null>(null);
  useEffect(() => {
    if (role === 'cleaner') fetch(`${API_BASE}/me`).then((r) => r.json()).then((d) => setCleanerId(d.cleanerId ?? null)).catch(() => {});
  }, [role]);
  const value: AuthCtx = {
    role, userId, cleanerId, login: async () => false, logout: leaveDemo, setRole: (r) => { if (r) openDemo(r); }, isLoaded: true,
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function ClerkAuthProvider({ children }: { children: ReactNode }) {
  const clerk = clerkAuth.useAuth();
  const [me, setMe] = useState<{ role: Role; cleanerId: number | null } | null>(null);
  const wasSignedIn = useRef(false);

  useEffect(() => {
    if (!clerk.isLoaded) return;
    // Not when the page opens signed out: an expired session must not silence the owner's alerts.
    if (clerk.isSignedIn || wasSignedIn.current) releaseDevice(clerk.userId ?? null).catch(() => {});
    wasSignedIn.current = Boolean(clerk.isSignedIn);
  }, [clerk.isLoaded, clerk.isSignedIn, clerk.userId]);

  useEffect(() => {
    if (!clerk.isLoaded) return;
    if (!clerk.isSignedIn) { setMe(null); return; }
    let cancelled = false;
    (async () => {
      const token = await clerk.getToken();
      const res = await fetch(`${API_BASE}/me`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
      const d = res?.ok ? await res.json() : { role: 'owner' };
      if (!cancelled) setMe({ role: d.role === 'cleaner' ? 'cleaner' : 'owner', cleanerId: d.cleanerId ?? null });
    })();
    return () => { cancelled = true; };
  }, [clerk.isLoaded, clerk.isSignedIn, clerk.userId]);

  const value: AuthCtx = {
    role: me?.role ?? null,
    userId: clerk.userId ?? null,
    cleanerId: me?.cleanerId ?? null,
    login: async () => false,
    logout: () => { clerk.signOut(); },
    setRole: () => {},
    isLoaded: clerk.isLoaded && (!clerk.isSignedIn || me !== null),
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function LocalAuthProvider({ children }: { children: ReactNode }) {
  // The API reads kozy_user_id from the X-Local-User-Id header (see api.ts). 'dev-cleaner' is the demo cleaner of `npm run seed`.
  const saveRole = (r: Role) => {
    if (r) {
      localStorage.setItem('kozy_role', r);
      localStorage.setItem('kozy_user_id', r === 'cleaner' ? 'dev-cleaner' : 'dev-user');
    } else {
      localStorage.removeItem('kozy_role');
      localStorage.removeItem('kozy_user_id');
    }
  };
  const [role, setRoleState] = useState<Role>(() => {
    // Local dev: check localStorage first, default to 'owner'
    const saved = localStorage.getItem('kozy_role');
    if (saved === 'owner' || saved === 'cleaner') {
      saveRole(saved); // also sets the account, which older versions did not save
      return saved;
    }
    if (!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY) return 'owner';
    return null;
  });

  const setRole = (r: Role) => {
    saveRole(r);
    setRoleState(r);
  };

  const login = async (u: string, p: string) => {
    const r = ({ 'owner@example.com': 'owner', 'cleaner@example.com': 'cleaner' } as const)[u.toLowerCase().trim()];
    if (!r || p.trim() !== 'user') return false;
    setRole(r);
    return true;
  };

  const logout = () => setRole(null);

  return (
    <AuthContext.Provider value={{ role, userId: role === 'cleaner' ? 'dev-cleaner' : 'dev-user', cleanerId: null, login, logout, setRole, isLoaded: true }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
