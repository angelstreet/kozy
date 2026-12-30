import db from '../db.js';
import { parisClock } from '../cleaning/engine.js';
import { MessagingError } from '../messaging/access.js';
import { getThread, listConversations } from '../messaging/inbox.js';
import { pushMode } from '../pricing/sender.js';
import { loadShadow, savedSettings } from '../pricing/shadow.js';
import { cleaningAfter, ownedBooking, VALID } from '../routes/bookings.js';
import { averageRate, guestStays, isBlock, isCancelled, nightsBetween, nightsInPeriod, revenueInPeriod } from './stays.js';
import { lawTools, runLawTool, type LawScope } from '../law/assistant.js';
import type { ToolDef } from './providers.js';

/**
 * What the assistant can do. Reading tools answer from the owner's own data. Changing tools change nothing: they check
 * the values and return a proposal, which the owner confirms in the app; the app then calls the normal edit route.
 * So a text written by a guest can never make the assistant change something by itself.
 */
export type ProposalKind = 'booking' | 'property' | 'price_limits';
export interface Proposal {
  kind: ProposalKind;
  id: number;
  title: string;
  changes: { field: string; before: string | number | null; after: string | number }[];
  /** Guests will see the effect: Kozy sends this home's prices. */
  live?: boolean;
}
export interface ToolOutcome { result: unknown; proposal?: Proposal }

/** A problem the model can read and act on, for example by asking the owner. */
class ToolError extends Error {}

const DATE = { type: 'string', description: 'YYYY-MM-DD' };
const PROPERTY = { type: 'integer', description: 'Property id from list_properties' };
const BOOKING = { type: 'integer', description: 'Booking id from find_bookings' };
const TIME = { type: 'string', description: 'HH:MM, 24 h' };

const tool = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): ToolDef =>
  ({ name, description, input_schema: { type: 'object', properties, required } });

/** The law a rental owner needs: homes, and the people who clean them. */
const LAW: LawScope = { topics: ['housing', 'labour'], countries: ['fr'] };

export const TOOLS: ToolDef[] = [
  tool('list_properties', 'The owner’s properties: id, name, address, usual check-in and check-out times, cleaning length and rates.'),
  tool('find_bookings', 'Bookings that overlap a period (`to` excluded), oldest first. Use it to find a booking id, arrivals, departures or free dates. A booking with owner_block true is the owner blocking dates, not a guest.', {
    from: DATE, to: DATE, property_id: PROPERTY,
    guest: { type: 'string', description: 'Part of the guest’s name' },
    include_cancelled: { type: 'boolean' },
  }, ['from', 'to']),
  tool('get_booking', 'One booking in full: guests, times, price, payment, the owner’s notice, and the cleaning after it.', { booking_id: BOOKING }, ['booking_id']),
  tool('get_results', 'Totals for a period (`to` excluded): stays, nights, occupancy, revenue, average price per night, cleaning cost, by property and by channel. Always use it for totals instead of adding bookings up. The price of a stay counts in the period of its check-in.', {
    from: DATE, to: DATE, property_id: PROPERTY,
  }, ['from', 'to']),
  tool('list_cleanings', 'Cleanings in a period (`to` excluded): date, property, cleaner, status, rate.', { from: DATE, to: DATE, property_id: PROPERTY }, ['from', 'to']),
  tool('list_cleaner_payments', 'What the owner owes or has paid to the cleaners.', { unpaid_only: { type: 'boolean' } }),
  tool('get_prices', 'Nightly prices from today on, 62 nights at most: the price guests saw, Kozy’s own suggestion, PriceLabs and the market median. `sending_to_smoobu` says whether Kozy sends its own price to guests every day (live), or never does (off, dry_run). The figures date from computed_on; use find_bookings to know which nights are free today.', {
    property_id: PROPERTY, from: DATE, to: DATE,
  }, ['property_id', 'from', 'to']),
  tool('list_guest_conversations', 'The latest guest conversations, those that need a reply first.'),
  tool('read_guest_messages', 'The messages exchanged with the guest of a booking.', { booking_id: BOOKING }, ['booking_id']),
  tool('propose_booking_change', 'Prepares a change to a booking. Nothing is changed until the owner confirms it on screen. Dates and price cannot be changed. Give only the fields to change.', {
    booking_id: BOOKING, checkin_time: TIME, checkout_time: TIME,
    adults: { type: 'integer' }, children: { type: 'integer' },
    phone: { type: 'string' }, notice: { type: 'string', description: 'The owner’s note on the booking. Replaces the current one.' },
  }, ['booking_id']),
  tool('propose_property_change', 'Prepares a change to a property’s usual check-in time, check-out time or cleaning length. Nothing is changed until the owner confirms it on screen. Give only the fields to change.', {
    property_id: PROPERTY, checkin_time: TIME, checkout_time: TIME, cleaning_mins: { type: 'integer', description: 'Minutes, 15 to 720' },
  }, ['property_id']),
  tool('propose_price_limits', 'Prepares new usual, lowest and highest prices for Kozy’s own price suggestions. When Kozy’s prices are live for the property (see sending_to_smoobu in get_prices), guests see the new prices from the next daily run; otherwise the prices guests see do not change. Nothing is changed until the owner confirms it on screen.', {
    property_id: PROPERTY, base: { type: 'integer' }, min: { type: 'integer' }, max: { type: 'integer' },
  }, ['property_id', 'base', 'min', 'max']),
  ...lawTools(LAW).map((t) => tool(t.name, t.description, t.properties, t.required)),
];

