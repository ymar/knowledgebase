/**
 * KB as an MCP server: tools to search, read and write (no deletes) the knowledge base.
 * Served statelessly at /mcp (see src/pages/mcp.ts); a fresh server per request.
 * All data access goes through the typed DB layer.
 */
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  undoById, postInfo, postsBetween, postPile, postsAwaiting, tally, getWorkspaceSettings, saveProperties as saveProps, staleTasks, rescheduleTasks, allTasks, completeTask, createObject, findDay, getBacklinks, getObject, getOrCreateDay, getSummaries,
  getTypeById, isTaskType, listObjectsByType, listTypes, listWorkspaces, pickedTags, saveContent,
  saveProperties, searchFullText, renameObject, taskTypeIdFor, tasksForDay, dateReferences,
  createType, freeSlug, updateType, setTaskStatus, setAliases, splitAliases, setObjectMeta, goalTypeFor, setWeekIntention, listGoals, calendarEntries, daysWithNotes, reviewedDays,
} from '../db';
import { parseTypeForm, slugify, KINDS } from '../type-form';
import { TYPE_COLORS, TYPE_ICONS } from '../icons';
import { newId } from '../ulid';
import type { Workspace } from '../db';
import type { Block } from '../doc';
import { toMarkdown } from '../markdown';
import { markdownToBlocks } from '../from-markdown';
import { cleanEmoji } from '../media';
import { saveWeblink } from '../weblink-save';
import { buildWeek, mondayOf } from '../goal-week';
import { formatMinutes, parseMinutes } from '../duration';
import { displayValue } from '../property-display';
import { parsePropertyForm } from '../properties';
import { parseTaskTitle } from '../task-logic';
import { addDays, dayLabel, isIsoDay, todayIn } from '../format';
import { relationIds, type PropertyDef, type PropertyValue, type TypeRow } from '../schema';

const text = (s: string) => ({ content: [{ type: 'text' as const, text: s }] });
const fail = (s: string) => ({ content: [{ type: 'text' as const, text: s }], isError: true });

const wsArg = z.string().optional().describe('Workspace name, e.g. "Personal" or "Work". Defaults to the first workspace.');

async function resolveWorkspace(name?: string): Promise<Workspace> {
  const all = await listWorkspaces();
  if (!name) return all[0];
  const w = all.find((x) => x.name.toLowerCase() === name.trim().toLowerCase() || x.id === name);
  if (!w) throw new Error(`No workspace "${name}". Workspaces: ${all.map((x) => x.name).join(', ')}`);
  return w;
}

async function resolveType(ws: string, name: string): Promise<TypeRow> {
  const types = await listTypes(ws, { includeDisabled: true });
  const n = name.trim().toLowerCase();
  const t = types.find((x) => x.name.toLowerCase() === n || x.slug === n || x.id === name);
  if (!t) throw new Error(`No type "${name}". Types: ${types.filter((x) => x.enabled).map((x) => x.name).join(', ')}`);
  return t;
}

/** Property values from MCP (keyed by key or label) -> clean values, via the same parser as the form. */
function coerceProperties(defs: PropertyDef[], input: Record<string, unknown>): Record<string, PropertyValue> {
  const fd = new FormData();
  const touched = new Set<string>();
  for (const [k, v] of Object.entries(input)) {
    const def = defs.find((d) => d.key === k || d.label.toLowerCase() === k.toLowerCase());
    if (!def) continue;
    touched.add(def.key);
    const name = `p_${def.key}`;
    const list = Array.isArray(v) ? v : [v];
    if (def.kind === 'checkbox') fd.append(name, v === true || v === 'true' ? 'true' : 'false');
    else for (const x of list) if (x !== null && x !== undefined) fd.append(name, String(x));
  }
  const parsed = parsePropertyForm(defs, fd);
  return Object.fromEntries(Object.entries(parsed).filter(([k]) => touched.has(k)));
}

async function describeObject(id: string, origin: string): Promise<string> {
  const o = await getObject(id);
  if (!o) throw new Error(`No object with id ${id}`);
  const type = await getTypeById(o.type_id);
  const ids = (type?.properties ?? []).filter((d) => d.kind === 'relation').flatMap((d) => relationIds(o.properties[d.key]));
  const titles = Object.fromEntries(Object.values(await getSummaries(ids)).map((s) => [s.id, s.title]));
  const props = (type?.properties ?? [])
    .map((d) => [d.label, displayValue(d, o.properties[d.key], titles)] as const)
    .filter(([, v]) => v);
  const [tags, backlinks] = await Promise.all([pickedTags(o.id), getBacklinks(o.id, o.title)]);
  const title = o.type_id === 'type_day' ? dayLabel(o.title) : o.title;
  const lines = [
    `# ${typeof o.properties._icon === 'string' ? `${o.properties._icon} ` : ''}${title || 'Untitled'}`,
    `id: ${o.id} · type: ${type?.name ?? '?'} · url: ${origin}/o/${o.id}`,
    splitAliases(o.aliases).length ? `Also known as: ${splitAliases(o.aliases).join(', ')}` : '',
    ...props.map(([k, v]) => `${k}: ${v}`),
    tags.length ? `Tags: ${tags.map((t) => `#${t.title}`).join(' ')}` : '',
    '',
    toMarkdown(o.content as unknown[], (rid, fallback) => fallback || rid, origin).trim(),
  ];
  if (backlinks.length) {
    lines.push('', '## Linked from');
    for (const b of backlinks.slice(0, 30)) lines.push(`- ${b.source.type_id === 'type_day' ? dayLabel(b.source.title) : b.source.title || 'Untitled'} (${b.source.type_name}, id ${b.source.id})${b.snippets[0] ? `: “${(b.snippets[0].before + b.snippets[0].match + b.snippets[0].after).trim()}”` : ''}`);
  }
  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
}

