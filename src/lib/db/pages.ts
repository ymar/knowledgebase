import type { ObjectSummary } from '../schema';
import { db } from './index';
import { createObject, getObject } from './objects';
import { saveContent } from './links';
import type { Block } from '../doc';

/** Page types are the starter 'type_page' and its per-workspace copies 'type_page__<ws>'. */
export const isPageType = (typeId: string): boolean => typeId === 'type_page' || typeId.startsWith('type_page__');

/** What a page can look like (the Layout property's options). */
export const LAYOUTS = ['Document', 'Checklist', 'Journal', 'Board', 'Timeline'] as const;
export type Layout = (typeof LAYOUTS)[number];
export const layoutOf = (v: unknown): Layout => (LAYOUTS as readonly string[]).includes(String(v)) ? (v as Layout) : 'Document';

/** The workspace's Note type, if on: journal entries are notes. */
export async function noteTypeFor(ws: string): Promise<string | null> {
  const r = await db()
    .prepare("SELECT id FROM types WHERE workspace_id = ? AND enabled = 1 AND (id = 'type_note' OR id LIKE 'type\\_note\\_\\_%' ESCAPE '\\') LIMIT 1")
    .bind(ws)
    .first<{ id: string }>();
  return r?.id ?? null;
}

export interface JournalEntry extends ObjectSummary {
  /** The day the entry is for (YYYY-MM-DD). */
  date: string;
  excerpt: string;
}

/** A journal page's entries, newest day first. */
export async function journalEntries(ws: string, pageId: string): Promise<JournalEntry[]> {
  const { results } = await db()
    .prepare(
      `SELECT o.id, o.type_id, o.title, o.updated_at, json_extract(o.properties, '$._icon') AS icon,
              t.name AS type_name, t.slug AS type_slug, t.icon AS type_icon, t.color AS type_color,
              json_extract(o.properties, '$._date') AS date, substr(o.text_content, 1, 220) AS excerpt
       FROM objects o JOIN types t ON t.id = o.type_id
       WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND json_extract(o.properties, '$._journal') = ?
       ORDER BY date DESC, o.created_at DESC LIMIT 400`,
    )
    .bind(ws, pageId)
    .all<JournalEntry>();
  return results;
}

/**
 * The journal's entry for `date`: the existing one, or a new note that starts from the page's own text
 * (the page is the template). Returns the entry's id, or null when the workspace has no Note type.
 */
export async function journalEntryFor(ws: string, pageId: string, date: string): Promise<{ id: string; created: boolean } | null> {
  const found = await db()
    .prepare(`SELECT id FROM objects WHERE workspace_id = ? AND deleted_at IS NULL AND json_extract(properties, '$._journal') = ? AND json_extract(properties, '$._date') = ? LIMIT 1`)
    .bind(ws, pageId, date)
    .first<{ id: string }>();
  if (found) return { id: found.id, created: false };
  const typeId = await noteTypeFor(ws);
  const page = await getObject(pageId);
  if (!typeId || !page || page.workspace_id !== ws) return null;
  const title = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
  const id = await createObject({ workspaceId: ws, typeId, title, properties: { _journal: pageId, _date: date } as never });
  const template = (page.content as Block[]) ?? [];
  if (template.length) await saveContent(id, JSON.parse(JSON.stringify(template)) as Block[]);
  return { id, created: true };
}
