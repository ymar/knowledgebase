import type { ObjectSummary } from '../schema';
import { db, nowIso } from './index';
import { nextDateOnComplete } from '../task-logic';

/** Task types are the starter 'type_task' and its per-workspace copies 'type_task__<ws>'. */
export const isTaskType = (typeId: string): boolean => typeId === 'type_task' || typeId.startsWith('type_task__');
const TASK_TYPE_SQL = "(t.id = 'type_task' OR t.id LIKE 'type\\_task\\_\\_%' ESCAPE '\\')";

export interface TaskRow extends ObjectSummary {
  done: number;
  date: string | null;
  deadline: string | null;
  priority: string | null;
  status: string | null;
  repeat: string | null;
  /** JSON array (or single id) of linked context objects. */
  context: string | null;
  done_at: string | null;
  time: string | null;
  /** Estimated minutes, if set. */
  estimate: number | null;
  /** How often this open task was pushed to a later date (migration 0018's trigger). */
  postponed: number;
  /** Checkboxes in the task's own note (subtasks), for the progress ring. */
  sub_total: number;
  sub_done: number;
}

const SELECT = `
  SELECT o.id, o.type_id, o.title, o.updated_at, json_extract(o.properties, '$._icon') AS icon,
         t.name AS type_name, t.slug AS type_slug, t.icon AS type_icon, t.color AS type_color,
         COALESCE(json_extract(o.properties, '$.done'), 0) AS done,
         json_extract(o.properties, '$.date') AS date,
         json_extract(o.properties, '$.deadline') AS deadline,
         json_extract(o.properties, '$.priority') AS priority,
         json_extract(o.properties, '$.status') AS status,
         json_extract(o.properties, '$.repeat') AS repeat,
         json_extract(o.properties, '$.context') AS context,
         json_extract(o.properties, '$.done_at') AS done_at,
         json_extract(o.properties, '$.time') AS time,
         json_extract(o.properties, '$.estimate') AS estimate,
         COALESCE(json_extract(o.properties, '$._postponed'), 0) AS postponed,
         (SELECT COUNT(*) FROM json_tree(o.content) j WHERE j.key = 'type' AND j.value = 'checkListItem') AS sub_total,
         (SELECT COUNT(*) FROM json_tree(o.content) j WHERE j.key = 'checked' AND j.value = 1) AS sub_done
  FROM objects o JOIN types t ON t.id = o.type_id`;

/** Within a group: timed first (by time), then deadlines, then priority (High, Medium, Low, none), then age. */
const ORDER = `(json_extract(o.properties, '$.time') IS NULL), json_extract(o.properties, '$.time'),
  (json_extract(o.properties, '$.deadline') IS NULL),
  CASE json_extract(o.properties, '$.priority') WHEN 'High' THEN 0 WHEN 'Medium' THEN 1 WHEN 'Low' THEN 2 ELSE 3 END,
  o.created_at`;

/**
 * Tasks for a daily note: those planned for `date` (done or not), plus, on today's
 * note only, open tasks that slipped: planned before today or with a deadline today or earlier.
 */
export async function tasksForDay(ws: string, date: string, today: string): Promise<{ planned: TaskRow[]; due: TaskRow[]; completed: TaskRow[] }> {
  const d = db();
  const [planned, due, completed] = await d.batch([
    d
      .prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
                AND json_extract(o.properties, '$.date') = ?
                ORDER BY done, ${ORDER}`)
      .bind(ws, date),
    d
      .prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
                AND ? = ? AND COALESCE(json_extract(o.properties, '$.done'), 0) = 0
                AND COALESCE(json_extract(o.properties, '$.date'), '') != ?
                AND (json_extract(o.properties, '$.date') < ? OR json_extract(o.properties, '$.deadline') <= ?)
                ORDER BY COALESCE(json_extract(o.properties, '$.deadline'), json_extract(o.properties, '$.date')), ${ORDER}
                LIMIT 100`)
      .bind(ws, date, today, date, today, today),
    d
      .prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
                AND json_extract(o.properties, '$.done_at') = ?
                AND COALESCE(json_extract(o.properties, '$.date'), '') != ?
                ORDER BY o.updated_at`)
      .bind(ws, date, date),
  ]);
  return { planned: planned.results as TaskRow[], due: due.results as TaskRow[], completed: completed.results as TaskRow[] };
}

/** Open and recently done tasks whose Context links to `objectId`. */
export async function tasksForObject(ws: string, objectId: string): Promise<TaskRow[]> {
  const { results } = await db()
    .prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
              AND EXISTS (SELECT 1 FROM json_each(o.properties, '$.context') c WHERE c.value = ?)
              ORDER BY done, COALESCE(json_extract(o.properties, '$.date'), '9999'), ${ORDER}
              LIMIT 200`)
    .bind(ws, objectId)
    .all<TaskRow>();
  return results;
}

