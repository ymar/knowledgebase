import type { APIRoute } from 'astro';
import { searchTitles } from '../../lib/db';
import { json } from '../../lib/http';
import { resolveWs } from '../../lib/workspace';

export const GET: APIRoute = async ({ url, locals }) => {
  const ws = resolveWs(locals, url.searchParams.get('ws'));
  const q = url.searchParams.get('q') ?? '';
  const typeId = url.searchParams.get('type') ?? undefined;
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 8, 1), 20);
  return json(await searchTitles(ws, q.slice(0, 200), { typeId, limit }));
};
