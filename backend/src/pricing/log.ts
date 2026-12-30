import db from '../db.js';
import { parseSettings, type SavedSettings } from './shadow.js';
import { publicSettings, type PublicSettings } from './preview.js';
import { versionOf } from './settings.js';

// What the owner changed in a home's price settings, and what it was before: shown on the Prices page, where the latest can be undone.

export const SOURCES = ['page', 'chat', 'undo'] as const;
export type Source = typeof SOURCES[number];
export const isSource = (v: unknown): v is Source => (SOURCES as readonly unknown[]).includes(v);

export interface LoggedChange { id: number; at: string; source: Source; before: PublicSettings; after: PublicSettings }

/** Goes in the same batch as the change itself. Nothing when nothing changes. */
export const logChange = (propertyId: number, source: Source, before: SavedSettings, after: SavedSettings) => (versionOf(before) === versionOf(after) ? [] : [
  { sql: 'INSERT INTO pricing_change (property_id, source, before, after) VALUES (?, ?, ?, ?)', args: [propertyId, source, JSON.stringify(before), JSON.stringify(after)] },
]);

const read = (stored: unknown) => { const s = parseSettings(String(stored)); return publicSettings(s, s.rails); };

/** The latest changes, newest first. */
export async function recentChanges(propertyId: number, count = 4): Promise<LoggedChange[]> {
  const { rows } = await db.execute({ sql: 'SELECT id, source, before, after, created_at FROM pricing_change WHERE property_id = ? ORDER BY id DESC LIMIT ?', args: [propertyId, count] });
  return rows.map((r) => ({
    id: Number(r.id), at: `${String(r.created_at).replace(' ', 'T')}Z`, source: isSource(r.source) ? r.source : 'page', before: read(r.before), after: read(r.after),
  }));
}
