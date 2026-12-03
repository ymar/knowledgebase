import type { ObjectSummary } from '../schema';
import { db, nowIso } from './index';
import { getOrCreateDay } from './days';

/** Goal types are the starter 'type_goal' and its per-workspace copies 'type_goal__<ws>'. */
export const isGoalType = (typeId: string): boolean => typeId === 'type_goal' || typeId.startsWith('type_goal__');
const GOAL_TYPE_SQL = "(o.type_id = 'type_goal' OR o.type_id LIKE 'type\\_goal\\_\\_%' ESCAPE '\\')";
const TASK_TYPE_SQL = "(o.type_id = 'type_task' OR o.type_id LIKE 'type\\_task\\_\\_%' ESCAPE '\\')";

/** The workspace's Goal type if it exists and is on, else null (the goals pages then hide themselves). */
export async function goalTypeFor(ws: string): Promise<string | null> {
  const r = await db()
    .prepare("SELECT id FROM types WHERE workspace_id = ? AND enabled = 1 AND (id = 'type_goal' OR id LIKE 'type\\_goal\\_\\_%' ESCAPE '\\') LIMIT 1")
    .bind(ws)
    .first<{ id: string }>();
  return r?.id ?? null;
}

export interface GoalRow extends ObjectSummary {
  status: string | null;
  /** Monday of the week for a weekly goal; null for a meta goal. */
  week: string | null;
  /** The meta goal a weekly goal is part of. */
  parent: string | null;
  target: string | null;
  created_at: string;
}

/** Every live goal in the workspace. */
export async function listGoals(ws: string): Promise<GoalRow[]> {
  const { results } = await db()
    .prepare(
      `SELECT o.id, o.type_id, o.title, o.updated_at, o.created_at, json_extract(o.properties, '$._icon') AS icon,
              t.name AS type_name, t.slug AS type_slug, t.icon AS type_icon, t.color AS type_color,
              json_extract(o.properties, '$.status') AS status,
              json_extract(o.properties, '$.week') AS week,
              json_extract(o.properties, '$.parent') AS parent,
              json_extract(o.properties, '$.target') AS target
       FROM objects o JOIN types t ON t.id = o.type_id
       WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${GOAL_TYPE_SQL}
       ORDER BY o.created_at`,
    )
    .bind(ws)
    .all<GoalRow>();
  return results;
}

export interface WeekTask {
  id: string;
  title: string;
  done: number;
  date: string | null;
  done_at: string | null;
  priority: string | null;
  /** JSON (array or single id) of the task's Context objects. */
  context: string | null;
  /** Estimated minutes, if set. */
  estimate: number | null;
}

/** Tasks planned in [from, to], plus tasks finished in it (done_at), once each. */
export async function weekTasks(ws: string, from: string, to: string): Promise<WeekTask[]> {
  const { results } = await db()
    .prepare(
      `SELECT o.id, o.title,
              COALESCE(json_extract(o.properties, '$.done'), 0) AS done,
              json_extract(o.properties, '$.date') AS date,
              json_extract(o.properties, '$.done_at') AS done_at,
              json_extract(o.properties, '$.priority') AS priority,
              json_extract(o.properties, '$.context') AS context,
              json_extract(o.properties, '$.estimate') AS estimate
       FROM objects o
       WHERE o.workspace_id = ?1 AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
         AND (json_extract(o.properties, '$.date') BETWEEN ?2 AND ?3 OR json_extract(o.properties, '$.done_at') BETWEEN ?2 AND ?3)
       ORDER BY done, json_extract(o.properties, '$.date'), o.created_at`,
    )
    .bind(ws, from, to)
    .all<WeekTask>();
  return results;
}

/**
 * For each goal: the latest date before `before` of a task that served it (linked by Context), for
 * "last touched" on goals with nothing this week.
 */
export async function lastTouched(goalIds: string[], before: string): Promise<Record<string, string>> {
  if (!goalIds.length) return {};
  const { results } = await db()
    .prepare(
      `SELECT l.target_id AS id, MAX(COALESCE(json_extract(o.properties, '$.done_at'), json_extract(o.properties, '$.date'))) AS last
       FROM links l JOIN objects o ON o.id = l.source_id
       WHERE l.origin = 'property' AND l.target_id IN (${goalIds.map(() => '?').join(',')})
         AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
         AND COALESCE(json_extract(o.properties, '$.done_at'), json_extract(o.properties, '$.date')) < ?
       GROUP BY l.target_id`,
    )
    .bind(...goalIds, before)
    .all<{ id: string; last: string | null }>();
  return Object.fromEntries(results.filter((r) => r.last).map((r) => [r.id, r.last!]));
}

