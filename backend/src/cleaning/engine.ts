import crypto from 'crypto';
import db from '../db.js';
import { decryptApiKey } from '../encryption.js';
import { parseSmoobuCredentials } from '../smoobu-client.js';
import { fetchSmoobuBookings } from '../smoobu-sync.js';
import { addDays, parisToUtc, type Lang } from '../messaging/schedule.js';
import {
  creditLine, deltaMessage, diffTasks, mergeSnapshot, planDelta, planningMessage, planTasks, reminderMessage, snapshotOf, topUpDates,
  type ExistingTask, type PlanningRow, type PlanSnapshot, type StayForCleaning,
  isKozyBlock,
} from './plan.js';

export type CleanerMode = 'off' | 'dry_run' | 'live';

const MODE_KEY = 'cleaner_messages_mode';
const TEST_PHONE_KEY = 'cleaner_messages_test_phone';
const HORIZON_DAYS = 60; // tasks are kept this far ahead
const WINDOW_DAYS = 21; // a planning shows today + the next 3 weeks
const SEND_HOUR = 19; // Paris: Sunday planning, and the day's changes in one message
const REMINDER_HOUR = 20; // Paris: "Petit rappel demain intervention en haut" the evening before
/** Paris: once a day from this hour, each cleaner gets what changed in her plan since she was last told (if anything). */
export const DAILY_HOUR = 8;
/** The daily pass looks this far ahead: longer than the 3-week planning, so no date falls between the two. */
export const DAILY_HORIZON_DAYS = 30;
export type DailyPlanMode = 'delta' | 'full';
/** 'delta': only the dates added / cancelled; 'full': the whole list over DAILY_HORIZON_DAYS, like planningMessage. */
export const DAILY_PLAN_MODE: DailyPlanMode = 'delta';
const APP_URL = process.env.KOZY_APP_URL || 'https://kozy-steel.vercel.app';

export async function getCleanerMode(userId: string): Promise<CleanerMode> {
  const row = (await db.execute({ sql: 'SELECT value FROM user_settings WHERE user_id = ? AND key = ?', args: [userId, MODE_KEY] })).rows[0] as any;
  return (row?.value as CleanerMode) || 'dry_run';
}

export async function setCleanerMode(userId: string, mode: CleanerMode) {
  await db.execute({
    sql: `INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, datetime('now'))
          ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [userId, MODE_KEY, mode],
  });
}

/** While set, every live message goes to this number (the owner's), headed with the cleaner's name. */
export async function getTestPhone(userId: string): Promise<string | null> {
  const row = (await db.execute({ sql: 'SELECT value FROM user_settings WHERE user_id = ? AND key = ?', args: [userId, TEST_PHONE_KEY] })).rows[0] as any;
  return row?.value || null;
}

export async function setTestPhone(userId: string, phone: string | null) {
  await db.execute({
    sql: `INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, datetime('now'))
          ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [userId, TEST_PHONE_KEY, phone],
  });
}

/** A cleaner belongs to the owner who added her ('dev-user' = local dev, sees all). */
export async function ownsCleaner(userId: string, cleanerId: number): Promise<boolean> {
  if (userId === 'dev-user') return true;
  return (await db.execute({ sql: 'SELECT 1 FROM cleaner WHERE id = ? AND owner_id = ?', args: [cleanerId, userId] })).rows.length > 0;
}

/** Paris wall clock: date, hour, weekday (0 = Sunday). */
export function parisClock(now: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', weekday: 'short',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  return { date, hour: Number(get('hour')), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')) };
}

/** Schedule page link for a cleaner; creates the token on first use. */
export async function cleanerLink(cleanerId: number): Promise<string> {
  const row = (await db.execute({ sql: 'SELECT link_token FROM cleaner WHERE id = ?', args: [cleanerId] })).rows[0] as any;
  let token = row?.link_token as string | null;
  if (!token) {
    token = crypto.randomBytes(16).toString('hex');
    await db.execute({ sql: 'UPDATE cleaner SET link_token = ? WHERE id = ?', args: [token, cleanerId] });
  }
  return `${APP_URL}/s/${token}`;
}