/**
 * Ticks a task done or open. A recurring task (Repeat set) doesn't close when ticked:
 * its Date moves to the next occurrence and `last_done` records today. A one-off task
 * records `done_at` (shown on that day's note) or clears it when reopened.
 */
export async function completeTask(id: string, done: boolean, today: string): Promise<{ done: boolean; date: string | null }> {
  const d = db();
  const row = await d
    .prepare(`SELECT json_extract(properties, '$.date') AS date, json_extract(properties, '$.repeat') AS repeat,
                     json_extract(properties, '$.repeat_from') AS repeat_from, json_extract(properties, '$.repeat_days') AS repeat_days
              FROM objects WHERE id = ? AND deleted_at IS NULL`)
    .bind(id)
    .first<{ date: string | null; repeat: string | null; repeat_from: string | null; repeat_days: string | null }>();
  if (!row) throw new Error('Not found');
  const now = nowIso();
  if (done && row.repeat) {
    const days = (() => { try { const v = JSON.parse(row.repeat_days ?? '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } })();
    const next = nextDateOnComplete(row.date, row.repeat, row.repeat_from, today, days);
    await d
      .prepare(`UPDATE objects SET properties = json_set(properties, '$.date', ?, '$.done', json('false'), '$.last_done', ?),
                updated_at = ? WHERE id = ?`)
      .bind(next, today, now, id)
      .run();
    return { done: false, date: next };
  }
  await d
    .prepare(`UPDATE objects SET properties = json_set(properties, '$.done', json(?), '$.done_at', ?), updated_at = ? WHERE id = ?`)
    .bind(done ? 'true' : 'false', done ? today : null, now, id)
    .run();
  return { done, date: row.date };
}

/** Moves open tasks to another date in one batch (the daily note's "Move to tomorrow"). */
export async function rescheduleTasks(ws: string, ids: string[], date: string): Promise<void> {
  if (!ids.length) return;
  const d = db();
  const now = nowIso();
  await d.batch(
    ids.map((id) =>
      d.prepare(`UPDATE objects SET properties = json_set(properties, '$.date', ?), updated_at = ?
                 WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL AND COALESCE(json_extract(properties, '$.done'), 0) = 0`)
        .bind(date, now, id, ws),
    ),
  );
}

export interface TaskBuckets {
  inbox: TaskRow[];
  today: TaskRow[];
  /** Planned or due on another day, oldest first (overdue at the top). */
  scheduled: TaskRow[];
  /** Every open task, by priority. */
  open: TaskRow[];
  done: TaskRow[];
}

/** A status counts as "triaged" unless it's empty or "Not started". */
const triaged = (s: string | null) => !!s && s !== 'Not started';

/**
 * Every task of a workspace, in the sections Capacities uses on its Tasks view:
 * Inbox (open, no date, no deadline and no status yet), Today (planned today, deadline today or
 * passed, In progress, or done today), Scheduled (open, another day; overdue first),
 * Open (all open, by priority), Completed (20 most recent).
 */
export async function allTasks(ws: string, today: string): Promise<TaskBuckets> {
  const d = db();
  const [open, done] = await d.batch([
    d.prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
               AND COALESCE(json_extract(o.properties, '$.done'), 0) = 0
               ORDER BY COALESCE(json_extract(o.properties, '$.date'), json_extract(o.properties, '$.deadline'), '9999'), ${ORDER}
               LIMIT 500`).bind(ws),
    d.prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
               AND COALESCE(json_extract(o.properties, '$.done'), 0) = 1
               ORDER BY COALESCE(json_extract(o.properties, '$.done_at'), '') DESC, o.updated_at DESC LIMIT 50`).bind(ws),
  ]);
  const doneRows = done.results as TaskRow[];
  const b: TaskBuckets = { inbox: [], today: [], scheduled: [], open: [], done: doneRows.slice(0, 20) };
  const rank = (t: TaskRow) => ({ High: 0, Medium: 1, Low: 2 } as Record<string, number>)[t.priority ?? ''] ?? 3;
  for (const t of open.results as TaskRow[]) {
    b.open.push(t);
    if (t.date === today || (t.deadline && t.deadline <= today) || (t.date && t.date < today) || t.status === 'In progress') b.today.push(t);
    else if (!t.date && !t.deadline && !triaged(t.status)) b.inbox.push(t);
    else if (t.date || t.deadline) b.scheduled.push(t);
  }
  b.open.sort((x, y) => rank(x) - rank(y));
  // Today also shows what you finished today.
  b.today.push(...doneRows.filter((t) => t.done_at === today));
  return b;
}

export const BOARD_COLUMNS = ['Not started', 'Next up', 'In progress', 'Blocked', 'Done'] as const;

/** Tasks for a status board, optionally only those with `contextId` as Context. Done = 30 most recent. */
export async function taskBoard(ws: string, contextId?: string): Promise<Record<(typeof BOARD_COLUMNS)[number], TaskRow[]>> {
  const ctx = contextId ? `AND EXISTS (SELECT 1 FROM json_each(o.properties, '$.context') c WHERE c.value = ?)` : '';
  const args = contextId ? [ws, contextId] : [ws];
  const d = db();
  const [open, done] = await d.batch([
    d.prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL} ${ctx}
               AND COALESCE(json_extract(o.properties, '$.done'), 0) = 0 ORDER BY ${ORDER} LIMIT 500`).bind(...args),
    d.prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL} ${ctx}
               AND COALESCE(json_extract(o.properties, '$.done'), 0) = 1 ORDER BY o.updated_at DESC LIMIT 30`).bind(...args),
  ]);
  const cols = Object.fromEntries(BOARD_COLUMNS.map((c) => [c, [] as TaskRow[]])) as Record<(typeof BOARD_COLUMNS)[number], TaskRow[]>;
  for (const t of open.results as TaskRow[]) {
    const s = (BOARD_COLUMNS as readonly string[]).includes(t.status ?? '') && t.status !== 'Done' ? (t.status as (typeof BOARD_COLUMNS)[number]) : 'Not started';
    cols[s].push(t);
  }
  cols.Done = done.results as TaskRow[];
  return cols;
}

/** Moves a task to a board column: sets Status, and Done ticks it (recurrence applies). */
export async function setTaskStatus(id: string, status: string, today: string): Promise<{ done: boolean; date: string | null }> {
  const d = db();
  const row = await d.prepare(`SELECT COALESCE(json_extract(properties, '$.done'), 0) AS done FROM objects WHERE id = ? AND deleted_at IS NULL`).bind(id).first<{ done: number }>();
  if (!row) throw new Error('Not found');
  if (status === 'Done') return completeTask(id, true, today);
  await d.prepare(`UPDATE objects SET properties = json_set(properties, '$.status', ?), updated_at = ? WHERE id = ?`).bind(status, nowIso(), id).run();
  if (row.done) return completeTask(id, false, today);
  return { done: false, date: null };
}

/** The workspace's Task type id, if it exists and is on. */
export async function taskTypeIdFor(ws: string): Promise<string | null> {
  const r = await db()
    .prepare(`SELECT t.id FROM types t WHERE t.workspace_id = ? AND t.enabled = 1 AND ${TASK_TYPE_SQL} LIMIT 1`)
    .bind(ws)
    .first<{ id: string }>();
  return r?.id ?? null;
}

export interface ChecklistSource extends ObjectSummary {
  content: string;
}

/**
 * Objects (not tasks) whose note has an unticked checklist item, newest edit first. The caller
 * extracts the items (doc.ts `openChecklistItems`). Tasks keep theirs as subtasks.
 */
export async function objectsWithOpenChecklists(ws: string, limit = 100): Promise<ChecklistSource[]> {
  const { results } = await db()
    .prepare(
      `SELECT o.id, o.type_id, o.title, o.updated_at, json_extract(o.properties, '$._icon') AS icon, o.content,
              t.name AS type_name, t.slug AS type_slug, t.icon AS type_icon, t.color AS type_color
       FROM objects o JOIN types t ON t.id = o.type_id
       WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND NOT ${TASK_TYPE_SQL}
         AND EXISTS (SELECT 1 FROM json_tree(o.content) j WHERE j.key = 'checked' AND j.value = 0)
       ORDER BY o.updated_at DESC
       LIMIT ?`,
    )
    .bind(ws, limit)
    .all<ChecklistSource>();
  return results;
}

/**
 * Open tasks you keep putting off: pushed to a later date at least twice (the `_postponed` count), or
 * planned more than a week ago and still open. Most pushed first, then oldest.
 */
export async function staleTasks(ws: string, today: string, limit = 100): Promise<TaskRow[]> {
  const weekAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
  const { results } = await db()
    .prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
              AND COALESCE(json_extract(o.properties, '$.done'), 0) = 0
              AND (COALESCE(json_extract(o.properties, '$._postponed'), 0) >= 2 OR json_extract(o.properties, '$.date') < ?)
              ORDER BY COALESCE(json_extract(o.properties, '$._postponed'), 0) DESC, json_extract(o.properties, '$.date'), o.created_at
              LIMIT ?`)
    .bind(ws, weekAgo, limit)
    .all<TaskRow>();
  return results;
}

export interface WeekPlanRows {
  /** Tasks planned Monday to Sunday (done ones too), by date. */
  planned: TaskRow[];
  /** Open tasks without a date (the Inbox), newest first. */
  unplanned: TaskRow[];
  /** Open tasks planned before this Monday. */
  earlier: TaskRow[];
}

/** Everything the week planner shows for the week starting `monday`. */
export async function weekPlan(ws: string, monday: string, sunday: string): Promise<WeekPlanRows> {
  const d = db();
  const [planned, unplanned, earlier] = await d.batch([
    d.prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
               AND json_extract(o.properties, '$.date') BETWEEN ? AND ?
               ORDER BY json_extract(o.properties, '$.date'), done, ${ORDER}`).bind(ws, monday, sunday),
    d.prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
               AND COALESCE(json_extract(o.properties, '$.done'), 0) = 0 AND json_extract(o.properties, '$.date') IS NULL
               ORDER BY o.created_at DESC LIMIT 60`).bind(ws),
    d.prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
               AND COALESCE(json_extract(o.properties, '$.done'), 0) = 0 AND json_extract(o.properties, '$.date') < ?
               ORDER BY json_extract(o.properties, '$.date') LIMIT 60`).bind(ws, monday),
  ]);
  return { planned: planned.results as TaskRow[], unplanned: unplanned.results as TaskRow[], earlier: earlier.results as TaskRow[] };
}

