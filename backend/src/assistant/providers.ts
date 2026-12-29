import Anthropic from '@anthropic-ai/sdk';
import type { AssistantConfig, Provider } from './config.js';

/**
 * One small interface over the four providers. A session lives for one question: it keeps the provider's own messages
 * (reasoning included) unchanged while the tools run, then it is thrown away. The addresses are fixed on purpose.
 */
export interface ToolDef { name: string; description: string; input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] } }
export interface ToolCall { id: string; name: string; input: unknown }
export interface ToolResult { id: string; content: string; isError: boolean }
export interface Turn { text: string; calls: ToolCall[]; stop: 'end' | 'tools' | 'length' | 'refused' }
export interface ChatMessage { role: 'user' | 'assistant'; text: string }
export interface Session {
  /** Sends the tool results, if any, and reads the next turn. `last`: answer now, no more tools. */
  next(results: ToolResult[], last: boolean, signal: AbortSignal): Promise<Turn>;
}
export interface Model { id: string; name: string }

export type ProviderErrorCode = 'key_refused' | 'no_credit' | 'rate_limited' | 'model_refused' | 'provider_unreachable' | 'timeout';
export class ProviderError extends Error {
  constructor(public code: ProviderErrorCode, public detail = '') { super(code); }
}

const MAX_TOKENS = 8000;
const LIST_TIMEOUT_MS = 15_000;

function failure(status: number, message: string, code = ''): ProviderError {
  const detail = message.replace(/\s+/g, ' ').slice(0, 200);
  if (status === 401 || code === 'invalid_api_key' || /valid api key|api key not valid/i.test(message) || (status === 403 && /api[ _-]?key/i.test(message))) return new ProviderError('key_refused');
  if (status === 402 || code === 'insufficient_quota') return new ProviderError('no_credit');
  // Before the text: Gemini mentions billing in its per-minute limit too.
  if (status === 429) return new ProviderError('rate_limited');
  if (/credit balance|billing/i.test(message)) return new ProviderError('no_credit');
  if (status >= 400 && status < 500) return new ProviderError('model_refused', detail);
  return new ProviderError('provider_unreachable');
}

function thrown(e: unknown): ProviderError {
  if (e instanceof ProviderError) return e;
  const name = (e as Error)?.name;
  return new ProviderError(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'provider_unreachable');
}

// --- Anthropic, through its SDK ---

const CLAUDE_MODELS: Model[] = [
  { id: 'claude-opus-5-6', name: 'Claude Opus 5.6' },
  { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' },
];

const claude = (key: string) => new Anthropic({ apiKey: key, authToken: null, baseURL: 'https://api.anthropic.com', maxRetries: 1 });

async function claudeCall<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (e) {
    if (e instanceof Anthropic.APIUserAbortError || e instanceof Anthropic.APIConnectionTimeoutError) throw new ProviderError('timeout');
    if (e instanceof Anthropic.APIConnectionError) throw new ProviderError('provider_unreachable');
    if (e instanceof Anthropic.APIError) throw failure(Number(e.status) || 500, (e.error as any)?.error?.message || e.message);
    throw thrown(e);
  }
}

function claudeSession(config: AssistantConfig, system: string, tools: ToolDef[], history: ChatMessage[]): Session {
  const client = claude(config.key);
  const messages: Anthropic.Beta.BetaMessageParam[] = history.map((m) => ({ role: m.role, content: m.text }));
  return {
    async next(results, last, signal) {
      if (results.length) {
        messages.push({
          role: 'user',
          content: results.map((r) => ({ type: 'tool_result' as const, tool_use_id: r.id, content: r.content, is_error: r.isError })),
        });
      }
      const answer = await claudeCall(() => client.beta.messages.create({
        model: config.model,
        max_tokens: MAX_TOKENS,
        system,
        tools,
        messages,
        output_config: { effort: 'low' },
        cache_control: { type: 'ephemeral' },
        ...(last ? { tool_choice: { type: 'none' as const } } : {}),
        // A question declined by mistake is answered by the model Anthropic recommends instead. Haiku has no such option.
        ...(config.model.includes('haiku') ? {} : { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const }),
      }, { signal }));
      messages.push({ role: 'assistant', content: answer.content as Anthropic.Beta.BetaContentBlockParam[] });
      const text = answer.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      const calls = answer.content.flatMap((b) => (b.type === 'tool_use' ? [{ id: b.id, name: b.name, input: b.input }] : []));
      if (answer.stop_reason === 'refusal') return { text: '', calls: [], stop: 'refused' };
      if (answer.stop_reason === 'tool_use') return { text, calls, stop: 'tools' };
      return { text, calls: [], stop: answer.stop_reason === 'end_turn' || answer.stop_reason === 'stop_sequence' ? 'end' : 'length' };
    },
  };
}

// --- The others, over HTTP ---

const BASE: Record<Exclude<Provider, 'anthropic'>, string> = {
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  openrouter: 'https://openrouter.ai/api/v1',
};

