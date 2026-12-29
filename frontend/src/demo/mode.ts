// Whether this tab shows the demo, and as whom. Kept per tab: a signed-in owner can open the demo in another tab
// without leaving the real app. Light on purpose: everything heavy is in server.ts, loaded only in the demo.

export type DemoRole = 'owner' | 'cleaner';
interface DemoSession { role: DemoRole; userId: string }

const KEY = 'kozy_demo';
export const DEMO_OWNER = 'demo-owner';
export const DEMO_CLEANER = 'demo-cleaner';
/** Invite and planning links made in the demo carry this, see node/crypto.ts. */
export const DEMO_TOKEN_PREFIX = 'de30de30de30';

const home = () => import.meta.env.BASE_URL;

export function demoSession(): DemoSession | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return s && (s.role === 'owner' || s.role === 'cleaner') && typeof s.userId === 'string' ? s : null;
  } catch {
    return null;
  }
}

export const isDemo = () => demoSession() !== null;

export function setDemoSession(role: DemoRole, userId = role === 'owner' ? DEMO_OWNER : DEMO_CLEANER) {
  sessionStorage.setItem(KEY, JSON.stringify({ role, userId }));
}

/** Opens the demo, or changes side in it. A full page load, so that no screen keeps what the other side had loaded. */
export function openDemo(role: DemoRole) {
  setDemoSession(role);
  window.location.assign(home());
}

export function leaveDemo() {
  sessionStorage.removeItem(KEY);
  window.location.assign(home());
}

/** Reads the address: ?demo=1 (host), ?demo=cleaner, or a link made inside the demo. */
export function enterFromAddress() {
  const url = new URL(window.location.href);
  const wanted = url.searchParams.get('demo');
  if (wanted !== null) {
    setDemoSession(wanted === 'cleaner' ? 'cleaner' : 'owner');
    url.searchParams.delete('demo');
    window.history.replaceState(null, '', url);
  } else if (!isDemo() && new RegExp(`/(invite|s)/${DEMO_TOKEN_PREFIX}`).test(url.pathname)) {
    setDemoSession('cleaner');
  }
}
