import { EDIT_LABELS } from '../bookingEdit';
import { withPatch, type Patch, type Settings } from '../pricing/draft';

/** The conversation on screen, and the events the server streams (backend/src/assistant/chat.ts). */
export type ProposalState = 'waiting' | 'saving' | 'done' | 'cancelled' | 'failed' | 'outdated';
/** A value the owner asked for that the limits do not allow, and the nearest allowed one, which is proposed instead. */
export interface Stopped { field: string; asked: number; limit: number }
export interface PriceProposal { patch: Patch; before: Settings; version: string; stopped: Stopped[]; prices: number; average: number; stays: number }
export interface Proposal {
  kind: 'booking' | 'property' | 'prices';
  id: number;
  title: string;
  changes: { field: string; before: string | number | null; after: string | number }[];
  /** Of a change of prices: opened, read and saved on the Prices page. */
  prices?: PriceProposal;
}
export interface NightLink { id: number; date: string }
export interface ProposalItem extends Proposal { state: ProposalState; error?: string }
export type Item =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; proposals: ProposalItem[]; night?: NightLink; error?: { code: string; detail?: string } };
export type ChatEvent =
  | { type: 'tool'; name: string }
  | { type: 'text'; text: string }
  | { type: 'proposal'; proposal: Proposal }
  | { type: 'night'; night: NightLink }
  | { type: 'error'; code: string; detail?: string }
  | { type: 'done' };

/** Reads one JSON object per line. An answer cut before its last event ends with an error. */
export async function readEvents(body: ReadableStream<Uint8Array>, onEvent: (e: ChatEvent) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  let ended = false;
  const line = (raw: string) => {
    if (!raw.trim()) return;
    const event = JSON.parse(raw) as ChatEvent;
    if (event.type === 'done' || event.type === 'error') ended = true;
    onEvent(event);
  };
  for (;;) {
    const { done, value } = await reader.read();
    rest += decoder.decode(value, { stream: !done });
    const lines = rest.split('\n');
    rest = done ? '' : lines.pop()!;
    lines.forEach(line);
    if (done) break;
  }
  if (!ended) onEvent({ type: 'error', code: 'failed' });
}

/** The answer being written, after one more event. */
export function applyEvent(items: Item[], event: ChatEvent): Item[] {
  const last = items[items.length - 1];
  if (last?.role !== 'assistant') return items;
  const next = { ...last };
  if (event.type === 'text') next.text = [last.text, event.text.trim()].filter(Boolean).join('\n\n');
  else if (event.type === 'proposal') next.proposals = [...last.proposals, { ...event.proposal, state: 'waiting' }];
  else if (event.type === 'night') next.night = event.night;
  else if (event.type === 'error') next.error = { code: event.code, detail: event.detail };
  else return items;
  return [...items.slice(0, -1), next];
}

const OUTCOME: Record<ProposalState, string> = {
  waiting: 'not confirmed yet', saving: 'not confirmed yet', done: 'confirmed and saved', cancelled: 'cancelled by the owner', failed: 'confirmed, but saving failed', outdated: 'out of date, not saved',
};

/** What the model reads of the conversation: the texts, and what became of each proposal. Never a guest's name, note or phone. */
export function toHistory(items: Item[]): { role: 'user' | 'assistant'; text: string }[] {
  return items.flatMap((item): { role: 'user' | 'assistant'; text: string }[] => {
    if (item.role === 'user') return [{ role: 'user', text: item.text }];
    const notes = item.proposals.map((p) => (p.prices
      ? `[Proposed change to the prices of property ${p.id}: ${JSON.stringify(p.prices.patch).slice(0, 600)}. ${OUTCOME[p.state]}.]`
      : `[Proposed change to ${p.kind} ${p.id}: ${p.changes.map((c) => (c.field === 'phone' || c.field === 'notice' ? c.field : `${c.field} = ${c.after}`)).join(', ')}. ${OUTCOME[p.state]}.]`));
    const text = [item.text, ...notes].filter(Boolean).join('\n');
    return text ? [{ role: 'assistant', text }] : [];
  });
}

/** The normal edit route for a confirmed proposal. A change of prices is saved on the Prices page instead. */
export function saveRequest(p: Proposal): { path: string; method: 'PATCH'; body: Record<string, string | number> } {
  const body = Object.fromEntries(p.changes.map((c) => [c.field, c.after]));
  if (p.kind === 'booking') return { path: `/bookings/${p.id}`, method: 'PATCH', body };
  return { path: `/properties/${p.id}`, method: 'PATCH', body };
}

/** The draft for the Prices page. Limits the owner names are theirs from then on, even where they equal Kozy’s own. */
export const draftOf = ({ patch, before }: PriceProposal): Patch => ({ ...patch, ...(patch.base !== undefined && !before.own_range && { own_range: true }) });
export const settingsAfter = (p: PriceProposal): Settings => withPatch(p.before, draftOf(p));

/** Whether the values are still those on the card. `saved`: the new ones are already there. */
export function compare(p: Proposal, current: Record<string, unknown>): 'same' | 'saved' | 'changed' {
  const text = (field: string, v: unknown) => (field.endsWith('_time') ? String(v ?? '').slice(0, 5) : String(v ?? ''));
  const all = (side: 'before' | 'after') => p.changes.every((c) => text(c.field, current[c.field]) === text(c.field, c[side]));
  return all('after') ? 'saved' : all('before') ? 'same' : 'changed';
}

