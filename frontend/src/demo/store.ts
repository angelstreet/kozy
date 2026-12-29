// Keeps the demo database between two page loads and shares it between tabs, so that what the host does in one tab is
// there for the cleaner in another.

export interface Saved { version: number; day: string; stamp: string; bytes: Uint8Array }

const STAMP = 'kozy_demo_stamp';

function transaction<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open('kozy-demo', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('demo');
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const tx = opening.result.transaction('demo', mode);
      const request = run(tx.objectStore('demo'));
      tx.oncomplete = () => { opening.result.close(); resolve(request.result); };
      tx.onabort = tx.onerror = () => { opening.result.close(); reject(tx.error); };
    };
  });
}

/** Without storage (some private windows) the demo still works, it just starts again at each page load. */
const orNothing = <T>(p: Promise<T>) => p.catch(() => undefined);

const usable = () => typeof indexedDB !== 'undefined';
export const stamp = () => (usable() ? localStorage.getItem(STAMP) : null);
export const load = async (): Promise<Saved | undefined> => (usable() ? orNothing(transaction('readonly', (s) => s.get('db'))) : undefined);

export async function save(data: Saved) {
  if (!usable()) return;
  const done = await orNothing(transaction('readwrite', (s) => s.put(data, 'db')).then(() => true));
  if (done) localStorage.setItem(STAMP, data.stamp);
}

export async function clear() {
  if (!usable()) return;
  await orNothing(transaction('readwrite', (s) => s.delete('db')));
  localStorage.setItem(STAMP, 'cleared');
}

let queue: Promise<unknown> = Promise.resolve();
/** One request at a time, over all tabs. */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) return navigator.locks.request('kozy-demo', work) as Promise<T>;
  const next = queue.then(work, work);
  queue = next.catch(() => {});
  return next;
}
