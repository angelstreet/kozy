import { useEffect, useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import FormField from '@/components/FormField';
import { readSeasons, seasonForm, type Season, type SeasonForm } from '@/components/pricingView';

// The minimum stay, and the parts of the year with their own lowest and highest price or minimum stay.

type Save = (body: { min_stay: number | null; seasons: Season[] }) => Promise<boolean>;
const SELECT = 'min-h-[44px] px-2 rounded-xl border border-line bg-surface text-ink outline-none focus:ring-2 focus:ring-accent';

export default function PricingSeasons({ minStay, seasons, save }: { minStay: number | null; seasons: Season[]; save: Save }) {
  const { lang } = useApp();
  const fr = lang === 'fr';
  const tr = (en: string, f: string) => (fr ? f : en);
  const saved = JSON.stringify({ min_stay: minStay, seasons });
  const [stay, setStay] = useState('');
  const [rows, setRows] = useState<SeasonForm[]>([]);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  useEffect(() => {
    const s = JSON.parse(saved);
    setStay(s.min_stay === null ? '' : String(s.min_stay));
    setRows(s.seasons.map(seasonForm));
  }, [saved]);

  const read = readSeasons(stay, rows);
  const changed = read === null || JSON.stringify(read) !== saved;
  const edit = (i: number, part: Partial<SeasonForm>) => { setRows((r) => r.map((s, j) => (j === i ? { ...s, ...part } : s))); setState('idle'); };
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
    <section className="space-y-2">
      <h2 className="section-title">{tr('Minimum stay and seasons', 'Séjour minimum et saisons')}</h2>
      <form className="card p-4 lg:p-5 space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!read) return;
        setState('saving');
        setState(await save(read) ? 'saved' : 'failed');
      }}>
        <FormField label={tr('Minimum stay (nights)', 'Séjour minimum (nuits)')} inputMode="numeric" value={stay} onValue={(v) => { setStay(v); setState('idle'); }}
          hint={tr('Empty: Kozy leaves the minimum stay in Smoobu as it is.', 'Vide : Kozy laisse le séjour minimum de Smoobu tel quel.')} />
        {rows.map((s, i) => (
          <div key={i} className="border-t border-line pt-4 space-y-3">
            <div className="flex gap-3 items-end flex-wrap">
              {day(i, 'from', tr('From', 'Du'))}{day(i, 'to', tr('To (included)', 'Au (inclus)'))}
              <button type="button" className="icon-btn" title={tr('Remove this season', 'Retirer cette saison')} aria-label={tr('Remove this season', 'Retirer cette saison')}
                onClick={() => { setRows((r) => r.filter((_, j) => j !== i)); setState('idle'); }}><Trash2 size={18} aria-hidden /></button>
            </div>
            <div className="grid grid-cols-3 gap-3 items-end">
              <FormField label={tr('Lowest (€)', 'Plus bas (€)')} inputMode="numeric" value={s.min_price} onValue={(v) => edit(i, { min_price: v })} />
              <FormField label={tr('Highest (€)', 'Plus haut (€)')} inputMode="numeric" value={s.max_price} onValue={(v) => edit(i, { max_price: v })} />
              <FormField label={tr('Min. nights', 'Nuits min.')} inputMode="numeric" value={s.min_stay} onValue={(v) => edit(i, { min_stay: v })} />
            </div>
          </div>
        ))}
        <div className="flex items-center gap-3 flex-wrap">
          <button type="submit" className="btn-primary" disabled={!read || !changed || state === 'saving'}>
            {state === 'saving' && <Loader2 size={18} className="animate-spin" aria-hidden />}{tr('Save', 'Enregistrer')}</button>
          {rows.length < 12 && <button type="button" className="btn-secondary" onClick={() => {
            setRows((r) => [...r, { from: '07-01', to: '08-31', min_price: '', max_price: '', min_stay: '' }]); setState('idle'); }}>
            <Plus size={18} aria-hidden />{tr('Add a season', 'Ajouter une saison')}</button>}
          <p className="text-[13px] text-muted flex-1 min-w-[12rem]" aria-live="polite">
            {!read ? tr('Whole prices from 10 €, lowest ≤ highest, 1 to 60 nights.', 'Prix entiers dès 10 €, plus bas ≤ plus haut, 1 à 60 nuits.')
              : state === 'failed' ? tr('Not saved. Try again.', 'Non enregistré. Réessayez.')
              : state === 'saved' ? tr('Saved.', 'Enregistré.')
              : rows.length ? tr('Every year. What is empty follows the home.', 'Chaque année. Ce qui est vide suit le logement.') : ''}
          </p>
        </div>
      </form>
    </section>
  );
}