export interface WeekMeta {
  intention: string;
  reviewed: boolean;
}

/** A week's focus line and review mark, kept on its Monday's daily note (hidden keys). */
export async function getWeekMeta(ws: string, monday: string): Promise<WeekMeta> {
  const r = await db()
    .prepare(
      `SELECT json_extract(properties, '$.week_intention') AS intention, json_extract(properties, '$.week_reviewed_at') AS reviewed
       FROM objects WHERE workspace_id = ? AND type_id = 'type_day' AND title = ? AND deleted_at IS NULL`,
    )
    .bind(ws, monday)
    .first<{ intention: string | null; reviewed: string | null }>();
  return { intention: r?.intention ?? '', reviewed: !!r?.reviewed };
}

export async function setWeekIntention(ws: string, monday: string, intention: string): Promise<void> {
  const id = await getOrCreateDay(ws, monday);
  const text = intention.trim().slice(0, 300);
  const stmt = text
    ? db().prepare("UPDATE objects SET properties = json_set(properties, '$.week_intention', ?) WHERE id = ?").bind(text, id)
    : db().prepare("UPDATE objects SET properties = json_remove(properties, '$.week_intention') WHERE id = ?").bind(id);
  await stmt.run();
}

export async function setWeekReviewed(ws: string, monday: string, reviewed: boolean): Promise<void> {
  const id = await getOrCreateDay(ws, monday);
  const stmt = reviewed
    ? db().prepare("UPDATE objects SET properties = json_set(properties, '$.week_reviewed_at', ?) WHERE id = ?").bind(nowIso(), id)
    : db().prepare("UPDATE objects SET properties = json_remove(properties, '$.week_reviewed_at') WHERE id = ?").bind(id);
  await stmt.run();
}

export interface PastWeek {
  monday: string;
  done: number;
  weeklyTotal: number;
  weeklyAchieved: number;
  reviewed: boolean;
}

/** The `count` weeks before `monday`, newest first: tasks finished, weekly goals achieved, reviewed or not. */
export async function pastWeeks(ws: string, monday: string, count = 8): Promise<PastWeek[]> {
  const mondays = Array.from({ length: count }, (_, i) => new Date(Date.parse(`${monday}T00:00:00Z`) - (i + 1) * 7 * 86_400_000).toISOString().slice(0, 10));
  const from = mondays[mondays.length - 1];
  const d = db();
  const [done, weekly, reviewed] = await d.batch([
    // Monday of the week each task was finished in (done_at), counted.
    d.prepare(`SELECT date(json_extract(o.properties, '$.done_at'), '-' || ((CAST(strftime('%w', json_extract(o.properties, '$.done_at')) AS INTEGER) + 6) % 7) || ' days') AS week, COUNT(*) AS n
               FROM objects o WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${TASK_TYPE_SQL}
                 AND json_extract(o.properties, '$.done_at') >= ? AND json_extract(o.properties, '$.done_at') < ?
               GROUP BY week`).bind(ws, from, monday),
    d.prepare(`SELECT json_extract(o.properties, '$.week') AS week, COUNT(*) AS total,
                      SUM(json_extract(o.properties, '$.status') = 'Achieved') AS achieved
               FROM objects o WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${GOAL_TYPE_SQL}
                 AND json_extract(o.properties, '$.week') >= ? AND json_extract(o.properties, '$.week') < ?
                 AND COALESCE(json_extract(o.properties, '$.status'), '') != 'Dropped'
               GROUP BY week`).bind(ws, from, monday),
    d.prepare(`SELECT title FROM objects WHERE workspace_id = ? AND type_id = 'type_day' AND deleted_at IS NULL
                 AND title >= ? AND title < ? AND json_extract(properties, '$.week_reviewed_at') IS NOT NULL`).bind(ws, from, monday),
  ]);
  const doneBy = new Map((done.results as { week: string; n: number }[]).map((r) => [r.week, r.n]));
  const weeklyBy = new Map((weekly.results as { week: string; total: number; achieved: number }[]).map((r) => [r.week, r]));
  const reviewedSet = new Set((reviewed.results as { title: string }[]).map((r) => r.title));
  return mondays.map((m) => ({
    monday: m,
    done: doneBy.get(m) ?? 0,
    weeklyTotal: weeklyBy.get(m)?.total ?? 0,
    weeklyAchieved: weeklyBy.get(m)?.achieved ?? 0,
    reviewed: reviewedSet.has(m),
  }));
}
