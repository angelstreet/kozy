import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Building2, Check, ChevronDown, ChevronRight, ClipboardList, Github, Globe, Key, Loader2, RefreshCw, Tag, Users, Wallet, X, type LucideIcon } from 'lucide-react';
import { apiFetch } from '@/api';
import { useApp } from '@/contexts/AppContext';
import { t } from '@/i18n';
import FormField from '@/components/FormField';
import VersionRow from '@/components/VersionRow';
import WhatsAppLink from '@/components/WhatsAppLink';
import { isDemo } from '@/demo/mode';
import { REPO_URL } from '@/lib/repo';

interface SyncResult { synced?: number; totalEnriched?: number; error?: string }

/** Messages the API sends in English, in French. Anything else is shown as received. */
const ERRORS_FR: Record<string, string> = {
  'key is required': 'La clé est obligatoire.',
  'Invalid Smoobu API key': 'Clé Smoobu non valide.',
  'Failed to validate Smoobu API key': 'Impossible de vérifier la clé auprès de Smoobu.',
  'Failed to save API key': 'La clé n’a pas pu être enregistrée.',
  'Smoobu API key not configured. Please add it in Settings.': 'Aucune clé Smoobu. Ajoutez-la ci-dessus.',
  'Sync failed': 'La synchronisation a échoué.',
};

function RowContent({ icon: Icon, tone = '', title, detail, end }: { icon: LucideIcon; tone?: string; title: string; detail: string; end?: ReactNode }) {
  return (
    <>
      <span className={`tile ${tone}`}><Icon size={20} strokeWidth={1.75} aria-hidden /></span>
      <span className="flex-1 min-w-0">
        <span className="block text-[15px] font-semibold">{title}</span>
        <span className="block text-[13px] text-muted mt-0.5">{detail}</span>
      </span>
      {end}
    </>
  );
}

const ROW = 'w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-soft';

