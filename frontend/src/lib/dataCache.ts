/**
 * The last answers of the API, so that a page shows at once what it showed last time while it loads again.
 * Kept in memory and, for a signed-in account, in localStorage. Only that account's answers are ever kept on the device.
 */
interface Entry { data: unknown; at: number }

const PREFIX = 'kozy_data:';
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
/** Who is signed in. It decides which screens open, and saving a home or a booking does not change it. */
export const ME = '/me';

/** undefined: not known yet, or the demo, which keeps nothing on the device. null: signed out. */
let owner: string | null | undefined;
/** Goes up when what was loaded before may be wrong: something was saved, or the account changed. */
let generation = 0;
const memory = new Map<string, Entry>();
const running = new Map<string, Promise<unknown>>();
/** Paths whose last load failed while an older answer is on screen. */
const outdated = new Set<string>();
const listeners = new Set<() => void>();

function setOutdated(path: string, is: boolean) {
  if (outdated.has(path) === is) return;
  if (is) outdated.add(path); else outdated.delete(path);
  listeners.forEach((tell) => tell());
}
export const isOutdated = () => outdated.size > 0;
export function onOutdated(tell: () => void) {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
}

const nameOf = (path: string) => `${PREFIX}${owner}:${path}`;

/** localStorage can be missing, full or forbidden: the app then works without it. */
function onDevice<T>(use: (s: Storage) => T): T | undefined {
  try { return use(localStorage); } catch { return undefined; }
}

function removeFromDevice(drop: (name: string) => boolean) {
  onDevice((s) => { for (const name of Object.keys(s)) if (name.startsWith(PREFIX) && drop(name)) s.removeItem(name); });
}

const expired = (name: string) => {
  const at = onDevice((s) => (JSON.parse(s.getItem(name) || 'null') as Entry | null)?.at);
  return !at || Date.now() - at >= MAX_AGE_MS;
};

/** Call before showing an account's pages, and with null once signed out: the answers of any other account are deleted. */
export function setDataOwner(next: string | null) {
  if (next === owner) return;
  owner = next;
  generation++;
  memory.clear();
  for (const path of [...outdated]) setOutdated(path, false);
  removeFromDevice((name) => next === null || !name.startsWith(`${PREFIX}${next}:`) || expired(name));
}

/** Something was saved: what was loaded before must not be shown again. */
export function forgetData({ me = false } = {}) {
  generation++;
  for (const path of [...memory.keys()]) if (me || path !== ME) memory.delete(path);
  if (owner) removeFromDevice((name) => me || name !== nameOf(ME));
}

export function cachedData<T>(path: string): T | undefined {
  let entry = memory.get(path);
  if (!entry && owner) {
    entry = onDevice((s) => JSON.parse(s.getItem(nameOf(path)) || 'null') as Entry | null) ?? undefined;
    if (entry) memory.set(path, entry);
  }
  return entry && Date.now() - entry.at < MAX_AGE_MS ? entry.data as T : undefined;
}

/** Loads from the API. Components asking for the same path at the same time share one request. */
export function loadData<T>(path: string, request: () => Promise<Response>): Promise<T> {
  const started = generation;
  const key = `${started} ${path}`; // a request from before a save is not reused after it
  const same = running.get(key);
  if (same) return same as Promise<T>;
  const load = (async () => {
    const res = await request();
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    const data = await res.json();
    if (started === generation) {
      const entry: Entry = { data, at: Date.now() };
      memory.set(path, entry);
      if (owner) {
        const name = nameOf(path);
        onDevice((s) => { s.removeItem(name); s.setItem(name, JSON.stringify(entry)); });
      }
    }
    return data;
  })().then(
    (data) => { setOutdated(path, false); return data; },
    (e) => { if (started === generation) setOutdated(path, cachedData(path) !== undefined); throw e; },
  ).finally(() => running.delete(key));
  running.set(key, load);
  return load as Promise<T>;
}
