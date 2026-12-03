import type { APIRoute } from 'astro';
import { createObject, postInfo, saveProperties, getTypeById } from '../../../lib/db';
import { isIsoDay } from '../../../lib/format';
import { resolveWs } from '../../../lib/workspace';

/** Add a post idea or a scheduled post. Form: title, platform, date (optional: a day makes it Scheduled), back. */
export const POST: APIRoute = async ({ request, locals, redirect }) => {
  const form = await request.formData();
  const field = (k: string) => String(form.get(k) ?? '').trim();
  const ws = resolveWs(locals, field('workspaceId') || null);
  const back = /^\/[a-z]/.test(field('back')) ? field('back') : '/social';
  const info = await postInfo(ws);
  const title = field('title').slice(0, 300);
  if (!info || !title) return redirect(back, 303);
  const type = (await getTypeById(info.typeId))!;
  const values: Record<string, string> = { status: isIsoDay(field('date')) ? 'Scheduled' : 'Idea' };
  if (info.platforms.includes(field('platform'))) values.platform = field('platform');
  if (isIsoDay(field('date'))) values.date = field('date');
  const id = await createObject({ workspaceId: ws, typeId: info.typeId, title });
  await saveProperties(id, type.properties, values);
  return redirect(back, 303);
};
