import db from '../db.js';
import { smoobuFetch, type SmoobuCredentials } from '../smoobu-client.js';
import {
  MessagingError, ownedApartments, ownedReservation, requireCredentials, resolveBookingId, smoobuGet,
} from './access.js';

/**
 * Guest inbox over the Smoobu API (docs.smoobu.com: Get Message Threads, Get Messages, Send Message to Guest).
 * Nothing is stored except one message_log row per send. Smoobu gives no date per message and no unread flag per
 * thread, so the list shows the date of the latest message and works out "needs reply" from who wrote last.
 */

interface SmoobuThreads {
  page_count?: number;
  threads?: {
    booking?: { id: number; guest_name?: string };
    apartment?: { id: number; name?: string };
    latest_message?: { id: number; text_content?: string; html_content?: string; created_at?: string };
  }[];
}
interface SmoobuMessages {
  page_count?: number;
  // The docs name the HTML field messageHtml in the example and htmlMessage in the table.
  messages?: { id: number; subject?: string; message?: string; messageHtml?: string; htmlMessage?: string; type: number }[];
}

export interface InboxMessage { id: number; from: 'guest' | 'host'; text: string }

const THREADS_PER_PAGE = 20;
const LIST_TTL_MS = 45_000;
const MAX_THREAD_PAGES = 10;
const PARALLEL = 5;
export const MAX_TEXT = 10_000;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Readable text from message HTML. The result is shown as text, never as HTML. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<br\s*\/?>\s*|<\/(p|div|li|tr|h[1-6])>\s*/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
      const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const readable = (text?: string, html?: string) => text?.trim() || htmlToText(html || '');

/** Oldest first. The docs do not state an order, so sort by message id. */
function toMessages(pages: SmoobuMessages[]): InboxMessage[] {
  const byId = new Map<number, InboxMessage>();
  for (const m of pages.flatMap((p) => p.messages || [])) {
    byId.set(Number(m.id), {
      id: Number(m.id), from: Number(m.type) === 1 ? 'guest' : 'host', text: readable(m.message, m.messageHtml || m.htmlMessage),
    });
  }
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

const messagesPage = (creds: SmoobuCredentials, bookingId: number, page: number) =>
  smoobuGet<SmoobuMessages>(creds, `/api/reservations/${bookingId}/messages?onlyRelatedToGuest=true&page=${page}`);

const squash = (s: string) => s.replace(/\s+/g, '');

/** The latest guest message still waiting for an answer. Kozy's own automatic messages do not count as one. */
export function unansweredMessage(messages: InboxMessage[], automaticBodies: string[]): InboxMessage | null {
  const automatic = new Set(automaticBodies.map(squash));
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].from === 'guest') return messages[i];
    if (!automatic.has(squash(messages[i].text))) return null;
  }
  return null;
}

export const needsReply = (messages: InboxMessage[], automaticBodies: string[]) => unansweredMessage(messages, automaticBodies) !== null;

async function automaticBodies(userId: string, bookingIds: number[]): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  if (!bookingIds.length) return out;
  const rows = (await db.execute({
    sql: `SELECT smoobu_booking_id, body FROM message_log WHERE user_id = ? AND mode = 'live' AND status = 'sent' AND body IS NOT NULL
          AND smoobu_booking_id IN (${bookingIds.map(() => '?').join(',')})`,
    args: [userId, ...bookingIds],
  })).rows as any[];
  for (const r of rows) {
    const id = Number(r.smoobu_booking_id);
    out.set(id, [...(out.get(id) || []), String(r.body)]);
  }
  return out;
}

// Per-instance memory caches, keyed by owner. Lists live for seconds; the tail of a conversation is reused until
// Smoobu reports a newer latest message, so a page load normally costs one Smoobu call.
const listCache = new Map<string, { at: number; value: { conversations: Conversation[]; pageCount: number } }>();
const tailCache = new Map<string, { latestId: number; messages: InboxMessage[] }>();
const MAX_CACHED = 500;

function remember<T>(cache: Map<string, T>, key: string, value: T) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
}