// --- Checks ---

const MAX_ROWS = 100;
const MAX_PRICE_NIGHTS = 62;
const MAX_MESSAGES = 30;
const MAX_MESSAGE_LENGTH = 1500;

const isDate = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

function period(input: any): { from: string; to: string } {
  if (!isDate(input.from) || !isDate(input.to)) throw new ToolError('from and to must be real dates, YYYY-MM-DD.');
  if (input.to <= input.from) throw new ToolError('to must be after from.');
  return { from: input.from, to: input.to };
}

const everything = (userId: string) => (userId === 'dev-user' ? 1 : 0);

async function ownProperties(userId: string, id?: unknown): Promise<any[]> {
  const rows = (await db.execute({
    sql: 'SELECT * FROM property WHERE (? OR user_id = ?) ORDER BY id', args: [everything(userId), userId],
  })).rows as any[];
  if (id === undefined || id === null) return rows;
  const one = rows.filter((p) => Number(p.id) === Number(id));
  if (!one.length) throw new ToolError('No property with this id. Call list_properties.');
  return one;
}

async function oneProperty(userId: string, id: unknown): Promise<any> {
  if (id === undefined || id === null) throw new ToolError('property_id is required.');
  return (await ownProperties(userId, id))[0];
}

async function oneBooking(userId: string, id: unknown): Promise<any> {
  const booking = await ownedBooking(userId, String(id));
  if (!booking) throw new ToolError('No booking with this id. Call find_bookings.');
  return booking;
}

async function overlapping(userId: string, from: string, to: string, properties: any[]): Promise<any[]> {
  if (!properties.length) return [];
  return (await db.execute({
    sql: `SELECT b.*, p.name AS property_name FROM booking b JOIN property p ON p.id = b.property_id
          WHERE (? OR p.user_id = ?) AND b.checkin_date < ? AND b.checkout_date > ?
            AND p.id IN (${properties.map(() => '?').join(', ')})
          ORDER BY b.checkin_date, b.id`,
    args: [everything(userId), userId, to, from, ...properties.map((p) => Number(p.id))],
  })).rows as any[];
}

/** Times are sometimes stored with seconds. */
const current = (row: any, field: string) => (field.endsWith('_time') ? row[field]?.slice(0, 5) : row[field]) ?? null;

const cents = (n: number) => Math.round(n * 100) / 100;

/** Phone and email stay out: the assistant does not need them to answer. */
const summary = (b: any) => ({
  id: Number(b.id), property_id: Number(b.property_id), property: b.property_name, guest: b.guest_name || null,
  checkin: b.checkin_date, checkout: b.checkout_date, nights: nightsBetween(b.checkin_date, b.checkout_date),
  checkin_time: b.checkin_time ?? null, checkout_time: b.checkout_time ?? null,
  adults: b.adults ?? null, children: b.children ?? null,
  channel: b.channel_name || b.source || null, price: b.price ?? null,
  ...(isBlock(b) ? { owner_block: true } : {}), ...(isCancelled(b) ? { cancelled: true } : {}),
});

// --- Reading ---

type Run = (userId: string, input: any) => Promise<ToolOutcome>;

const listProperties: Run = async (userId) => ({
  result: (await ownProperties(userId)).map((p) => ({
    id: Number(p.id), name: p.name, address: p.address, checkin_time: p.checkin_time, checkout_time: p.checkout_time,
    cleaning_mins: p.cleaning_mins, cleaning_rate: p.rate, cleaning_rate_sunday: p.sunday_rate,
    active: p.enabled === null || p.enabled === undefined || Number(p.enabled) !== 0,
  })),
});