export default function More() {
  const { lang } = useApp();
  const fr = lang === 'fr';
  const [key, setKey] = useState('');
  const [secret, setSecret] = useState('');
  const [keyExists, setKeyExists] = useState(false);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const { hash } = useLocation();

  // The home notice and the alerts open /more#whatsapp.
  useEffect(() => {
    if (!loading && hash === '#whatsapp') document.getElementById('whatsapp')?.scrollIntoView();
  }, [loading, hash]);
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [automatic, setAutomatic] = useState(false);

  // The key itself is never sent back (it is encrypted): we only learn whether one is saved.
  const loadStatus = () => apiFetch('/settings/smoobu-key-exists').then(r => r.json())
    .then(d => { setKeyExists(Boolean(d.exists)); setLastSync(d.lastSync ?? null); setAutomatic(Boolean(d.automatic)); return d; });

  useEffect(() => {
    loadStatus().then(d => setOpen(!d.exists))
      .catch(e => console.error('Failed to load settings:', e))
      .finally(() => setLoading(false));
  }, []);

  const errorText = (message: string) => (fr && ERRORS_FR[message]) || message;

  const saveKey = async () => {
    setSaving(true);
    setSaveStatus('idle');
    setErrorMessage('');
    try {
      const res = await apiFetch('/settings/smoobu-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, secret: secret || undefined }),
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Failed to save API key');
      setSaveStatus('success');
      setKeyExists(true);
      setKey('');
      setSecret('');
    } catch (e: any) {
      setSaveStatus('error');
      setErrorMessage(e.message);
    }
    setSaving(false);
  };

  const syncBookings = async () => {
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await apiFetch('/smoobu-sync', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sync failed');
      setSyncResult(data);
      await loadStatus();
    } catch (e: any) {
      setSyncResult({ error: e.message });
    }
    setSyncing(false);
  };

  if (loading) {
    return (
      <div className="p-4 flex items-center justify-center h-64" role="status" aria-label={fr ? 'Chargement' : 'Loading'}>
        <Loader2 className="animate-spin text-muted" size={32} aria-hidden />
      </div>
    );
  }

  const links = [
    { to: '/properties', icon: Building2, tone: '', title: t('properties', lang), detail: fr ? 'Vos logements et leurs réglages' : 'Your homes and their settings' },
    { to: '/pricing', icon: Tag, tone: '', title: fr ? 'Prix' : 'Prices', detail: fr ? 'Les prix Kozy, à côté des prix du jour' : 'Kozy’s prices, next to today’s' },
    ...(isDemo() ? [] : [{ to: '/website', icon: Globe, tone: '', title: fr ? 'Sites de réservation' : 'Booking websites', detail: fr ? 'Un site par logement, pour réserver en direct' : 'One website per home, to book direct' }]),
    { to: '/cleaners', icon: Users, tone: 'bg-info-tint text-info', title: fr ? 'Équipe de ménage' : 'Cleaners', detail: fr ? 'Votre équipe et ses messages' : 'Your team and their messages' },
    { to: '/checklist', icon: ClipboardList, tone: 'bg-info-tint text-info', title: fr ? 'Liste de ménage' : 'Checklist', detail: fr ? 'Étapes, photos et stock' : 'Steps, photos and stock' },
    { to: '/payments', icon: Wallet, tone: 'bg-warn-tint text-warn', title: t('payments', lang), detail: fr ? 'Ce que vous devez pour les ménages' : 'What you owe for cleanings' },
  ];
  const chevron = <ChevronRight className="text-muted flex-none" size={20} aria-hidden />;

  return (
    <div className="px-4 lg:px-8 pt-2 lg:pt-4 pb-6 space-y-5 max-w-2xl">
      <h1 className="page-title">{t('more', lang)}</h1>

      <nav aria-label={t('more', lang)} className="card divide-y divide-line overflow-hidden">
        {links.map(({ to, ...row }) => <Link key={to} to={to} className={ROW}><RowContent {...row} end={chevron} /></Link>)}
      </nav>

      <section className="space-y-2">
        <h2 className="section-title">{fr ? 'Connexions' : 'Connections'}</h2>
        <div id="whatsapp" className="scroll-mt-28"><WhatsAppLink /></div>
        <div className="card divide-y divide-line overflow-hidden">
          <div>
            <button type="button" className={ROW} aria-expanded={open} aria-controls="smoobu-form" onClick={() => setOpen(o => !o)}>
              <RowContent icon={Key} title="Smoobu" detail={fr ? 'Clé et secret' : 'Key and secret'} end={
                <>
                  {keyExists && <span className="pill bg-tint text-accent"><Check size={14} aria-hidden />{fr ? 'Clé enregistrée' : 'Key saved'}</span>}
                  <ChevronDown className={`text-muted flex-none ${open ? 'rotate-180' : ''}`} size={20} aria-hidden />
                </>
              } />
            </button>

            {open && (
              <form id="smoobu-form" className="px-4 pt-2 pb-4 space-y-4" onSubmit={e => { e.preventDefault(); saveKey(); }}>
                <p className="text-sm text-muted">
                  {fr ? 'Synchronise vos réservations avec toutes les informations des voyageurs.' : 'Syncs your bookings with full guest details.'}
                </p>
                <FormField label={fr ? 'Clé API Smoobu' : 'Smoobu API key'} type="password" autoComplete="off" value={key} onValue={setKey} disabled={isDemo()}
                  placeholder={isDemo() ? (fr ? 'Inutile dans la démo' : 'Not needed in the demo') : keyExists ? (fr ? 'Enregistrée. Saisir pour remplacer' : 'Saved. Type to replace') : 'usr_live_...'} />
                <FormField label={fr ? 'Secret API Smoobu' : 'Smoobu API secret'} type="password" autoComplete="off" value={secret} onValue={setSecret} disabled={isDemo()}
                  placeholder={fr ? 'Affiché une seule fois' : 'Shown only once'}
                  hint={fr
                    ? 'Smoobu : Settings → Developers → API keys. Le secret s’affiche à la création de la clé et sert à signer les requêtes (HMAC).'
                    : 'Smoobu Settings → Developers → API keys. The secret is shown when the key is created; requests are signed with it (HMAC).'} />

                <button type="submit" disabled={saving || !key.trim()} className="btn-primary w-full">
                  {saving && <Loader2 size={18} className="animate-spin" aria-hidden />}
                  {saving ? (fr ? 'Vérification…' : 'Validating…') : (fr ? 'Enregistrer la clé' : 'Save API key')}
                </button>

                <div aria-live="polite">
                  {saveStatus === 'error' && (
                    <p className="bg-danger-tint text-danger rounded-xl p-3 flex items-center gap-2 text-sm"><X size={18} className="flex-none" aria-hidden />{errorText(errorMessage)}</p>
                  )}
                  {saveStatus === 'success' && (
                    <p className="bg-tint text-accent rounded-xl p-3 flex items-center gap-2 text-sm"><Check size={18} className="flex-none" aria-hidden />{fr ? 'Clé enregistrée' : 'API key saved'}</p>
                  )}
                </div>

                <div className="bg-soft rounded-xl p-3 text-[13px]">
                  <p className="font-semibold mb-1">{fr ? 'Comment ça marche' : 'How it works'}</p>
                  <ul className="text-muted space-y-1 list-disc pl-4">
                    <li>{fr ? 'Avec une clé Smoobu, les champs iCal des logements sont masqués.' : 'With a Smoobu key, the iCal fields of your properties are hidden.'}</li>
                    <li>{automatic
                      ? (fr ? 'Les réservations des logements liés à Smoobu se synchronisent toutes seules, environ toutes les heures, avec les informations des voyageurs.' : 'Bookings of homes linked to Smoobu sync by themselves about every hour, with full guest details.')
                      : (fr ? 'La synchronisation automatique n’est pas configurée sur ce serveur.' : 'Automatic sync is not set up on this server.')}</li>
                    <li>{fr ? 'Touchez « Synchroniser » pour lancer une synchronisation tout de suite.' : 'Tap “Sync” to start a sync right away.'}</li>
                  </ul>
                </div>
              </form>
            )}
          </div>

          {keyExists && (
            <div>
              <button type="button" className={ROW} disabled={syncing} onClick={syncBookings}>
                <RowContent icon={RefreshCw} title={syncing ? (fr ? 'Synchronisation…' : 'Syncing…') : (fr ? 'Synchroniser' : 'Sync')}
                  detail={lastSync
                    ? `${fr ? 'Dernière synchronisation : ' : 'Last sync: '}${new Date(lastSync).toLocaleString(fr ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`
                    : (fr ? 'Pas encore synchronisé' : 'Not synced yet')}
                  end={syncing ? <Loader2 size={20} className="animate-spin text-muted flex-none" aria-hidden /> : chevron} />
              </button>
              <div aria-live="polite">
                {syncResult && (
                  <div className={`mx-4 mb-4 rounded-xl p-3 flex items-start gap-2 text-sm ${syncResult.error ? 'bg-danger-tint text-danger' : 'bg-tint text-accent'}`}>
                    {syncResult.error ? <X size={18} className="flex-none" aria-hidden /> : <Check size={18} className="flex-none" aria-hidden />}
                    {syncResult.error ? <p>{errorText(syncResult.error)}</p> : (
                      <div className="space-y-1">
                        <p className="font-semibold">{fr ? 'Synchronisation terminée' : 'Sync completed'}</p>
                        <p>{fr ? 'Logements synchronisés' : 'Properties synced'}{fr ? ' : ' : ': '}{syncResult.synced}</p>
                        <p>{fr ? 'Réservations complétées' : 'Bookings enriched'}{fr ? ' : ' : ': '}{syncResult.totalEnriched}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="section-title">{fr ? 'Application' : 'App'}</h2>
        <VersionRow />
      </section>

      {/* The sidebar carries this link on large screens. */}
      <a href={REPO_URL} target="_blank" rel="noreferrer" className="lg:hidden flex items-center justify-center gap-2 h-11 text-sm text-muted hover:text-ink">
        <Github size={20} strokeWidth={1.75} aria-hidden />
        GitHub
      </a>
    </div>
  );
}
