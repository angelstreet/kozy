import { Hono } from 'hono';
import { runChat, type ChatEvent } from '../assistant/chat.js';
import { deleteConfig, isProvider, loadConfig, publicConfig, saveConfig, type Provider } from '../assistant/config.js';
import { listModels, ProviderError, tryModel, type ChatMessage } from '../assistant/providers.js';

// The chat assistant. It runs on the owner's own AI account: no key saved, no assistant.
const app = new Hono<{ Variables: { userId: string } }>();

app.get('/api/assistant/config', async (c) => c.json({ config: await publicConfig(c.get('userId')) }));

const refused = (c: any, e: unknown) => {
  if (e instanceof ProviderError) return c.json({ error: e.code, ...(e.detail ? { detail: e.detail } : {}) }, e.code === 'provider_unreachable' || e.code === 'timeout' ? 502 : 400);
  throw e;
};

/** The key typed now, or the saved one when the provider has not changed. */
async function keyFor(userId: string, provider: Provider, typed: unknown): Promise<string | null> {
  const key = typeof typed === 'string' ? typed.trim() : '';
  // Printable ASCII only: anything else cannot be sent as a header.
  if (key) return key.length <= 400 && /^[\x21-\x7e]+$/.test(key) ? key : null;
  const saved = await loadConfig(userId);
  return saved?.provider === provider ? saved.key : null;
}

// The models a key gives access to. Checks the key on the way; saves nothing.
app.post('/api/assistant/models', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!isProvider(body?.provider)) return c.json({ error: 'invalid', fields: ['provider'] }, 400);
  const key = await keyFor(c.get('userId'), body.provider, body.key);
  if (!key) return c.json({ error: 'invalid', fields: ['key'] }, 400);
  try { return c.json({ models: await listModels(body.provider, key) }); } catch (e) { return refused(c, e); }
});

app.put('/api/assistant/config', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json().catch(() => null);
  if (!isProvider(body?.provider)) return c.json({ error: 'invalid', fields: ['provider'] }, 400);
  const model = typeof body.model === 'string' ? body.model.trim() : '';
  if (!/^[\w.:/~@-]{1,120}$/.test(model)) return c.json({ error: 'invalid', fields: ['model'] }, 400);
  const key = await keyFor(userId, body.provider, body.key);
  if (!key) return c.json({ error: 'invalid', fields: ['key'] }, 400);
  const config = { provider: body.provider as Provider, model, key };
  try { await tryModel(config); } catch (e) { return refused(c, e); }
  await saveConfig(userId, config);
  return c.json({ config: await publicConfig(userId) });
});

app.delete('/api/assistant/config', async (c) => {
  await deleteConfig(c.get('userId'));
  return c.json({ config: null });
});

const MAX_TURNS = 30;
const MAX_CHARS = 8000;
const MAX_TOTAL = 60_000;

/** The latest part of the conversation, starting with the owner. Null when it is not a conversation. */
export function readHistory(raw: unknown): ChatMessage[] | null {
  if (!Array.isArray(raw) || !raw.length) return null;
  const valid = raw.every((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim());
  if (!valid) return null;
  const last = raw[raw.length - 1];
  if (last.role !== 'user' || last.text.length > MAX_CHARS) return null;
  const kept: ChatMessage[] = [];
  let total = 0;
  for (const m of raw.slice(-MAX_TURNS).reverse()) {
    const text = String(m.text).slice(0, MAX_CHARS);
    total += text.length;
    if (total > MAX_TOTAL) break;
    kept.unshift({ role: m.role, text });
  }
  while (kept[0]?.role === 'assistant') kept.shift();
  return kept;
}

app.post('/api/assistant/chat', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json().catch(() => null);
  const history = readHistory(body?.messages);
  if (!history) return c.json({ error: 'invalid', fields: ['messages'] }, 400);
  const config = await loadConfig(userId);
  if (!config) return c.json({ error: 'not_configured' }, 409);

  const encoder = new TextEncoder();
  const gone = new AbortController();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: ChatEvent) => {
        if (!gone.signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      await runChat(userId, config, history, body.lang === 'fr' ? 'fr' : 'en', emit, gone.signal,
        // The home on screen, on the Prices page. The tools check whose it is.
        Number.isSafeInteger(body.home) && body.home > 0 ? body.home : null);
      if (!gone.signal.aborted) controller.close();
    },
    cancel() { gone.abort(); },
  });
  return new Response(stream, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' },
  });
});

export default app;
