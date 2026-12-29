import db from '../db.js';
import { decryptApiKey, encryptApiKey } from '../encryption.js';

/** The assistant is on when the owner has saved a provider, a key and a model. One row in user_settings. */
export const PROVIDERS = ['anthropic', 'openai', 'gemini', 'openrouter'] as const;
export type Provider = (typeof PROVIDERS)[number];
export interface AssistantConfig { provider: Provider; model: string; key: string }

const SETTING = 'assistant';
export const isProvider = (v: unknown): v is Provider => PROVIDERS.includes(v as Provider);

async function stored(userId: string): Promise<{ provider: Provider; model: string; key: string } | null> {
  const row = (await db.execute({ sql: 'SELECT value FROM user_settings WHERE user_id = ? AND key = ?', args: [userId, SETTING] })).rows[0] as any;
  if (!row) return null;
  try {
    const value = JSON.parse(String(row.value));
    return isProvider(value.provider) && value.model && value.key ? value : null;
  } catch { return null; }
}

/** What the browser may know: never the key. */
export async function publicConfig(userId: string): Promise<{ provider: Provider; model: string } | null> {
  const config = await stored(userId);
  return config && { provider: config.provider, model: config.model };
}

export async function loadConfig(userId: string): Promise<AssistantConfig | null> {
  const config = await stored(userId);
  return config && { ...config, key: decryptApiKey(config.key) };
}

export async function saveConfig(userId: string, config: AssistantConfig) {
  await db.execute({
    sql: `INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, datetime('now'))
          ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [userId, SETTING, JSON.stringify({ provider: config.provider, model: config.model, key: encryptApiKey(config.key) })],
  });
}

export async function deleteConfig(userId: string) {
  await db.execute({ sql: 'DELETE FROM user_settings WHERE user_id = ? AND key = ?', args: [userId, SETTING] });
}