const LABELS: Record<string, [string, string]> = {
  ...EDIT_LABELS,
  cleaning_mins: ['Cleaning', 'Ménage'],
};
export const fieldLabel = (field: string, fr: boolean) => LABELS[field]?.[fr ? 1 : 0] ?? field;

export function fieldValue(field: string, value: string | number | null, fr: boolean): string {
  if (value === null || value === '') return '–';
  if (field === 'cleaning_mins') return `${value} min`;
  return String(value);
}

const TOOLS: Record<string, [string, string]> = {
  list_properties: ['Reading your properties', 'Lecture de vos logements'],
  find_bookings: ['Reading bookings', 'Lecture des réservations'],
  get_booking: ['Reading the booking', 'Lecture de la réservation'],
  get_results: ['Working out results', 'Calcul des résultats'],
  list_cleanings: ['Reading cleanings', 'Lecture des ménages'],
  list_cleaner_payments: ['Reading payments', 'Lecture des paiements'],
  get_prices: ['Reading prices', 'Lecture des prix'],
  get_price_details: ['Reading prices', 'Lecture des prix'],
  list_guest_conversations: ['Reading guest messages', 'Lecture des messages'],
  read_guest_messages: ['Reading guest messages', 'Lecture des messages'],
  search_law: ['Looking the law up', 'Recherche dans la loi'],
  get_law_article: ['Reading the law', 'Lecture de la loi'],
};
export function toolLabel(name: string | null, fr: boolean): string {
  if (name?.startsWith('propose_')) return fr ? 'Préparation du changement' : 'Preparing the change';
  return (name && TOOLS[name]?.[fr ? 1 : 0]) || (fr ? 'Réflexion' : 'Thinking');
}

/** Provider problems in words, with what to do next. */
export function errorText(code: string, detail: string | undefined, fr: boolean): string {
  const more = detail ? ` (${detail})` : '';
  switch (code) {
    case 'key_refused': return fr ? 'Le fournisseur refuse cette clé. Vérifiez-la ou créez-en une autre.' : 'The provider refuses this key. Check it or create a new one.';
    case 'no_credit': return fr ? 'Votre compte IA n’a plus de crédit. Rechargez-le chez le fournisseur.' : 'Your AI account is out of credit. Top it up at the provider.';
    case 'rate_limited': return fr ? 'Trop de demandes chez le fournisseur. Réessayez dans une minute.' : 'Too many requests at the provider. Try again in a minute.';
    case 'model_refused': return `${fr ? 'Ce modèle ne convient pas. Choisissez-en un autre.' : 'This model can’t be used. Choose another one.'}${more}`;
    case 'provider_unreachable': return fr ? 'Pas de réponse du fournisseur. Réessayez plus tard.' : 'No answer from the provider. Try again later.';
    case 'timeout': return fr ? 'La réponse a pris trop de temps. Posez une question plus simple.' : 'The answer took too long. Ask a simpler question.';
    case 'too_long': return fr ? 'La réponse était trop longue et a été coupée.' : 'The answer was too long and was cut.';
    case 'refused': return fr ? 'Le modèle n’a pas voulu répondre. Reformulez la question.' : 'The model declined to answer. Try other words.';
    case 'invalid': return fr ? 'Clé non valable. Copiez-la à nouveau.' : 'This key is not valid. Copy it again.';
    case 'not_configured': return fr ? 'Ajoutez d’abord votre clé IA.' : 'Add your AI key first.';
    default: return fr ? 'La réponse n’est pas arrivée. Réessayez.' : 'The answer did not arrive. Try again.';
  }
}

/** Why a confirmed change was not saved. */
export function saveError(code: string | undefined, detail: string | undefined, fr: boolean): string {
  const more = detail ? ` (${detail})` : '';
  switch (code) {
    case 'smoobu_refused': return `${fr ? 'Smoobu a refusé. Rien n’a changé.' : 'Smoobu refused. Nothing was changed.'}${more}`;
    case 'smoobu_unreachable': return fr ? 'Pas de réponse de Smoobu. Vérifiez dans Smoobu avant de réessayer.' : 'No answer from Smoobu. Check in Smoobu before trying again.';
    case 'smoobu_not_found': return fr ? 'Réservation introuvable dans Smoobu.' : 'Booking not found in Smoobu.';
    case 'no_smoobu_key': return fr ? 'Aucune clé Smoobu. Ajoutez-la dans Plus.' : 'No Smoobu key. Add it in More.';
    case 'changed': return fr ? 'Ces valeurs ont changé entre-temps. Refaites la demande.' : 'These values have changed since. Ask again.';
    case 'nothing_to_change': return fr ? 'Ces valeurs sont déjà enregistrées.' : 'These values are already saved.';
    case 'not_found': return fr ? 'Introuvable. Il a peut-être été supprimé.' : 'Not found. It may have been deleted.';
    case 'invalid': return fr ? 'Une valeur n’est pas valable. Rien n’a changé.' : 'A value is not valid. Nothing was changed.';
    default: return fr ? 'Changement non confirmé. Vérifiez avant de réessayer.' : 'The change was not confirmed. Check before trying again.';
  }
}
