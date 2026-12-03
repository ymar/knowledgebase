import type { APIRoute } from 'astro';
import { checklistToTasks, getObject } from '../../../../lib/db';
import { json } from '../../../../lib/http';
import { requestTimeZone, todayIn } from '../../../../lib/format';

/**
 * Turn open checklist items of an object's note into tasks: `{ blockIds?: string[] }` (none = every open item).
 * Each item becomes a Task (the note as Context, or the day as Date on a daily note) and a link in the note.
 */
export const POST: APIRoute = async ({ params, request }) => {
  const object = await getObject(params.id!);
  if (!object) return json({ error: 'Not found' }, 404);
  const body = (await request.json().catch(() => ({}))) as { blockIds?: unknown };
  const ids = Array.isArray(body.blockIds) && body.blockIds.every((x) => typeof x === 'string') ? (body.blockIds as string[]) : undefined;
  const created = await checklistToTasks(object.id, todayIn(requestTimeZone(request)), ids);
  if (!created) return json({ error: 'Nothing to turn into tasks (the Task type may be off).' }, 409);
  return json({ created });
};
