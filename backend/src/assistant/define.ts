import type { ToolDef } from './providers.js';

/** A problem the model can read and act on, for example by asking the owner. */
export class ToolError extends Error {}

export const DATE = { type: 'string', description: 'YYYY-MM-DD' };
export const PROPERTY = { type: 'integer', description: 'Property id from list_properties' };

export const tool = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): ToolDef =>
  ({ name, description, input_schema: { type: 'object', properties, required } });

export const isDate = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