interface Cleaner { id: number; name: string; phone: string | null; language: string | null }

const langOf = (c: Cleaner): Lang => ((c.language || 'fr').startsWith('en') ? 'en' : 'fr');

/** The prepaid counter line ("9/12") for a cleaner paid by packs, or null. */
export async function cleanerCredit(userId: string, cleanerId: number, today: string): Promise<string | null> {
  const c = (await db.execute({ sql: 'SELECT credit_paid, credit_used, credit_as_of FROM cleaner WHERE id = ?', args: [cleanerId] })).rows[0] as any;
  if (c?.credit_paid == null) return null;
  const asOf = String(c.credit_as_of || today);
  const dates = ((await db.execute({
    sql: `SELECT ct.date FROM cleaning_task ct JOIN property p ON p.id = ct.property_id
          WHERE p.user_id = ? AND ct.assigned_to = ? AND ct.date > ? AND ct.date <= ?`,
    args: [userId, cleanerId, asOf, today],
  })).rows as any[]).map((r) => String(r.date));
  return creditLine({ paid: Number(c.credit_paid), used: Number(c.credit_used) || 0, asOf }, dates, today);
}

/** Counter line at the end of a planning: it moves after each cleaning, which alone is no reason to send. */
const COUNTER = /\n\d+\/\d+$/;

/** Ask for a planning to be sent: 'force' (owner's send now) > 'now' (change for today or tomorrow) > 'evening'. */
async function markDue(cleanerId: number | null, dates: (string | null | undefined)[], today: string) {
  if (!cleanerId) return;
  const inWindow = dates.filter((d): d is string => !!d && d >= today && d <= addDays(today, WINDOW_DAYS - 1));
  if (!inWindow.length) return; // beyond 3 weeks: the Sunday planning will show it in time
  const due = inWindow.some((d) => d <= addDays(today, 1)) ? 'now' : 'evening';
  await db.execute({
    sql: `UPDATE cleaner SET planning_due = CASE WHEN planning_due = 'force' THEN 'force'
          WHEN ? = 'now' OR planning_due = 'now' THEN 'now' ELSE 'evening' END WHERE id = ?`,
    args: [due, cleanerId],
  });
}

/** Dates in [from, to] per flat; a flat with fewer than 3 there gets its next dates after `to` (topUpDates). */
async function planFlats(userId: string, cleaner: Cleaner, from: string, to: string): Promise<PlanningRow[]> {
  const rows = (await db.execute({
    sql: `SELECT p.id, COALESCE(p.cleaning_label, p.name) AS label, p.cleaning_show_guests AS showGuests, ct.date, ct.next_guests AS guests
          FROM cleaning_task ct JOIN property p ON p.id = ct.property_id
          WHERE p.user_id = ? AND ct.assigned_to = ? AND ct.date >= ? ORDER BY p.id, ct.date`,
    args: [userId, cleaner.id, from],
  })).rows as any[];
  const byProperty = new Map<number, PlanningRow>();
  for (const r of rows) {
    if (!byProperty.has(Number(r.id))) byProperty.set(Number(r.id), { label: String(r.label), showGuests: Boolean(r.showGuests), tasks: [] });
    byProperty.get(Number(r.id))!.tasks.push({ date: String(r.date), guests: r.guests == null ? null : Number(r.guests) });
  }
  return [...byProperty.values()].map((f) => ({ ...f, tasks: topUpDates(f.tasks, to) })).filter((f) => f.tasks.length);
}

/** What the cleaner was last told (null: nothing yet under this mode). */
async function lastSnapshot(cleanerId: number, mode: CleanerMode): Promise<{ sentAt: string; plan: PlanSnapshot } | null> {
  const row = (await db.execute({ sql: 'SELECT sent_at, plan_json, mode FROM cleaner_plan_sent WHERE cleaner_id = ?', args: [cleanerId] })).rows[0] as any;
  if (!row || row.mode !== mode) return null;
  return { sentAt: String(row.sent_at), plan: JSON.parse(String(row.plan_json)) };
}

