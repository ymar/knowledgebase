import type { APIRoute } from 'astro';
import { getObject, isPageType, journalEntryFor } from '../../../lib/db';
import { isIsoDay, requestTimeZone, todayIn } from '../../../lib/format';
import { resolveWs } from '../../../lib/workspace';

/** "New entry" on a Journal page: opens today's entry (or the day in `date`), creating it from the page's text. */
export const POST: APIRoute = async ({ request, locals, redirect }) => {
  const form = await request.formData();
  const field = (k: string) => String(form.get(k) ?? '').trim();
  const ws = resolveWs(locals, field('workspaceId') || null);
  const page = await getObject(field('page'));
  if (!page || page.workspace_id !== ws || !isPageType(page.type_id)) return new Response('Not a page', { status: 400 });
  const date = isIsoDay(field('date')) ? field('date') : todayIn(requestTimeZone(request));
  const entry = await journalEntryFor(ws, page.id, date);
  if (!entry) return redirect(`/o/${page.id}?notice=${encodeURIComponent('Turn on the Note type to write journal entries.')}`, 303);
  return redirect(`/o/${entry.id}`, 303);
};