function forget(userId: string, bookingId: number) {
  for (const key of listCache.keys()) if (key.startsWith(`${userId}:`)) listCache.delete(key);
  tailCache.delete(`${userId}:${bookingId}`);
}

export function clearInboxCache() {
  listCache.clear();
  tailCache.clear();
}

async function conversationTail(userId: string, creds: SmoobuCredentials, bookingId: number, latestId: number) {
  const key = `${userId}:${bookingId}`;
  const hit = tailCache.get(key);
  if (hit?.latestId === latestId) return hit.messages;
  const first = await messagesPage(creds, bookingId, 1);
  const pages = [first];
  const pageCount = Number(first.page_count) || 1;
  if (pageCount > 1 && !first.messages?.some((m) => Number(m.id) === latestId)) pages.push(await messagesPage(creds, bookingId, pageCount));
  const messages = toMessages(pages);
  remember(tailCache, key, { latestId, messages });
  return messages;
}

export interface Conversation {
  bookingId: number;
  guestName: string;
  propertyName: string;
  lastMessage: string;
  lastAt: string | null; // as Smoobu gives it: 'YYYY-MM-DD HH:MM:SS'
  needsReply: boolean | null; // null: Smoobu did not say who wrote last
}

/** Needs a reply first, then newest first. */
function byUrgency(a: Conversation, b: Conversation): number {
  return Number(b.needsReply === true) - Number(a.needsReply === true) || (b.lastAt || '').localeCompare(a.lastAt || '');
}

export async function listConversations(userId: string, page = 1, refresh = false) {
  const creds = await requireCredentials(userId);
  const cacheKey = `${userId}:${page}`;
  const hit = listCache.get(cacheKey);
  if (hit && !refresh && Date.now() - hit.at < LIST_TTL_MS) return { page, ...hit.value };

  const apartments = await ownedApartments(userId);
  const data = await smoobuGet<SmoobuThreads>(creds, `/api/threads?page_number=${page}&page_size=${THREADS_PER_PAGE}`);
  const threads = (data.threads || []).filter((t) => t.booking?.id && apartments.has(Number(t.apartment?.id)));
  const automatic = await automaticBodies(userId, threads.map((t) => Number(t.booking!.id)));

  const conversations: Conversation[] = [];
  const queue = [...threads];
  let paused = false; // rate limited: leave the rest unknown instead of pushing on
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      const bookingId = Number(t.booking!.id);
      let reply: boolean | null = null;
      let question: string | undefined; // previewed instead of an automatic message sent after it
      if (!paused) {
        try {
          const tail = await conversationTail(userId, creds, bookingId, Number(t.latest_message?.id));
          const waiting = unansweredMessage(tail, automatic.get(bookingId) || []);
          reply = waiting !== null;
          question = waiting?.text;
        } catch (e) {
          if (!(e instanceof MessagingError)) throw e;
          if (e.code === 'smoobu_rate_limit') paused = true;
        }
      }
      conversations.push({
        bookingId,
        guestName: t.booking!.guest_name || '',
        propertyName: apartments.get(Number(t.apartment!.id))!,
        lastMessage: (question ?? readable(t.latest_message?.text_content, t.latest_message?.html_content)).replace(/\s+/g, ' ').slice(0, 200),
        lastAt: t.latest_message?.created_at || null,
        needsReply: reply,
      });
    }
  }));
  const value = { conversations: conversations.sort(byUrgency), pageCount: Number(data.page_count) || 1 };
  if (conversations.every((c) => c.needsReply !== null)) remember(listCache, cacheKey, { at: Date.now(), value });
  return { page, ...value };
}