/** With every planning queued: the dates it showed (+ earlier-told dates beyond its window) become what she knows. */
async function saveSnapshot(cleanerId: number, mode: CleanerMode, flats: PlanningRow[], windowEnd: string, today: string, now: Date) {
  const prev = await lastSnapshot(cleanerId, mode);
  const plan = mergeSnapshot(prev?.plan ?? null, snapshotOf(flats), windowEnd, today);
  await db.execute({
    sql: `INSERT INTO cleaner_plan_sent (cleaner_id, sent_at, plan_json, mode) VALUES (?, ?, ?, ?)
          ON CONFLICT(cleaner_id) DO UPDATE SET sent_at = excluded.sent_at, plan_json = excluded.plan_json, mode = excluded.mode`,
    args: [cleanerId, now.toISOString(), JSON.stringify(plan), mode],
  });
}

/**
 * One tick for one owner (every 10 min): rebuild tasks from Smoobu (one per guest check-out, next arrival as the
 * deadline, open tasks follow the property's primary cleaner), then send plannings (today + 3 weeks):
 * - Sunday 19:00: every cleaner;
 * - a change inside the 3 weeks: one planning at 19:00 that day, however many bookings changed;
 * - a change for today or tomorrow: at once;
 * - every day from 08:00 (not Sunday): what changed over the next 30 days since she was last told, if anything.
 */
