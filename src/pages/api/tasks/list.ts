import type { APIRoute } from 'astro';
import { allTasks, staleTasks, weekPlan } from '../../../lib/db';
import { addDays, requestTimeZone, todayIn } from '../../../lib/format';
import { json } from '../../../lib/http';
import { mondayOf } from '../../../lib/goal-week';
import { resolveWs } from '../../../lib/workspace';

/** Tasks as JSON for scripts and in-browser agents: `?scope=today|inbox|stale|week` (default today). */
export const GET: APIRoute = async ({ url, request, locals }) => {
  const ws = resolveWs(locals, url.searchParams.get('ws'));
  const today = todayIn(requestTimeZone(request));
  const scope = url.searchParams.get('scope') ?? 'today';
  const pick = (t: { id: string; title: string; date: string | null; deadline: string | null; done: number; estimate: number | null; priority: string | null }) =>
    ({ id: t.id, title: t.title, date: t.date, deadline: t.deadline, done: !!t.done, estimate: t.estimate, priority: t.priority });
  if (scope === 'inbox') return json((await allTasks(ws, today)).inbox.map(pick));
  if (scope === 'stale') return json((await staleTasks(ws, today)).map(pick));
  if (scope === 'week') {
    const monday = mondayOf(today);
    const p = await weekPlan(ws, monday, addDays(monday, 6));
    return json([...p.planned, ...p.earlier].map(pick));
  }
  return json((await allTasks(ws, today)).today.map(pick));
};
