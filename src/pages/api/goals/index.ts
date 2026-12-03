import type { APIRoute } from 'astro';
import { createObject, getObject, getTypeById, goalTypeFor, isGoalType, saveProperties } from '../../../lib/db';
import { isIsoDay } from '../../../lib/format';
import { mondayOf } from '../../../lib/goal-week';
import type { PropertyValue } from '../../../lib/schema';
import { resolveWs } from '../../../lib/workspace';

/**
 * Create a goal from the Goals page. Form: title, kind ('meta' | 'weekly'), week (any date in it),
 * parent (a meta goal's id, weekly only), back (local path). Status starts as Active.
 */
export const POST: APIRoute = async ({ request, locals, redirect }) => {
  const form = await request.formData();
  const field = (k: string) => String(form.get(k) ?? '').trim();
  const ws = resolveWs(locals, field('workspaceId') || null);
  const back = field('back');
  const go = (notice?: string) => redirect(`${/^\/[a-z]/.test(back) ? back : '/goals'}${notice ? `${back.includes('?') ? '&' : '?'}notice=${encodeURIComponent(notice)}` : ''}`, 303);
  const typeId = await goalTypeFor(ws);
  const title = field('title').slice(0, 300);
  if (!typeId) return go('The Goal type is off in this workspace.');
  if (!title) return go();
  const type = (await getTypeById(typeId))!;
  const props: Record<string, PropertyValue> = { status: 'Active' };
  if (field('kind') === 'weekly') {
    props.week = mondayOf(isIsoDay(field('week')) ? field('week') : new Date().toISOString().slice(0, 10));
    const parent = field('parent');
    if (parent) {
      const p = await getObject(parent);
      if (p && p.workspace_id === ws && isGoalType(p.type_id) && !p.properties.week) props.parent = parent;
    }
  }
  const target = field('target');
  if (isIsoDay(target)) props.target = target;
  const id = await createObject({ workspaceId: ws, typeId, title, properties: props });
  // "Part of" is a relation: write its link row the normal way.
  if (props.parent) await saveProperties(id, type.properties, props);
  return go();
};
