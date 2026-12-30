import { apiFetch } from '@/api';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { isDemo } from '@/demo/mode';
import { pushWorker, rememberDeviceOwner, sameKey } from '@/devicePush';
import { Bell, BellOff } from 'lucide-react';
import { useEffect, useState } from 'react';

type State = 'loading' | 'unsupported' | 'install' | 'blocked' | 'off' | 'on';

const isIos = () => /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => window.matchMedia('(display-mode: standalone)').matches;
const save = (subscription: PushSubscription, lang: string, hello: boolean) => apiFetch('/push', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription, lang, hello }),
});

/** Turns notifications on or off on this device, for a lost WhatsApp link. */
export default function DeviceAlerts() {
  const { lang } = useApp();
  const { userId } = useAuth();
  const fr = lang === 'fr';
  const [state, setState] = useState<State>('loading');
  const [email, setEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (isDemo()) return;
    let gone = false;
    (async () => {
      const info = await apiFetch('/push').then(r => (r.ok ? r.json() : null)).catch(() => null);
      const reg = await pushWorker();
      let next: State = 'off';
      if (!('PushManager' in window) || !('Notification' in window) || !reg) next = isIos() && !installed() ? 'install' : 'unsupported';
      else if (Notification.permission === 'denied') next = 'blocked';
      else {
        const sub = await reg.pushManager.getSubscription();
        // Saved again each time: the server may have dropped it, or another account used this browser.
        if (sub && info && sameKey(sub, info.publicKey) && (await save(sub, lang, false).catch(() => null))?.ok) { next = 'on'; rememberDeviceOwner(userId); }
      }
      if (!gone) { setEmail(Boolean(info?.email)); setState(next); }
    })().catch(() => { if (!gone) setState('unsupported'); });
    return () => { gone = true; };
  }, [lang, userId]);

  const turnOn = async () => {
    setBusy(true); setFailed(false);
    try {
      const answer = await Notification.requestPermission(); // first: Safari only allows it right after the click
      if (answer !== 'granted') { setState(answer === 'denied' ? 'blocked' : 'off'); return; }
      const [reg, info] = [await pushWorker(), await (await apiFetch('/push')).json()];
      await (await reg!.pushManager.getSubscription())?.unsubscribe(); // it may belong to an older key
      const sub = await reg!.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: info.publicKey });
      if (!(await save(sub, lang, true)).ok) { await sub.unsubscribe(); throw new Error('not saved'); }
      rememberDeviceOwner(userId);
      setState('on');
    } catch { setFailed(true); } finally { setBusy(false); }
  };

  const turnOff = async () => {
    setBusy(true); setFailed(false);
    try {
      const sub = await (await pushWorker())?.pushManager.getSubscription();
      if (sub) {
        await apiFetch('/push', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        await sub.unsubscribe();
      }
      setState('off');
    } catch { setFailed(true); } finally { setBusy(false); }
  };

  if (isDemo() || state === 'loading') return null;
  const text = {
    on: fr ? 'Activées sur cet appareil.' : 'On for this device.',
    off: fr ? 'Soyez prévenu si WhatsApp se délie.' : 'Be told if WhatsApp loses its link.',
    blocked: fr ? 'Bloquées dans les réglages du navigateur.' : 'Blocked in your browser settings.',
    install: fr ? 'Ajoutez d’abord Kozy à l’écran d’accueil.' : 'Add Kozy to your Home Screen first.',
    unsupported: fr ? 'Indisponibles dans ce navigateur.' : 'Not available in this browser.',
  }[state];
  const Icon = state === 'on' ? Bell : BellOff;

  return (
    <div className="border-t border-line pt-4 space-y-2">
      <div className="flex items-center gap-3">
        <Icon size={20} aria-hidden className={state === 'on' ? 'text-accent' : 'text-muted'} />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold">Notifications</p>
          <p className="text-xs text-muted">{text}{email && (fr ? ' Et par e-mail.' : ' Email too.')}</p>
        </div>
        {(state === 'off' || state === 'on') && (
          <button className="btn-secondary text-sm" disabled={busy} onClick={state === 'on' ? turnOff : turnOn}>
            {state === 'on' ? (fr ? 'Désactiver' : 'Turn off') : (fr ? 'Activer' : 'Turn on')}
          </button>
        )}
      </div>
      {failed && <p className="text-sm text-danger" role="alert">{fr ? 'Cela n’a pas marché. Réessayez dans une minute.' : 'That did not work. Try again in a minute.'}</p>}
    </div>
  );
}
