#!/usr/bin/env node
// Kozy's WhatsApp sender. Kozy (serverless) cannot hold a WhatsApp connection, so this runs on an always-on machine:
// it calls Kozy every 15 s, keeps each owner's own WhatsApp linked (QR code shown in Kozy) and sends the queued messages.
// Setup and settings: README.md in this folder.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import pino from 'pino';
import QRCode from 'qrcode';
import makeWASocket, { fetchLatestWaWebVersion, jidNormalizedUser, useMultiFileAuthState } from '@whiskeysockets/baileys';
import { Session, digits, dueAlert } from './session.mjs';

const need = (k) => process.env[k] || (console.error(`${k} is not set`), process.exit(1));
const KOZY = need('KOZY_URL').replace(/\/$/, '');
const SECRET = need('KOZY_MESSAGING_CRON_SECRET');
const DATA = process.env.KOZY_WHATSAPP_DATA || path.join(os.homedir(), '.local/share/kozy-whatsapp');
const MAX = Number(process.env.KOZY_WHATSAPP_MAX || 5); // each link holds memory and an open connection
const { TELEGRAM_BOT_TOKEN: TG_TOKEN, TELEGRAM_CHAT_ID: TG_CHAT } = process.env;
const REPORTS = path.join(DATA, 'unreported.json');

const log = (text) => console.log(`${new Date().toISOString()} ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (file, otherwise) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return otherwise; } };
const writeJson = (file, value) => {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
};
const safe = (userId) => /^[\w-]{1,80}$/.test(userId);
const dirOf = (userId) => path.join(DATA, 'users', userId);
const keysOf = (userId) => path.join(dirOf(userId), 'keys');

async function kozy(route, body) {
  const r = await fetch(`${KOZY}${route}`, {
    method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(60_000),
    headers: { Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
  });
  if (!r.ok) throw new Error(`Kozy answered ${r.status}`);
  return r.json();
}

const acks = new Map(); // message id -> called with WhatsApp's server answer: an error code, or nothing when it has it

/** Nothing was sent: the message stays in Kozy's queue. */
class NotSent extends Error {}
const within = (ms, promise, what) => {
  let timer;
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error(what)), ms); })]).finally(() => clearTimeout(timer));
};

async function openSocket(userId, on) {
  fs.mkdirSync(keysOf(userId), { recursive: true, mode: 0o700 });
  const { state, saveCreds } = await useMultiFileAuthState(keysOf(userId));
  // An outdated version number is refused (405), so ask for the current one each time.
  const { version } = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(10_000) }).catch(() => ({}));
  const sock = makeWASocket({
    ...(version ? { version } : {}), auth: state, logger: pino({ level: 'silent' }), browser: ['Kozy', 'Chrome', '1.0'],
    markOnlineOnConnect: false, // or the owner's phone stops ringing
    syncFullHistory: false, shouldSyncHistoryMessage: () => false, // Kozy never reads their chats
  });
  let ended = false;
  sock.ev.on('creds.update', () => { if (!ended) saveCreds().catch((e) => log(`could not save the keys: ${e.message}`)); });
  // The server's own answer. `messages.update` only comes once a phone has received the message.
  sock.ws.on('CB:ack,class:message', ({ attrs }) => acks.get(attrs.id)?.(attrs.error));
  sock.ev.on('connection.update', async (u) => {
    if (u.qr) on.qr(await QRCode.toDataURL(u.qr, { margin: 2, width: 320 }));
    if (u.connection === 'open') on.open(`+${jidNormalizedUser(sock.user.id).split('@')[0]}`);
    if (u.connection === 'close') on.close(u.lastDisconnect?.error?.output?.statusCode ?? 0, Boolean(state.creds.me));
  });
  return {
    logout: () => within(10_000, sock.logout(), 'WhatsApp did not answer'),
    end: () => { ended = true; return sock.end(undefined); },
    /** Resolves once WhatsApp's server has the message; throws when it does not go. */
    async send(phone, text) {
      const to = digits(phone);
      if (!to) throw new Error('Not a valid phone number');
      const [found] = (await within(20_000, sock.onWhatsApp(to), 'WhatsApp did not answer').catch((e) => { throw new NotSent(e.message); })) ?? [];
      if (!found?.exists) throw new Error('This number is not on WhatsApp');
      const id = `3EB0${crypto.randomUUID().replaceAll('-', '').slice(0, 18).toUpperCase()}`;
      const got = new Promise((ok, no) => acks.set(id, (error) => (error ? no(new Error(`WhatsApp refused the message (${error})`)) : ok())));
      try {
        await within(30_000, Promise.all([got, sock.sendMessage(found.jid, { text }, { messageId: id })]), 'WhatsApp did not confirm the message');
      } finally {
        acks.delete(id);
      }
    },
  };
}

const deps = {
  openSocket, log, now: Date.now,
  clearKeys: async (userId) => fs.rmSync(keysOf(userId), { recursive: true, force: true }),
  save: (userId, meta) => { fs.mkdirSync(dirOf(userId), { recursive: true, mode: 0o700 }); writeJson(path.join(dirOf(userId), 'meta.json'), meta); },
  later: (fn, ms) => setTimeout(() => Promise.resolve(fn()).catch((e) => log(`retry failed: ${e.message}`)), ms),
};

const ALERTS = {
  logged_out: `WhatsApp is no longer linked: cleaners get no messages. Scan the QR code again in Kozy: ${KOZY}/more#whatsapp`,
  down: 'WhatsApp has been cut off for over 15 minutes. Messages wait, and Kozy keeps trying to reconnect.',
  back: 'WhatsApp works again. Waiting messages are going out.',
};
// userId -> the alert Telegram already carried while Kozy did not answer, so that it is not repeated each round.
const toldByTelegram = new Map();