const findBookings: Run = async (userId, input) => {
  const { from, to } = period(input);
  const all = await overlapping(userId, from, to, await ownProperties(userId, input.property_id));
  const guest = typeof input.guest === 'string' ? input.guest.trim().toLowerCase() : '';
  // Same list as in the app: without the unpriced copies of a calendar feed, but with the owner's blocks.
  const stays = new Set(guestStays(all));
  const found = all
    .filter((b) => (isCancelled(b) ? input.include_cancelled === true : stays.has(b) || isBlock(b)))
    .filter((b) => !guest || String(b.guest_name || '').toLowerCase().includes(guest));
  return { result: { count: found.length, bookings: found.slice(0, MAX_ROWS).map(summary), ...(found.length > MAX_ROWS ? { note: `Only the first ${MAX_ROWS} are shown.` } : {}) } };
};

const getBooking: Run = async (userId, input) => {
  const b = await oneBooking(userId, input.booking_id);
  const cleaning = await cleaningAfter(b);
  return {
    result: {
      ...summary(b), language: b.language ?? null, notice: b.notice ?? null, price_paid: Boolean(b.price_paid),
      deposit: b.deposit ?? null, deposit_paid: Boolean(b.deposit_paid), cleaning: cleaning ? { date: cleaning.date, status: cleaning.status, cleaner: cleaning.cleaner_name } : null,
    },
  };
};

const getResults: Run = async (userId, input) => {
  const { from, to } = period(input);
  const properties = await ownProperties(userId, input.property_id);
  const stays = guestStays(await overlapping(userId, from, to, properties));
  const days = nightsBetween(from, to);
  const payments = properties.length ? (await db.execute({
    sql: `SELECT ct.property_id, SUM(p.amount) AS total FROM payment p JOIN cleaning_task ct ON ct.id = p.task_id
          WHERE ct.date >= ? AND ct.date < ? AND ct.property_id IN (${properties.map(() => '?').join(', ')}) GROUP BY ct.property_id`,
    args: [from, to, ...properties.map((p) => Number(p.id))],
  })).rows as any[] : [];
  const cost = new Map(payments.map((p) => [Number(p.property_id), Number(p.total) || 0]));
  const totals = (list: any[], homes: number, cleaning?: number) => {
    const nights = list.reduce((n, b) => n + nightsInPeriod(b, from, to), 0);
    return {
      stays: list.length, nights,
      ...(homes ? { occupancy_percent: Math.min(100, Math.round((nights / (homes * days)) * 100)) } : {}),
      revenue: cents(list.reduce((n, b) => n + revenueInPeriod(b, from, to), 0)),
      average_price_per_night: averageRate(list, from, to),
      ...(cleaning === undefined ? {} : { cleaning_cost: cents(cleaning) }),
    };
  };
  const channels = [...new Set(stays.map((b) => String(b.channel_name || b.source || 'unknown')))];
  const unpriced = stays.filter((b) => !b.price).length;
  return {
    result: {
      from, to, currency: 'EUR',
      total: totals(stays, properties.length, [...cost.values()].reduce((a, b) => a + b, 0)),
      by_property: properties.map((p) => ({
        property_id: Number(p.id), property: p.name,
        ...totals(stays.filter((b) => Number(b.property_id) === Number(p.id)), 1, cost.get(Number(p.id)) ?? 0),
      })),
      by_channel: channels.map((name) => ({ channel: name, ...totals(stays.filter((b) => String(b.channel_name || b.source || 'unknown') === name), 0) })),
      ...(unpriced ? { note: `${unpriced} stay(s) have no known price, so revenue is incomplete.` } : {}),
    },
  };
};

const listCleanings: Run = async (userId, input) => {
  const { from, to } = period(input);
  if (input.property_id !== undefined) await oneProperty(userId, input.property_id);
  const rows = (await db.execute({
    sql: `SELECT ct.date, p.name AS property, cl.name AS cleaner, ct.status, ct.rate
          FROM cleaning_task ct JOIN property p ON p.id = ct.property_id LEFT JOIN cleaner cl ON cl.id = ct.assigned_to
          WHERE (? OR p.user_id = ?) AND ct.date >= ? AND ct.date < ? AND (? IS NULL OR p.id = ?)
          ORDER BY ct.date, ct.id`,
    args: [everything(userId), userId, from, to, input.property_id ?? null, input.property_id ?? null],
  })).rows;
  return { result: { count: rows.length, cleanings: rows.slice(0, MAX_ROWS).map((r) => ({ ...r })) } };
};

