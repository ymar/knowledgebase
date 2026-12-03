import type { APIRoute } from 'astro';
import { applySchedule, getObject, getWorkspaceSettings, plannableTasks, saveUndo, snapshotObjects } from '../../../lib/db';
import { isIsoDay } from '../../../lib/format';
import { planBack, planForward, taskDays } from '../../../lib/schedule';
import { resolveWs } from '../../../lib/workspace';

const short = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

/**
 * Lays out the open tasks of one object (a goal, project or page: the tasks that have it as Context) on
 * working days. Form: ctx, mode ('back' from a due date | 'forward' from a start date), date, back.
 * Each task's length is its estimate in work days (one day without an estimate); "Depends on" decides the order.
 */
export const POST: APIRoute = async ({ request, locals, redirect }) => {
  const form = await request.formData();
  const field = (k: string) => String(form.get(k) ?? '').trim();
  const ws = resolveWs(locals, field('workspaceId') || null);
  const back = /^\/[a-z]/.test(field('back')) ? field('back') : '/tasks?tab=timeline';
  const go = (notice: string, undo?: string | null) => redirect(`${back}${back.includes('?') ? '&' : '?'}notice=${encodeURIComponent(notice)}${undo ? `&undo=${undo}` : ''}`, 303);

  const ctx = await getObject(field('ctx'));
  if (!ctx || ctx.workspace_id !== ws) return go('Pick the goal, project or page to plan.');
  if (!isIsoDay(field('date'))) return go('Pick a date to plan from.');
  const tasks = await plannableTasks(ws, ctx.id);
  if (!tasks.length) return go(`“${ctx.title}” has no open tasks to plan. Add tasks with it as their Context.`);

  const dayMinutes = (await getWorkspaceSettings(ws)).day_hours * 60;
  const input = tasks.map((t) => ({ id: t.id, days: taskDays(t.estimate, dayMinutes), deps: t.deps }));
  let plan;
  try {
    plan = field('mode') === 'back' ? planBack(input, field('date')) : planForward(input, field('date'));
  } catch {
    return go('Those tasks depend on each other in a loop. Remove one “Depends on” and try again.');
  }
  const undo = await saveUndo(ws, `Planned “${ctx.title}”`, await snapshotObjects(ws, [...plan.slots.keys()]));
  await applySchedule(ws, [...plan.slots].map(([id, s]) => ({ id, start: s.start, end: s.end })));
  const n = tasks.length;
  const what = `${n} ${n === 1 ? 'task' : 'tasks'}`;
  const today = new Date().toISOString().slice(0, 10);
  const lead = field('mode') === 'back'
    ? `Planned ${what} back from ${short(field('date'))}: from ${short(plan.from)} to ${short(plan.to)}.${plan.from < today ? ` That starts before today, so it does not fit.` : ''}`
    : `Planned ${what} forward from ${short(field('date'))}: from ${short(plan.from)} to ${short(plan.to)}.`;
  return go(`${lead} Dates and deadlines are set on the tasks.`, undo);
};
