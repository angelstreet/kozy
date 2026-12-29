import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle, CalendarCheck, CheckCircle2, ChevronDown, Clock, Eye, KeyRound, Loader2, LogOut,
  MessageSquare, Star, Trash2, type LucideIcon,
} from 'lucide-react';
import { apiFetch } from '@/api';
import { errorText, templateLabel, type Template } from './shared';

type Mode = 'off' | 'dry_run' | 'live';
interface Planned { bookingId: number; templateKey: string; channel: string; guestName: string; sendAt: string; due: boolean; body: string; tested?: boolean }
interface LogRow { smoobu_booking_id: number; template_key: string; mode: string; status: string; guest_name: string; created_at: string; error: string | null }

const CHANNELS = ['Airbnb', 'Booking.com', 'Direct booking'];

const RULE_ICONS: Record<string, LucideIcon> = {
  confirmation: CalendarCheck, pre_arrival: MessageSquare, checkin: KeyRound,
  checkout_reminder: Trash2, checkout_day: LogOut, review: Star,
};

function timing(t: Template, fr: boolean): string {
  if (t.anchor === 'booking') return fr ? 'Juste après la réservation' : 'Right after booking';
  const base = t.anchor === 'arrival' ? (fr ? 'l’arrivée' : 'arrival') : (fr ? 'départ' : 'departure');
  const day = t.offsetDays === 0
    ? (t.anchor === 'arrival' ? (fr ? 'Jour d’arrivée' : 'Arrival day') : (fr ? 'Jour du départ' : 'Departure day'))
    : t.offsetDays < 0
      ? (fr ? `${-t.offsetDays} j avant ${base === 'départ' ? 'le départ' : base}` : `${-t.offsetDays === 1 ? 'Day' : `${-t.offsetDays} days`} before ${base}`)
      : (fr ? `${t.offsetDays} j après ${base === 'départ' ? 'le départ' : base}` : `${t.offsetDays === 1 ? 'Day' : `${t.offsetDays} days`} after ${base}`);
  return t.sendTime ? `${day} · ${t.sendTime}` : day;
}

function Switch({ on, label, onChange, busy }: { on: boolean; label: string; onChange: (v: boolean) => void; busy?: boolean }) {
  return (
    <button
      role="switch" aria-checked={on} aria-label={label} disabled={busy} onClick={() => onChange(!on)}
      className={`relative w-11 h-[26px] before:absolute before:-inset-y-[9px] before:inset-x-0 rounded-full flex-none transition-colors ${on ? 'bg-accent' : 'bg-line'} disabled:opacity-60`}
    >
      <span className={`absolute top-[3px] w-5 h-5 rounded-full transition-all ${on ? 'right-[3px] bg-accent-ink' : 'left-[3px] bg-surface'}`} />
    </button>
  );
}

/**
 * Off / Test / Live, live channels, templates, the next 7 days and the log.
 * `planned` ("<booking>:<template>") is the message to show open on arrival.
 */
