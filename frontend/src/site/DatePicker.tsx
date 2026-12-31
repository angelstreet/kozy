import { useState, type RefObject } from 'react';
import type { Lang } from './api';
import Icon from './icons';
import Sheet from './Sheet';
import { addMonths, between, bill, canArrive, canLeave, day, euros, pick, type Nights, type Stay } from './stay';

interface Props { nights: Nights; stay: Stay; onChange: (s: Stay) => void; cleaning: number; minNights: number; lang: Lang; start: 'from' | 'to'; beside: RefObject<HTMLElement | null>; onClose: () => void }

export function DateFields({ stay, lang, active, onPick }: { stay: Stay; lang: Lang; active?: 'from' | 'to'; onPick: (end: 'from' | 'to') => void }) {
  const fr = lang === 'fr';
  return (
    <div className="dates">
      {([['from', fr ? 'Arrivée' : 'Check in'], ['to', fr ? 'Départ' : 'Check out']] as const).map(([end, label]) => (
        <button key={end} className={active === end ? 'now' : ''} onClick={() => onPick(end)}>
          <small>{label}</small><span className={stay[end] ? '' : 'no'}>{stay[end] ? day(stay[end]!, lang) : fr ? 'Ajouter' : 'Add date'}</span>
        </button>
      ))}
    </div>
  );
}

export default function DatePicker({ nights, stay, onChange, cleaning, minNights, lang, start, beside, onClose }: Props) {
  const fr = lang === 'fr';
  const dates = [...nights.keys()];
  const first = dates[0].slice(0, 7), last = dates[dates.length - 1].slice(0, 7);
  const firstFree = dates.find((d) => canArrive(nights, d)) ?? dates[0];
  const [end, setEnd] = useState<'from' | 'to'>(stay.from ? start : 'from');
  const [month, setMonth] = useState((stay.from ?? firstFree).slice(0, 7));
  const [over, setOver] = useState<string | null>(null);
  const sum = bill(nights, stay, cleaning);
  const allowed = (d: string) => (end === 'to' && stay.from ? canLeave(nights, stay.from, d) : canArrive(nights, d));

  const choose = (date: string) => {
    const next = pick(nights, stay, end, date);
    if (!next) return;
    setEnd(next.to && end === 'to' ? 'from' : 'to');
    setOver(null);
    onChange(next);
  };
  const lookOver = (d: string) => setOver(end === 'to' && stay.from && !stay.to && allowed(d) ? d : null);
  const dayClass = (d: string) => {
    if (d === stay.from) return `end${stay.to ? ' a' : ''}`;
    if (d === stay.to) return 'end z';
    if (stay.from && stay.to && d > stay.from && d < stay.to) return 'in';
    return over && stay.from && d > stay.from && d <= over ? 'pre' : '';
  };

  const grid = (m: string) => {
    const from = `${m}-01`;
    return (
      <div key={m}>
        <h3>{day(from, lang, { month: 'long', year: 'numeric' })}</h3>
        <div className="g">
          {between('2027-03-01', '2027-03-08').map((d) => <small key={d}>{day(d, lang, { weekday: 'narrow' })}</small>)}
          {Array.from({ length: (new Date(from).getUTCDay() + 6) % 7 }, (_, i) => <i key={i} />)}
          {between(from, `${addMonths(m, 1)}-01`).map((d) => {
            const look = dayClass(d);
            return (
              <button key={d} className={look} disabled={!allowed(d) && !look.startsWith('end') && look !== 'in'} aria-pressed={look.startsWith('end')}
                style={look === 'in' ? { ['--k' as string]: between(stay.from!, d).length } : undefined}
                aria-label={day(d, lang, { day: 'numeric', month: 'long' })} onClick={() => choose(d)} onMouseOver={() => lookOver(d)} onFocus={() => lookOver(d)}>
                {Number(d.slice(8))}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const title = stay.to ? `${sum.nights} ${fr ? 'nuits' : 'nights'}` : stay.from ? (fr ? 'Date de départ' : 'Check-out date') : fr ? 'Choisir les dates' : 'Select dates';
  const min = stay.from ? nights.get(stay.from)?.min ?? minNights : minNights;
  return (
    <Sheet kind={stay.to ? 'dates swept' : 'dates'} title={title} closeLabel="" onClose={onClose} beside={beside} head={<>
      <div><h2>{title}</h2><p className="mut">{stay.from && stay.to ? `${day(stay.from, lang)} – ${day(stay.to, lang)}` : fr ? `${min} nuits minimum` : `${min} nights minimum`}</p></div>
      <DateFields stay={stay} lang={lang} active={end} onPick={(e) => setEnd(stay.from ? e : 'from')} />
    </>}>
      {(close) => <>
        <div className="cal">
          <button className="ib" data-m="-1" aria-label={fr ? 'Mois précédent' : 'Previous month'} disabled={month <= first} onClick={() => setMonth(addMonths(month, -1))}><Icon name="left" /></button>
          {grid(month)}{grid(addMonths(month, 1))}
          <button className="ib" data-m="1" aria-label={fr ? 'Mois suivant' : 'Next month'} disabled={month >= last} onClick={() => setMonth(addMonths(month, 1))}><Icon name="right" /></button>
        </div>
        <div className="foot">
          <button className="btn soft" disabled={!stay.from} onClick={() => { onChange({ from: null, to: null }); setEnd('from'); }}>{fr ? 'Effacer' : 'Clear dates'}</button>
          <p>{stay.to && <><b>{euros(sum.total, lang)}</b> total</>}</p>
          <button className="btn" onClick={close}>{stay.to ? (fr ? 'Enregistrer' : 'Save') : fr ? 'Fermer' : 'Close'}</button>
        </div>
      </>}
    </Sheet>
  );
}
