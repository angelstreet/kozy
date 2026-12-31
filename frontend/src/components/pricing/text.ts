import { useMemo } from 'react';
import { useApp } from '@/contexts/AppContext';
import type { StepKey } from '@/components/pricing/draft';

const STEPS: Record<StepKey, [string, string]> = {
  weekend: ['Weekend', 'Week-end'], full_month: ['Full month last year', 'Mois rempli l’an dernier'], quiet_month: ['Quiet month last year', 'Mois calme l’an dernier'],
  ahead: ['Selling fast', 'Se vend vite'], behind: ['Selling slowly', 'Se vend lentement'], holiday: ['Public holiday', 'Jour férié'],
  last_minute: ['Last minute', 'Dernière minute'], far_out: ['Far ahead', 'Longtemps avant'], in_time: ['No last-minute cut', 'Sans rabais de dernière minute'],
  gap: ['Short gap', 'Petit creux'], busy: ['Busy weeks', 'Semaines chargées'], shown: ['Not under Smoobu’s price', 'Pas sous le prix de Smoobu'], floor: ['At your lowest', 'À votre plus bas'], ceiling: ['At your highest', 'À votre plus haut'],
  own_price: ['Your own price', 'Votre prix'], own_percent: ['Your dates', 'Vos dates'], weekend_extra: ['Weekend extra', 'Supplément week-end'], room: ['Kept near last year', 'Gardé près de l’an dernier'],
};

/** Texts, prices and dates in the owner's language. */
export function useText() {
  const { lang } = useApp();
  return useMemo(() => {
    const fr = lang === 'fr', locale = fr ? 'fr-FR' : 'en-GB';
    const tr = (en: string, f: string) => (fr ? f : en);
    const date = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, o);
    return {
      fr, locale, tr, date,
      /** French puts a space before the colon. */
      colon: fr ? '\u00a0: ' : ': ',
      euro: (v: number) => `${Math.round(v).toLocaleString(locale)}\u00a0€`,
      signed: (v: number, unit = '€') => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))}\u00a0${unit}`,
      nights: (n: number) => (fr ? `${n} nuit${n > 1 ? 's' : ''}` : `${n} night${n === 1 ? '' : 's'}`),
      night: (d: string) => date(d, { weekday: 'short', day: 'numeric', month: 'short' }),
      period: (from: string, to: string) => (from === to ? date(from, { weekday: 'short', day: 'numeric', month: 'short' })
        : `${date(from, { day: 'numeric', month: 'short' })} – ${date(to, { day: 'numeric', month: 'short' })}`),
      step: (k: StepKey) => STEPS[k][fr ? 1 : 0],
    };
  }, [lang]);
}
export type Text = ReturnType<typeof useText>;