const listCleanerPayments: Run = async (userId, input) => {
  const rows = (await db.execute({
    sql: `SELECT cl.name AS cleaner, pr.name AS property, ct.date, p.amount, p.paid, p.paid_at
          FROM payment p LEFT JOIN cleaner cl ON cl.id = p.cleaner_id
          LEFT JOIN cleaning_task ct ON ct.id = p.task_id LEFT JOIN property pr ON pr.id = ct.property_id
          WHERE (? OR COALESCE(pr.user_id, cl.owner_id) = ?) ORDER BY ct.date DESC, p.id DESC`,
    args: [everything(userId), userId],
  })).rows as any[];
  const total = (list: any[]) => cents(list.reduce((n, p) => n + (Number(p.amount) || 0), 0));
  const unpaid = rows.filter((p) => !p.paid);
  const shown = input.unpaid_only === true ? unpaid : rows;
  return {
    result: {
      currency: 'EUR', unpaid_total: total(unpaid), paid_total: total(rows.filter((p) => p.paid)), count: shown.length,
      payments: shown.slice(0, MAX_ROWS).map((p) => ({ ...p, paid: Boolean(p.paid) })),
    },
  };
};

const getPrices: Run = async (userId, input) => {
  const { from, to } = period(input);
  const property = await oneProperty(userId, input.property_id);
  const last = (await db.execute({ sql: 'SELECT MAX(snapshot_date) AS day FROM pricing_run WHERE property_id = ?', args: [Number(property.id)] })).rows[0] as any;
  const shadow = last?.day ? await loadShadow(Number(property.id), String(last.day)) : null;
  if (!shadow) throw new ToolError('No prices are stored for this property yet. The owner can open the Prices page to compute them.');
  const nights = shadow.nights.filter((n) => n.date >= from && n.date < to);
  return {
    result: {
      property: property.name, currency: 'EUR', computed_on: shadow.snapshot_date, kozy_limits: shadow.rails, sending_to_smoobu: await pushMode(Number(property.id)),
      nights: nights.slice(0, MAX_PRICE_NIGHTS).map((n) => ({
        date: n.date, free: n.available, price_now: n.now, min_stay: n.now_min_stay, kozy: n.kozy, pricelabs: n.pricelabs, market_median: n.market_p50,
      })),
      ...(nights.length > MAX_PRICE_NIGHTS ? { note: `Only the first ${MAX_PRICE_NIGHTS} nights are shown.` } : {}),
    },
  };
};

const listGuestConversations: Run = async (userId) => {
  const { conversations } = await listConversations(userId);
  return { result: conversations.map((c) => ({ guest: c.guestName, property: c.propertyName, last_message: c.lastMessage, last_at: c.lastAt, needs_reply: c.needsReply })) };
};

const readGuestMessages: Run = async (userId, input) => {
  const booking = await oneBooking(userId, input.booking_id);
  const { messages } = await getThread(userId, String(booking.id));
  return {
    result: {
      guest: booking.guest_name, property: booking.property_name, total: messages.length,
      messages: messages.slice(-MAX_MESSAGES).map((m) => ({ from: m.from, text: m.text.slice(0, MAX_MESSAGE_LENGTH) })),
    },
  };
};

// --- Changing: proposals only ---

/** What the model reads back. The current values of private fields (phone) are for the screen only. */
function propose(proposal: Proposal): ToolOutcome {
  if (!proposal.changes.length) throw new ToolError('These values are already the current ones: nothing to change.');
  return { result: { status: 'waiting_for_owner', message: 'Shown to the owner with a Confirm button. Not changed yet.', fields: proposal.changes.map((c) => c.field) }, proposal };
}

