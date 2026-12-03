/**
 * WebMCP: the page offers a few tools to in-browser agents through `navigator.modelContext` (the proposed
 * Web Model Context API; also tried on `document.modelContext`). Progressive enhancement: where the browser has
 * no such API nothing happens. The tools call KB's own endpoints with the page's session, so they can do what you
 * can do here and nothing more. The tools that change something say so in their description.
 */

interface ToolResult { content: { type: 'text'; text: string }[]; isError?: boolean }
interface Tool {
  name: string;
  description: string;
  inputSchema: object;
  annotations?: { readOnlyHint?: boolean };
  execute: (args: Record<string, unknown>) => Promise<ToolResult>;
}

const ok = (text: string): ToolResult => ({ content: [{ type: 'text', text }] });
const fail = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true });
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

const PAGES: Record<string, string> = {
  today: '/', tasks: '/tasks', week: '/tasks?tab=week', timeline: '/tasks?tab=timeline', pushed: '/tasks?tab=stale',
  goals: '/goals', calendar: '/calendar', social: '/social', export: '/export',
};

async function api(path: string, body?: unknown): Promise<Response> {
  return fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

export function webMcpTools(ctx: { ws: string; taskTypeId: string }): Tool[] {
  return [
    {
      name: 'search',
      description: 'Search KB by title or alias. Returns up to 10 objects with their id and type.',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      annotations: { readOnlyHint: true },
      async execute(a) {
        const q = str(a.query);
        if (!q) return fail('Give a search query.');
        const res = await api(`/api/search?ws=${encodeURIComponent(ctx.ws)}&limit=10&q=${encodeURIComponent(q)}`);
        if (!res.ok) return fail('Search failed.');
        const hits = (await res.json()) as { id: string; title: string; type_name: string }[];
        return ok(hits.length ? hits.map((h) => `- ${h.title || 'Untitled'} (${h.type_name}, id ${h.id})`).join('\n') : `Nothing found for "${q}".`);
      },
    },
    {
      name: 'list_tasks',
      description: 'List tasks: scope today (default), inbox (no date), week (this week and what is left from before) or stale (pushed or old).',
      inputSchema: { type: 'object', properties: { scope: { type: 'string', enum: ['today', 'inbox', 'week', 'stale'] } } },
      annotations: { readOnlyHint: true },
      async execute(a) {
        const scope = ['today', 'inbox', 'week', 'stale'].includes(str(a.scope)) ? str(a.scope) : 'today';
        const res = await api(`/api/tasks/list?ws=${encodeURIComponent(ctx.ws)}&scope=${scope}`);
        if (!res.ok) return fail('Could not read the tasks.');
        const list = (await res.json()) as { id: string; title: string; date: string | null; done: boolean; estimate: number | null }[];
        return ok(list.length ? list.map((t) => `- [${t.done ? 'x' : ' '}] ${t.title}${t.date ? ` (${t.date})` : ''}${t.estimate ? ` ${t.estimate}m` : ''} id ${t.id}`).join('\n') : `No tasks in ${scope}.`);
      },
    },
    {
      name: 'add_task',
      description: 'Add a task. The title may hold "!!" for priority, a date word (tomorrow, friday), a time (2pm) and an estimate (30m, 2h). Changes the user\'s data.',
      inputSchema: { type: 'object', properties: { title: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD, optional' } }, required: ['title'] },
      async execute(a) {
        const title = str(a.title);
        if (!title) return fail('Give the task a title.');
        if (!ctx.taskTypeId) return fail('Tasks are turned off in this workspace.');
        const res = await api('/api/objects', { typeId: ctx.taskTypeId, title, workspaceId: ctx.ws, date: /^\d{4}-\d{2}-\d{2}$/.test(str(a.date)) ? str(a.date) : undefined });
        if (!res.ok) return fail('Could not add the task.');
        const t = (await res.json()) as { id: string; title: string };
        return ok(`Added task "${t.title}" (id ${t.id}).`);
      },
    },
    {
      name: 'complete_task',
      description: 'Tick a task done by id (a repeating task moves to its next date instead). Changes the user\'s data.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      async execute(a) {
        const id = str(a.id);
        if (!id) return fail('Give the task id (see list_tasks).');
        const res = await api(`/api/objects/${encodeURIComponent(id)}/done`, { value: true });
        if (!res.ok) return fail('That is not a task, or it could not be ticked.');
        const r = (await res.json()) as { done: boolean; date: string | null };
        return ok(r.done ? 'Done.' : `Done. It repeats, so it moved on to ${r.date}.`);
      },
    },
    {
      name: 'capture',
      description: 'Add a line (Markdown; a bare URL becomes a saved weblink) to the end of today\'s note. Changes the user\'s data.',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      async execute(a) {
        const text = str(a.text);
        if (!text) return fail('Give the text to add.');
        const res = await api('/api/capture', { text, workspaceId: ctx.ws });
        return res.ok ? ok("Added to today's note.") : fail('Could not add it.');
      },
    },
    {
      name: 'open_page',
      description: `Go to a page of KB: ${Object.keys(PAGES).join(', ')}.`,
      inputSchema: { type: 'object', properties: { page: { type: 'string', enum: Object.keys(PAGES) } }, required: ['page'] },
      async execute(a) {
        const path = PAGES[str(a.page)];
        if (!path) return fail(`Unknown page. Use one of: ${Object.keys(PAGES).join(', ')}.`);
        setTimeout(() => { location.href = path; }, 50);
        return ok(`Opening ${str(a.page)}.`);
      },
    },
    {
      name: 'undo_last',
      description: 'Undo the last task change (a move, drop, wrap-up, plan or social post action). Changes the user\'s data.',
      inputSchema: { type: 'object', properties: {} },
      async execute() {
        const res = await api('/api/undo', { workspaceId: ctx.ws });
        if (!res.ok) return ok('Nothing to undo.');
        const r = (await res.json()) as { label: string };
        return ok(`Undid: ${r.label}`);
      },
    },
  ];
}

/** Registers the tools with the browser, if it offers the Web Model Context API. Returns how many it registered. */
export function registerWebMcp(ctx: { ws: string; taskTypeId: string }): number {
  const mc = (navigator as unknown as { modelContext?: ModelContext }).modelContext ?? (document as unknown as { modelContext?: ModelContext }).modelContext;
  if (!mc) return 0;
  const tools = webMcpTools(ctx);
  try {
    if (typeof mc.registerTool === 'function') {
      for (const t of tools) mc.registerTool(t);
    } else if (typeof mc.provideContext === 'function') {
      mc.provideContext({ tools });
    } else return 0;
    return tools.length;
  } catch {
    return 0;
  }
}

interface ModelContext {
  registerTool?: (tool: Tool) => unknown;
  provideContext?: (ctx: { tools: Tool[] }) => unknown;
}
