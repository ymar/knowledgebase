import type { APIRoute } from 'astro';
import { undoById } from '../../lib/db';
import { json } from '../../lib/http';
import { resolveWs } from '../../lib/workspace';

/** Undo the last task action (or the one in `id`): JSON `{ id?, workspaceId? }`. Returns `{ label, count }`. */
export const POST: APIRoute = async ({ request, locals }) => {
  const body = (await request.json().catch(() => ({}))) as { id?: unknown; workspaceId?: unknown };
  const ws = resolveWs(locals, typeof body.workspaceId === 'string' ? body.workspaceId : null);
  const r = await undoById(ws, typeof body.id === 'string' ? body.id : undefined);
  return r ? json(r) : json({ error: 'Nothing to undo' }, 404);
};
