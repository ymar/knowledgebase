import { db, nowIso } from './index';
import { relationIds } from '../schema';

const TASK_TYPE_SQL = "(o.type_id = 'type_task' OR o.type_id LIKE 'type\\_task\\_\\_%' ESCAPE '\\')";

export interface TimelineTask {
  id: string;
  title: string;
  done: boolean;
  /** First day (the task's Date). */
  start: string;
  /** Last day: the Deadline, else the Date. */
  end: string;
  estimate: number | null;
  priority: string | null;
  /** Ids of tasks that must finish first. */
  deps: string[];
}

const parse = (v: string | null): unknown => {
  if (!v) return null;
  try { return JSON.parse(v); } catch { return v; }
};

/**
 * Tasks with a Date, for the timeline. With `ctx`, only tasks that have that object as Context.
 * A task runs from its Date to its Deadline (or just its Date); a Deadline before the Date is ignored.
 */
export async function timelineTasks(ws: string, opts: { ctx?: string; limit?: number } = {}): Promise<TimelineTask[]> {
  const ctx = opts.ctx ? 'AND EXISTS (SELECT 1 FROM json_each(o.properties, \'$.context\') c WHERE c.value = ?2)' : '';
  const stmt = db().prepare(
    `SELECT o.id, o.title, COALESCE(json_extract(o.properties, '$.done'), 0) AS done,
            json_extract(o.properties, '$.date') AS date, json_extract(o.properties, '$.deadline') AS deadline,
            json_extract(o.properties, '$.estimate') AS estimate, json_extract(o.properties, '$.priority') AS priority,
            json_extract(o.properties, '$.depends') AS depends
     FROM objects o
     WHERE o.workspace_id = ?1 AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
       AND json_extract(o.properties, '$.date') IS NOT NULL ${ctx}
     ORDER BY json_extract(o.properties, '$.date'), o.created_at
     LIMIT ${Math.min(opts.limit ?? 300, 500)}`,
  );
  const { results } = await (opts.ctx ? stmt.bind(ws, opts.ctx) : stmt.bind(ws)).all<{
    id: string; title: string; done: number; date: string; deadline: string | null; estimate: number | null; priority: string | null; depends: string | null;
  }>();
  return results.map((r) => ({
    id: r.id,
    title: r.title,
    done: !!r.done,
    start: r.date,
    end: r.deadline && r.deadline >= r.date ? r.deadline : r.date,
    estimate: r.estimate,
    priority: r.priority,
    deps: relationIds(parse(r.depends)),
  }));
}

export interface PlannableTask {
  id: string;
  title: string;
  estimate: number | null;
  deps: string[];
}

/** Open tasks that have `ctx` as Context: the set a plan lays out. */
export async function plannableTasks(ws: string, ctx: string): Promise<PlannableTask[]> {
  const { results } = await db()
    .prepare(
      `SELECT o.id, o.title, json_extract(o.properties, '$.estimate') AS estimate, json_extract(o.properties, '$.depends') AS depends
       FROM objects o
       WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
         AND COALESCE(json_extract(o.properties, '$.done'), 0) = 0
         AND EXISTS (SELECT 1 FROM json_each(o.properties, '$.context') c WHERE c.value = ?)
       ORDER BY o.created_at LIMIT 200`,
    )
    .bind(ws, ctx)
    .all<{ id: string; title: string; estimate: number | null; depends: string | null }>();
  return results.map((r) => ({ id: r.id, title: r.title, estimate: r.estimate, deps: relationIds(parse(r.depends)) }));
}

/**
 * Sets Date and Deadline of several tasks in one batch. A plan that moves a task later is not a
 * postponement, so the push counter (trigger `task_postponed`) is put back to what it was.
 */
export async function applySchedule(ws: string, slots: { id: string; start: string; end: string }[]): Promise<void> {
  if (!slots.length) return;
  const d = db();
  const now = nowIso();
  const marks = slots.map(() => '?').join(',');
  const { results } = await d
    .prepare(`SELECT id, json_extract(properties, '$._postponed') AS p FROM objects WHERE workspace_id = ? AND id IN (${marks})`)
    .bind(ws, ...slots.map((s) => s.id))
    .all<{ id: string; p: number | null }>();
  const before = new Map(results.map((r) => [r.id, r.p]));
  await d.batch(
    slots.flatMap((s) => [
      d.prepare(`UPDATE objects SET properties = json_set(properties, '$.date', ?, '$.deadline', ?), updated_at = ? WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL`).bind(s.start, s.end, now, s.id, ws),
      before.get(s.id) == null
        ? d.prepare(`UPDATE objects SET properties = json_remove(properties, '$._postponed') WHERE id = ? AND workspace_id = ?`).bind(s.id, ws)
        : d.prepare(`UPDATE objects SET properties = json_set(properties, '$._postponed', ?) WHERE id = ? AND workspace_id = ?`).bind(before.get(s.id), s.id, ws),
    ]),
  );
}
