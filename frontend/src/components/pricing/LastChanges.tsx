import { useEffect, useState } from 'react';
import { Undo2 } from 'lucide-react';
import { Panel } from '@/components/pricing/controls';
import { describe, type Past } from '@/components/pricing/describe';
import { changesOf, undoOf, type Patch, type Preview } from '@/components/pricing/draft';
import { useText } from '@/components/pricing/text';
import { call } from '@/components/pricing/usePrices';

// The latest changes of the settings. Undoing the last one goes through the same before and after window as any change.

interface Change { id: number; at: string; source: 'page' | 'chat' | 'undo'; before: Past; after: Past }

export default function LastChanges({ url, data, busy, onUndo }: { url: string; data: Preview; busy: boolean; onUndo: (patch: Patch, id: number) => void }) {
  const text = useText(), { tr, locale } = text;
  const [read, setRead] = useState<{ changes: Change[]; asOf: Preview } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let here = true;
    call(`${url}/changes`).then((a) => { if (here) { setFailed(!a.ok); if (a.ok) setRead({ changes: a.changes, asOf: data }); } });
    return () => { here = false; };
  }, [url, data]);

  const by = { page: tr('Changed by you', 'Modifié par vous'), chat: tr('Asked in the chat', 'Demandé dans le chat'), undo: tr('Undone', 'Annulé') };
  const list = read?.changes;
  const back = list?.[0] && undoOf(list[0].before, list[0].after, data.snapshot_date);
  // Not while the list is read again: another change may have come on top.
  const undoable = Boolean(back && read!.asOf === data && changesOf(data.settings, back));
  return (
    <Panel title={tr('Last changes', 'Derniers changements')}>
      {failed ? <p className="text-[13px] text-muted">{tr('Could not read the changes.', 'Impossible de lire les changements.')}</p>
        : !list ? <div className="h-11 rounded-xl animate-pulse bg-soft" role="status" aria-label={tr('Loading…', 'Chargement…')} />
        : !list.length ? <p className="text-[13px] text-muted">{tr('Nothing changed yet.', 'Aucun changement pour le moment.')}</p>
        : <ul>{list.map((c, i) => {
          const moved = describe(c.before, c.after, text), lines = moved.map((m) => `${m.name}${text.colon}${m.from} → ${m.to}`);
          return (
            <li key={c.id} className="flex items-center gap-3 py-2.5 border-t border-line first:border-t-0 min-h-[64px]">
              <div className="flex-1 min-w-0" title={lines.join('\n')}>
                <p className="font-semibold leading-snug tabular-nums sm:truncate">
                  <span className="block truncate sm:inline">{moved[0]?.name ?? tr('Dates gone by', 'Dates passées')}{lines.length > 1 && <span className="text-muted"> +{lines.length - 1}</span>}</span>
                  {moved[0] && <span className="block truncate font-normal sm:inline sm:ml-2">{moved[0].from} → {moved[0].to}</span>}</p>
                <p className="text-[13px] text-muted truncate">{new Date(c.at).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {by[c.source]}</p>
              </div>
              {i === 0 && undoable && <button type="button" className="btn-secondary flex-none" disabled={busy} aria-label={tr('Undo', 'Annuler')}
                title={busy ? tr('Save or discard your draft first', 'Enregistrez ou annulez d’abord votre essai') : tr('Undo', 'Annuler')}
                onClick={() => onUndo(back!, c.id)}><Undo2 size={16} aria-hidden /><span className="hidden sm:inline">{tr('Undo', 'Annuler')}</span></button>}
            </li>);
        })}</ul>}
    </Panel>
  );
}