export function buildMcpServer(opts: { origin: string; timeZone: string }): McpServer {
  const { origin } = opts;
  const today = () => todayIn(opts.timeZone);
  const server = new McpServer({ name: 'kb', version: '1.0.0' });
  const safe = <A>(fn: (a: A) => Promise<{ content: { type: 'text'; text: string }[] }>) => async (a: A) => {
    try {
      return await fn(a);
    } catch (e) {
      return fail((e as Error).message);
    }
  };

  server.registerTool('list_workspaces', {
    title: 'List workspaces',
    description: 'The workspaces in KB (e.g. Personal, Work). Objects, notes and tasks live in one workspace.',
    annotations: { readOnlyHint: true },
  }, safe(async () => text((await listWorkspaces()).map((w) => `- ${w.name}`).join('\n'))));

  server.registerTool('list_types', {
    title: 'List object types',
    description: 'Object types in a workspace with their properties (key, label, kind). Use the type name with other tools.',
    inputSchema: z.object({ workspace: wsArg }),
    annotations: { readOnlyHint: true },
  }, safe(async ({ workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const types = await listTypes(ws.id);
    return text(types.map((t) => `- ${t.name}${t.properties.length ? `: ${t.properties.map((p) => `${p.label} (${p.key}, ${p.kind}${p.options ? `: ${p.options.join('/')}` : ''})`).join(', ')}` : ''}`).join('\n'));
  }));

  server.registerTool('search', {
    title: 'Search',
    description: 'Full-text search over titles, aliases and note text in a workspace. Returns ids to use with get_object.',
    inputSchema: z.object({ query: z.string().min(1), workspace: wsArg, limit: z.number().int().min(1).max(50).optional() }),
    annotations: { readOnlyHint: true },
  }, safe(async ({ query, workspace, limit }) => {
    const ws = await resolveWorkspace(workspace);
    const hits = await searchFullText(ws.id, query, limit ?? 15);
    if (!hits.length) return text(`No results for "${query}" in ${ws.name}.`);
    return text(hits.map((h) => `- ${h.type_id === 'type_day' ? dayLabel(h.title) : h.title || 'Untitled'} (${h.type_name}, id ${h.id})${h.snippet ? `: ${h.snippet.replace(/[\u0002\u0003]/g, '')}` : ''}`).join('\n'));
  }));

  server.registerTool('get_object', {
    title: 'Read an object',
    description: 'An object by id: title, type, properties, tags, its note as Markdown, and what links to it.',
    inputSchema: z.object({ id: z.string() }),
    annotations: { readOnlyHint: true },
  }, safe(async ({ id }) => text(await describeObject(id, origin))));

  server.registerTool('list_objects', {
    title: 'List objects of a type',
    description: 'Objects of one type in a workspace, most recently edited first.',
    inputSchema: z.object({ type: z.string().describe('Type name, e.g. "Project"'), workspace: wsArg, limit: z.number().int().min(1).max(200).optional() }),
    annotations: { readOnlyHint: true },
  }, safe(async ({ type, workspace, limit }) => {
    const ws = await resolveWorkspace(workspace);
    const t = await resolveType(ws.id, type);
    const rows = await listObjectsByType(ws.id, t.id, limit ?? 50);
    return text(rows.length ? rows.map((r) => `- ${r.type_id === 'type_day' ? dayLabel(r.title) : r.title || 'Untitled'} (id ${r.id})`).join('\n') : `No ${t.name} objects in ${ws.name}.`);
  }));

  server.registerTool('get_daily_note', {
    title: 'Read a daily note',
    description: "A day's note (default today) with its tasks and the objects scheduled on that day.",
    inputSchema: z.object({ date: z.string().optional().describe('YYYY-MM-DD, default today'), workspace: wsArg }),
    annotations: { readOnlyHint: true },
  }, safe(async ({ date, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const day = date && isIsoDay(date) ? date : today();
    const id = await findDay(ws.id, day);
    const note = id ? await getObject(id) : null;
    const [tasks, refs] = await Promise.all([tasksForDay(ws.id, day, today()), dateReferences(ws.id, day)]);
    const taskLine = (t: { title: string; done: number; priority: string | null; id: string }) =>
      `- [${t.done ? 'x' : ' '}] ${t.title}${t.priority ? ` (${t.priority})` : ''} (id ${t.id})`;
    const out = [`# ${dayLabel(day)} (${ws.name})`, ''];
    out.push(note && (note.content as unknown[]).length ? toMarkdown(note.content as unknown[], (rid, f) => f || rid, origin).trim() : '_No note yet._');
    if (tasks.planned.length || tasks.due.length || tasks.completed.length) {
      out.push('', '## Tasks', ...tasks.planned.map(taskLine));
      if (tasks.due.length) out.push('', 'Overdue and due:', ...tasks.due.map(taskLine));
      if (tasks.completed.length) out.push('', 'Completed this day:', ...tasks.completed.map(taskLine));
    }
    const nonTask = refs.filter((r) => !isTaskType(r.type_id));
    if (nonTask.length) out.push('', '## Scheduled this day', ...nonTask.map((r) => `- ${r.title} (${r.type_name}, id ${r.id})`));
    return text(out.join('\n'));
  }));

  server.registerTool('append_to_daily_note', {
    title: 'Add to a daily note',
    description: 'Appends Markdown to a day\'s note (default today), creating the note if needed. Lists, checkboxes, headings and **bold** work; [[Exact Title]] links to an existing object.',
    inputSchema: z.object({ markdown: z.string().min(1), date: z.string().optional().describe('YYYY-MM-DD, default today'), workspace: wsArg }),
  }, safe(async ({ markdown, date, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const day = date && isIsoDay(date) ? date : today();
    const id = await getOrCreateDay(ws.id, day);
    const note = (await getObject(id))!;
    const blocks = await markdownToBlocks(markdown, ws.id);
    await saveContent(id, [...(note.content as Block[]), ...blocks]);
    return text(`Added ${blocks.length} block(s) to ${dayLabel(day)} in ${ws.name}. ${origin}/day/${day}`);
  }));

  server.registerTool('create_object', {
    title: 'Create an object',
    description: 'Creates an object of a type (e.g. Note, Person, Project) with an optional Markdown note and property values (keyed by property key or label).',
    inputSchema: z.object({
      type: z.string(),
      title: z.string().min(1),
      aliases: z.array(z.string()).optional().describe('Other names, e.g. ["Bob"] for "Robert Smith"'),
      markdown: z.string().optional(),
      properties: z.record(z.string(), z.unknown()).optional(),
      workspace: wsArg,
    }),
  }, safe(async ({ type, title, aliases, markdown, properties, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const t = await resolveType(ws.id, type);
    if (!t.enabled) throw new Error(`${t.name} is turned off in ${ws.name}.`);
    if (t.id === 'type_day') throw new Error('Use append_to_daily_note for daily notes.');
    const id = await createObject({ workspaceId: ws.id, typeId: t.id, title });
    if (properties) await saveProperties(id, t.properties, coerceProperties(t.properties, properties));
    if (aliases?.length) await setAliases(id, aliases);
    if (markdown) {
      const o = (await getObject(id))!;
      await saveContent(id, [...(o.content as Block[]), ...(await markdownToBlocks(markdown, ws.id))]);
    }
    return text(`Created ${t.name} "${title}" (id ${id}). ${origin}/o/${id}`);
  }));

  server.registerTool('get_week', {
    title: 'Weekly goals',
    description: "A week's goal overview (default this week): its focus line, weekly goals (achieved or not, and which meta goal each serves), each active meta goal's tasks this week, goals with nothing this week, how much of the planned work serves a goal, and a short review.",
    inputSchema: z.object({ week: z.string().optional().describe('Any date in the week, YYYY-MM-DD; default today'), workspace: wsArg }),
    annotations: { readOnlyHint: true },
  }, safe(async ({ week, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    if (!(await goalTypeFor(ws.id))) throw new Error(`The Goal type is off in ${ws.name}.`);
    const p = await buildWeek(ws.id, mondayOf(week && isIsoDay(week) ? week : today()));
    const out = [`# Week ${p.number}: ${dayLabel(p.monday)} to ${dayLabel(p.sunday)} (${ws.name})`, '', `Focus: ${p.intention || '(none)'}`];
    out.push(`On a goal: ${p.alignment.linked} of ${p.alignment.total} planned tasks${p.reviewed ? ' · reviewed' : ''}`);
    out.push('', '## Weekly goals', ...(p.weekly.length ? p.weekly.map((w) => {
      const parent = p.allGoals.find((g) => g.id === w.parent);
      return `- [${w.status === 'Achieved' ? 'x' : ' '}] ${w.title}${parent ? ` → ${parent.title}` : ''} (id ${w.id})`;
    }) : ['(none)']));
    out.push('', '## Meta goals');
    for (const m of p.meta) {
      out.push(`- ${m.goal.title} (id ${m.goal.id}): ${m.starving ? `nothing this week${m.lastTouched ? `, last touched ${m.lastTouched}` : ''}` : `${m.open} open, ${m.done} done`}`);
      for (const t of m.tasks) out.push(`  - [${t.done ? 'x' : ' '}] ${t.title} (id ${t.id})`);
    }
    if (!p.meta.length) out.push('(none)');
    out.push('', '## Review', p.summary);
    return text(out.join('\n'));
  }));

  server.registerTool('set_week_intention', {
    title: 'Set the week focus',
    description: "Sets a week's one-line focus (what the week is for). Empty clears it.",
    inputSchema: z.object({ intention: z.string(), week: z.string().optional().describe('Any date in the week; default today'), workspace: wsArg }),
  }, safe(async ({ intention, week, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const monday = mondayOf(week && isIsoDay(week) ? week : today());
    await setWeekIntention(ws.id, monday, intention);
    return text(`Week of ${dayLabel(monday)}: ${intention.trim() || '(focus cleared)'}. ${origin}/goals?week=${monday}`);
  }));

  server.registerTool('add_goal', {
    title: 'Add a goal',
    description: 'Adds a meta goal (long-running) or, with weekly: true, a weekly goal for a week, optionally part of a meta goal (by exact title or id). Link tasks to a goal with create_task context or update_object Context.',
    inputSchema: z.object({
      title: z.string().min(1),
      weekly: z.boolean().optional(),
      part_of: z.string().optional().describe('Meta goal title or id (weekly goals)'),
      week: z.string().optional().describe('Any date in the week (weekly goals); default this week'),
      target_date: z.string().optional().describe('YYYY-MM-DD'),
      workspace: wsArg,
    }),
  }, safe(async ({ title, weekly, part_of, week, target_date, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const typeId = await goalTypeFor(ws.id);
    if (!typeId) throw new Error(`The Goal type is off in ${ws.name}.`);
    const t = (await getTypeById(typeId))!;
    const props: Record<string, unknown> = { status: 'Active' };
    if (weekly) props.week = mondayOf(week && isIsoDay(week) ? week : today());
    if (part_of) {
      const metas = (await listGoals(ws.id)).filter((g) => !g.week);
      const parent = metas.find((g) => g.id === part_of) ?? metas.find((g) => g.title.toLowerCase() === part_of.toLowerCase());
      if (!parent) throw new Error(`No meta goal "${part_of}" in ${ws.name}.`);
      props.parent = parent.id;
    }
    if (target_date && isIsoDay(target_date)) props.target = target_date;
    const id = await createObject({ workspaceId: ws.id, typeId, title, properties: props as Record<string, string> });
    if (props.parent) await saveProperties(id, t.properties, props as Record<string, string>);
    return text(`Added ${weekly ? 'weekly' : 'meta'} goal "${title}" (id ${id}). ${origin}/o/${id}`);
  }));

  server.registerTool('save_weblink', {
    title: 'Save a web page',
    description: 'Saves a URL as a Weblink object: fetches the page title, site, description and preview image. If the URL is already saved in that workspace, returns the existing object. Optional Markdown is added to its note.',
    inputSchema: z.object({ url: z.string().min(3), markdown: z.string().optional(), workspace: wsArg }),
  }, safe(async ({ url, markdown, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const r = await saveWeblink(ws.id, url);
    if (!r.ok) throw new Error(r.error);
    if (markdown) {
      const o = (await getObject(r.summary.id))!;
      await saveContent(o.id, [...(o.content as Block[]), ...(await markdownToBlocks(markdown, ws.id))]);
    }
    return text(`${r.existed ? 'Already saved' : 'Saved'}: "${r.summary.title}" (id ${r.summary.id}). ${origin}/o/${r.summary.id}`);
  }));

  server.registerTool('update_object', {
    title: 'Update an object',
    description: 'Renames an object, replaces its aliases (other names that search and [[links]] also match), sets property values (keyed by key or label; others stay), and/or appends Markdown to its note.',
    inputSchema: z.object({
      id: z.string(),
      title: z.string().optional(),
      aliases: z.array(z.string()).optional().describe('Full list of other names; [] clears them'),
      icon: z.string().optional().describe('One emoji shown as the object\'s icon; "" removes it'),
      properties: z.record(z.string(), z.unknown()).optional(),
      append_markdown: z.string().optional(),
    }),
  }, safe(async ({ id, title, aliases, icon, properties, append_markdown }) => {
    const o = await getObject(id);
    if (!o) throw new Error(`No object with id ${id}`);
    const t = (await getTypeById(o.type_id))!;
    if (title && o.type_id !== 'type_day') await renameObject(id, title);
    if (aliases && o.type_id !== 'type_day') await setAliases(id, aliases);
    if (icon !== undefined && o.type_id !== 'type_day') {
      const e = icon === '' ? null : cleanEmoji(icon);
      if (icon !== '' && !e) throw new Error('icon must be an emoji');
      await setObjectMeta(id, '_icon', e);
    }
    if (properties) {
      const values = { ...o.properties, ...coerceProperties(t.properties, properties) };
      await saveProperties(id, t.properties, values);
      if (isTaskType(t.id) && 'done' in values && (values.done === true) !== (o.properties.done === true)) {
        await completeTask(id, values.done === true, today());
      }
    }
    if (append_markdown) await saveContent(id, [...(o.content as Block[]), ...(await markdownToBlocks(append_markdown, o.workspace_id))]);
    return text(`Updated "${title ?? o.title}". ${origin}/o/${id}`);
  }));

  const propertySpec = z.object({
    label: z.string().min(1).describe('Shown name, e.g. "Due"'),
    kind: z.enum(Object.keys(KINDS) as [string, ...string[]]).describe('text, number, date, url, checkbox, select, multiselect or relation'),
    options: z.array(z.string()).optional().describe('For select and multiselect'),
    links_to: z.string().optional().describe('For relation: the type name it links to; omit for any type'),
    multiple: z.boolean().optional().describe('For relation: may hold several objects'),
  });

  /** Writes a type's full property list through the type editor's parser (stable keys, validation). */
  async function saveTypeDefinition(type: TypeRow, ws: string, extra: z.infer<typeof propertySpec>[], dailyNotes?: string) {
    const all = await listTypes(ws, { includeDisabled: true });
    const fd = new FormData();
    fd.set('name', type.name);
    fd.set('icon', type.icon);
    fd.set('color', type.color);
    const rows: { key: string; label: string; kind: string; options: string; target: string; multiple: string }[] = [
      ...type.properties.map((p) => ({ key: p.key, label: p.label, kind: p.kind, options: (p.options ?? []).join(', '), target: p.target ?? '', multiple: p.multiple ? 'many' : 'one' })),
      ...extra.map((p) => {
        const target = p.links_to ? all.find((t) => t.name.toLowerCase() === p.links_to!.toLowerCase() || t.slug === p.links_to)?.slug : '';
        if (p.links_to && !target) throw new Error(`No type "${p.links_to}" to link to in this workspace.`);
        return { key: '', label: p.label, kind: p.kind, options: (p.options ?? []).join(', '), target: target ?? '', multiple: p.multiple ? 'many' : 'one' };
      }),
    ];
    for (const r of rows) {
      fd.append('p_key', r.key);
      fd.append('p_label', r.label);
      fd.append('p_kind', r.kind);
      fd.append('p_options', r.options);
      fd.append('p_target', r.target);
      fd.append('p_multiple', r.multiple);
    }
    const parsed = parseTypeForm(fd, type.properties, new Set(all.map((t) => t.slug)));
    // Daily notes: keep the current setting unless a date property label is given.
    const dayProp = dailyNotes ? parsed.properties.find((p) => p.kind === 'date' && p.label.toLowerCase() === dailyNotes.toLowerCase()) : null;
    if (dailyNotes && !dayProp) throw new Error(`"${dailyNotes}" isn't a date property of ${type.name}.`);
    await updateType(type.id, { ...parsed, dayKey: dayProp ? dayProp.key : type.day_key });
    return parsed.properties;
  }

  server.registerTool('create_type', {
    title: 'Create an object type',
    description: 'Creates a custom object type in a workspace (e.g. "Meeting", "Recipe") with its properties. Optionally pick a date property for daily notes ("+ Type" button and Date references).',
    inputSchema: z.object({
      name: z.string().min(1),
      icon: z.enum(TYPE_ICONS as [string, ...string[]]).optional(),
      color: z.enum(TYPE_COLORS as [string, ...string[]]).optional(),
      properties: z.array(propertySpec).optional(),
      daily_notes_property: z.string().optional().describe('Label of a date property to tie this type to daily notes'),
      workspace: wsArg,
    }),
  }, safe(async ({ name, icon, color, properties, daily_notes_property, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const existing = (await listTypes(ws.id, { includeDisabled: true })).find((t) => t.name.toLowerCase() === name.trim().toLowerCase());
    if (existing) throw new Error(`${ws.name} already has a type "${existing.name}". Use add_properties to extend it.`);
    const base = slugify(name) || 'type';
    const id = newId();
    await createType({ id, workspaceId: ws.id, name: name.trim().slice(0, 60), slug: await freeSlug(base), icon: icon ?? 'file-text', color: color ?? TYPE_COLORS[0] });
    const type = (await getTypeById(id))!;
    const props = await saveTypeDefinition(type, ws.id, properties ?? [], daily_notes_property);
    return text(`Created type "${type.name}" in ${ws.name}${props.length ? ` with ${props.map((p) => `${p.label} (${p.kind})`).join(', ')}` : ''}. ${origin}/types/${id}`);
  }));

  server.registerTool('add_properties', {
    title: 'Add properties to a type',
    description: 'Adds properties to an existing object type. Existing properties and stored values stay as they are.',
    inputSchema: z.object({
      type: z.string(),
      properties: z.array(propertySpec).min(1),
      daily_notes_property: z.string().optional(),
      workspace: wsArg,
    }),
  }, safe(async ({ type, properties, daily_notes_property, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const t = await resolveType(ws.id, type);
    if (t.workspace_id === null) throw new Error(`${t.name} is a shared system type; add properties in the app.`);
    const dupes = properties.filter((p) => t.properties.some((x) => x.label.toLowerCase() === p.label.toLowerCase()));
    if (dupes.length) throw new Error(`${t.name} already has: ${dupes.map((p) => p.label).join(', ')}`);
    const props = await saveTypeDefinition(t, ws.id, properties, daily_notes_property);
    return text(`${t.name} now has: ${props.map((p) => p.label).join(', ')}.`);
  }));

  server.registerTool('get_calendar', {
    title: 'Calendar',
    description: 'What is scheduled per day in a date range (default this week, Monday to Sunday): objects on their daily-notes date and tasks on their Date, with times; plus which days have a note and which are marked reviewed.',
    inputSchema: z.object({
      from: z.string().optional().describe('YYYY-MM-DD, default this Monday'),
      to: z.string().optional().describe('YYYY-MM-DD, default from + 6 days; at most 62 days after from'),
      workspace: wsArg,
    }),
    annotations: { readOnlyHint: true },
  }, safe(async ({ from, to, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const t = today();
    const start = from && isIsoDay(from) ? from : addDays(t, -((new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7));
    let end = to && isIsoDay(to) && to >= start ? to : addDays(start, 6);
    if (end > addDays(start, 62)) end = addDays(start, 62);
    const [entries, notes, reviewed] = await Promise.all([calendarEntries(ws.id, start, end), daysWithNotes(ws.id, start, end), reviewedDays(ws.id, start, end)]);
    const out = [`# ${dayLabel(start)} to ${dayLabel(end)} (${ws.name})`];
    for (let d = start; d <= end; d = addDays(d, 1)) {
      const items = entries.filter((e) => e.date === d);
      const marks = [notes.has(d) ? 'note' : '', reviewed.has(d) ? 'reviewed' : ''].filter(Boolean).join(', ');
      if (!items.length && !marks) continue;
      out.push('', `## ${dayLabel(d)}${marks ? ` (${marks})` : ''}`);
      for (const e of items) out.push(`- ${e.is_task ? `[${e.done ? 'x' : ' '}] ` : ''}${e.time ? `${e.time} ` : ''}${e.title || 'Untitled'} (${e.type_name}, id ${e.id})`);
    }
    if (out.length === 1) out.push('', 'Nothing scheduled.');
    return text(out.join('\n'));
  }));

  server.registerTool('list_tasks', {
    title: 'List tasks',
    description: 'Tasks in a workspace: today (planned today, due or overdue, in progress, done today), inbox (no date or status), scheduled (later), open (all open by priority), completed (recent).',
    inputSchema: z.object({ section: z.enum(['today', 'inbox', 'scheduled', 'open', 'completed', 'all']).optional(), workspace: wsArg }),
    annotations: { readOnlyHint: true },
  }, safe(async ({ section, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    if (!(await taskTypeIdFor(ws.id))) return text(`Tasks are turned off in ${ws.name}.`);
    const b = await allTasks(ws.id, today());
    const fmt = (t: { title: string; id: string; date: string | null; time: string | null; deadline: string | null; priority: string | null; status: string | null; repeat: string | null; done: number; sub_total: number; sub_done: number }) =>
      `- [${t.done ? 'x' : ' '}] ${t.title} (id ${t.id})${[t.priority && `priority ${t.priority}`, t.status && t.status, t.date && `date ${t.date}${t.time ? ` ${t.time}` : ''}`, t.deadline && `deadline ${t.deadline}`, t.repeat && `repeats ${t.repeat.toLowerCase()}`, t.sub_total && `${t.sub_done}/${t.sub_total} subtasks`].filter(Boolean).map((x) => `, ${x}`).join('')}`;
    const parts: [string, typeof b.today][] = [['Today', b.today], ['Inbox', b.inbox], ['Scheduled', b.scheduled], ['Open', b.open], ['Completed', b.done]];
    const pick = section && section !== 'all' ? parts.filter(([n]) => n.toLowerCase() === section) : parts;
    return text(pick.map(([n, rows]) => `## ${n}\n${rows.length ? rows.map(fmt).join('\n') : '_none_'}`).join('\n\n'));
  }));

  server.registerTool('create_task', {
    title: 'Create a task',
    description: 'Creates a task. The title may hold "!", "!!", "!!!" for priority, a date word (today, tomorrow, a weekday, next week, YYYY-MM-DD), a time (2pm, 14:00) and an estimate (30m, 2h, 1h30). Optional explicit date, time, deadline, priority (Low/Medium/High), status, estimate and context object ids.',
    inputSchema: z.object({
      title: z.string().min(1),
      date: z.string().optional(),
      deadline: z.string().optional(),
      priority: z.enum(['Low', 'Medium', 'High']).optional(),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().describe('HH:MM'),
      status: z.enum(['Not started', 'Next up', 'In progress', 'Blocked']).optional(),
      context_ids: z.array(z.string()).optional(),
      estimate: z.string().optional().describe('e.g. 30m, 1h30, 2h'),
      workspace: wsArg,
    }),
  }, safe(async ({ title, date, deadline, priority, time, status, context_ids, estimate, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const typeId = await taskTypeIdFor(ws.id);
    if (!typeId) throw new Error(`Tasks are turned off in ${ws.name}.`);
    const t = (await getTypeById(typeId))!;
    const parsed = parseTaskTitle(title, today());
    const values: Record<string, unknown> = { done: false };
    const d = date && isIsoDay(date) ? date : parsed.date;
    if (d) values.date = d;
    if (deadline && isIsoDay(deadline)) values.deadline = deadline;
    if (priority ?? parsed.priority) values.priority = priority ?? parsed.priority;
    if (time ?? parsed.time) values.time = time ?? parsed.time;
    if (status) values.status = status;
    if (context_ids?.length) values.context = context_ids;
    const minutes = (estimate ? parseMinutes(estimate) : null) ?? parsed.estimate;
    if (minutes) values.estimate = formatMinutes(minutes); // as typed text, so the form parser reads it as a duration
    const id = await createObject({ workspaceId: ws.id, typeId, title: parsed.title });
    await saveProperties(id, t.properties, coerceProperties(t.properties, values));
    return text(`Created task "${parsed.title}" (id ${id})${d ? ` for ${d}` : ' in the inbox'}. ${origin}/o/${id}`);
  }));

  server.registerTool('list_stale', {
    title: 'Tasks you keep pushing',
    description: 'Open tasks pushed to a later date at least twice, or planned more than a week ago and still open; most pushed first. Use it to walk the user through them one at a time (today, another day, someday, or drop) and change nothing until they answer.',
    inputSchema: z.object({ workspace: wsArg }),
    annotations: { readOnlyHint: true },
  }, safe(async ({ workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const list = await staleTasks(ws.id, today());
    if (!list.length) return text(`Nothing you keep pushing in ${ws.name}.`);
    return text(list.map((t) => `- ${t.title} (id ${t.id}): ${t.postponed >= 2 ? `pushed ${t.postponed}×` : 'open for over a week'}${t.date ? `, planned ${t.date}` : ''}${t.estimate ? `, ${formatMinutes(t.estimate)}` : ''}`).join('\n'));
  }));

  server.registerTool('wrap_up_day', {
    title: 'Wrap up the day',
    description: "Closes today: ticks the given tasks as done, moves today's other open tasks (planned today or overdue) to tomorrow, Monday or leaves them, and optionally adds a line to today's note. Read the plan back to the user before calling.",
    inputSchema: z.object({
      done_ids: z.array(z.string()).optional(),
      move_to: z.enum(['tomorrow', 'monday', 'none']).optional().describe('Default tomorrow'),
      line: z.string().optional().describe("A line for today's note"),
      workspace: wsArg,
    }),
  }, safe(async ({ done_ids, move_to, line, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const t0 = today();
    const tasks = await tasksForDay(ws.id, t0, t0);
    const open = [...tasks.planned, ...tasks.due].filter((t) => !t.done);
    const done = open.filter((t) => done_ids?.includes(t.id));
    for (const t of done) await completeTask(t.id, true, t0);
    const dow = new Date(`${t0}T00:00:00Z`).getUTCDay();
    const to = move_to === 'none' ? null : move_to === 'monday' ? addDays(t0, ((8 - dow) % 7) || 7) : addDays(t0, 1);
    const rest = open.filter((t) => !done.includes(t));
    if (to && rest.length) await rescheduleTasks(ws.id, rest.map((t) => t.id), to);
    if (line?.trim()) {
      const id = await getOrCreateDay(ws.id, t0);
      const note = (await getObject(id))!;
      await saveContent(id, [...(note.content as Block[]), ...(await markdownToBlocks(line.trim(), ws.id))]);
    }
    return text(`Done: ${done.length}. ${to ? `Moved ${rest.length} to ${to}.` : `Left ${rest.length} open on today.`}${line?.trim() ? ' Added the line to today’s note.' : ''}`);
  }));

  server.registerTool('undo_last', {
    title: 'Undo the last task change',
    description: "Puts back what the last task action changed: a move, a drop (to the trash), a wrap-up, a plan or a social post action. Says what it undid. Only the most recent action can be undone, once.",
    inputSchema: z.object({ workspace: wsArg }),
  }, safe(async ({ workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const r = await undoById(ws.id);
    if (!r) return text('Nothing to undo.');
    return text(`Undid: ${r.label} (${r.count} ${r.count === 1 ? 'item' : 'items'} put back).`);
  }));

  server.registerTool('get_social', {
    title: 'Social planner',
    description: "A week of social posts (default this week): per platform how many are posted and planned against the weekly target, the posts by day, scheduled posts whose day passed without being marked posted, and the pile of ideas and drafts.",
    inputSchema: z.object({ week: z.string().optional().describe('Any date in the week; default today'), workspace: wsArg }),
    annotations: { readOnlyHint: true },
  }, safe(async ({ week, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const info = await postInfo(ws.id);
    if (!info) throw new Error(`The Post type is off in ${ws.name}.`);
    const monday = mondayOf(week && isIsoDay(week) ? week : today());
    const sunday = addDays(monday, 6);
    const [posts, pile, awaiting, settings] = await Promise.all([postsBetween(ws.id, monday, sunday), postPile(ws.id), postsAwaiting(ws.id, today()), getWorkspaceSettings(ws.id)]);
    const line = (p: { title: string; platform: string | null; status: string; id: string }) => `${p.title} (${p.platform ?? 'no platform'}, ${p.status}, id ${p.id})`;
    const out = [`# Social, week of ${dayLabel(monday)} (${ws.name})`, '', '## Targets'];
    for (const c of tally(info.platforms, posts, settings.social_targets)) out.push(`- ${c.platform}: ${c.posted}${c.target ? `/${c.target}` : ''} posted, ${c.scheduled} planned`);
    out.push('', '## Posts');
    for (let d = monday; d <= sunday; d = addDays(d, 1)) {
      const list = posts.filter((p) => p.date === d);
      if (list.length) out.push(`${dayLabel(d)}:`, ...list.map((p) => `- ${line(p)}`));
    }
    if (!posts.length) out.push('(none this week)');
    if (awaiting.length) out.push('', '## Did these go out? (scheduled, day passed)', ...awaiting.map((p) => `- ${line(p)}, ${p.date}`));
    out.push('', '## Ideas and drafts without a day', ...(pile.length ? pile.map((p) => `- ${line(p)}`) : ['(none)']));
    return text(out.join('\n'));
  }));

  server.registerTool('add_post', {
    title: 'Add a social post',
    description: 'Adds a post idea, or with a date a scheduled post. Optional Markdown for the post text (the object\'s note).',
    inputSchema: z.object({
      title: z.string().min(1),
      platform: z.string().optional().describe('X, LinkedIn, Instagram, YouTube, Newsletter or Blog (as set up on the Post type)'),
      date: z.string().optional().describe('YYYY-MM-DD: makes it Scheduled'),
      markdown: z.string().optional(),
      workspace: wsArg,
    }),
  }, safe(async ({ title, platform, date, markdown, workspace }) => {
    const ws = await resolveWorkspace(workspace);
    const info = await postInfo(ws.id);
    if (!info) throw new Error(`The Post type is off in ${ws.name}.`);
    const t = (await getTypeById(info.typeId))!;
    const plat = platform ? info.platforms.find((p) => p.toLowerCase() === platform.toLowerCase()) : undefined;
    if (platform && !plat) throw new Error(`Unknown platform "${platform}". Use one of: ${info.platforms.join(', ')}.`);
    const dated = date && isIsoDay(date) ? date : undefined;
    const id = await createObject({ workspaceId: ws.id, typeId: info.typeId, title });
    await saveProps(id, t.properties, { status: dated ? 'Scheduled' : 'Idea', ...(plat ? { platform: plat } : {}), ...(dated ? { date: dated } : {}) });
    if (markdown) {
      const o = (await getObject(id))!;
      await saveContent(id, [...(o.content as Block[]), ...(await markdownToBlocks(markdown, ws.id))]);
    }
    return text(`Added ${dated ? `a ${plat ?? ''} post for ${dated}` : 'an idea'}: "${title}" (id ${id}). ${origin}/o/${id}`);
  }));

  server.registerTool('set_task_status', {
    title: 'Set a task status',
    description: 'Moves a task to a status (Not started, Next up, In progress, Blocked, Done), like the board. Done ticks it.',
    inputSchema: z.object({ id: z.string(), status: z.enum(['Not started', 'Next up', 'In progress', 'Blocked', 'Done']) }),
  }, safe(async ({ id, status }) => {
    const o = await getObject(id);
    if (!o || !isTaskType(o.type_id)) throw new Error(`No task with id ${id}`);
    const r = await setTaskStatus(id, status, today());
    return text(status === 'Done' && !r.done && r.date ? `"${o.title}" repeats; next on ${r.date}.` : `"${o.title}" is now ${status}.`);
  }));

  server.registerTool('complete_task', {
    title: 'Complete a task',
    description: 'Ticks a task done (or open again with done=false). A repeating task moves to its next date instead of closing.',
    inputSchema: z.object({ id: z.string(), done: z.boolean().optional() }),
  }, safe(async ({ id, done }) => {
    const o = await getObject(id);
    if (!o || !isTaskType(o.type_id)) throw new Error(`No task with id ${id}`);
    const r = await completeTask(id, done ?? true, today());
    return text(r.done ? `Done: "${o.title}".` : r.date && done !== false ? `"${o.title}" repeats; next on ${r.date}.` : `Reopened "${o.title}".`);
  }));

  return server;
}