export default function AutomaticTab({ fr, planned: target = '' }: { fr: boolean; planned?: string }) {
  const locale = fr ? 'fr-FR' : 'en-GB';
  const label = (key: string) => templateLabel(key, fr);

  const [mode, setMode] = useState<Mode | null>(null);
  const [liveChannels, setLiveChannels] = useState<string[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [planned, setPlanned] = useState<Planned[] | null>(null);
  const [log, setLog] = useState<LogRow[]>([]);
  const [plannedError, setPlannedError] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [open, setOpen] = useState<string>(target);
  const targetRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    try {
      const [s, t, l] = await Promise.all([
        apiFetch('/messaging/settings').then(r => r.json()),
        apiFetch('/messaging/templates').then(r => r.json()),
        apiFetch('/messaging/log?limit=10').then(r => r.json()),
      ]);
      setMode(s.mode); setLiveChannels(s.liveChannels || []);
      setTemplates(t.templates || []); setLog(l.log || []);
      apiFetch('/messaging/preview?days=7').then(async r => {
        const p = await r.json();
        if (r.ok) setPlanned(p.messages || []); else throw new Error();
      }).catch(async () => {
        const key = await apiFetch('/settings/smoobu-key-exists').then(r => r.json()).catch(() => ({ exists: true }));
        setPlannedError(key.exists ? 'smoobu_unavailable' : 'smoobu_not_connected');
      });
    } catch {
      setError(fr ? 'Impossible de charger les messages. Réessayez.' : 'Could not load messages. Try again.');
    }
  }, [fr]);

  useEffect(() => { load(); }, [load]);

  // Once the list is there, bring the message asked for into view.
  useEffect(() => {
    targetRef.current?.scrollIntoView({ block: 'center' });
    targetRef.current?.focus({ preventScroll: true });
  }, [planned]);

  const saveSettings = async (nextMode: Mode, channels = liveChannels) => {
    if (nextMode === 'live' && mode !== 'live') {
      const ok = window.confirm(fr
        ? 'Les messages partiront vraiment aux voyageurs, sur les canaux choisis. Continuer ?'
        : 'Messages will really reach guests on the chosen channels. Continue?');
      if (!ok) return;
    }
    setBusyKey('settings');
    const res = await apiFetch('/messaging/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: nextMode, liveChannels: channels }),
    });
    if (res.ok) { const s = await res.json(); setMode(s.mode); setLiveChannels(s.liveChannels || []); }
    setBusyKey('');
  };

  const toggleTemplate = async (key: string, active: boolean) => {
    setBusyKey(key);
    const res = await apiFetch(`/messaging/templates/${key}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active }),
    });
    if (res.ok) setTemplates(ts => ts.map(t => (t.key === key ? { ...t, active } : t)));
    setBusyKey('');
  };

  const rules = templates.filter(t => t.anchor !== 'manual');

  return (
    <div className="space-y-5 max-w-[720px]">
      <div>
        <h2 className="section-title">{fr ? 'Messages automatiques' : 'Automatic messages'}</h2>
        <p className="text-sm text-muted mt-1">{fr ? 'Envoyés via Smoobu, dans la langue du voyageur.' : 'Sent through Smoobu, in the guest’s language.'}</p>
      </div>

      {error && (
        <div className="card p-4 flex items-center gap-3 text-danger"><AlertCircle size={20} aria-hidden />{error}</div>
      )}

      <section className="card p-4 space-y-3" aria-busy={mode === null}>
        <h2 className="section-title">{fr ? 'Envoi' : 'Sending'}</h2>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-soft border border-line" role="group" aria-label={fr ? 'Mode d’envoi' : 'Sending mode'}>
          {(['off', 'dry_run', 'live'] as Mode[]).map(m => (
            <button key={m} aria-pressed={mode === m} disabled={busyKey === 'settings' || mode === null}
              onClick={() => mode !== m && saveSettings(m)}
              className={`min-h-[44px] rounded-[9px] text-[13px] font-semibold ${mode === m ? 'bg-surface text-ink ring-1 ring-line' : 'text-muted'}`}>
              {m === 'off' ? (fr ? 'Arrêt' : 'Off') : m === 'dry_run' ? 'Test' : (fr ? 'Réel' : 'Live')}
            </button>
          ))}
        </div>
        <p className="text-[13px] text-muted">
          {mode === 'live'
            ? (fr ? 'Les messages partent aux voyageurs sur ces canaux :' : 'Messages go to guests on these channels:')
            : mode === 'dry_run'
              ? (fr ? 'Chaque message est écrit dans le journal. Rien n’est envoyé.' : 'Each message is written to the log. Nothing reaches guests.')
              : (fr ? 'Aucun message n’est préparé.' : 'No messages are prepared.')}
        </p>
        {mode === 'live' && (
          <div className="flex flex-wrap gap-2">
            {CHANNELS.map(ch => {
              const on = liveChannels.includes(ch);
              return (
                <button key={ch} aria-pressed={on} className={`chip min-h-[44px] ${on ? 'chip-on' : ''}`}
                  onClick={() => saveSettings('live', on ? liveChannels.filter(c => c !== ch) : [...liveChannels, ch])}>
                  {on && <CheckCircle2 size={16} aria-hidden />}{ch === 'Direct booking' ? 'Direct' : ch}
                </button>
              );
            })}
          </div>
        )}
      </section>

      <section className="card overflow-hidden divide-y divide-line">
        {rules.length === 0 && <div className="p-4 text-sm text-muted">{mode === null ? (fr ? 'Chargement…' : 'Loading…') : (fr ? 'Aucun message configuré.' : 'No messages set up yet.')}</div>}
        {rules.map(t => {
          const Icon = RULE_ICONS[t.key] || MessageSquare;
          return (
            <div key={t.key} className="px-4 py-3.5 flex items-center gap-3">
              <span className={`tile ${t.active ? '' : 'bg-soft text-muted'}`}><Icon size={20} strokeWidth={1.75} aria-hidden /></span>
              <div className="flex-1 min-w-0">
                <div className="text-[15px] font-semibold">{label(t.key)}</div>
                <div className="text-[13px] text-muted mt-0.5">{timing(t, fr)}</div>
              </div>
              <Switch on={t.active} busy={busyKey === t.key} label={label(t.key)} onChange={v => toggleTemplate(t.key, v)} />
            </div>
          );
        })}
      </section>

      <section className="space-y-2">
        <h2 className="section-title">{fr ? 'À venir, 7 jours' : 'Coming up, 7 days'}</h2>
        <div className="card divide-y divide-line overflow-hidden">
          {plannedError && <div role="alert" className="p-4 text-sm text-danger flex items-center gap-2"><AlertCircle size={16} className="flex-none" aria-hidden />{errorText(plannedError, fr)}</div>}
          {planned === null && !plannedError && <div className="p-4 text-sm text-muted flex items-center gap-2"><Loader2 size={16} className="animate-spin" aria-hidden />{fr ? 'Calcul…' : 'Working it out…'}</div>}
          {planned?.length === 0 && <div className="p-4 text-sm text-muted">{fr ? 'Aucun message prévu.' : 'No messages planned.'}</div>}
          {planned?.map(m => {
            const id = `${m.bookingId}:${m.templateKey}`;
            const expanded = open === id;
            return (
              <div key={id}>
                <button ref={id === target ? targetRef : undefined} className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-soft" aria-expanded={expanded} onClick={() => setOpen(expanded ? '' : id)}>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold truncate">{label(m.templateKey)} · {m.guestName}</div>
                    <div className="text-[13px] text-muted mt-0.5 truncate">
                      {new Date(m.sendAt).toLocaleString(locale, { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · {m.channel}
                    </div>
                  </div>
                  {m.tested && <span className="pill bg-info-tint text-info"><Eye size={14} aria-hidden />{fr ? 'Testé, non envoyé' : 'Tested, not sent'}</span>}
                  <ChevronDown size={18} className={`text-muted transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
                </button>
                {expanded && <p className="px-4 pb-4 text-sm leading-relaxed whitespace-pre-line">{m.body}</p>}
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="section-title">{fr ? 'Journal' : 'Log'}</h2>
        <div className="card divide-y divide-line overflow-hidden">
          {log.length === 0 && <div className="p-4 text-sm text-muted">{fr ? 'Rien pour l’instant.' : 'Nothing yet.'}</div>}
          {log.map(r => {
            const sent = r.status === 'sent', failed = r.status === 'failed', unknown = r.status === 'unknown';
            return (
              <div key={`${r.smoobu_booking_id}:${r.template_key}:${r.mode}`} className="px-4 py-3 flex items-center gap-3">
                <span className={`pill ${sent ? 'bg-tint text-accent' : failed ? 'bg-danger-tint text-danger' : unknown ? 'bg-warn-tint text-warn' : 'bg-info-tint text-info'}`}>
                  {sent ? <CheckCircle2 size={14} aria-hidden /> : failed ? <AlertCircle size={14} aria-hidden /> : unknown ? <Clock size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
                  {sent ? (fr ? 'Envoyé' : 'Sent') : failed ? (fr ? 'Échec' : 'Failed') : unknown ? (fr ? 'À vérifier' : 'Not confirmed') : 'Test'}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold truncate">{label(r.template_key)} · {r.guest_name}</div>
                  <div className="text-[13px] text-muted truncate" title={r.error || undefined}>
                    {new Date(`${r.created_at.replace(' ', 'T')}Z`).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    {r.error ? ` · ${r.error}` : ''}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
