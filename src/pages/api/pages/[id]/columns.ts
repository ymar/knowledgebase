import type { APIRoute } from 'astro';
import { editBoardColumns, type ColumnOp } from '../../../../lib/db';
import { json } from '../../../../lib/http';
import { requestTimeZone, todayIn } from '../../../../lib/format';

/**
 * A Board page's own columns, as JSON: `{ op: 'use' | 'reset' }` (own columns / back to the task statuses),
 * `{ op: 'add', name }`, `{ op: 'rename', from, to }`, `{ op: 'delete', name }`, `{ op: 'move', id, column }`.
 */
export const POST: APIRoute = async ({ params, request }) => {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const op = body?.op;
  const s = (k: string) => (typeof body?.[k] === 'string' ? (body[k] as string) : '');
  let input: ColumnOp | null = null;
  if (op === 'use' || op === 'reset') input = { op };
  else if (op === 'add') input = { op, name: s('name') };
  else if (op === 'rename') input = { op, from: s('from'), to: s('to') };
  else if (op === 'delete') input = { op, name: s('name') };
  else if (op === 'move') input = { op, id: s('id'), column: s('column') };
  if (!input) return json({ error: 'Bad request' }, 400);
  const r = await editBoardColumns(params.id!, input, todayIn(requestTimeZone(request)));
  return 'error' in r ? json(r, 400) : json(r);
};