export async function runCleaning(userId: string, now = new Date()) {
  const mode = await getCleanerMode(userId);
  const testPhone = await getTestPhone(userId);
  const user = (await db.execute({ sql: 'SELECT smoobu_api_key_encrypted FROM user WHERE id = ?', args: [userId] })).rows[0] as any;
  if (!user?.smoobu_api_key_encrypted) return { userId, mode, error: 'no Smoobu key' };
  const creds = parseSmoobuCredentials(decryptApiKey(user.smoobu_api_key_encrypted));
  const reservations = await fetchSmoobuBookings(creds);

  const { date: today, hour, weekday } = parisClock(now);
  const horizon = addDays(today, HORIZON_DAYS);
  const props = (await db.execute({
    sql: `SELECT id, name, smoobu_apartment_id, checkout_time, checkin_time, rate, sunday_rate FROM property
          WHERE user_id = ? AND enabled = 1 AND smoobu_apartment_id IS NOT NULL`,
    args: [userId],
  })).rows as any[];
  const summary: any[] = [];

  for (const p of props) {
    const stays: StayForCleaning[] = reservations
      .filter((r) => r.apartment?.id === Number(p.smoobu_apartment_id))
      .map((r) => ({
        ref: String(r.id), apartmentId: r.apartment.id, arrival: r.arrival, departure: r.departure,
        checkIn: r['check-in'] || null, checkOut: r['check-out'] || null,
        guests: (Number(r.adults) || 0) + (Number(r.children) || 0),
        isBlocked: Boolean(r['is-blocked-booking']) || isKozyBlock(r), cancelled: r.type === 'cancellation',
      }));
    const planned = planTasks(stays, today, horizon, { checkIn: p.checkin_time || '16:00', checkOut: p.checkout_time || '12:00' });
    const existingRows = (await db.execute({
      sql: `SELECT id, booking_ref, date, status, assigned_to, next_arrival, next_checkin FROM cleaning_task
            WHERE property_id = ? AND booking_ref IS NOT NULL AND date >= ?`,
      args: [p.id, today],
    })).rows as any[];
    const existing: ExistingTask[] = existingRows.map((t) => ({
      id: Number(t.id), bookingRef: String(t.booking_ref), date: String(t.date), status: String(t.status),
      nextArrival: t.next_arrival ?? null, nextCheckIn: t.next_checkin ?? null,
    }));
    // A failed or empty Smoobu answer must not cancel the whole schedule.
    if (!planned.length && existing.length > 1) {
      summary.push({ property: p.id, skipped: 'no stays from Smoobu, kept existing tasks' });
      continue;
    }
    const primary = ((await db.execute({
      sql: "SELECT cleaner_id FROM property_cleaner WHERE property_id = ? ORDER BY role = 'primary' DESC LIMIT 1", args: [p.id],
    })).rows[0] as any)?.cleaner_id ?? null;

    const changes = diffTasks(existing, planned);
    for (const ch of changes) {
      const t = ch.task as any;
      const owner = ch.kind === 'new' ? primary
        : existingRows.find((r) => String(r.booking_ref) === String(t.bookingRef))?.assigned_to ?? null;
      await markDue(owner == null ? null : Number(owner), [t.date, ch.from], today);
      if (ch.kind === 'cancelled') {
        await db.execute({ sql: 'DELETE FROM cleaning_task WHERE id = ?', args: [t.id] });
      } else if (ch.kind === 'new') {
        const sunday = new Date(`${t.date}T12:00:00Z`).getUTCDay() === 0;
        await db.execute({
          sql: `INSERT INTO cleaning_task (property_id, date, status, assigned_to, rate, booking_ref, start_time, next_arrival, next_checkin, next_guests)
                VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`,
          args: [p.id, t.date, primary, sunday ? p.sunday_rate ?? p.rate : p.rate, t.bookingRef, t.start, t.nextArrival, t.nextCheckIn, t.nextGuests],
        });
      } else {
        await db.execute({
          sql: `UPDATE cleaning_task SET date = ?, start_time = ?, next_arrival = ?, next_checkin = ?, next_guests = ?
                WHERE property_id = ? AND booking_ref = ?`,
          args: [t.date, t.start, t.nextArrival, t.nextCheckIn, t.nextGuests, p.id, t.bookingRef],
        });
      }
    }
    // Open tasks follow the property's primary cleaner (added later, or changed): both cleaners hear about it.
    const moving = primary ? (await db.execute({
      sql: `SELECT date, assigned_to FROM cleaning_task WHERE property_id = ? AND booking_ref IS NOT NULL AND date >= ?
            AND status = 'pending' AND (assigned_to IS NULL OR assigned_to != ?)`,
      args: [p.id, today, primary],
    })).rows as any[] : [];
    for (const m of moving) {
      await markDue(Number(primary), [m.date], today);
      await markDue(m.assigned_to == null ? null : Number(m.assigned_to), [m.date], today);
    }
    const reassigned = primary ? Number((await db.execute({
      sql: `UPDATE cleaning_task SET assigned_to = ? WHERE property_id = ? AND booking_ref IS NOT NULL AND date >= ?
            AND status = 'pending' AND (assigned_to IS NULL OR assigned_to != ?)`,
      args: [primary, p.id, today, primary],
    })).rowsAffected) : 0;
    summary.push({ property: p.id, planned: planned.length, changes: changes.length, reassigned });
  }

  const messages = await sendPlannings(userId, now, mode, testPhone);
  return { userId, mode, testPhone: Boolean(testPhone), today, weekly: weekday === 0 && hour >= SEND_HOUR, properties: summary, messages };
}

/**
 * Plannings and evening reminders for one owner's cleaners; returns how many messages were written.
 * Sunday 19:00: every cleaner with dates to show gets the next 3 weeks, once. The week stamp
 * (cleaner.planning_week_sent) is written in the same transaction as that message, and not before:
 * a failed insert is retried, and a cleaner with nothing to show is left unstamped so a booking
 * later the same Sunday still goes out.
 */
