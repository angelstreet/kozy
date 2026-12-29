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

/** What this page was opened with. The storage may move on (another side, demo left) before the next page load. */
let current: DemoSession | null = null;
export const demoSession = () => current;
export const isDemo = () => current !== null;

function stored(): DemoSession | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return s && (s.role === 'owner' || s.role === 'cleaner') && typeof s.userId === 'string' ? s : null;
  } catch {
    return null;
  }
}

const DEFAULT_USER = { owner: DEMO_OWNER, cleaner: DEMO_CLEANER };
const store = (session: DemoSession) => sessionStorage.setItem(KEY, JSON.stringify(session));

/** Changes who this page of the demo is. */
export function setDemoSession(role: DemoRole, userId = DEFAULT_USER[role]) {
  current = { role, userId };
  store(current);
}

/** Name for something the browser remembers: the demo's homes and choices must not reach the real app, nor the reverse. */
export const demoKey = (name: string) => (isDemo() ? `${DEMO_KEYS}${name}` : name);
const DEMO_KEYS = 'demo:';

export function forgetChoices() {
  if (typeof localStorage === 'undefined') return;
  for (const kept of [localStorage, sessionStorage]) {
    for (const name of Object.keys(kept)) if (name.startsWith(DEMO_KEYS)) kept.removeItem(name);
  }
}

/** Opens the demo, or changes side in it. A full page load, so that no screen keeps what the other side had loaded. */
export function openDemo(role: DemoRole) {
  store({ role, userId: DEFAULT_USER[role] });
  window.location.assign(home());
}

export function leaveDemo() {
  sessionStorage.removeItem(KEY);
  window.location.assign(home());
}

/** Once per page load, before anything else. Reads the address: ?demo=1 (host), ?demo=cleaner, or an invite or planning link,
 *  which opens the demo if it was made there and the real app if not. */
export function enterFromAddress() {
  const url = new URL(window.location.href);
  current = stored();
  const wanted = url.searchParams.get('demo');
  if (wanted !== null) {
    setDemoSession(wanted === 'cleaner' ? 'cleaner' : 'owner');
    url.searchParams.delete('demo');
    window.history.replaceState(null, '', url);
  } else {
    const token = url.pathname.match(/\/(?:invite|s)\/([^/]+)/)?.[1];
    if (token?.startsWith(DEMO_TOKEN_PREFIX)) {
      if (!current) setDemoSession('cleaner');
    } else if (token) {
      current = null;
      sessionStorage.removeItem(KEY);
    }
  }
  // Back and Forward can show a page as it was left, real or demo, after the tab has changed from one to the other.
  window.addEventListener('pageshow', (e) => {
    const now = stored();
    if (e.persisted && (now?.role !== current?.role || now?.userId !== current?.userId)) window.location.reload();
  });
}
