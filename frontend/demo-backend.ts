import { isBuiltin } from 'module';
import path from 'path';
import type { Plugin } from 'vite';

const backend = path.resolve(import.meta.dirname, '../backend/src').replace(/\\/g, '/');
const stand = (name: string) => path.resolve(import.meta.dirname, 'src/demo/node', `${name}.ts`).replace(/\\/g, '/');

const STAND_INS: Record<string, string> = {
  crypto: stand('crypto'),
  fs: stand('system'), path: stand('system'), '@clerk/backend': stand('system'), '@hono/node-server': stand('system'), 'web-push': stand('system'),
  'node-ical': stand('ical'),
  '@libsql/client': stand('libsql'),
};
/** The AI providers, with their SDK. */
const ASSISTANT = path.resolve(import.meta.dirname, 'src/demo/assistant.ts').replace(/\\/g, '/');

/** The module name in `from 'x'`, `import 'x'` and `import('x')`. */
const IMPORT = /(\bfrom\s*|\bimport\s*\(?\s*)(['"])(?:node:)?([^'"\n]+)\2/g;

/**
 * Lets the demo run the real API code inside the browser: `virtual:kozy-backend` is backend/src/index.ts, and there only,
 * the Node modules it uses are replaced by src/demo/node/. A new Node module in the backend needs its stand-in here;
 * src/demo/demo.test.ts fails until it has one. The names are changed in the code, not resolved: in the tests, Vite gives
 * Node its own modules without asking any plugin.
 */
export const demoBackend = (): Plugin => ({
  name: 'kozy-demo-backend',
  enforce: 'pre',
  resolveId: (id) => (id === 'virtual:kozy-backend' ? `${backend}/index.ts` : undefined),
  transform(code, id) {
    if (!id.startsWith(`${backend}/`)) return;
    const swapped = code.replace(IMPORT, (all, before, quote, name) => {
      if (Object.hasOwn(STAND_INS, name)) return before + JSON.stringify(STAND_INS[name]);
      if (name.endsWith('assistant/providers.js') || (name === './providers.js' && id.includes('/assistant/'))) return before + JSON.stringify(ASSISTANT);
      if (isBuiltin(name)) this.error(`The demo has no stand-in for the Node module "${name}": add one in demo-backend.ts`);
      return all;
    });
    return { code: `import { process, Buffer, fetch } from ${JSON.stringify(stand('globals'))}; ${swapped}`, map: null };
  },
});
