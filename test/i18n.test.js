import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import en from '../web/locales/en.js';
import { ROLES, TYPES } from '../shared/schema.js';

const src = readdirSync('web/js', { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => readFileSync(`web/js/${f}`, 'utf8')).join('\n');

test('every text the screens ask for exists in English', () => {
  const used = [...src.matchAll(/\bt\('([\w.]+)'/g)].map((m) => m[1]);
  for (const [, k] of src.matchAll(/\btn\('([\w.]+)'/g)) used.push(`${k}.one`, `${k}.many`);
  assert.ok(used.length > 200);
  assert.deepEqual([...new Set(used.filter((k) => !(k in en)))], []);
});
test('every field, role, option and error has a name', () => {
  const missing = []; const need = (k) => { if (!(k in en)) missing.push(k); };
  for (const [type, T] of Object.entries(TYPES)) { need(`type.${type}`); for (const f of Object.keys(T.fields)) need(`f.${f}`); }
  for (const r of ROLES) { need(`role.${r}`); need(`role.${r}.hint`); }
  const opts = { visit: { kind: 'kind', outcome: 'outcome' }, diagnosis: { certainty: 'certainty' }, prescription: { status: 'rxs' }, lab: { flag: 'flag' }, followup: { status: 'fus' }, patient: { sex: 'sex' } };
  for (const [type, m] of Object.entries(opts)) for (const [f, p] of Object.entries(m)) for (const o of TYPES[type].fields[f].v.options) need(`${p}.${o}`);
  const server = ['server/api.js', 'server/auth.js', 'server/backup.js', 'server/records.js', 'server/app.js', 'shared/schema.js'].map((f) => readFileSync(f, 'utf8')).join('\n');
  for (const [, c] of server.matchAll(/HttpError\(\d+, '(\w+)'/g)) need(`err.${c}`);
  for (const [, c] of server.matchAll(/RuleError\('(\w+)'/g)) need(`err.${c}`);
  for (const [, a] of server.matchAll(/audit\([^,]+, '([\w.]+)'/g)) need(`audit.${a}`);
  assert.deepEqual([...new Set(missing)], []);
});
