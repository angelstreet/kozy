import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { API_BASE } from '@/apiBase';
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
  const [role, setRoleState] = useState<Role>(() => {
    // Local dev: check localStorage first, default to 'owner'
    const saved = localStorage.getItem('kozy_role');
    if (saved === 'owner' || saved === 'cleaner') return saved;
    if (!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY) return 'owner';
    return null;
  });

  const [userId, setUserId] = useState<string | null>(() => localStorage.getItem('kozy_user_id'));

  // cleanerId: maps the logged-in local cleaner user to a DB cleaner record
  // In local dev: cleaner@example.com maps to cleaner id=2 (after seed)
  const [cleanerId, setCleanerId] = useState<number | null>(() => {
    const saved = localStorage.getItem('kozy_cleaner_id');
    return saved ? Number(saved) : null;
  });

  const setRole = (r: Role) => {
    setRoleState(r);
    if (r) localStorage.setItem('kozy_role', r);
    else localStorage.removeItem('kozy_role');
    // Auto-set cleanerId when switching to cleaner role in local dev
    if (r === 'cleaner') {
      // Try dynamic lookup, fall back to cached value
      fetch(`${API_BASE}/cleaners/by-email?email=cleaner%40example.com`)
        .then(res => res.ok ? res.json() : null)
        .then(data => { if (data?.id) { setCleanerId(data.id); localStorage.setItem('kozy_cleaner_id', String(data.id)); } })
        .catch(() => {});
    } else {
      setCleanerId(null);
      localStorage.removeItem('kozy_cleaner_id');
    }
  };

  const lookupCleanerId = async (email: string) => {
    try {
      const res = await fetch(`${API_BASE}/cleaners/by-email?email=${encodeURIComponent(email)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.id) { setCleanerId(data.id); localStorage.setItem('kozy_cleaner_id', String(data.id)); }
      }
    } catch {}
  };

  const login = async (u: string, p: string) => {
    const ul = u.toLowerCase().trim();
    const pl = p.toLowerCase().trim();
    
    // Hardcoded test accounts
    if (ul === 'owner@example.com' && pl === 'user') { 
      localStorage.setItem('kozy_user_id', 'dev-user');
      setRole('owner'); 
      setCleanerId(null); 
      localStorage.removeItem('kozy_cleaner_id'); 
      return true; 
    }
    if (ul === 'cleaner@example.com' && pl === 'user') { 
      setRole('cleaner'); 
      lookupCleanerId('cleaner@example.com'); 
      return true; 
    }
    
    // Check API for user credentials
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ul, password: pl })
      });
      if (res.ok) {
        const data = await res.json();
        localStorage.setItem('kozy_user_id', data.userId);
        setRole('owner');
        return true;
      }
    } catch {}
    
    return false;
  };

  const logout = () => setRole(null);

  return (
    <AuthContext.Provider value={{ role, userId, cleanerId, login, logout, setRole, isLoaded: true }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
