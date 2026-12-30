import type { ReactNode } from 'react';
import { Brush } from 'lucide-react';
import { Panel, Row, Stepper } from '@/components/pricing/controls';
import { effectOf, gapsOf, stepped, type Rules, type StepKey } from '@/components/pricing/draft';
import { GapStayRow, LateStayRow, RailRow, RuleRow, StayRow, WeekendStayRow, type Editing } from '@/components/pricing/SettingRows';
import { useText } from '@/components/pricing/text';
import YourDates from '@/components/pricing/YourDates';

const STEPS_OF: Record<keyof Rules, StepKey[]> = {
  room: ['room'], month: ['full_month', 'quiet_month'], pace: ['ahead', 'behind'], busy: ['busy'], holiday: ['holiday'], weekend: ['weekend_extra'],
  late: ['last_minute'], early: ['far_out'], gap: ['gap'],
};

/** Every rule Kozy follows, each with what it does to the free nights right now. */
export default function RulesView({ e, today, seasons, sending, log }: { e: Editing; today: string; seasons: ReactNode; sending: ReactNode; log: ReactNode }) {
  const { tr, euro, signed, nights: count } = useText();
  const { settings: s, nights } = e;
  const rule = (key: keyof Rules) => {
    const does = effectOf(nights, STEPS_OF[key]);
    const text = does.nights ? `${count(does.nights)}, ${signed(does.average)}` : s.rules[key] === 0 ? tr('Not used', 'Pas utilisé') : tr('Touches no free night now', 'Ne touche aucune nuit libre');
    return <RuleRow key={key} e={e} rule={key} detail={text} />;
  };
  // Free gaps too short for the minimum stay, and those Kozy opens.
  const gaps = gapsOf(nights);
  const inGaps = nights.filter((n) => gaps.has(n.date));
  const stayOf = (n: (typeof nights)[number]) => (n.next ?? n.now).min_stay ?? n.shown_min_stay ?? 1;
  const lost = inGaps.filter((n) => gaps.get(n.date)! < stayOf(n)).length;
  const fee = tr('Cleaning fee', 'Frais de ménage');
  return (
    <div className="grid gap-4 lg:grid-cols-2 items-start">
      <div className="grid gap-4 min-w-0">
        <Panel title={tr('Limits', 'Limites')}>
          <RailRow e={e} rail="min" /><RailRow e={e} rail="max" />{rule('room')}
          <RailRow e={e} rail="base" detail={tr('Only where last year sold nothing', 'Seulement si rien n’a été vendu l’an dernier')} />
          <Row icon={Brush} title={fee} detail={tr('Taken out of past bookings', 'Retirés des réservations passées')} edited={s.cleaning_fee !== e.saved.cleaning_fee}>
            <Stepper name={fee} value={euro(s.cleaning_fee)} less={tr('less', 'moins')} more={tr('more', 'plus')}
              onLess={s.cleaning_fee > 0 ? () => e.edit({ cleaning_fee: stepped(s.cleaning_fee, -1, 5, 0, 1000) }) : null}
              onMore={s.cleaning_fee < 1000 ? () => e.edit({ cleaning_fee: stepped(s.cleaning_fee, 1, 5, 0, 1000) }) : null} />
          </Row>
        </Panel>
        <Panel title={tr('Demand', 'Demande')}>{(['month', 'pace', 'busy', 'holiday', 'weekend'] as const).map(rule)}</Panel>
        <Panel title={tr('Timing', 'Calendrier')}>{(['late', 'early', 'gap'] as const).map(rule)}</Panel>
      </div>
      <div className="grid gap-4 min-w-0">
        <Panel title={tr('Minimum stay', 'Séjour minimum')}>
          <StayRow e={e} title={tr('Weekdays', 'Semaine')} detail={tr('Sunday to Thursday', 'Dimanche à jeudi')} />
          <WeekendStayRow e={e} />
          <GapStayRow e={e} detail={lost ? tr(`${count(lost)} free but too short to book`, `${count(lost)} libres mais trop courtes`) : tr('No free night is lost', 'Aucune nuit libre perdue')} />
          <LateStayRow e={e} />
        </Panel>
        <YourDates e={e} today={today} />
        {seasons}
        {sending}
        {log}
      </div>
    </div>
  );
}