/** Zero-width and text-direction characters: they would make the card differ from what is saved. */
const INVISIBLE = /[\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;

const proposeBookingChange: Run = async (userId, input) => {
  const { booking_id, ...values } = input;
  if (typeof values.notice === 'string') values.notice = values.notice.replace(INVISIBLE, '');
  const booking = await oneBooking(userId, booking_id);
  if (!booking.reference_id) throw new ToolError('This booking does not come from Smoobu, so it cannot be changed here.');
  const wrong = Object.entries(values).filter(([k, v]) => !Object.hasOwn(VALID, k) || !VALID[k as keyof typeof VALID](v)).map(([k]) => k);
  if (wrong.length) throw new ToolError(`Not valid or not editable: ${wrong.join(', ')}.`);
  const changes = (Object.entries(values) as [string, string | number][])
    .map(([field, v]) => ({ field, before: current(booking, field), after: typeof v === 'string' ? v.trim() : v }))
    .filter((c) => c.after !== (c.before ?? (c.field === 'children' ? 0 : '')));
  const title = [booking.guest_name, booking.property_name, `${booking.checkin_date} → ${booking.checkout_date}`].filter(Boolean).join(' · ');
  return propose({ kind: 'booking', id: Number(booking.id), title, changes });
};

/** The property settings the assistant may propose, and PATCH /api/properties/:id accepts. */
export const PROPERTY_FIELDS: Record<string, (v: unknown) => boolean> = {
  checkin_time: VALID.checkin_time,
  checkout_time: VALID.checkout_time,
  cleaning_mins: (v) => Number.isInteger(v) && (v as number) >= 15 && (v as number) <= 720,
};

const proposePropertyChange: Run = async (userId, input) => {
  const { property_id, ...values } = input;
  const property = await oneProperty(userId, property_id);
  const wrong = Object.entries(values).filter(([k, v]) => !Object.hasOwn(PROPERTY_FIELDS, k) || !PROPERTY_FIELDS[k](v)).map(([k]) => k);
  if (wrong.length) throw new ToolError(`Not valid or not editable: ${wrong.join(', ')}.`);
  const changes = (Object.entries(values) as [string, string | number][])
    .map(([field, after]) => ({ field, before: current(property, field), after })).filter((c) => c.after !== c.before);
  return propose({ kind: 'property', id: Number(property.id), title: String(property.name), changes });
};

const proposePriceLimits: Run = async (userId, input) => {
  const property = await oneProperty(userId, input.property_id);
  if (!property.smoobu_apartment_id) throw new ToolError('This property is not linked to Smoobu, so it has no Kozy prices.');
  const { base, min, max } = input;
  if (![base, min, max].every((v) => Number.isInteger(v) && v >= 10 && v <= 10_000) || min > base || max < base) {
    throw new ToolError('base, min and max must be whole euros from 10 to 10000, with min ≤ base ≤ max.');
  }
  const { rails: before } = await savedSettings(Number(property.id));
  if (before && before.base === base && before.min === min && before.max === max) return propose({ kind: 'price_limits', id: Number(property.id), title: '', changes: [] });
  // The route saves the three together, so all three are shown.
  return propose({
    kind: 'price_limits', id: Number(property.id), title: String(property.name),
    live: await pushMode(Number(property.id)) === 'live',
    changes: (['base', 'min', 'max'] as const).map((field) => ({ field, before: before?.[field] ?? null, after: input[field] })),
  });
};

/** Public law: the same for every owner. */
const readLaw = (name: string): Run => async (_userId, input) => {
  const found = runLawTool(LAW, name, input);
  if (!found || 'error' in found) throw new ToolError(found?.error ?? 'Unknown tool.');
  return { result: found.result };
};

const RUN: Record<string, Run> = {
  list_properties: listProperties, find_bookings: findBookings, get_booking: getBooking, get_results: getResults,
  list_cleanings: listCleanings, list_cleaner_payments: listCleanerPayments, get_prices: getPrices,
  list_guest_conversations: listGuestConversations, read_guest_messages: readGuestMessages,
  propose_booking_change: proposeBookingChange, propose_property_change: proposePropertyChange, propose_price_limits: proposePriceLimits,
  search_law: readLaw('search_law'), get_law_article: readLaw('get_law_article'),
};

/** Runs one tool for this owner. A failure comes back as text for the model, never as an exception. */
export async function runTool(userId: string, name: string, input: unknown): Promise<{ content: string; isError: boolean; proposal?: Proposal }> {
  try {
    if (!Object.hasOwn(RUN, name)) throw new ToolError('Unknown tool.');
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ToolError('The arguments must be a JSON object.');
    const { result, proposal } = await RUN[name](userId, input);
    return { content: JSON.stringify(result), isError: false, proposal };
  } catch (e) {
    if (e instanceof ToolError) return { content: e.message, isError: true };
    if (e instanceof MessagingError) return { content: `Guest messages could not be read (${e.code}).`, isError: true };
    console.error(`Assistant tool ${name} failed:`, e);
    return { content: 'This information could not be read.', isError: true };
  }
}

export const today = () => parisClock(new Date()).date;
