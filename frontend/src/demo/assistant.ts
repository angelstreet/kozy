// The demo's stand-in for backend/src/assistant/providers.ts: no AI and no key. It recognises a few questions, looks the
// facts up with the assistant's real tools, and proposes changes the owner confirms, like the real one.
import type { ChatMessage, Model, Session, Turn } from '../../../backend/src/assistant/providers';
import { addDays, daysBetween, today } from './dates';

export type ProviderErrorCode = 'key_refused' | 'no_credit' | 'rate_limited' | 'model_refused' | 'provider_unreachable' | 'timeout';
export class ProviderError extends Error {
  constructor(public code: ProviderErrorCode, public detail = '') { super(code); }
}

export const listModels = async (): Promise<Model[]> => [{ id: 'demo', name: 'Demo' }];
export const tryModel = async () => {};

interface Home { id: number; name: string }
interface Stay { property: string; guest: string | null; checkin: string; checkout: string; owner_block?: boolean }
type Answer = (data: any, home?: Home) => string;
interface Plan { tool: string; input: Record<string, unknown>; answer: Answer }

const monthStart = (day: string, plus: number) => {
  const months = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1 + plus;
  return `${Math.floor(months / 12)}-${String((months % 12) + 1).padStart(2, '0')}-01`;
};

export function freeNights(stays: Stay[], home: string, from: string, to: string): [string, string][] {
  const free: [string, string][] = [];
  for (let night = from; night < to; night = addDays(night, 1)) {
    if (stays.some((s) => s.property === home && s.checkin <= night && s.checkout > night)) continue;
    const last = free[free.length - 1];
    if (last?.[1] === night) last[1] = addDays(night, 1);
    else free.push([night, addDays(night, 1)]);
  }
  return free;
}

const MONTHS = ['january|janvier', 'february|février', 'march|mars', 'april|avril', 'may|mai', 'june|juin', 'july|juillet', 'august|août', 'september|septembre', 'october|octobre', 'november|novembre', 'december|décembre'];

