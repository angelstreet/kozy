import { BedDouble, CalendarDays, CalendarHeart, Clock, Flame, Hourglass, MoveHorizontal, Shield, Tag, TrendingDown, TrendingUp, type LucideIcon } from 'lucide-react';
import { Row, Segments, Stepper, Switch } from '@/components/pricing/controls';
import { stepped, withRail, type Night, type Patch, type Preview, type Rules, type Settings } from '@/components/pricing/draft';
import { useText } from '@/components/pricing/text';
import type { Rails } from '@/components/pricingView';

// One row for each setting, used by the simple view and by the full list.

export interface Editing { saved: Settings; settings: Settings; learnt: Preview['learnt']; nights: Night[]; edit: (p: Patch) => void }

export function RailRow({ e, rail, detail }: { e: Editing; rail: keyof Rails; detail?: string }) {
  const { tr, euro } = useText();
  const s = e.settings, name = { min: tr('Lowest price', 'Prix le plus bas'), base: tr('Usual price', 'Prix habituel'), max: tr('Highest price', 'Prix le plus haut') }[rail];
  const [low, high] = { min: [10, s.max], base: [s.min, s.max], max: [s.min, 10_000] }[rail];
  const move = (by: number) => e.edit((({ base, min, max }) => ({ base, min, max }))(withRail(s, rail, stepped(s[rail], by, 5, low, high))));
  return (
    <Row icon={rail === 'base' ? Tag : Shield} title={name} detail={detail} edited={s[rail] !== e.saved[rail]}>
      <Stepper name={name} value={euro(s[rail])} less={tr('less', 'moins')} more={tr('more', 'plus')} onLess={s[rail] > low ? () => move(-1) : null} onMore={s[rail] < high ? () => move(1) : null} />
    </Row>
  );
}

/** Weekdays, or the whole week in the simple view. Under one night: Kozy sets none and Smoobu keeps its own. */
export function StayRow({ e, title, detail }: { e: Editing; title: string; detail: string }) {
  const { tr } = useText();
  const { min_stay: stay } = e.settings;
  // From "as in Smoobu", up starts at what Smoobu shows most often.
  const shown = e.nights.map((n) => n.shown_min_stay).filter((v): v is number => v !== null).sort((a, b) => a - b);
  const usual = shown[Math.floor(shown.length / 2)] ?? 1;
  return (
    <Row icon={BedDouble} title={title} detail={stay === null ? tr('As set in Smoobu', 'Comme dans Smoobu') : detail} edited={stay !== e.saved.min_stay}>
      <Stepper name={title} value={stay === null ? 'Smoobu' : tr(`${stay} n`, `${stay} n`)} less={tr('less', 'moins')} more={tr('more', 'plus')}
        onLess={stay === null ? null : () => e.edit({ min_stay: stay > 1 ? stay - 1 : null })} onMore={stay !== null && stay >= 60 ? null : () => e.edit({ min_stay: stay === null ? Math.max(1, usual) : stay + 1 })} />
    </Row>
  );
}

export function WeekendStayRow({ e }: { e: Editing }) {
  const { tr } = useText();
  const { min_stay: stay, stays: { weekend } } = e.settings, now = weekend ?? stay;
  const title = tr('Weekends', 'Week-ends');
  const set = (v: number) => e.edit({ stays: { weekend: v === stay ? null : v } });
  return (
    <Row icon={BedDouble} title={title} detail={weekend === null ? tr('Friday and Saturday: like the week', 'Vendredi et samedi : comme la semaine') : tr('Friday and Saturday', 'Vendredi et samedi')}
      edited={weekend !== e.saved.stays.weekend}>
      <Stepper name={title} value={now === null ? 'Smoobu' : `${now} n`} less={tr('less', 'moins')} more={tr('more', 'plus')}
        onLess={now === null ? null : now > 1 ? () => set(now - 1) : stay === null ? () => e.edit({ stays: { weekend: null } }) : null}
        onMore={now !== null && now >= 60 ? null : () => set((now ?? 0) + 1)} />
    </Row>
  );
}

