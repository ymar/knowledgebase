import type { ObjectSummary } from '../schema';
import { db, nowIso } from './index';
import { createObject, getObject, setObjectMeta } from './objects';
import { saveContent } from './links';
import { BOARD_COLUMNS, setTaskStatus } from './tasks';
import type { Block } from '../doc';

/** Page types are the starter 'type_page' and its per-workspace copies 'type_page__<ws>'. */
export const isPageType = (typeId: string): boolean => typeId === 'type_page' || typeId.startsWith('type_page__');

/** What a page can look like (the Layout property's options). */
export const LAYOUTS = ['Document', 'Checklist', 'Journal', 'Board', 'Timeline', 'Icebox', 'Social', 'Folder'] as const;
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

/** What the layouts are called in the "New" panel and the layout switcher. */
export const LAYOUT_INFO: Record<Layout, { icon: string; text: string }> = {
  Document: { icon: 'file-text', text: 'Free writing, with everything the editor can do.' },
  Checklist: { icon: 'check-square', text: 'A list of tasks to tick off, with notes under it.' },
  Journal: { icon: 'calendar', text: 'One entry per day. The page text is the template.' },
  Board: { icon: 'layout', text: 'Tasks in columns by status, with notes under it.' },
  Timeline: { icon: 'target', text: 'Tasks as bars over the weeks, planned back or forward.' },
  Icebox: { icon: 'archive', text: 'Tasks parked without a date. Thaw one when it is time.' },
  Social: { icon: 'message', text: 'Posts for this page by stage: idea, draft, scheduled, posted.' },
  Folder: { icon: 'folder', text: 'Groups pages in the sidebar.' },
};

const PAGE_TYPE_SQL = "(o.type_id = 'type_page' OR o.type_id LIKE 'type\\_page\\_\\_%' ESCAPE '\\')";
const TASK_TYPE_SQL = "(o.type_id = 'type_task' OR o.type_id LIKE 'type\\_task\\_\\_%' ESCAPE '\\')";

export interface PageNode {
  id: string;
  title: string;
  icon: string | null;
  layout: Layout;
  /** The folder page this page sits in (hidden `_folder`), if any. */
  folder: string | null;
}

/** Every live page in the workspace, for the sidebar tree (folders and the pages in them). */
export async function pageTree(ws: string): Promise<PageNode[]> {
  const { results } = await db()
    .prepare(
      `SELECT o.id, o.title, json_extract(o.properties, '$._icon') AS icon, json_extract(o.properties, '$.layout') AS layout,
              json_extract(o.properties, '$._folder') AS folder
       FROM objects o WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${PAGE_TYPE_SQL}
       ORDER BY o.title COLLATE NOCASE LIMIT 300`,
    )
    .bind(ws)
    .all<{ id: string; title: string; icon: string | null; layout: string | null; folder: string | null }>();
  return results.map((r) => ({ ...r, layout: layoutOf(r.layout) }));
}

/** Puts a page in a folder (a Folder-layout page of the same workspace), or back at the top (`null`). */
export async function setPageFolder(pageId: string, folderId: string | null): Promise<boolean> {
  const page = await getObject(pageId);
  if (!page || !isPageType(page.type_id)) return false;
  if (folderId === null) {
    await setObjectMeta(pageId, '_folder', null);
    return true;
  }
  const folder = await getObject(folderId);
  if (!folder || folder.workspace_id !== page.workspace_id || !isPageType(folder.type_id) || layoutOf(folder.properties.layout) !== 'Folder' || folder.id === page.id) return false;
  await setObjectMeta(pageId, '_folder', folderId);
  return true;
}

/** Switches a page's layout. Folders with pages in them can't stop being folders (their pages would vanish). */
export async function setPageLayout(pageId: string, layout: string): Promise<'ok' | 'bad' | 'has-pages'> {
  const page = await getObject(pageId);
  if (!page || !isPageType(page.type_id) || !(LAYOUTS as readonly string[]).includes(layout)) return 'bad';
  const was = layoutOf(page.properties.layout);
  if (was === 'Folder' && layout !== 'Folder') {
    const n = await db()
      .prepare(`SELECT COUNT(*) AS n FROM objects WHERE workspace_id = ? AND deleted_at IS NULL AND json_extract(properties, '$._folder') = ?`)
      .bind(page.workspace_id, pageId)
      .first<{ n: number }>();
    if (n?.n) return 'has-pages';
  }
  if (layout === 'Folder') await setObjectMeta(pageId, '_folder', null);
  await db()
    .prepare(`UPDATE objects SET properties = json_set(properties, '$.layout', ?), updated_at = ? WHERE id = ? AND deleted_at IS NULL`)
    .bind(layout, nowIso(), pageId)
    .run();
  return 'ok';
}

