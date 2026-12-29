import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { defaultText } from './checklistDefaults';

test('every default checklist and product text has an English version', () => {
  const source = readFileSync(new URL('../../../backend/src/cleaning/visit.ts', import.meta.url), 'utf8');
  const block = (name: string) => source.slice(source.indexOf(`const ${name}`)).split('\n];')[0].split('[\n').slice(1).join('[\n');
  const texts = [...`${block('DEFAULT_CHECKLIST')}${block('DEFAULT_STOCK')}`.matchAll(/'([^'\n]+)'/g)].map((m) => m[1]);
  assert.ok(texts.length > 30, `${texts.length} texts read`);
  // "Cuisine" and the like are all different in English, so an unchanged text is a missing one.
  for (const text of texts) assert.notEqual(defaultText(text, 'en'), text, text);
});

test('French and texts the host wrote are left alone', () => {
  assert.equal(defaultText('Chambre', 'fr'), 'Chambre');
  assert.equal(defaultText('Chambre bleue', 'en'), 'Chambre bleue');
  assert.equal(defaultText('constructor', 'en'), 'constructor');
});