/** Kozy tells the owner (notification, email). When that reaches nobody, Telegram tells whoever runs this service. */
async function alertOwner(session) {
  const { userId } = session;
  const kind = dueAlert(session, Date.now());
  if (!kind) { toldByTelegram.delete(userId); return; }
  const by = await kozy('/api/whatsapp/cron/alert', { userId, kind }).catch(() => null);
  let sent = [by?.push && 'notification', by?.email && 'email'].filter(Boolean).join(' and ');
  if (!sent && toldByTelegram.get(userId) === kind) sent = 'Telegram, earlier';
  if (!sent && TG_TOKEN && TG_CHAT) {
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ chat_id: TG_CHAT, text: `Kozy (${session.phone ? `+${session.phone}` : userId}): ${ALERTS[kind]}` }),
    }).catch(() => null); // the error text would hold the token
    if (r?.ok) { sent = 'Telegram'; toldByTelegram.set(userId, kind); }
  }
  log(`alert ${kind}: ${sent || 'reached nobody'}${by ? '' : ' (Kozy did not answer, trying again)'}`);
  if (!by) return; // the owner has not been told yet: ask Kozy again on the next round
  toldByTelegram.delete(userId);
  session.alertedAt = kind === 'back' ? null : Date.now();
  session.persist();
}

const sessions = new Map();
// Results Kozy has not acknowledged yet, kept on disk: a message already sent is never sent twice.
const unreported = readJson(REPORTS, {});

async function reportResults() {
  for (const [id, result] of Object.entries(unreported)) {
    await kozy(`/api/cleaning/cron/outbox/${id}`, result);
    delete unreported[id];
    writeJson(REPORTS, unreported);
  }
}

const notSent = new Map(); // message id -> times it could not even be tried
/** False when WhatsApp did not answer: the rest of the batch waits for the next round. */
async function deliver(m) {
  const s = sessions.get(m.userId);
  if (s?.state !== 'connected' || !s.socket || unreported[m.id]) return true;
  let result = { status: 'sent' };
  // Written before sending: after a crash in between, Kozy shows "failed" instead of the cleaner getting it twice.
  unreported[m.id] = { status: 'failed', error: 'The service stopped while sending' };
  writeJson(REPORTS, unreported);
  try {
    await s.socket.send(m.phone, m.body);
  } catch (e) {
    const times = (notSent.get(m.id) ?? 0) + 1;
    if (e instanceof NotSent && times < 5) {
      notSent.set(m.id, times);
      delete unreported[m.id];
      writeJson(REPORTS, unreported);
      log(`message ${m.id}: waits (${e.message})`);
      return false;
    }
    result = { status: 'failed', error: e.message };
  }
  notSent.delete(m.id);
  log(`message ${m.id}: ${result.status}${result.error ? ` (${result.error})` : ''}`);
  unreported[m.id] = result;
  writeJson(REPORTS, unreported);
  await sleep(2_000 + Math.random() * 3_000);
  return true;
}

async function command({ userId, command: what }) {
  if (!safe(userId)) return;
  let s = sessions.get(userId);
  if (!s) sessions.set(userId, s = new Session(userId, deps));
  const others = [...sessions.values()].filter((x) => x !== s && x.state !== 'off').length;
  if (what === 'link' && others >= MAX) return s.set('off', { error: 'No free place on the WhatsApp service' });
  await (what === 'link' ? s.link() : s.unlink());
}

async function tick() {
  await reportResults();
  const { commands, messages } = await kozy('/api/whatsapp/cron/sync', { sessions: [...sessions.values()].map((s) => s.report()) });
  for (const c of commands) await command(c);
  for (const m of messages) if (!(await deliver(m))) break;
  await reportResults();
}

fs.mkdirSync(path.join(DATA, 'users'), { recursive: true, mode: 0o700 });
for (const userId of fs.readdirSync(path.join(DATA, 'users')).filter(safe)) {
  const s = new Session(userId, deps, readJson(path.join(dirOf(userId), 'meta.json'), {}));
  sessions.set(userId, s);
  if (s.state === 'linking') s.set('off');
  if (s.state === 'connected' || s.state === 'down') { s.set('down'); s.open(); }
}

// One owner's broken link must not stop the others.
process.on('unhandledRejection', (e) => log(`unexpected: ${e?.message ?? e}`));

let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    stopping = true;
    for (const s of sessions.values()) await s.stop();
    setTimeout(() => process.exit(0), 500); // lets the last keys reach the disk
  });
}
log(`started, ${sessions.size} link(s), Telegram fallback ${TG_TOKEN && TG_CHAT ? 'on' : 'off'}`);
let failing = false;
while (!stopping) {
  try {
    await tick();
    if (failing) log('Kozy answers again');
    failing = false;
  } catch (e) {
    if (!failing) log(`Kozy call failed: ${e.message}`);
    failing = true;
  }
  for (const s of sessions.values()) await alertOwner(s);
  // While a QR is on screen Kozy needs the fresh one: WhatsApp changes it every 20 to 60 s.
  await sleep([...sessions.values()].some((s) => s.state === 'linking') ? 3_000 : 15_000);
}