/** Deletes a folder: its pages move back out, the folder goes to the trash. One batch. */
export async function deleteFolder(folderId: string): Promise<number> {
  const folder = await getObject(folderId);
  if (!folder || !isPageType(folder.type_id)) return 0;
  const d = db();
  const now = nowIso();
  const [moved] = await d.batch([
    d.prepare(`UPDATE objects SET properties = json_remove(properties, '$._folder'), updated_at = ? WHERE workspace_id = ? AND deleted_at IS NULL AND json_extract(properties, '$._folder') = ?`).bind(now, folder.workspace_id, folderId),
    d.prepare(`UPDATE objects SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`).bind(now, now, folderId),
  ]);
  return moved.meta.changes ?? 0;
}

export interface IceTask {
  id: string;
  title: string;
  priority: string | null;
  estimate: number | null;
  created_at: string;
}

/** A page's icebox: open tasks that have the page as Context and no date. Oldest first. */
export async function iceboxTasks(ws: string, pageId: string): Promise<IceTask[]> {
  const { results } = await db()
    .prepare(
      `SELECT o.id, o.title, json_extract(o.properties, '$.priority') AS priority, json_extract(o.properties, '$.estimate') AS estimate, o.created_at
       FROM objects o
       WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
         AND COALESCE(json_extract(o.properties, '$.done'), 0) = 0
         AND json_extract(o.properties, '$.date') IS NULL
         AND EXISTS (SELECT 1 FROM json_each(o.properties, '$.context') c WHERE c.value = ?)
       ORDER BY o.created_at LIMIT 300`,
    )
    .bind(ws, pageId)
    .all<IceTask>();
  return results;
}

export interface PagePost extends ObjectSummary {
  platform: string | null;
  status: string | null;
  date: string | null;
}

/** Posts that belong to a Social page (hidden `_page`), newest first. */
export async function pagePosts(ws: string, pageId: string): Promise<PagePost[]> {
  const { results } = await db()
    .prepare(
      `SELECT o.id, o.type_id, o.title, o.updated_at, json_extract(o.properties, '$._icon') AS icon,
              t.name AS type_name, t.slug AS type_slug, t.icon AS type_icon, t.color AS type_color,
              json_extract(o.properties, '$.platform') AS platform, json_extract(o.properties, '$.status') AS status,
              json_extract(o.properties, '$.date') AS date
       FROM objects o JOIN types t ON t.id = o.type_id
       WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND json_extract(o.properties, '$._page') = ?
       ORDER BY o.created_at DESC LIMIT 300`,
    )
    .bind(ws, pageId)
    .all<PagePost>();
  return results;
}

/** A Board page's own columns (hidden `_columns`), or null when it still uses the Task statuses. */
export const DEFAULT_COLUMNS = ['Not started', 'In progress', 'Done'];
export const MAX_COLUMNS = 12;
export function boardColumns(properties: Record<string, unknown>): string[] | null {
  const v = properties._columns;
  return Array.isArray(v) && v.length > 0 && v.every((c) => typeof c === 'string') ? (v as string[]) : null;
}
const cleanColumn = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);

/** Which column each task sits in on this page (hidden `_cols` on the task, keyed by page). Tasks without one are in the first. */
export async function taskColumns(ws: string, pageId: string): Promise<Record<string, string>> {
  const { results } = await db()
    .prepare(
      `SELECT o.id, json_extract(o.properties, '$._cols."' || ?2 || '"') AS col
       FROM objects o
       WHERE o.workspace_id = ?1 AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
         AND EXISTS (SELECT 1 FROM json_each(o.properties, '$.context') c WHERE c.value = ?2)
         AND json_extract(o.properties, '$._cols."' || ?2 || '"') IS NOT NULL`,
    )
    .bind(ws, pageId)
    .all<{ id: string; col: string }>();
  return Object.fromEntries(results.map((r) => [r.id, r.col]));
}

