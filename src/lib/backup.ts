/**
 * Database backups: the same payload as /api/export.json, written to R2 under _backups/ every night
 * (src/worker.ts, cron in wrangler.jsonc) and on demand from the Export page. The newest 30 are kept.
 * Restore with scripts/restore.mjs (export/backup JSON -> SQL for `wrangler d1 execute --file`).
 */
import { exportAll } from './db';
import { deleteBackups, listBackups, listFileKeys, putBackup } from './files';

export const KEEP_BACKUPS = 30;

/** The full export as JSON text (also what /api/export.json returns). */
export async function exportJson(): Promise<string> {
  const [data, files] = await Promise.all([exportAll(), listFileKeys()]);
  return JSON.stringify({ app: 'cairn', version: 1, exported_at: new Date().toISOString(), ...data, files }, null, 2);
}

/** Writes one backup and prunes old ones. Returns the new key. */
export async function writeBackup(now = new Date()): Promise<string> {
  const stamp = now.toISOString().slice(0, 19).replace(/:/g, '-');
  const key = await putBackup(`kb-${stamp}.json`, await exportJson());
  const all = await listBackups();
  await deleteBackups(all.slice(KEEP_BACKUPS).map((b) => b.key));
  return key;
}