/** The nights a question on prices is about: a day, some days or a month, the next to come. */
function nightsIn(q: string, now: string): { from: string; to: string } | null {
  const month = MONTHS.findIndex((m) => new RegExp(`(^|[^a-zéû])(${m})($|[^a-zéû])`).test(q)) + 1;
  if (!month) return null;
  const days = q.match(new RegExp(`(\\d{1,2})(?:\\D{1,8}?(\\d{1,2}))?\\s+(?:${MONTHS[month - 1]})`));
  const at = (year: number, day: number) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const last = (year: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
  const span = (year: number) => ({ from: at(year, days ? Number(days[1]) : 1), to: at(year, days ? Number(days[2] ?? days[1]) : last(year)) });
  const year = Number(now.slice(0, 4));
  return span(year).to >= now ? span(year) : span(year + 1);
}

/** Questions on prices, on the Prices page. */
function pricePlan(q: string, home: number, fr: boolean): Plan | null {
  const when = nightsIn(q, today());
  const price = q.replace(/\s/g, ' ').match(/(\d+) ?€|€ ?(\d+)/);
  const ready: Answer = (d) => [
    d.stopped && (fr ? 'Vos limites ne le permettent pas. Voici le plus proche.' : 'Your limits do not allow that. Here is the nearest.'),
    fr ? `${d.free_nights_with_a_new_price} prix changent. Rien n’est enregistré : regardez d’abord.` : `${d.free_nights_with_a_new_price} prices change. Nothing is saved: have a look first.`,
  ].filter(Boolean).join(' ');
  const rules = (input: Record<string, unknown>): Plan => ({ tool: 'propose_price_rules', input: { property_id: home, ...input }, answer: ready });
  const dates = (period: Record<string, unknown>): Plan => ({ tool: 'propose_price_dates', input: { property_id: home, periods: [{ ...when, ...period }] }, answer: ready });
  if (/why|pourquoi/.test(q) && when) {
    return { tool: 'get_price_details', input: { property_id: home, from: when.from, to: addDays(when.from, 1) }, answer: (d) => {
      const n = d.nights[0];
      if (n.state !== 'free') return fr ? 'Cette nuit n’est pas libre : son prix ne change plus.' : 'That night is not free: its price no longer changes.';
      const up = Object.values(n.steps as Record<string, number>).reduce((t, by) => t + by, 0);
      const start = n.start_is.startsWith('last year') ? (fr ? 'le prix de l’an dernier' : 'last year’s price') : (fr ? 'le prix habituel' : 'the usual price');
      return fr ? `**${n.price} €** : ${start}, ${n.starts_from} €, puis ${up < 0 ? '−' : '+'}${Math.abs(up)} € de règles. Le détail est sur le calendrier.`
        : `**${n.price} €**: ${start}, ${n.starts_from} €, then ${up < 0 ? '−' : '+'}${Math.abs(up)} € from the rules. The calendar shows each step.`;
    } };
  }
  if (/last minute|dernière minute/.test(q)) return rules({ late: 3 });
  if (/gap|creux/.test(q)) return rules({ short_gaps_from: 2 });
  if (when && /double/.test(q)) return dates({ percent: 100 });
  if (when && price) return dates({ price: Number(price[1] ?? price[2]) });
  return null;
}

/** What to look up for a question, and how to say it. Null: not one the demo knows. */
function plan(question: string, homes: Home[], fr: boolean, onScreen?: number): Plan | null {
  const q = question.toLowerCase();
  const has = (words: RegExp) => words.test(q);
  const now = today();
  const home = homes.find((h) => h.name.toLowerCase().split(' ').some((word) => word.length > 3 && q.includes(word)));
  const priced = home?.id ?? onScreen ?? homes[0]?.id;
  const onPrices = priced ? pricePlan(q, priced, fr) : null;
  if (onPrices) return onPrices;
  const only = home ? { property_id: home.id } : {};
  const say = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(fr ? 'fr-FR' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const euros = (n: number) => `${Math.round(n).toLocaleString(fr ? 'fr-FR' : 'en-GB')} €`;
  const list = (title: string, lines: string[], none: string) => (lines.length ? `${title}\n${lines.map((l) => `- ${l}`).join('\n')}` : none);
  const plus = has(/next month|mois prochain/) ? 1 : has(/last month|mois dernier/) ? -1 : 0;
  const month = { from: monthStart(now, plus), to: monthStart(now, plus + 1) };

  const time = q.match(/\b([01]?\d|2[0-3])\s*[:h]\s*([0-5]\d)?/);
  if (time && has(/check|arriv|départ|depart/)) {
    if (!home) return { tool: 'list_properties', input: {}, answer: () => (fr ? `Pour quel logement ? ${homes.map((h) => h.name).join(', ')}.` : `For which home? ${homes.map((h) => h.name).join(', ')}.`) };
    const field = has(/check-?\s?out|départ|depart/) ? 'checkout_time' : 'checkin_time';
    return { tool: 'propose_property_change', input: { property_id: home.id, [field]: `${time[1].padStart(2, '0')}:${time[2] || '00'}` },
      answer: () => (fr ? 'Voici le changement. Il attend votre confirmation.' : 'Here is the change. It waits for your confirmation.') };
  }
  if (has(/free|libre|available|disponib/)) {
    const from = month.from > now ? month.from : now;
    return { tool: 'find_bookings', input: { from, to: month.to, ...only }, answer: (d) => list(fr ? '**Nuits libres**' : '**Free nights**',
      (home ? [home] : homes).map((h) => {
        const free = freeNights(d.bookings, h.name, from, month.to);
        const nights = free.reduce((n, [a, b]) => n + daysBetween(a, b), 0);
        const spans = free.map(([a, b]) => (daysBetween(a, b) === 1 ? say(a) : `${say(a)} → ${say(b)}`)).join(', ');
        return `**${h.name}**: ${nights ? `${nights} ${fr ? 'nuits' : 'nights'} (${spans})` : (fr ? 'complet' : 'full')}`;
      }), '') };
  }
  if (has(/\bowe|unpaid|\bpay|payer|payé|dois/)) {
    return { tool: 'list_cleaner_payments', input: { unpaid_only: true }, answer: (d) => (fr
      ? `Il reste **${euros(d.unpaid_total)}** à payer, pour ${d.count} ménages. Tout est sur la page Paiements.`
      : `You still owe **${euros(d.unpaid_total)}**, for ${d.count} cleanings. They are all on the Payments page.`) };
  }
  if (has(/earn|revenue|income|occupancy|result|gagn|revenu|chiffre|occupation|résultat/)) {
    return { tool: 'get_results', input: { ...month, ...only }, answer: (d) => list(
      fr ? `**${euros(d.total.revenue)}**, ${d.total.nights} nuits, ${d.total.occupancy_percent} % d’occupation.` : `**${euros(d.total.revenue)}**, ${d.total.nights} nights, ${d.total.occupancy_percent}% occupancy.`,
      d.by_property.map((p: any) => `${p.property}: ${euros(p.revenue)}`), '') };
  }
  if (has(/repl|répon|messag|waiting|attend/)) {
    return { tool: 'list_guest_conversations', input: {}, answer: (d) => list(fr ? 'Ils attendent votre réponse :' : 'They are waiting for your reply:',
      d.filter((c: any) => c.needs_reply).map((c: any) => `**${c.guest}** (${c.property}): “${c.last_message}”`), fr ? 'Tout le monde a eu une réponse.' : 'Everyone has been answered.') };
  }
  const week = { from: now, to: addDays(now, 7) };
  if (has(/clean|ménage/)) {
    return { tool: 'list_cleanings', input: { ...week, ...only }, answer: (d) => list(fr ? '**Ménages des 7 prochains jours**' : '**Cleanings in the next 7 days**',
      d.cleanings.map((c: any) => `${say(c.date)}: ${c.property}, ${c.cleaner || '?'}`), fr ? 'Aucun ménage cette semaine.' : 'No cleaning this week.') };
  }
  if (has(/arriv|check-?in|who|qui |guest|voyageur|book|réserv/)) {
    return { tool: 'find_bookings', input: { ...week, ...only }, answer: (d) => list(fr ? '**Arrivées des 7 prochains jours**' : '**Arrivals in the next 7 days**',
      d.bookings.filter((b: Stay) => b.checkin >= now && !b.owner_block).map((b: any) => `${say(b.checkin)}: **${b.guest}**, ${b.property}, ${b.nights} ${fr ? 'nuits' : 'nights'}`),
      fr ? 'Aucune arrivée cette semaine.' : 'No arrivals this week.') };
  }
  return null;
}

export function startSession(_config: unknown, system: string, _tools: unknown, history: ChatMessage[]): Session {
  const fr = system.includes('Answer in French');
  const question = history[history.length - 1].text;
  let chosen: Plan | null = null;
  let turn = 0;
  const use = (name: string, input: unknown): Turn => ({ text: '', calls: [{ id: `demo-${turn}`, name, input }], stop: 'tools' });
  const end = (text: string): Turn => ({ text, calls: [], stop: 'end' });
  return {
    async next(results) {
      turn += 1;
      await new Promise((done) => setTimeout(done, 350)); // long enough to see it look things up
      if (turn === 1) return use('list_properties', {});
      const [result] = results;
      if (result.isError) return end(fr ? 'Rien à changer : c’est déjà le cas.' : 'Nothing to change: it is already so.');
      const data = JSON.parse(result.content);
      if (turn === 2) {
        chosen = plan(question, data, fr, Number(system.match(/prices of property (\d+)/)?.[1]) || undefined);
        if (chosen) return use(chosen.tool, chosen.input);
        return end(fr
          ? 'Dans la démo, je réponds sans IA à quelques questions : arrivées, revenus, nuits libres, ménages, paiements, messages en attente. Je peux aussi préparer un changement, par exemple « arrivée à 17:00 au Studio ». Avec votre clé IA, l’assistant répond à tout.'
          : 'In the demo I answer a few questions without any AI: arrivals, income, free nights, cleanings, payments, messages to answer. I can also prepare a change, for example “check-in at 17:00 for the Studio”. With your own AI key, the assistant answers anything.');
      }
      return end(chosen!.answer(data));
    },
  };
}