export async function sendPlannings(userId: string, now: Date, mode: CleanerMode, testPhone: string | null): Promise<number> {
  const { date: today, hour, weekday } = parisClock(now);
  const sunday = weekday === 0 && hour >= SEND_HOUR;
  const from = today, to = addDays(today, WINDOW_DAYS - 1);
  const cleaners = (await db.execute({
    sql: `SELECT DISTINCT c.id, c.name, c.phone, c.language, c.planning_due, c.planning_week_sent FROM cleaner c
          WHERE c.id IN (SELECT ct.assigned_to FROM cleaning_task ct JOIN property p ON p.id = ct.property_id WHERE p.user_id = ?)`,
    args: [userId],
  })).rows as any[];
  let messages = 0;
  for (const r of cleaners) {
    const due = r.planning_due as string | null;
    const weekly = sunday && r.planning_week_sent !== today; // this cleaner's Sunday planning, not sent yet
    const force = weekly || due === 'force'; // Sunday, or the owner's "send now"
    if (!force && !(due === 'now' || (due === 'evening' && hour >= SEND_HOUR))) continue;
    if (mode === 'off') continue;
    const c: Cleaner = { id: Number(r.id), name: String(r.name), phone: r.phone ?? null, language: r.language ?? null };
    const flats = await planFlats(userId, c, from, to);
    // No dates yet: do not stamp the week (and do not clear planning_due). Later ticks send nothing
    // until a date exists, then one planning — an empty cleaner is not texted every ten minutes.
    if (!flats.length) continue;
    const planning = planningMessage(flats, langOf(c));
    // The pack counter ("9/12") stays in the app; the owner writes it in the message himself (2026-11-10).
    const body = planning;
    const last = (await db.execute({
      sql: "SELECT body FROM cleaner_message WHERE user_id = ? AND cleaner_id = ? AND kind = 'planning' AND dedupe_key LIKE ? ORDER BY id DESC LIMIT 1",
      args: [userId, c.id, `${mode}:%`],
    })).rows[0] as any;
    // A change that leaves the planning as it was (e.g. guest count on a flat) sends nothing; Sunday always sends.
    if (!force && String(last?.body ?? '').replace(COUNTER, '') === planning) {
      await db.execute({ sql: 'UPDATE cleaner SET planning_due = NULL WHERE id = ?', args: [c.id] });
      continue;
    }
    const phone = testPhone || c.phone;
    const status = mode === 'dry_run' ? 'dry_run' : phone ? 'queued' : 'no_phone';
    // Redirected messages are headed with the cleaner's name when sent (outbox); the stored body stays clean.
    // The week is stamped only once this insert is stored. One transaction: a failure rolls both back.
    await db.batch([
      {
        sql: `INSERT INTO cleaner_message (user_id, cleaner_id, kind, dedupe_key, phone, body, status) VALUES (?, ?, 'planning', ?, ?, ?, ?)`,
        args: [userId, c.id, `${mode}:planning:${c.id}:${now.getTime()}`, phone, body, status],
      },
      {
        sql: `UPDATE cleaner SET planning_due = NULL${weekly ? ', planning_week_sent = ?' : ''} WHERE id = ?`,
        args: weekly ? [today, c.id] : [c.id],
      },
    ], 'write');
    await saveSnapshot(c.id, mode, flats, to, today, now);
    messages++;
  }
  messages += await dailyPlannings(userId, now, mode, testPhone);
  // Evening before each cleaning: one reminder per cleaner listing tomorrow's places, once.
  if (hour >= REMINDER_HOUR && mode !== 'off') {
    const tomorrow = addDays(today, 1);
    const rows = (await db.execute({
      sql: `SELECT c.id, c.name, c.phone, COALESCE(p.cleaning_place, 'en ' || lower(COALESCE(p.cleaning_label, p.name))) AS place
            FROM cleaning_task ct JOIN property p ON p.id = ct.property_id JOIN cleaner c ON c.id = ct.assigned_to
            WHERE p.user_id = ? AND ct.date = ? AND ct.status != 'done' ORDER BY c.id, p.id`,
      args: [userId, tomorrow],
    })).rows as any[];
    const byCleaner = new Map<number, { name: string; phone: string | null; places: string[] }>();
    for (const r of rows) {
      const e = byCleaner.get(Number(r.id)) ?? { name: String(r.name), phone: r.phone ?? null, places: [] as string[] };
      if (!e.places.includes(String(r.place))) e.places.push(String(r.place));
      byCleaner.set(Number(r.id), e);
    }
    for (const [id, e] of byCleaner) {
      const phone = testPhone || e.phone;
      const status = mode === 'dry_run' ? 'dry_run' : phone ? 'queued' : 'no_phone';
      const res = await db.execute({
        sql: `INSERT OR IGNORE INTO cleaner_message (user_id, cleaner_id, kind, dedupe_key, phone, body, status) VALUES (?, ?, 'reminder', ?, ?, ?, ?)`,
        args: [userId, id, `${mode}:j1:${id}:${tomorrow}`, phone, reminderMessage(e.name, e.places), status],
      });
      if (Number(res.rowsAffected) > 0) messages++;
    }
  }
  return messages;
}

