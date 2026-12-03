import type { APIRoute } from 'astro';
import { getObject, isPostType, saveUndo, setPropertyValue, snapshotObjects } from '../../../lib/db';
import { isIsoDay, requestTimeZone, todayIn } from '../../../lib/format';

/**
 * What you can do with a post. Form: id, action, date, back.
 *  - schedule (with date): Scheduled on that day.   - move (with date): another day, status unchanged.
 *  - posted: Posted (a post with no day gets today).   - unschedule: back to the pile as a Draft.
 * Each action comes back with an Undo.
 */
export const POST: APIRoute = async ({ request, redirect }) => {
  const form = await request.formData();
  const field = (k: string) => String(form.get(k) ?? '').trim();
  const back = /^\/[a-z]/.test(field('back')) ? field('back') : '/social';
  const o = await getObject(field('id'));
  if (!o || !isPostType(o.type_id)) return redirect(back, 303);
  const today = todayIn(requestTimeZone(request));
  const before = await snapshotObjects(o.workspace_id, [o.id]);
  let label = '';
  switch (field('action')) {
    case 'schedule':
      if (!isIsoDay(field('date'))) return redirect(back, 303);
      await setPropertyValue(o.id, 'date', field('date'));
      await setPropertyValue(o.id, 'status', 'Scheduled');
      label = `Scheduled “${o.title}”.`;
      break;
    case 'move':
      if (!isIsoDay(field('date'))) return redirect(back, 303);
      await setPropertyValue(o.id, 'date', field('date'));
      label = `Moved “${o.title}”.`;
      break;
    case 'posted':
      if (!o.properties.date) await setPropertyValue(o.id, 'date', today);
      await setPropertyValue(o.id, 'status', 'Posted');
      label = `Marked “${o.title}” as posted.`;
      break;
    case 'unschedule':
      await setPropertyValue(o.id, 'date', null);
      await setPropertyValue(o.id, 'status', 'Draft');
      label = `“${o.title}” is back in the pile.`;
      break;
    default:
      return redirect(back, 303);
  }
  const undo = await saveUndo(o.workspace_id, label, before);
  return redirect(`${back}${back.includes('?') ? '&' : '?'}notice=${encodeURIComponent(label)}${undo ? `&undo=${undo}` : ''}`, 303);
};
