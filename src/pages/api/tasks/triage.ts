import type { APIRoute } from 'astro';
import { getObject, isTaskType, saveUndo, setPropertyValue, snapshotObjects, softDeleteObject } from '../../../lib/db';
import { addDays, isIsoDay, requestTimeZone, todayIn } from '../../../lib/format';

/**
 * Deal with a task you keep pushing (Tasks › Pushed): `action` today | tomorrow | date (with `date`) |
 * someday (no date: back to the Inbox) | drop (to the trash, so it can be restored). Form post, back to `back`
 * with an Undo.
 */
export const POST: APIRoute = async ({ request, redirect }) => {
  const form = await request.formData();
  const field = (k: string) => String(form.get(k) ?? '').trim();
  const back = /^\/[a-z]/.test(field('back')) ? field('back') : '/tasks?tab=stale';
  const o = await getObject(field('id'));
  if (!o || !isTaskType(o.type_id)) return redirect(back, 303);
  const today = todayIn(requestTimeZone(request));
  const before = await snapshotObjects(o.workspace_id, [o.id]);
  const done = async (n: string) => {
    const undo = await saveUndo(o.workspace_id, n, before);
    return redirect(`${back}${back.includes('?') ? '&' : '?'}notice=${encodeURIComponent(n)}${undo ? `&undo=${undo}` : ''}`, 303);
  };
  switch (field('action')) {
    case 'today':
      await setPropertyValue(o.id, 'date', today);
      return done(`“${o.title}” is on today.`);
    case 'tomorrow':
      await setPropertyValue(o.id, 'date', addDays(today, 1));
      return done(`“${o.title}” moved to tomorrow.`);
    case 'date':
      if (!isIsoDay(field('date'))) return redirect(`${back}${back.includes('?') ? '&' : '?'}notice=${encodeURIComponent('Pick a date.')}`, 303);
      await setPropertyValue(o.id, 'date', field('date'));
      return done(`“${o.title}” moved.`);
    case 'someday':
      await setPropertyValue(o.id, 'date', null);
      return done(`“${o.title}” is back in the Inbox, without a date.`);
    case 'drop':
      await softDeleteObject(o.id);
      return done(`Dropped “${o.title}”. It's in the Trash if you want it back.`);
  }
  return redirect(back, 303);
};
