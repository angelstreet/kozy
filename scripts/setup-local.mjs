// Runs before `npm run dev`. Creates backend/.env with a generated ENCRYPTION_KEY, which the API needs to start.
// Safe to run again: an existing key is never changed (it decrypts the API keys already stored in the database).
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const envFile = fileURLToPath(new URL('../backend/.env', import.meta.url));
const example = `${envFile}.example`;

const current = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : fs.readFileSync(example, 'utf8');
if (!/^ENCRYPTION_KEY=\S/m.test(current)) {
  const line = `ENCRYPTION_KEY=${crypto.randomBytes(32).toString('hex')}`;
  const next = /^ENCRYPTION_KEY=.*$/m.test(current)
    ? current.replace(/^ENCRYPTION_KEY=.*$/m, line)
    : `${current.replace(/\n?$/, '\n')}${line}\n`;
  fs.writeFileSync(envFile, next, { mode: 0o600 });
  console.log('backend/.env: ENCRYPTION_KEY generated');
}
