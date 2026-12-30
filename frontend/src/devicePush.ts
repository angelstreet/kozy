import { apiFetch } from '@/api';
import { isDemo } from '@/demo/mode';

const OWNER = 'kozy_push_user';
const ASKED = 'kozy_push_asked';

export const canAskForAlerts = () => !isDemo() && 'Notification' in window && 'PushManager' in window
  && Notification.permission === 'default' && !localStorage.getItem(ASKED);

/** Was this device turned on with the key Kozy uses now? */
function sameKey(sub: PushSubscription, publicKey: string): boolean {
  const used = sub.options?.applicationServerKey;
  if (!used) return true;
  return btoa(String.fromCharCode(...new Uint8Array(used))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === publicKey;
}

/**
 * Turns this device's notifications on. The browser's own question is the only one, asked once (`ask`, from a click:
 * browsers want one). After a yes, each visit calls this again without asking, which also repairs a lost subscription.
 */
export async function enableAlerts(userId: string | null, lang: string, ask: boolean) {
  if (isDemo() || !('Notification' in window) || !('PushManager' in window)) return;
  if (ask && canAskForAlerts()) {
    localStorage.setItem(ASKED, '1');
    await Notification.requestPermission(); // before any other wait: Safari only allows it right after the click
  }
  if (Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker.ready;
  const res = await apiFetch('/push');
  if (!res.ok) return;
  const { publicKey } = await res.json();
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, publicKey)) { await sub.unsubscribe(); sub = null; }
  const hello = !sub;
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  await apiFetch('/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: sub, lang, hello }) });
  if (userId) localStorage.setItem(OWNER, userId);
}

/** Stops this device's notifications when its owner signed out or someone else signed in. The server forgets it on its next try. */
export async function releaseDevice(signedIn: string | null) {
  const owner = localStorage.getItem(OWNER);
  if (!owner || owner === signedIn) return;
  localStorage.removeItem(OWNER);
  await (await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription())?.unsubscribe();
}