async function http(provider: Exclude<Provider, 'anthropic'>, key: string, path: string, signal: AbortSignal, body?: unknown): Promise<any> {
  try {
    const res = await fetch(`${BASE[provider]}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
    const raw = await res.json().catch((e) => { if (signal.aborted) throw e; return null; }) as any;
    const data = Array.isArray(raw) ? raw[0] : raw; // Gemini wraps some errors in a list
    if (!res.ok) throw failure(res.status, String(data?.error?.message ?? ''), String(data?.error?.code ?? ''));
    // OpenRouter can report a failure of the model behind it with a 200.
    if (data?.error) throw failure(Number(data.error.code) || 500, String(data.error.message ?? ''));
    if (!data) throw new ProviderError('provider_unreachable');
    return data;
  } catch (e) { throw thrown(e); }
}

/** Tool arguments arrive as text. Broken text is passed on: the tool then refuses it and the model corrects itself. */
function parseArguments(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw ?? {};
  try { return JSON.parse(raw || '{}'); } catch { return raw; }
}

/** OpenAI's Responses API: its recent models refuse tools on the older chat endpoint. Nothing is stored there. */
function openaiSession(config: AssistantConfig, system: string, tools: ToolDef[], history: ChatMessage[]): Session {
  const input: any[] = history.map((m) => ({ role: m.role, content: m.text }));
  return {
    async next(results, last, signal) {
      for (const r of results) input.push({ type: 'function_call_output', call_id: r.id, output: r.content });
      const answer = await http('openai', config.key, '/responses', signal, {
        model: config.model, instructions: system, input, store: false, max_output_tokens: MAX_TOKENS,
        tools: tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.input_schema, strict: false })),
        tool_choice: last ? 'none' : 'auto',
      });
      const output: any[] = Array.isArray(answer.output) ? answer.output : [];
      if (answer.status === 'failed') throw new ProviderError('provider_unreachable');
      // Without storage a reasoning item can only be sent back with its encrypted content.
      input.push(...output.filter((o) => o.type !== 'reasoning' || o.encrypted_content));
      const parts = output.filter((o) => o.type === 'message').flatMap((o) => o.content ?? []);
      const text = parts.filter((p) => p.type === 'output_text').map((p) => p.text).join('');
      const calls = output.filter((o) => o.type === 'function_call').map((o) => ({ id: o.call_id, name: o.name, input: parseArguments(o.arguments) }));
      if (answer.status === 'incomplete') return { text, calls: [], stop: answer.incomplete_details?.reason === 'content_filter' ? 'refused' : 'length' };
      if (calls.length) return { text, calls, stop: 'tools' };
      return { text, calls, stop: !text && parts.some((p) => p.type === 'refusal') ? 'refused' : 'end' };
    },
  };
}

/** Gemini and OpenRouter, on the chat-completions format. */
function chatSession(provider: 'gemini' | 'openrouter', config: AssistantConfig, system: string, tools: ToolDef[], history: ChatMessage[]): Session {
  const messages: any[] = [{ role: 'system', content: system }, ...history.map((m) => ({ role: m.role, content: m.text }))];
  return {
    async next(results, last, signal) {
      for (const r of results) messages.push({ role: 'tool', tool_call_id: r.id, content: r.content });
      const answer = await http(provider, config.key, '/chat/completions', signal, {
        model: config.model, messages, max_tokens: MAX_TOKENS,
        tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })),
        tool_choice: last ? 'none' : 'auto',
      });
      const choice = answer.choices?.[0];
      if (!choice?.message) throw new ProviderError('provider_unreachable');
      messages.push(choice.message); // unchanged: it can carry reasoning the model wants back
      const text = typeof choice.message.content === 'string' ? choice.message.content : '';
      const calls = (choice.message.tool_calls ?? []).map((t: any) => ({ id: t.id, name: t.function?.name, input: parseArguments(t.function?.arguments) }));
      if (choice.finish_reason === 'length') return { text, calls: [], stop: 'length' };
      if (choice.finish_reason === 'content_filter') return { text: '', calls: [], stop: 'refused' };
      return calls.length ? { text, calls, stop: 'tools' } : { text, calls, stop: 'end' };
    },
  };
}

export function startSession(config: AssistantConfig, system: string, tools: ToolDef[], history: ChatMessage[]): Session {
  if (config.provider === 'anthropic') return claudeSession(config, system, tools, history);
  if (config.provider === 'openai') return openaiSession(config, system, tools, history);
  return chatSession(config.provider, config, system, tools, history);
}

const NOT_FOR_CHAT = /audio|realtime|transcribe|tts|image|embedding|moderation|instruct|search|live|veo|robotics|computer-use|deep-research/i;

/** The models the key can use for a chat with tools. Also proves that the provider accepts the key. */
export async function listModels(provider: Provider, key: string): Promise<Model[]> {
  const signal = AbortSignal.timeout(LIST_TIMEOUT_MS);
  if (provider === 'anthropic') {
    await claudeCall(() => claude(key).models.list({ limit: 1 }, { signal }));
    return CLAUDE_MODELS;
  }
  if (provider === 'openrouter') {
    await http(provider, key, '/key', signal); // the model list is public: only this one checks the key
    const { data = [] } = await http(provider, key, '/models', signal);
    return data.filter((m: any) => m.supported_parameters?.includes('tools'))
      .map((m: any) => ({ id: String(m.id), name: String(m.name || m.id) }))
      .sort((a: Model, b: Model) => a.name.localeCompare(b.name));
  }
  const { data = [] } = await http(provider, key, '/models', signal);
  const family = provider === 'openai' ? /^(gpt-|o\d)/ : /^gemini-/;
  return data.map((m: any) => ({ id: String(m.id).replace(/^models\//, ''), created: Number(m.created) || 0 }))
    .filter((m: any) => family.test(m.id) && !NOT_FOR_CHAT.test(m.id))
    .sort((a: any, b: any) => b.created - a.created || b.id.localeCompare(a.id, 'en', { numeric: true }))
    .map(({ id }: any) => ({ id, name: id }));
}

/** One tiny question with a tool attached: a model that cannot do this cannot be the assistant. */
export async function tryModel(config: AssistantConfig) {
  const probe: ToolDef = { name: 'ping', description: 'Does nothing.', input_schema: { type: 'object', properties: {} } };
  await startSession(config, 'Answer with the word OK.', [probe], [{ role: 'user', text: 'OK?' }]).next([], false, AbortSignal.timeout(30_000));
}
