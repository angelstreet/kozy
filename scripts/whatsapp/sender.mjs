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

const acks = new Map(); // message id -> called when WhatsApp's server has it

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
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('messages.update', (list) => {
    for (const { key, update } of list) if (key.id && update.status >= 2) acks.get(key.id)?.();
  });
  sock.ev.on('connection.update', async (u) => {
    if (u.qr) on.qr(await QRCode.toDataURL(u.qr, { margin: 2, width: 320 }));
    if (u.connection === 'open') on.open(`+${jidNormalizedUser(sock.user.id).split('@')[0]}`);
    if (u.connection === 'close') on.close(u.lastDisconnect?.error?.output?.statusCode ?? 0, Boolean(state.creds.me));
  });
  return {
    logout: () => sock.logout(),
    end: () => sock.end(undefined),
    /** Resolves once WhatsApp's server has the message; throws when it does not go. */
    async send(phone, text) {
      const to = digits(phone);
      if (!to) throw new Error('Not a valid phone number');
      const [found] = (await sock.onWhatsApp(to)) ?? [];
      if (!found?.exists) throw new Error('This number is not on WhatsApp');
      const id = `3EB0${crypto.randomUUID().replaceAll('-', '').slice(0, 18).toUpperCase()}`;
      const got = new Promise((ok, no) => { acks.set(id, ok); setTimeout(no, 30_000, new Error('WhatsApp did not confirm the message')); });
      try {
        await Promise.all([got, sock.sendMessage(found.jid, { text }, { messageId: id })]);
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
  logged_out: `WhatsApp is no longer linked: cleaners get no messages. Scan the QR code again in Kozy: ${KOZY}/cleaners`,
  down: 'WhatsApp has been cut off for over 15 minutes. Messages wait, and Kozy keeps trying to reconnect.',
  back: 'WhatsApp works again. Waiting messages are going out.',
};
async function alertOwner(session) {
  const kind = dueAlert(session, Date.now());
  if (!kind || !TG_TOKEN || !TG_CHAT) return;
  const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({ chat_id: TG_CHAT, text: `Kozy: ${ALERTS[kind]}` }),
  }).catch(() => null); // the error text would hold the token
  log(`alert ${kind}: ${r?.ok ? 'sent' : `failed (${r?.status ?? 'network'})`}`);
  if (!r?.ok) return;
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

async function deliver(m) {
  const socket = sessions.get(m.userId)?.socket;
  if (!socket || unreported[m.id]) return;
  let result = { status: 'sent' };
  // Written before sending: after a crash in between, Kozy shows "failed" instead of the cleaner getting it twice.
  unreported[m.id] = { status: 'failed', error: 'The service stopped while sending' };
  writeJson(REPORTS, unreported);
  try {
    await socket.send(m.phone, m.body);
  } catch (e) {
    result = { status: 'failed', error: e.message };
  }
  log(`message ${m.id}: ${result.status}${result.error ? ` (${result.error})` : ''}`);
  unreported[m.id] = result;
  writeJson(REPORTS, unreported);
  await sleep(2_000 + Math.random() * 3_000);
}

async function command({ userId, command: what }) {
  if (!safe(userId)) return;
  let s = sessions.get(userId);
  if (!s) {
    const inUse = [...sessions.values()].filter((x) => x.state !== 'off').length;
    sessions.set(userId, s = new Session(userId, deps));
    if (what === 'link' && inUse >= MAX) return s.set('off', { error: 'No free place on the WhatsApp service' });
  }
  await (what === 'link' ? s.link() : s.unlink());
}

async function tick() {
  await reportResults();
  const { commands, messages } = await kozy('/api/whatsapp/cron/sync', { sessions: [...sessions.values()].map((s) => s.report()) });
  for (const c of commands) await command(c);
  for (const m of messages) await deliver(m);
  await reportResults();
}

fs.mkdirSync(path.join(DATA, 'users'), { recursive: true, mode: 0o700 });
for (const userId of fs.readdirSync(path.join(DATA, 'users')).filter(safe)) {
  const s = new Session(userId, deps, readJson(path.join(dirOf(userId), 'meta.json'), {}));
  sessions.set(userId, s);
  if (s.state === 'linking') s.set('off');
  if (s.state === 'connected' || s.state === 'down') { s.set('down'); s.open(); }
}

let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    stopping = true;
    for (const s of sessions.values()) await s.stop();
    setTimeout(() => process.exit(0), 500); // lets the last keys reach the disk
  });
}
log(`started, ${sessions.size} link(s), alerts ${TG_TOKEN && TG_CHAT ? 'on' : 'OFF'}`);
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
