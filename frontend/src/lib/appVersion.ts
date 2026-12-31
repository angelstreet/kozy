import { useSyncExternalStore } from 'react';

/** A build of the app. `id` changes with the code, `label` is what people read. Both come from app-version.ts. */
export interface AppVersion { id: string; label: string }
export type UpdateStatus = 'idle' | 'checking' | 'current' | 'available' | 'updating' | 'failed';

declare const __APP_VERSION__: AppVersion;
export const APP_VERSION: AppVersion = typeof __APP_VERSION__ === 'undefined' ? { id: 'dev', label: '0.0.0' } : __APP_VERSION__;

const RECHECK_AFTER_MS = 15 * 60_000;
const INSTALL_TIMEOUT_MS = 60_000;

interface UpdateState { status: UpdateStatus; latest: string }
let state: UpdateState = { status: 'idle', latest: '' };
let lastCheck = 0;
const listeners = new Set<() => void>();

function set(status: UpdateStatus, latest = state.latest) {
  state = { status, latest };
  listeners.forEach((notify) => notify());
}

export const getUpdate = () => state;

/** Compares this build with the one online: version.json, which the service worker does not keep. */
export async function checkForUpdate(): Promise<void> {
  if (state.status === 'checking' || state.status === 'updating') return;
  const known = state.status === 'available';
  if (!known) set('checking');
  lastCheck = Date.now();
  try {
    const res = await fetch(`${import.meta.env?.BASE_URL ?? '/'}version.json`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`version.json: ${res.status}`);
    const latest = await res.json() as Partial<AppVersion>;
    if (typeof latest.id !== 'string') throw new Error('version.json: no id');
    // The update may have been started while this check was running.
    if (getUpdate().status !== 'updating') set(latest.id === APP_VERSION.id ? 'current' : 'available', latest.label ?? '');
  } catch {
    // Offline, or the dev server, which has no version.json. An update already found stays offered.
    if (!known) set('failed');
  }
}

function waitUntilActive(worker: ServiceWorker): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('install timeout')), INSTALL_TIMEOUT_MS);
    const look = () => {
      if (worker.state !== 'activated' && worker.state !== 'redundant') return;
      clearTimeout(timer);
      worker.removeEventListener('statechange', look);
      if (worker.state === 'activated') resolve();
      else reject(new Error('install failed'));
    };
    worker.addEventListener('statechange', look);
    look();
  });
}

/** Reloads on the new version. The service worker serves the old files until its new copy is active: wait for it. */
export async function applyUpdate(): Promise<void> {
  if (state.status === 'updating') return;
  set('updating');
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) {
      await registration.update();
      const worker = registration.installing ?? registration.waiting;
      if (worker) await waitUntilActive(worker);
    }
    window.location.reload();
  } catch {
    set('failed');
  }
}

/** Checks at startup, then when the user comes back to the app: an installed app can stay open for days. */
export function startUpdateChecks() {
  void checkForUpdate();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > RECHECK_AFTER_MS) void checkForUpdate();
  });
}

const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
export const useUpdate = () => useSyncExternalStore(subscribe, getUpdate);
export const useUpdateStatus = () => useUpdate().status;
