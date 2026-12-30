import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import FormField from '@/components/FormField';
import { Panel, Row, Segments } from '@/components/pricing/controls';
import { MAX_DATES, type DateRule } from '@/components/pricing/draft';
import type { Editing } from '@/components/pricing/SettingRows';
import { useText } from '@/components/pricing/text';

// The owner's own prices, or a percentage on Kozy's, for some nights.

export default function YourDates({ e, today }: { e: Editing; today: string }) {
  const { tr, euro, signed, period } = useText();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [kind, setKind] = useState<'price' | 'percent'>('price');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const { dates } = e.settings;
  const add = () => {
    const last = to || from, v = Number(value.replace('−', '-'));
    if (!from || from < today || last < from) return setError(tr('Choose dates from today on.', 'Choisissez des dates à partir d’aujourd’hui.'));
    if (!value.trim() || !Number.isInteger(v) || (kind === 'price' ? v < 10 || v > 10_000 : v === 0 || Math.abs(v) > 20)) {
      return setError(kind === 'price' ? tr('Whole euros, from 10.', 'Euros entiers, à partir de 10.') : tr('From −20 to 20 %.', 'De −20 à 20 %.'));
    }
    const rule: DateRule = { from, to: last, price: kind === 'price' ? v : null, percent: kind === 'percent' ? v : null };
    e.edit({ dates: [...dates, rule] });
    setOpen(false); setFrom(''); setTo(''); setValue(''); setError('');
  };
  return (
    <Panel title={tr('Your dates', 'Vos dates')}>
      {dates.map((d, i) => (
        <Row key={`${d.from}${d.to}${i}`} icon={Pencil} title={period(d.from, d.to)} detail={d.price !== null ? euro(d.price) : signed(d.percent!, '%')} edited={!e.saved.dates.some((s) => JSON.stringify(s) === JSON.stringify(d))}>
          <button type="button" className="icon-btn" onClick={() => e.edit({ dates: dates.filter((_, j) => j !== i) })}
            title={tr('Remove', 'Retirer')} aria-label={`${tr('Remove', 'Retirer')} ${period(d.from, d.to)}`}><Trash2 size={18} aria-hidden /></button>
        </Row>
      ))}
      {!dates.length && !open && <p className="text-[13px] text-muted">{tr('No date with your own price.', 'Aucune date avec votre prix.')}</p>}
      {open ? (
        <form className="border-t border-line pt-3 mt-1 space-y-3" onSubmit={(ev) => { ev.preventDefault(); add(); }}>
          <div className="grid sm:grid-cols-2 gap-3">
            <FormField label={tr('First night', 'Première nuit')} type="date" min={today} value={from} onValue={(v) => { setFrom(v); setError(''); }} />
            <FormField label={tr('Last night', 'Dernière nuit')} type="date" min={from || today} value={to} onValue={(v) => { setTo(v); setError(''); }} />
          </div>
          <FormField label={kind === 'price' ? tr('Price per night', 'Prix par nuit') : tr('On Kozy’s price', 'Sur le prix Kozy')} inputMode={kind === 'price' ? 'numeric' : 'text'} value={value}
            onValue={(v) => { setValue(v); setError(''); }} aria-invalid={error ? true : undefined} hint={error || undefined}>
            <Segments name={tr('Euros or percent', 'Euros ou pour cent')} value={kind} onChange={setKind} options={[['price', '€'], ['percent', '%']]} />
          </FormField>
          <div className="flex gap-2"><button type="submit" className="btn-secondary">{tr('Try', 'Essayer')}</button>
            <button type="button" className="btn-secondary" onClick={() => { setOpen(false); setError(''); }}>{tr('Cancel', 'Annuler')}</button></div>
        </form>
      ) : dates.length < MAX_DATES && (
        <button type="button" className="btn-secondary mt-2" onClick={() => setOpen(true)}><Plus size={18} aria-hidden />{tr('Add dates', 'Ajouter des dates')}</button>
      )}
    </Panel>
  );
}
