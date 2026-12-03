import type { APIRoute } from 'astro';
import { getObject, isTaskType, setPropertyValue, softDeleteObject } from '../../../lib/db';
import { addDays, isIsoDay, requestTimeZone, todayIn } from '../../../lib/format';

/**
 * Deal with a task you keep pushing (Tasks › Pushed): `action` today | tomorrow | date (with `date`) |
 * someday (no date: back to the Inbox) | drop (to the trash, so it can be restored). Form post, back to `back`.
 */
export const POST: APIRoute = async ({ request, redirect }) => {
  const form = await request.formData();
  const field = (k: string) => String(form.get(k) ?? '').trim();
  const back = /^\/[a-z]/.test(field('back')) ? field('back') : '/tasks?tab=stale';
  const o = await getObject(field('id'));
  if (!o || !isTaskType(o.type_id)) return redirect(back, 303);
  const today = todayIn(requestTimeZone(request));
  const notice = (n: string) => redirect(`${back}${back.includes('?') ? '&' : '?'}notice=${encodeURIComponent(n)}`, 303);
  switch (field('action')) {
    case 'today':
      await setPropertyValue(o.id, 'date', today);
      return notice(`“${o.title}” is on today.`);
    case 'tomorrow':
      await setPropertyValue(o.id, 'date', addDays(today, 1));
      return notice(`“${o.title}” moved to tomorrow.`);
    case 'date':
      if (!isIsoDay(field('date'))) return notice('Pick a date.');
      await setPropertyValue(o.id, 'date', field('date'));
      return notice(`“${o.title}” moved.`);
    case 'someday':
      await setPropertyValue(o.id, 'date', null);
      return notice(`“${o.title}” is back in the Inbox, without a date.`);
    case 'drop':
      await softDeleteObject(o.id);
      return notice(`Dropped “${o.title}”. It's in the Trash if you want it back.`);
  }
  return redirect(back, 303);
};