/**
 * Daily planning (from DAILY_HOUR, once a day per cleaner): her plan over today + DAILY_HORIZON_DAYS against what she
 * was last told (cleaner_plan_sent). Same: nothing. Changed: the delta (or the full list, planMode 'full').
 * Her last planning is still queued: the full list, which replaces it (outbox), as a delta alone would make no sense.
 * Skipped for a cleaner who already had a planning queued today, and on Sunday (the weekly comes at 19:00).
 * Nothing stored yet (under this mode): record the current plan and send nothing. Right after deploy that
 * is every cleaner, and they already have this week's planning; a new cleaner hears hers on Sunday or send-now.
 */
export async function dailyPlannings(
  userId: string, now: Date, mode: CleanerMode, testPhone: string | null, planMode: DailyPlanMode = DAILY_PLAN_MODE,
): Promise<number> {
  const { date: today, hour, weekday } = parisClock(now);
  if (mode === 'off' || hour < DAILY_HOUR || weekday === 0) return 0;
  const to = addDays(today, DAILY_HORIZON_DAYS - 1);
  const cleaners = (await db.execute({
    sql: `SELECT c.id, c.name, c.phone, c.language FROM cleaner c
          WHERE (c.planning_daily_checked IS NULL OR c.planning_daily_checked != ?)
          AND c.id IN (SELECT ct.assigned_to FROM cleaning_task ct JOIN property p ON p.id = ct.property_id WHERE p.user_id = ?)`,
    args: [today, userId],
  })).rows as any[];
  let messages = 0;
  for (const r of cleaners) {
    await db.execute({ sql: 'UPDATE cleaner SET planning_daily_checked = ? WHERE id = ?', args: [today, r.id] });
    const c: Cleaner = { id: Number(r.id), name: String(r.name), phone: r.phone ?? null, language: r.language ?? null };
    const last = await lastSnapshot(c.id, mode);
    if (last && parisClock(new Date(last.sentAt)).date === today) continue; // already had a planning today
    const flats = await planFlats(userId, c, today, to);
    if (!last) {
      await saveSnapshot(c.id, mode, flats, to, today, now);
      continue;
    }
    const delta = planDelta(last.plan, snapshotOf(flats), to, today);
    if (!delta.length) continue;
    const waiting = (await db.execute({
      sql: "SELECT 1 FROM cleaner_message WHERE user_id = ? AND cleaner_id = ? AND kind = 'planning' AND status = 'queued'",
      args: [userId, c.id],
    })).rows.length > 0;
    const replaces = waiting && flats.length > 0;
    const body = (planMode === 'full' || replaces) && flats.length ? planningMessage(flats, langOf(c)) : deltaMessage(delta, langOf(c));
    const phone = testPhone || c.phone;
    const status = mode === 'dry_run' ? 'dry_run' : phone ? 'queued' : 'no_phone';
    const res = await db.execute({
      sql: `INSERT OR IGNORE INTO cleaner_message (user_id, cleaner_id, kind, dedupe_key, phone, body, status) VALUES (?, ?, 'planning', ?, ?, ?, ?)`,
      args: [userId, c.id, replaces ? `${mode}:planning:${c.id}:${now.getTime()}` : `${mode}:daily:${c.id}:${today}`, phone, body, status],
    });
    if (Number(res.rowsAffected) === 0) continue;
    await saveSnapshot(c.id, mode, flats, to, today, now);
    messages++;
  }
  return messages;
}