export type ColumnOp =
  | { op: 'use' }
  | { op: 'reset' }
  | { op: 'add'; name: string }
  | { op: 'rename'; from: string; to: string }
  | { op: 'delete'; name: string }
  | { op: 'move'; id: string; column: string };

/** Edits a Board page's columns. Returns the columns now, or an error message. */
/** The Task status a column name stands for ("in progress" -> "In progress"), or null for a label of your own. */
export const statusForColumn = (name: string): string | null => BOARD_COLUMNS.find((c) => c.toLowerCase() === name.toLowerCase()) ?? null;

export async function editBoardColumns(pageId: string, input: ColumnOp, today: string): Promise<{ columns: string[] | null; done?: boolean } | { error: string }> {
  const page = await getObject(pageId);
  if (!page || !isPageType(page.type_id) || layoutOf(page.properties.layout) !== 'Board') return { error: 'Not a board page' };
  const d = db();
  const now = nowIso();
  const current = boardColumns(page.properties);
  const save = async (cols: string[] | null, extra: D1PreparedStatement[] = []) => {
    const stmt = cols
      ? d.prepare(`UPDATE objects SET properties = json_set(properties, '$._columns', json(?)), updated_at = ? WHERE id = ?`).bind(JSON.stringify(cols), now, pageId)
      : d.prepare(`UPDATE objects SET properties = json_remove(properties, '$._columns'), updated_at = ? WHERE id = ?`).bind(now, pageId);
    await d.batch([stmt, ...extra]);
    return { columns: cols };
  };
  const taskStmt = (where: string, col: string | null, ...args: string[]) =>
    d.prepare(`UPDATE objects SET properties = json_patch(properties, json_object('_cols', json_object(?, ?))), updated_at = ? WHERE workspace_id = ? AND deleted_at IS NULL AND ${where}`)
      .bind(pageId, col, now, page.workspace_id, ...args);
  if (input.op === 'use') return current ? { columns: current } : save([...DEFAULT_COLUMNS]);
  if (input.op === 'reset') return save(null);
  if (!current) return { error: 'This board uses the task statuses. Switch to your own columns first.' };
  const exists = (n: string) => current.some((c) => c.toLowerCase() === n.toLowerCase());
  switch (input.op) {
    case 'add': {
      const name = cleanColumn(input.name);
      if (!name) return { error: 'Give the column a name.' };
      if (exists(name)) return { error: 'There is already a column with that name.' };
      if (current.length >= MAX_COLUMNS) return { error: `A board can have up to ${MAX_COLUMNS} columns.` };
      return save([...current, name]);
    }
    case 'rename': {
      const to = cleanColumn(input.to);
      const i = current.indexOf(input.from);
      if (i < 0 || !to) return { error: 'No such column.' };
      if (to.toLowerCase() !== input.from.toLowerCase() && exists(to)) return { error: 'There is already a column with that name.' };
      const next = current.map((c, j) => (j === i ? to : c));
      return save(next, [taskStmt(`json_extract(properties, '$._cols."' || ? || '"') = ?`, to, pageId, input.from)]);
    }
    case 'delete': {
      if (current.length <= 1) return { error: 'A board needs at least one column.' };
      if (!current.includes(input.name)) return { error: 'No such column.' };
      // Its tasks fall back to the first column left (their marker is cleared).
      return save(current.filter((c) => c !== input.name), [taskStmt(`json_extract(properties, '$._cols."' || ? || '"') = ?`, null, pageId, input.name)]);
    }
    case 'move': {
      if (!current.includes(input.column)) return { error: 'No such column.' };
      const task = await getObject(input.id);
      if (!task || task.workspace_id !== page.workspace_id || !isTaskTypeId(task.type_id)) return { error: 'Not a task.' };
      await taskStmt('id = ?', input.column, task.id).run();
      // A column named like a Task status is that status: the board and the Tasks page stay one state. Done ticks.
      const status = statusForColumn(input.column);
      if (status) return { columns: current, done: (await setTaskStatus(task.id, status, today)).done };
      return { columns: current };
    }
  }
}
const isTaskTypeId = (id: string): boolean => id === 'type_task' || id.startsWith('type_task__');
