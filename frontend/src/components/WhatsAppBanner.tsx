import { apiFetch } from '@/api';
import { whatsAppBroken, whatsAppToLink, type WhatsAppState } from '@/components/WhatsAppLink';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { canAskForAlerts, enableAlerts } from '@/devicePush';
import { AlertTriangle, MessageCircle, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';

/** On top of the owner's pages while WhatsApp is not linked or stopped working. Closing it lasts until that changes. */
export default function WhatsAppBanner() {
  const { lang } = useApp();
  const { userId } = useAuth();
  const fr = lang === 'fr';
  const path = useLocation().pathname;
  const store = `kozy_whatsapp_banner_${userId ?? ''}`;
  const [link, setLink] = useState<WhatsAppState | null>(null);
  const [closed, setClosed] = useState(() => localStorage.getItem(store));

  useEffect(() => {
    let gone = false;
    apiFetch('/whatsapp/link').then(r => (r.ok ? r.json() : null)).then((w: WhatsAppState | null) => {
      if (gone || !w) return;
      setLink(w);
      // It works again: the next problem must show, even if the last one was closed.
      if (w.state === 'connected' && w.senderOnline) { localStorage.removeItem(store); setClosed(null); }
    }).catch(() => {});
    return () => { gone = true; };
  }, [path, store]);

  // Notifications are on by default: on a device that has not been asked, the first tap brings the browser's question.
  const linkedOnce = Boolean(link && link.state !== 'off');
  useEffect(() => {
    enableAlerts(userId, lang, false).catch(() => {});
    if (!linkedOnce || !canAskForAlerts()) return;
    const ask = () => { enableAlerts(userId, lang, true).catch(() => {}); };
    document.addEventListener('click', ask, { once: true });
    return () => document.removeEventListener('click', ask);
  }, [userId, lang, linkedOnce]);

  const problem = whatsAppToLink(link) ? 'link' : !whatsAppBroken(link) ? null : link!.state === 'logged_out' ? 'lost' : 'down';
  if (!problem || problem === closed || path.endsWith('/more')) return null;

  const [title, action] = {
    link: fr ? ['Liez votre WhatsApp pour écrire à votre équipe.', 'Lier'] : ['Link your WhatsApp to message your cleaners.', 'Link'],
    lost: fr ? ['WhatsApp n’est plus lié. Les messages attendent.', 'Lier'] : ['WhatsApp lost its link. Messages are waiting.', 'Link'],
    down: fr ? ['WhatsApp est coupé. Les messages attendent.', 'Voir'] : ['WhatsApp is cut off. Messages are waiting.', 'View'],
  }[problem];
  const Icon = problem === 'link' ? MessageCircle : AlertTriangle;
  const close = () => { localStorage.setItem(store, problem); setClosed(problem); };

  return (
    <div role="status" className={`flex items-center gap-2 pl-4 pr-2 lg:px-6 beside-actions-full min-h-[48px] lg:min-h-[64px] py-0.5 text-sm ${problem === 'link' ? 'bg-tint text-accent' : 'bg-warn-tint text-warn'}`}>
      <Icon size={20} strokeWidth={1.75} className="flex-none" aria-hidden />
      <p className="flex-1 min-w-0">{title}</p>
      <Link to="/more#whatsapp" className="min-h-[44px] px-2 flex items-center font-semibold underline underline-offset-4">{action}</Link>
      <button className="w-11 h-11 flex-none rounded-xl flex items-center justify-center" onClick={close} title={fr ? 'Fermer' : 'Close'} aria-label={fr ? 'Fermer' : 'Close'}>
        <X size={20} strokeWidth={1.75} />
      </button>
    </div>
  );
}
