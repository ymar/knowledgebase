#!/usr/bin/env node
/**
 * Restore KB from an export or backup JSON (Export page, /api/export.json, or a nightly backup).
 *
 *   node scripts/restore.mjs kb-export.json > restore.sql
 *   npx wrangler d1 execute kb-db --local  --file restore.sql   # try it locally first
 *   npx wrangler d1 execute kb-db --remote --file restore.sql   # then production
 *
 * Writes INSERT OR REPLACE statements in foreign-key order (workspaces, types, objects, links, views,
 * collections, collection items), so rows come back with their own ids and links and file URLs still
 * match. Rows already in the database with the same id (the seeded starter types) are replaced by the
 * backup's version; nothing else is deleted. The search index is rebuilt at the end.
 * Files live in R2 and are not part of the export: they were never deleted with the database.
 */
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/restore.mjs <export.json> > restore.sql');
  process.exit(1);
}
const data = JSON.parse(readFileSync(file, 'utf8'));
if (data.app !== 'cairn' || !Array.isArray(data.objects)) {
  console.error('This does not look like a KB export (expected app "cairn" with objects).');
  process.exit(1);
}

/** JSON columns are parsed in the export; they go back as text. */
const JSON_COLUMNS = {
  types: ['properties', 'template'],
  objects: ['properties', 'content'],
  views: ['spec'],
};
const TABLES = [
  ['workspaces', data.workspaces],
  ['types', data.types],
  ['objects', data.objects],
  ['links', data.links],
  ['views', data.views],
  ['collections', data.collections],
  ['collection_items', data.collection_items],
];

const literal = (v) => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `'${String(v).replace(/'/g, "''")}'`;
};

const out = ['-- KB restore from ' + (data.exported_at ?? 'unknown date'), 'PRAGMA defer_foreign_keys = ON;'];
const counts = {};
let oversized = 0;
for (const [table, rows] of TABLES) {
  counts[table] = 0;
  for (const row of rows ?? []) {
    const r = { ...row };
    for (const c of JSON_COLUMNS[table] ?? []) if (r[c] !== null && r[c] !== undefined && typeof r[c] !== 'string') r[c] = JSON.stringify(r[c]);
    const cols = Object.keys(r);
    const sql = `INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => literal(r[c])).join(', ')});`;
    if (sql.length > 100_000) oversized++;
    out.push(sql);
    counts[table]++;
  }
}
out.push("INSERT INTO objects_fts(objects_fts) VALUES ('rebuild');");
process.stdout.write(out.join('\n') + '\n');
console.error(`Restore SQL for ${Object.entries(counts).map(([t, n]) => `${n} ${t}`).join(', ')}.`);
if (oversized) console.error(`Warning: ${oversized} statement(s) exceed 100 KB, which D1 may reject. Those rows (very long notes) may need to be split.`);
