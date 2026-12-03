import type { APIRoute } from 'astro';
import { setWeekIntention, setWeekReviewed } from '../../../lib/db';
import { isIsoDay } from '../../../lib/format';
import { mondayOf } from '../../../lib/goal-week';
import { resolveWs } from '../../../lib/workspace';

/** A week's focus line (`intention`) or review mark (`reviewed` = 'true' | 'false'). Form post; returns to `back`. */
export const POST: APIRoute = async ({ request, locals, redirect }) => {
  const form = await request.formData();
  const field = (k: string) => String(form.get(k) ?? '');
  const week = field('week');
  if (!isIsoDay(week)) return new Response('Invalid week', { status: 400 });
  const ws = resolveWs(locals, field('workspaceId') || null);
  const monday = mondayOf(week);
  if (form.has('intention')) await setWeekIntention(ws, monday, field('intention'));
  if (form.has('reviewed')) await setWeekReviewed(ws, monday, field('reviewed') === 'true');
  const back = field('back');
  return redirect(/^\/[a-z]/.test(back) ? back : `/goals?week=${monday}`, 303);
};
