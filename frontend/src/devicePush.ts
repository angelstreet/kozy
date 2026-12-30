/** The service worker once it runs, or undefined. `ready` alone never ends in a browser without one. */
export const pushWorker = () => Promise.race([
  navigator.serviceWorker?.ready,
  new Promise<undefined>((done) => { setTimeout(done, 5000); }),
]);

/** Was this device turned on with the key Kozy uses now? */
export function sameKey(sub: PushSubscription, publicKey: string): boolean {
  const used = sub.options?.applicationServerKey;
  if (!used) return true;
  return btoa(String.fromCharCode(...new Uint8Array(used))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === publicKey;
}

const OWNER = 'kozy_push_user';
export const rememberDeviceOwner = (userId: string | null) => { if (userId) localStorage.setItem(OWNER, userId); };

/** Stops this device's notifications when its owner signed out or someone else signed in. The server forgets it on its next try. */
export async function releaseDevice(signedIn: string | null) {
  const owner = localStorage.getItem(OWNER);
  if (!owner || owner === signedIn) return;
  localStorage.removeItem(OWNER);
  await (await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription())?.unsubscribe();
}
