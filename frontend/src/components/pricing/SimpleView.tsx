import type { ReactNode } from 'react';
import { Panel } from '@/components/pricing/controls';
import { isPriced, limitsOf } from '@/components/pricing/draft';
import { LateRow, RailRow, StayRow, type Editing } from '@/components/pricing/SettingRows';
import { useText } from '@/components/pricing/text';

// The calendar, one night explained, and the four settings that matter most.

export default function SimpleView({ e, calendar, why }: { e: Editing; calendar: ReactNode; why: ReactNode }) {
  const { tr, colon, nights: count } = useText();
  const { settings: s, nights } = e;
  const at = (rail: 'min' | 'max') => nights.filter((n) => isPriced(n) && (n.next ?? n.now).price === limitsOf(n.date, s)[rail]).length;
  return (
    <div className="grid gap-4 lg:grid-cols-[3fr_2fr] items-start">
      {calendar}
      <div className="grid gap-4 min-w-0">
        {why}
        <Panel title={tr('Settings', 'Réglages')}>
          <RailRow e={e} rail="min" detail={tr(`${count(at('min'))} at this price`, `${count(at('min'))} à ce prix`)} />
          <RailRow e={e} rail="max" detail={tr(`${count(at('max'))} at this price`, `${count(at('max'))} à ce prix`)} />
          <StayRow e={e} title={tr('Minimum stay', 'Séjour minimum')} detail={s.stays.weekend === null ? tr('Every night', 'Toutes les nuits') : `${tr('Weekends', 'Week-ends')}${colon}${count(s.stays.weekend)}`} />
          <LateRow e={e} />
        </Panel>
      </div>
    </div>
  );
}
