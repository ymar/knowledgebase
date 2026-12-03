import type { APIRoute } from 'astro';
import { completeTask, getObject, isTaskType, rescheduleTasks, saveUndo, snapshotObjects } from '../../../lib/db';
import { isIsoDay, requestTimeZone, todayIn } from '../../../lib/format';
import { json } from '../../../lib/http';
import { resolveWs } from '../../../lib/workspace';

/**
 * Wrap up the day in one go: JSON `{ done: id[], move: id[], to: 'YYYY-MM-DD', workspaceId }`.
 * Ticks the done ones (repeating tasks move on as usual) and moves the rest to `to`.
 * The line for today's note is added by the page itself (quick capture), so an open editor keeps it.
 */
export const POST: APIRoute = async ({ request, locals }) => {
  const body = (await request.json().catch(() => ({}))) as { done?: unknown; move?: unknown; to?: unknown; workspaceId?: string };
  const ws = resolveWs(locals, body.workspaceId ?? null);
  const today = todayIn(requestTimeZone(request));
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 200) : []);
  const mine = async (list: string[]) => {
    const out: string[] = [];
    for (const id of list) {
      const o = await getObject(id);
      if (o && o.workspace_id === ws && isTaskType(o.type_id)) out.push(id);
    }
    return out;
  };
  const done = await mine(ids(body.done));
  const to = typeof body.to === 'string' && isIsoDay(body.to) && body.to > today ? body.to : null;
  const moveIds = to ? (await mine(ids(body.move))).filter((id) => !done.includes(id)) : [];
  const undo = await saveUndo(ws, 'Wrapped up the day', await snapshotObjects(ws, [...done, ...moveIds]));
  for (const id of done) await completeTask(id, true, today);
  if (to) await rescheduleTasks(ws, moveIds, to);
  return json({ done: done.length, moved: moveIds.length, to, undo });
};