export interface UpcomingMessage {
  kind: 'planning' | 'reminder';
  cleanerName: string;
  sendAt: string; // ISO UTC
  body: string;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * What the owner is about to send, from the current tasks and messages (preview, stored nothing).
 * Same rules as the tick: a due planning (send now, 19:00, Sunday), the next Sunday planning, the
 * daily change message at 08:00, and each reminder at 20:00 the day before a cleaning.
 */
export async function upcomingMessages(userId: string, now = new Date(), cleanerId: number | null = null): Promise<UpcomingMessage[]> {
  const mode = await getCleanerMode(userId);
  if (mode === 'off') return [];
  const { date: today, hour, weekday } = parisClock(now);
  const isSunday = weekday === 0;
  const cleaners = (await db.execute({
    sql: `SELECT DISTINCT c.id, c.name, c.phone, c.language, c.planning_due, c.planning_week_sent FROM cleaner c
          WHERE c.id IN (SELECT ct.assigned_to FROM cleaning_task ct JOIN property p ON p.id = ct.property_id WHERE p.user_id = ?)
          ${cleanerId ? 'AND c.id = ?' : ''}`,
    args: cleanerId ? [userId, cleanerId] : [userId],
  })).rows as any[];

  const out: UpcomingMessage[] = [];
  const add = (kind: UpcomingMessage['kind'], c: Cleaner, at: Date, body: string) =>
    out.push({ kind, cleanerName: c.name, sendAt: at.toISOString(), body });

  // Next daily pass slot (08:00, never Sunday), after now.
  let dailyDate = today;
  if (isSunday || hour >= DAILY_HOUR) {
    dailyDate = addDays(today, 1);
    if ((weekday + 1) % 7 === 0) dailyDate = addDays(dailyDate, 1);
  }
  const dailyAt = parisToUtc(dailyDate, `${pad2(DAILY_HOUR)}:00`);

  for (const r of cleaners) {
    const c: Cleaner = { id: Number(r.id), name: String(r.name), phone: r.phone ?? null, language: r.language ?? null };
    const due = r.planning_due as string | null;
    const lang = langOf(c);

    // A planning due now: owner's send-now, a change for today/tomorrow, the Sunday weekly, or a change at 19:00.
    const weeklyNow = isSunday && hour >= SEND_HOUR && r.planning_week_sent !== today;
    const force = weeklyNow || due === 'force';
    const dueNow = force || due === 'now' || (due === 'evening' && hour >= SEND_HOUR);
    let planned = false; // a planning goes out before the daily slot: the snapshot it saves makes the daily find nothing
    if (dueNow) {
      const flats = await planFlats(userId, c, today, addDays(today, WINDOW_DAYS - 1));
      if (flats.length) {
        const body = planningMessage(flats, lang);
        let include = true;
        if (!force) {
          const last = (await db.execute({
            sql: "SELECT body FROM cleaner_message WHERE user_id = ? AND cleaner_id = ? AND kind = 'planning' AND dedupe_key LIKE ? ORDER BY id DESC LIMIT 1",
            args: [userId, c.id, `${mode}:%`],
          })).rows[0] as any;
          include = String(last?.body ?? '').replace(COUNTER, '') !== body;
        }
        if (include) { add('planning', c, now, body); planned = true; }
      }
    }

    // The next Sunday weekly planning, unless it is the one just above.
    if (!weeklyNow) {
      const sunday = isSunday && hour < SEND_HOUR ? today : addDays(today, (7 - weekday) % 7 || 7);
      const at = parisToUtc(sunday, `${pad2(SEND_HOUR)}:00`);
      if (at > now) {
        const flats = await planFlats(userId, c, sunday, addDays(sunday, WINDOW_DAYS - 1));
        if (flats.length) {
          add('planning', c, at, planningMessage(flats, lang));
          if (at <= dailyAt) planned = true;
        }
      }
    }

    // The daily change message at 08:00, if her plan differs from what she was last told.
    if (!planned) {
      const last = await lastSnapshot(c.id, mode);
      if (last && !(dailyDate === today && parisClock(new Date(last.sentAt)).date === today)) {
        const to = addDays(dailyDate, DAILY_HORIZON_DAYS - 1);
        const flats = await planFlats(userId, c, dailyDate, to);
        const delta = planDelta(last.plan, snapshotOf(flats), to, dailyDate);
        if (delta.length) {
          const body = DAILY_PLAN_MODE === 'full' && flats.length ? planningMessage(flats, lang) : deltaMessage(delta, lang);
          add('planning', c, dailyAt, body);
        }
      }
    }

    // Evening reminders: 20:00 the day before each future cleaning, one per cleaner and day.
    const rows = (await db.execute({
      sql: `SELECT ct.date, COALESCE(p.cleaning_place, 'en ' || lower(COALESCE(p.cleaning_label, p.name))) AS place
            FROM cleaning_task ct JOIN property p ON p.id = ct.property_id
            WHERE p.user_id = ? AND ct.assigned_to = ? AND ct.date >= ? AND ct.date <= ? AND ct.status != 'done'
            ORDER BY ct.date, p.id`,
      args: [userId, c.id, addDays(today, 1), addDays(today, DAILY_HORIZON_DAYS)],
    })).rows as any[];
    const byDay = new Map<string, string[]>();
    for (const t of rows) {
      const places = byDay.get(String(t.date)) ?? [];
      if (!places.includes(String(t.place))) places.push(String(t.place));
      byDay.set(String(t.date), places);
    }
    for (const [date, places] of byDay) {
      const seen = (await db.execute({
        sql: 'SELECT 1 FROM cleaner_message WHERE user_id = ? AND dedupe_key = ? LIMIT 1',
        args: [userId, `${mode}:j1:${c.id}:${date}`],
      })).rows.length;
      if (seen) continue;
      const dayBefore = addDays(date, -1);
      const sched = parisToUtc(dayBefore, `${pad2(REMINDER_HOUR)}:00`);
      const body = reminderMessage(c.name, places);
      if (sched > now) add('reminder', c, sched, body);
      else if (dayBefore === today && hour >= REMINDER_HOUR) add('reminder', c, now, body);
    }
  }
  out.sort((a, b) => a.sendAt.localeCompare(b.sendAt) || a.cleanerName.localeCompare(b.cleanerName));
  return out.slice(0, 10);
}

/** Scheduler entry point: every owner with a Smoobu key, unless cleaner messages are off. */
export async function runCleaningForAll(now = new Date()) {
  const users = (await db.execute(`SELECT DISTINCT p.user_id FROM property p JOIN user u ON u.id = p.user_id
    WHERE p.smoobu_apartment_id IS NOT NULL AND u.smoobu_api_key_encrypted IS NOT NULL`)).rows as any[];
  const results = [];
  for (const u of users) {
    try {
      results.push(await runCleaning(String(u.user_id), now));
    } catch (e: any) {
      results.push({ userId: u.user_id, error: e.message });
    }
  }
  return results;
}

/** Public schedule page for a cleaner (token from their WhatsApp link). */
export async function cleanerSchedule(token: string, now = new Date()) {
  const c = (await db.execute({ sql: 'SELECT id, name, language FROM cleaner WHERE link_token = ?', args: [token] })).rows[0] as any;
  if (!c) return null;
  const today = parisClock(now).date;
  const tasks = (await db.execute({
    sql: `SELECT ct.id, ct.date, ct.status, p.name AS property, p.address, COALESCE(ct.start_time, p.checkout_time, '12:00') AS start,
            ct.next_arrival AS nextArrival, ct.next_checkin AS nextCheckIn, ct.next_guests AS nextGuests
          FROM cleaning_task ct JOIN property p ON p.id = ct.property_id
          WHERE ct.assigned_to = ? AND ct.date BETWEEN ? AND ? ORDER BY ct.date, start`,
    args: [c.id, today, addDays(today, 30)],
  })).rows;
  return { name: c.name, language: c.language || 'fr', today, tasks };
}