export interface DatedTask { id: string; title: string; done: number; date: string }

/** Tasks that have `objectId` as Context and a Date in [from, to]: the note's calendar block. */
export async function tasksForObjectBetween(ws: string, objectId: string, from: string, to: string): Promise<DatedTask[]> {
  const { results } = await db()
    .prepare(`SELECT o.id, o.title, COALESCE(json_extract(o.properties, '$.done'), 0) AS done, json_extract(o.properties, '$.date') AS date
              FROM objects o JOIN types t ON t.id = o.type_id
              WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
                AND json_extract(o.properties, '$.date') BETWEEN ? AND ?
                AND EXISTS (SELECT 1 FROM json_each(o.properties, '$.context') c WHERE c.value = ?)
              ORDER BY date, done, o.created_at LIMIT 400`)
    .bind(ws, from, to, objectId)
    .all<DatedTask>();
  return results;
}

export interface EverywhereTask {
  id: string;
  title: string;
  workspace_id: string;
  ws_name: string;
  ws_color: string;
  date: string | null;
  deadline: string | null;
  priority: string | null;
  time: string | null;
}

/**
 * Open tasks that are due or planned today or earlier, in every workspace (the one place that deliberately ignores
 * the current workspace; read-only, for the "All workspaces" tab). Opening one switches to its workspace.
 */
export async function dueEverywhere(today: string, limit = 300): Promise<EverywhereTask[]> {
  const { results } = await db()
    .prepare(
      `SELECT o.id, o.title, o.workspace_id, w.name AS ws_name, w.color AS ws_color,
              json_extract(o.properties, '$.date') AS date, json_extract(o.properties, '$.deadline') AS deadline,
              json_extract(o.properties, '$.priority') AS priority, json_extract(o.properties, '$.time') AS time
       FROM objects o JOIN workspaces w ON w.id = o.workspace_id JOIN types t ON t.id = o.type_id
       WHERE o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
         AND COALESCE(json_extract(o.properties, '$.done'), 0) = 0
         AND (json_extract(o.properties, '$.date') <= ?1 OR json_extract(o.properties, '$.deadline') <= ?1)
       ORDER BY w.sort_order, COALESCE(json_extract(o.properties, '$.date'), json_extract(o.properties, '$.deadline')), o.created_at
       LIMIT ?2`,
    )
    .bind(today, limit)
    .all<EverywhereTask>();
  return results;
}
