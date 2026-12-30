import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import FormField from '@/components/FormField';
import { Panel } from '@/components/pricing/controls';
import { readSeasons, seasonForm, type Season, type SeasonForm } from '@/components/pricingView';

// The parts of the year with their own lowest and highest price or minimum stay.

const SELECT = 'min-h-[44px] px-2 rounded-xl border border-line bg-surface text-ink outline-none focus:ring-2 focus:ring-accent';

export default function PricingSeasons({ seasons, onTry }: { seasons: Season[]; onTry: (seasons: Season[]) => void }) {
  const { lang } = useApp();
  const fr = lang === 'fr';
  const tr = (en: string, f: string) => (fr ? f : en);
  const saved = JSON.stringify(seasons);
  const [rows, setRows] = useState<SeasonForm[]>([]);
  useEffect(() => { setRows(JSON.parse(saved).map(seasonForm)); }, [saved]);

  const read = readSeasons(rows);
  const changed = read === null || JSON.stringify(read) !== saved;
  const edit = (i: number, part: Partial<SeasonForm>) => { setRows((r) => r.map((s, j) => (j === i ? { ...s, ...part } : s))); };
  const months = Array.from({ length: 12 }, (_, m) => new Date(2024, m, 15).toLocaleDateString(fr ? 'fr-FR' : 'en-GB', { month: 'short' }));
  const day = (i: number, k: 'from' | 'to', label: string) => {
    const [m, d] = rows[i][k].split('-');
    const last = new Date(2024, Number(m), 0).getDate();
    const set = (month: string, date: string) => edit(i, { [k]: `${month}-${String(Math.min(Number(date), new Date(2024, Number(month), 0).getDate())).padStart(2, '0')}` });
    return (
      <fieldset className="flex-1 min-w-[9rem]">
        <legend className="block text-sm font-medium mb-1">{label}</legend>
        <div className="flex gap-2">
          <select className={SELECT} aria-label={`${label}, ${tr('day', 'jour')}`} value={d} onChange={(e) => set(m, e.target.value)}>
            {Array.from({ length: last }, (_, x) => String(x + 1).padStart(2, '0')).map((x) => <option key={x} value={x}>{Number(x)}</option>)}</select>
          <select className={SELECT} aria-label={`${label}, ${tr('month', 'mois')}`} value={m} onChange={(e) => set(e.target.value, d)}>
            {months.map((name, x) => <option key={name} value={String(x + 1).padStart(2, '0')}>{name}</option>)}</select>
        </div>
      </fieldset>
    );
  };

  return (
    <Panel title={tr('Seasons', 'Saisons')}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (read) onTry(read); }}>
        {!rows.length && <p className="text-[13px] text-muted">{tr('No part of the year with its own limits.', 'Aucune période avec ses propres limites.')}</p>}
        {rows.map((s, i) => (
          <div key={i} className="border-t border-line pt-4 space-y-3">
            <div className="flex gap-3 items-end flex-wrap">
              {day(i, 'from', tr('From', 'Du'))}{day(i, 'to', tr('To (included)', 'Au (inclus)'))}
              <button type="button" className="icon-btn" title={tr('Remove this season', 'Retirer cette saison')} aria-label={tr('Remove this season', 'Retirer cette saison')}
                onClick={() => { setRows((r) => r.filter((_, j) => j !== i)); }}><Trash2 size={18} aria-hidden /></button>
            </div>
            <div className="grid grid-cols-3 gap-3 items-end">
              <FormField label={tr('Lowest (€)', 'Plus bas (€)')} inputMode="numeric" value={s.min_price} onValue={(v) => edit(i, { min_price: v })} />
              <FormField label={tr('Highest (€)', 'Plus haut (€)')} inputMode="numeric" value={s.max_price} onValue={(v) => edit(i, { max_price: v })} />
              <FormField label={tr('Min. nights', 'Nuits min.')} inputMode="numeric" value={s.min_stay} onValue={(v) => edit(i, { min_stay: v })} />
            </div>
          </div>
        ))}
        <div className="flex items-center gap-3 flex-wrap">
          {changed && <button type="submit" className="btn-secondary" disabled={!read}>{tr('Try', 'Essayer')}</button>}
          {rows.length < 12 && <button type="button" className="btn-secondary" onClick={() => {
            setRows((r) => [...r, { from: '07-01', to: '08-31', min_price: '', max_price: '', min_stay: '' }]); }}>
            <Plus size={18} aria-hidden />{tr('Add a season', 'Ajouter une saison')}</button>}
          <p className="text-[13px] text-muted flex-1 min-w-[12rem]" aria-live="polite">
            {!read ? tr('Whole prices from 10 €, lowest ≤ highest, 1 to 60 nights.', 'Prix entiers dès 10 €, plus bas ≤ plus haut, 1 à 60 nuits.')
              : rows.length ? tr('Every year. What is empty follows the home.', 'Chaque année. Ce qui est vide suit le logement.') : ''}
          </p>
        </div>
      </form>
    </Panel>
  );
}
