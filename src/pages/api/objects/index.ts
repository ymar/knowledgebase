import type { APIRoute } from 'astro';
import { boardColumns, statusForColumn, isPageType, layoutOf, isWeblinkType, getObject, createObject, findByTitle, findDay, getSummaries, getTypeById, isTaskType, saveProperties, typeBelongsTo } from '../../../lib/db';
import { parseTaskTitle } from '../../../lib/task-logic';
import type { PropertyValue } from '../../../lib/schema';
import { isIsoDay, requestTimeZone, todayIn } from '../../../lib/format';
import { json } from '../../../lib/http';
import { TAG_TYPE_ID } from '../../../lib/schema';
import { resolveWs } from '../../../lib/workspace';
import { isUrlLike } from '../../../lib/weblink';
import { saveWeblink } from '../../../lib/weblink-save';

/**
 * Create an object. Form posts (from list pages) redirect to the new object.
 * JSON posts (from the editor's inline create) return its summary.
 */
export const POST: APIRoute = async ({ request, redirect, locals }) => {
  const isJson = request.headers.get('content-type')?.includes('application/json');
  const input = isJson
    ? ((await request.json().catch(() => ({}))) as { typeId?: string; title?: string; workspaceId?: string; date?: string; back?: string; context?: string; relKey?: string; relTo?: string; layout?: string; folder?: string; page?: string; pageCol?: string })
    : Object.fromEntries(await request.formData());
  const ws = resolveWs(locals, input.workspaceId ? String(input.workspaceId) : null);
  const typeId = String(input.typeId ?? '');
  const title = String(input.title ?? '').trim().slice(0, 500);

  const type = await getTypeById(typeId);
  if (!type || !typeBelongsTo(type, ws) || !type.enabled) {
    const msg = !type ? 'Unknown type' : 'That type is not available in this workspace';
    return isJson ? json({ error: msg }, 400) : new Response(msg, { status: 400 });
  }

  // A Weblink named by a URL ("New weblink…" on its type page, the @ menu, the palette): fetch the page.
  if (isWeblinkType(type.id) && isUrlLike(title)) {
    const r = await saveWeblink(ws, title);
    if (!r.ok) return isJson ? json({ error: r.error }, 400) : new Response(r.error, { status: 400 });
    if (!isJson) return redirect(`/o/${r.summary.id}`, 303);
    return json(r.summary, r.existed ? 200 : 201);
  }

  let id: string | null = null;
  if (type.id === 'type_day') {
    if (!isIsoDay(title)) {
      return isJson ? json({ error: 'Invalid date' }, 400) : redirect(`/t/${type.slug}?error=${encodeURIComponent('Pick a valid date')}`, 303);
    }
    id = await findDay(ws, title);
  } else if (type.id === TAG_TYPE_ID && title) {
    id = await findByTitle(ws, TAG_TYPE_ID, title);
  }
  // Quick add on a daily note: fill the type's daily-note date property with that day.
  let date = String(input.date ?? '');
  let finalTitle = title;
  const properties: Record<string, PropertyValue> = {};
  // Tasks: "!" .. "!!!" and date words in the title set Priority and Date ("Call bank !! friday").
  if (isTaskType(type.id) && !id) {
    const parsed = parseTaskTitle(title, todayIn(requestTimeZone(request)));
    finalTitle = parsed.title;
    if (parsed.priority) properties.priority = parsed.priority;
    if (parsed.time) properties.time = parsed.time;
    if (parsed.estimate && type.properties.some((p) => p.key === 'estimate')) properties.estimate = parsed.estimate;
    // A date word you typed wins over the page's date ("() Call bank friday" on today's note).
    if (parsed.date) date = parsed.date;
    const context = String(input.context ?? '');
    if (context) properties.context = [context];
  }
  if (type.day_key && isIsoDay(date)) properties[type.day_key] = date;
  // A new Page picks its layout (Document, Checklist, Journal, Board, Timeline).
  if (isPageType(type.id) && type.properties.some((p) => p.key === 'layout')) properties.layout = layoutOf(input.layout);
  // A page made inside a folder, or a post made on a Social page (hidden properties, same workspace only).
  const folderId = String(input.folder ?? '');
  if (folderId && isPageType(type.id)) {
    const f = await getObject(folderId);
    if (f && f.workspace_id === ws && isPageType(f.type_id) && layoutOf(f.properties.layout) === 'Folder' && properties.layout !== 'Folder') properties._folder = folderId;
  }
  // A task added in a column of a Board page's own columns.
  const colName = String(input.pageCol ?? '');
  const ctxId = String(input.context ?? '');
  if (colName && ctxId && isTaskType(type.id)) {
    const bp = await getObject(ctxId);
    if (bp && bp.workspace_id === ws && isPageType(bp.type_id) && boardColumns(bp.properties)?.includes(colName)) {
      properties._cols = { [ctxId]: colName } as never;
      // A column named like a status sets it (Done = already done).
      const st = statusForColumn(colName);
      if (st === 'Done') properties.done = true;
      else if (st && type.properties.some((p) => p.key === 'status')) properties.status = st;
    }
  }
  const pageId = String(input.page ?? '');
  if (pageId && type.id.startsWith('type_post')) {
    const p = await getObject(pageId);
    if (p && p.workspace_id === ws && isPageType(p.type_id)) properties._page = pageId;
  }
  // "+ Type" on an object page: fill a relation property with that object (same workspace only).
  const relKey = String(input.relKey ?? '');
  const relTo = String(input.relTo ?? '');
  const relDef = type.properties.find((p) => p.key === relKey && p.kind === 'relation');
  if (relDef && relTo) {
    const target = await getObject(relTo);
    if (target && target.workspace_id === ws) properties[relDef.key] = relDef.multiple ? [relTo] : relTo;
  }
  if (!id) {
    id = await createObject({ workspaceId: ws, typeId: type.id, title: finalTitle, properties });
    // Relations (Context, or the one above) write their link rows the normal way.
    if (properties.context || (relDef && properties[relDef.key])) await saveProperties(id, type.properties, properties);
  }

  // Forms may ask to return where they came from (e.g. the Tasks page); only local paths.
  const back = String(input.back ?? '');
  if (!isJson) return redirect(/^\/[a-z]/.test(back) ? back : `/o/${id}`, 303);
  return json((await getSummaries([id]))[id], 201);
};
