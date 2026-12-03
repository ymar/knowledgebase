import type { APIRoute } from 'astro';
import { getObject, isTaskType, saveUndo, setPropertyValue, snapshotObjects } from '../../../lib/db';
import { isIsoDay } from '../../../lib/format';
import { json } from '../../../lib/http';

/** Week planner moves: JSON `{ id, date }` sets a task's Date; `date: null` makes it unplanned (Inbox). */
export const POST: APIRoute = async ({ request }) => {
  const body = (await request.json().catch(() => ({}))) as { id?: unknown; date?: unknown };
  const o = typeof body.id === 'string' ? await getObject(body.id) : null;
  if (!o || !isTaskType(o.type_id)) return json({ error: 'Not a task' }, 404);
  const date = body.date === null ? null : typeof body.date === 'string' && isIsoDay(body.date) ? body.date : undefined;
  if (date === undefined) return json({ error: 'Bad date' }, 400);
  const undo = await saveUndo(o.workspace_id, `Moved “${o.title}”`, await snapshotObjects(o.workspace_id, [o.id]));
  await setPropertyValue(o.id, 'date', date);
  return json({ id: o.id, date, undo });
};
