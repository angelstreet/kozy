// The part of Node's crypto the backend uses. The demo holds no secret, so the cipher and the hashes only need to give
// back what went in, not to protect it.
import { Buffer } from 'buffer';
import { DEMO_TOKEN_PREFIX } from '../mode';

type Bytes = Uint8Array;
const bytes = (v: string | Bytes) => (typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v));

/** Every long token starts the same way, so that an invite or planning link opened in a new tab is seen as a demo one. */
function randomBytes(size: number) {
  const out = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(size)));
  if (size >= 16) Buffer.from(DEMO_TOKEN_PREFIX, 'hex').copy(out);
  return out;
}

const passThrough = () => ({
  update: (v: string | Bytes) => bytes(v),
  final: () => Buffer.alloc(0),
  getAuthTag: () => Buffer.alloc(16),
  setAuthTag: () => {},
});

/** Short, but different for different content: the backend compares hashes to see whether a list or a setting moved. */
const digest = () => {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  const self = {
    update: (v: string | Bytes) => {
      for (const byte of bytes(v)) { a = Math.imul(a ^ byte, 0x01000193); b = Math.imul(b ^ byte, 0x85ebca6b) ^ (b >>> 13); }
      return self;
    },
    digest: () => [a, b].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('').repeat(4),
  };
  return self;
};

export default {
  randomBytes,
  randomUUID: () => globalThis.crypto.randomUUID(),
  createCipheriv: passThrough,
  createDecipheriv: passThrough,
  createHash: digest,
  createHmac: digest,
  timingSafeEqual: (a: Bytes, b: Bytes) => a.every((v, i) => v === b[i]),
};