export async function getThread(userId: string, ref: string) {
  const creds = await requireCredentials(userId);
  const bookingId = await resolveBookingId(userId, creds, ref);
  const { reservation: r, propertyName } = await ownedReservation(userId, creds, bookingId);

  const first = await messagesPage(creds, bookingId, 1);
  const pageCount = Number(first.page_count) || 1;
  let rest = Array.from({ length: pageCount - 1 }, (_, i) => i + 2);
  const truncated = pageCount > MAX_THREAD_PAGES;
  // Very long conversation: both ends, so the newest messages are there whichever way Smoobu sorts.
  if (truncated) rest = rest.filter((p) => p <= MAX_THREAD_PAGES / 2 || p > pageCount - MAX_THREAD_PAGES / 2);
  const pages = [first];
  while (rest.length) pages.push(...await Promise.all(rest.splice(0, PARALLEL).map((p) => messagesPage(creds, bookingId, p))));

  return {
    booking: {
      bookingId, guestName: r['guest-name'] || '', propertyName, channel: r.channel?.name || '',
      arrival: r.arrival, departure: r.departure,
    },
    messages: toMessages(pages),
    truncated,
  };
}

export type SendOutcome = 'sent' | 'failed' | 'unknown';

/**
 * Send one text to one guest. The message_log row, unique per booking and requestId, is claimed before Smoobu is
 * called: a repeated request returns the first outcome and never sends again. 'unknown' means Smoobu may have
 * accepted the message (timeout, lost connection, 5xx).
 */
export async function sendManualReply(userId: string, ref: string, input: {
  text?: unknown; requestId?: unknown; subject?: unknown; templateKey?: unknown;
}): Promise<{ bookingId: number; outcome: SendOutcome; error: string | null }> {
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text) throw new MessagingError('empty_text', 400, 'Message text is required');
  if (text.length > MAX_TEXT) throw new MessagingError('text_too_long', 400, `Message is longer than ${MAX_TEXT} characters`);
  const requestId = typeof input.requestId === 'string' ? input.requestId : '';
  if (!/^[A-Za-z0-9-]{8,64}$/.test(requestId)) throw new MessagingError('invalid_request', 400, 'requestId is required');
  const subject = typeof input.subject === 'string' && input.subject.trim() ? input.subject.trim() : undefined;
  const templateKey = typeof input.templateKey === 'string' && /^[a-z_]{1,40}$/.test(input.templateKey) ? input.templateKey : 'manual';
  if (!/^\d+$/.test(ref)) throw new MessagingError('booking_not_found', 404, 'Booking not found');

  const creds = await requireCredentials(userId);
  const bookingId = Number(ref);
  const { reservation: r } = await ownedReservation(userId, creds, bookingId);

  const logKey = `${templateKey}:${requestId}`;
  const claim = await db.execute({
    sql: `INSERT INTO message_log (user_id, smoobu_booking_id, template_key, mode, status, channel, apartment_id, guest_name, lang, send_at, body)
          VALUES (?, ?, ?, 'reply', 'unknown', ?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_id, smoobu_booking_id, template_key, mode) DO NOTHING`,
    args: [userId, bookingId, logKey, r.channel?.name || null, r.apartment?.id ?? null, r['guest-name'] || null, r.language || null,
      new Date().toISOString(), text],
  });
  if (!claim.rowsAffected) {
    const row = (await db.execute({
      sql: "SELECT status, error FROM message_log WHERE user_id = ? AND smoobu_booking_id = ? AND template_key = ? AND mode = 'reply'",
      args: [userId, bookingId, logKey],
    })).rows[0] as any;
    return { bookingId, outcome: row.status as SendOutcome, error: row.error ?? null };
  }

  let outcome: SendOutcome, error: string | null = null;
  try {
    const res = await smoobuFetch(creds, `/api/reservations/${bookingId}/messages/send-message-to-guest`, {
      method: 'POST', body: { subject, messageBody: text }, signal: AbortSignal.timeout(20_000),
    });
    outcome = res.ok ? 'sent' : res.status >= 500 ? 'unknown' : 'failed';
    if (!res.ok) error = `${res.status} ${(await res.text().catch(() => '')).slice(0, 300)}`.trim();
  } catch {
    outcome = 'unknown';
    error = 'No answer from Smoobu';
  }
  await db.execute({
    sql: "UPDATE message_log SET status = ?, error = ? WHERE user_id = ? AND smoobu_booking_id = ? AND template_key = ? AND mode = 'reply'",
    args: [outcome, error, userId, bookingId, logKey],
  });
  forget(userId, bookingId);
  return { bookingId, outcome, error };
}