/** The cut Kozy learnt from this home's own sales, half of it, or none. */
export function LateRow({ e }: { e: Editing }) {
  const { tr } = useText();
  const title = tr('Last-minute cut', 'Rabais de dernière minute');
  const { late } = e.settings.rules, full = e.learnt.late, now = late ?? full;
  const options: Array<[string, string, number | null]> = [['off', tr('Off', 'Non'), 0], ['half', tr('Half', 'Moitié'), Math.round(full / 2)], ['full', tr('Full', 'Entier'), null]];
  return (
    <Row icon={Clock} title={title} detail={now ? tr(`Up to ${now} %`, `Jusqu’à ${now} %`) : full ? tr('None', 'Aucun') : tr('Your sales show none', 'Vos ventes n’en montrent pas')} edited={late !== e.saved.rules.late}>
      {(full > 1 || late !== null) && <Segments name={title} options={options.map(([k, label]): [string, string] => [k, label])}
        value={(options.find(([, , v]) => v === late) ?? options.find(([, , v]) => (v ?? full) === now))?.[0] ?? null}
        onChange={(k) => e.edit({ rules: { late: options.find(([o]) => o === k)![2] } })} />}
    </Row>
  );
}

type Percent = { [K in keyof Rules]: [LucideIcon, sign: string, step: number, low: number, high: number] };
/** Same limits as the server (backend/src/pricing/rules.ts). */
export const PERCENT: Percent = {
  room: [MoveHorizontal, '±', 5, 0, 20], month: [TrendingUp, '±', 1, 0, 10], pace: [TrendingDown, '±', 1, 0, 8], busy: [Flame, '+', 1, 0, 15], holiday: [CalendarHeart, '+', 1, 0, 20],
  weekend: [CalendarDays, '+', 1, -10, 20], late: [Clock, '−', 1, 0, 20], early: [Hourglass, '+', 1, 0, 10], gap: [MoveHorizontal, '−', 1, 0, 20],
};

export function RuleRow({ e, rule, detail }: { e: Editing; rule: keyof Rules; detail?: string }) {
  const { tr } = useText();
  const [Icon, sign, by, low, high] = PERCENT[rule];
  const title = {
    room: tr('Room around last year', 'Marge autour de l’an dernier'), month: tr('Full or quiet month', 'Mois rempli ou calme'), pace: tr('Selling fast or slowly', 'Ventes rapides ou lentes'),
    busy: tr('Busy weeks', 'Semaines chargées'), holiday: tr('Public holidays', 'Jours fériés'), weekend: tr('Weekend extra', 'Supplément week-end'),
    late: tr('Last minute', 'Dernière minute'), early: tr('Far ahead', 'Longtemps avant'), gap: tr('Short gaps', 'Petits creux'),
  }[rule];
  const set = e.settings.rules[rule], learnt = rule === 'late' || rule === 'early' ? Math.min(high, e.learnt[rule]) : 0, value = set ?? learnt;
  const put = (v: number) => e.edit({ rules: { [rule]: (rule === 'late' || rule === 'early') && v === learnt ? null : v } });
  return (
    <Row icon={Icon} title={title} edited={set !== e.saved.rules[rule]} detail={detail ?? (set === null ? tr('Learnt from your sales', 'Appris de vos ventes') : undefined)}>
      <Stepper name={title} value={value === 0 ? (rule === 'weekend' ? tr('None', 'Aucun') : tr('Off', 'Non')) : `${value < 0 ? '−' : sign} ${Math.abs(value)} %`} less={tr('less', 'moins')} more={tr('more', 'plus')}
        onLess={value > low ? () => put(stepped(value, -1, by, low, high)) : null} onMore={value < high ? () => put(stepped(value, 1, by, low, high)) : null} />
    </Row>
  );
}

export function LateStayRow({ e }: { e: Editing }) {
  const { tr } = useText();
  const title = tr('Shorter at the last minute', 'Plus court en dernière minute');
  return <Row icon={Clock} title={title} detail={tr('One night less, next 7 days', 'Une nuit de moins, 7 prochains jours')} edited={e.settings.stays.late !== e.saved.stays.late}>
    <Switch name={title} on={e.settings.stays.late} onChange={(late) => e.edit({ stays: { late } })} /></Row>;
}

/** Gaps shorter than the minimum stay, sold whole: off, or from one or two nights. */
export function GapStayRow({ e, detail }: { e: Editing; detail: string }) {
  const { tr } = useText();
  const title = tr('Sell short gaps', 'Vendre les petits creux'), { gaps } = e.settings.stays;
  return <Row icon={MoveHorizontal} title={title} detail={detail} edited={gaps !== e.saved.stays.gaps}>
    <Segments name={title} value={gaps} onChange={(v) => e.edit({ stays: { gaps: v } })} options={[[0, tr('Off', 'Non')], [1, tr('1 n+', '1 n+')], [2, tr('2 n+', '2 n+')]]} /></Row>;
}
