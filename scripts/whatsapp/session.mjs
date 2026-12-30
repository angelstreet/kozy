// One owner's WhatsApp: link by QR, stay connected, send. The rules live here; WhatsApp itself comes in as `openSocket`.

/** What a closed connection means. */
export function onClose(code) {
  if (code === 401) return { state: 'logged_out', error: 'WhatsApp ended the link' };
  if (code === 403) return { state: 'logged_out', error: 'WhatsApp refused this account' };
  if (code === 515) return { retry: 'now' }; // normal right after a scan
  if (code === 440) return { retry: 'slow' }; // the same link is open somewhere else: do not fight over it
  return { retry: 'backoff' };
}

export const backoff = (tries) => Math.min(5 * 60_000, 2_000 * 2 ** Math.min(tries, 8));

/** "06 12 34 56 78" or "+33 6..." to the digits WhatsApp wants; null when it cannot be a number. */
export function digits(phone) {
  let p = String(phone ?? '').replace(/[^\d+]/g, '');
  if (p.startsWith('+')) p = p.slice(1);
  else if (p.startsWith('00')) p = p.slice(2);
  else if (p.startsWith('0')) p = `33${p.slice(1)}`; // French number written locally
  return /^\d{8,15}$/.test(p) ? p : null;
}

const LINK_ENDED = 408; // nobody scanned the QR codes
const STABLE = 5 * 60_000; // open for this long: the next cut starts from a short wait again

export class Session {
  /** @param deps openSocket(userId, handlers), clearKeys(userId), save(userId, meta), now(), log(text), later(fn, ms) */
  constructor(userId, deps, meta = {}) {
    Object.assign(this, { userId, deps, state: meta.state ?? 'off', phone: meta.phone ?? null, error: meta.error ?? null });
    this.downSince = meta.downSince ?? null;
    this.alertedAt = meta.alertedAt ?? null;
    this.qr = null;
    this.tries = 0;
    this.openedAt = null;
    this.run = 0; // a socket from an older run is ignored
  }

  set(state, extra = {}) {
    if (state !== this.state) this.deps.log(`${this.userId.slice(0, 9)}: ${this.state} -> ${state}${extra.error ? ` (${extra.error})` : ''}`);
    if (state === 'connected' || state === 'off' || state === 'linking') this.downSince = null;
    else this.downSince ??= this.deps.now();
    // A lost link needs the owner, even when "cut off" was already announced.
    if (state === 'off' || state === 'linking' || (state === 'logged_out' && this.state !== state)) this.alertedAt = null;
    Object.assign(this, { state, qr: null, error: null }, extra);
    this.persist();
  }

  persist() {
    const { state, phone, error, downSince, alertedAt } = this;
    this.deps.save(this.userId, { state, phone, error, downSince, alertedAt });
  }

  report() {
    const { userId, state, phone, qr, error } = this;
    return { userId, state, phone, qr, error };
  }

  async link() {
    await this.stop();
    await this.deps.clearKeys(this.userId); // old keys make WhatsApp refuse the new link
    this.tries = 0;
    this.phone = null;
    this.set('linking');
    await this.open();
  }

  async unlink() {
    const socket = this.socket;
    this.run++;
    this.socket = null;
    await socket?.logout().catch(() => {}); // fails while reconnecting: close it anyway
    await socket?.end();
    await this.deps.clearKeys(this.userId);
    this.phone = null;
    this.set('off');
  }

  async stop() {
    this.run++;
    const socket = this.socket;
    this.socket = null;
    await socket?.end();
  }

  async open() {
    const run = ++this.run;
    const current = (fn) => (...a) => (run === this.run ? fn(...a) : undefined);
    try {
      const socket = await this.deps.openSocket(this.userId, {
        qr: current((qr) => { if (this.state === 'linking') this.qr = qr; }),
        open: current((phone) => { this.openedAt = this.deps.now(); this.set('connected', { phone }); }),
        close: current((code, linked) => this.closed(code, linked)),
      });
      if (run !== this.run) return void socket.end();
      this.socket = socket;
    } catch (e) {
      this.deps.log(`${this.userId.slice(0, 9)}: could not open (${e.message})`);
      if (run === this.run) await this.closed(0, this.state !== 'linking');
    }
  }

  async closed(code, linked) {
    this.socket = null;
    if (this.openedAt && this.deps.now() - this.openedAt >= STABLE) this.tries = 0;
    this.openedAt = null;
    this.tries++;
    const next = onClose(code);
    if (next.state) {
      this.run++;
      await this.deps.clearKeys(this.userId);
      return this.set(this.state === 'linking' ? 'off' : next.state, { error: next.error });
    }
    const unscanned = code === LINK_ENDED && !linked;
    if (this.state === 'linking' && (unscanned || this.tries > 5)) {
      this.run++;
      await this.deps.clearKeys(this.userId);
      return this.set('off', { error: unscanned ? 'The QR code was not scanned in time' : 'WhatsApp could not be reached' });
    }
    if (this.state !== 'linking') this.set('down', { error: `Connection lost (${code || 'network'})` });
    const run = this.run;
    const wait = next.retry === 'now' && this.tries === 1 ? 0 : next.retry === 'slow' ? 5 * 60_000 : backoff(this.tries - 1);
    this.deps.later(() => { if (run === this.run) return this.open(); }, wait);
  }
}

const DOWN_FIRST = 15 * 60_000; // short cuts repair themselves
const REMIND = 24 * 3600_000;

/** The alert to send now for this session, or null. Lost link: at once. Cut: after 15 min. Then once a day. */
export function dueAlert(s, now) {
  if (s.state === 'connected') return s.alertedAt ? 'back' : null;
  if (s.state !== 'logged_out' && s.state !== 'down') return null;
  if (s.alertedAt) return now - s.alertedAt >= REMIND ? s.state : null;
  return s.state === 'logged_out' || now - s.downSince >= DOWN_FIRST ? s.state : null;
}
