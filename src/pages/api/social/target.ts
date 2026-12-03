import type { APIRoute } from 'astro';
import { postInfo, setSocialTarget } from '../../../lib/db';
import { resolveWs } from '../../../lib/workspace';

/** A platform's weekly post target. Form: platform, n (0 clears), back. */
export const POST: APIRoute = async ({ request, locals, redirect }) => {
  const form = await request.formData();
  const field = (k: string) => String(form.get(k) ?? '').trim();
  const ws = resolveWs(locals, field('workspaceId') || null);
  const back = /^\/[a-z]/.test(field('back')) ? field('back') : '/social';
  const info = await postInfo(ws);
  if (info?.platforms.includes(field('platform'))) await setSocialTarget(ws, field('platform'), Number(field('n')) || 0);
  return redirect(back, 303);
};
