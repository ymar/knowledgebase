import { newId } from '../ulid';
import { db, nowIso } from './index';

/** A saved object row: enough to put a task back exactly as it was. */
export interface UndoRow {
  id: string;
  properties: string;
  deleted_at: string | null;
  updated_at: string;
}

const KEEP = 20;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** The current state of these objects (only those in `ws`), to hand to `saveUndo` before changing them. */
export async function snapshotObjects(ws: string, ids: string[]): Promise<UndoRow[]> {
  const list = [...new Set(ids)].slice(0, 200);
  if (!list.length) return [];
  const { results } = await db()
    .prepare(`SELECT id, properties, deleted_at, updated_at FROM objects WHERE workspace_id = ? AND id IN (${list.map(() => '?').join(',')})`)
    .bind(ws, ...list)
    .all<UndoRow>();
  return results;
}

/**
 * Remembers a snapshot so "Undo" can restore it. Returns the undo id, or null when there is nothing to save
 * (or the log table doesn't exist yet: the action then simply has no undo).
 */
export async function saveUndo(ws: string, label: string, rows: UndoRow[]): Promise<string | null> {
  if (!rows.length) return null;
  try {
    const d = db();
    const id = newId();
    await d.prepare('INSERT INTO undo_log (id, workspace_id, label, snapshot, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, ws, label.slice(0, 200), JSON.stringify(rows), nowIso())
      .run();
    await d.prepare(
      `DELETE FROM undo_log WHERE workspace_id = ?1
         AND (created_at < ?2 OR id NOT IN (SELECT id FROM undo_log WHERE workspace_id = ?1 ORDER BY created_at DESC, id DESC LIMIT ${KEEP}))`,
    ).bind(ws, new Date(Date.now() - MAX_AGE_MS).toISOString()).run();
    return id;
  } catch {
    return null;
  }
}

export interface UndoResult { label: string; count: number }

/**
 * Restores the saved rows of one entry (the newest when no id is given) and removes the entry. Two updates per
 * row: the second repeats the properties so the push-counter trigger (which fires when a date moves later) can't
 * count the restore as a postponement. Null when there is nothing to undo.
 */
export async function undoById(ws: string, id?: string): Promise<UndoResult | null> {
  try {
    const d = db();
    const row = id
      ? await d.prepare('SELECT id, label, snapshot FROM undo_log WHERE workspace_id = ? AND id = ?').bind(ws, id).first<{ id: string; label: string; snapshot: string }>()
      : await d.prepare('SELECT id, label, snapshot FROM undo_log WHERE workspace_id = ? ORDER BY created_at DESC, id DESC LIMIT 1').bind(ws).first<{ id: string; label: string; snapshot: string }>();
    if (!row) return null;
    const rows = JSON.parse(row.snapshot) as UndoRow[];
    const now = nowIso();
    await d.batch([
      ...rows.flatMap((r) => [
        d.prepare('UPDATE objects SET properties = ?, deleted_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?').bind(r.properties, r.deleted_at, now, r.id, ws),
        d.prepare('UPDATE objects SET properties = ? WHERE id = ? AND workspace_id = ?').bind(r.properties, r.id, ws),
      ]),
      d.prepare('DELETE FROM undo_log WHERE id = ?').bind(row.id),
    ]);
    return { label: row.label, count: rows.length };
  } catch {
    return null;
  }
}
