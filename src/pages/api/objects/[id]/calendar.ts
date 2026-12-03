import type { APIRoute } from 'astro';
import { getObject, tasksForObjectBetween } from '../../../../lib/db';
import { addDays } from '../../../../lib/format';
import { json } from '../../../../lib/http';

/** The note's calendar block: tasks with this object as Context, for `?month=YYYY-MM` (the visible six weeks). */
export const GET: APIRoute = async ({ params, url }) => {
  const o = await getObject(params.id!);
  if (!o) return json({ error: 'Not found' }, 404);
  const month = url.searchParams.get('month') ?? '';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return json({ error: 'Bad month' }, 400);
  const first = `${month}-01`;
  const start = addDays(first, -((new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7));
  const end = addDays(start, 41);
  return json({ from: start, to: end, tasks: await tasksForObjectBetween(o.workspace_id, o.id, start, end) });
};
