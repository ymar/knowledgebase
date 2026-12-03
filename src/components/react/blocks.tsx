/**
 * Custom editor blocks:
 * - objectCard: an object shown as a card (small or wide). Counts as a link (see doc.ts).
 * - query: a saved view's results, live, as a list.
 * Both pick their target inline when first inserted.
 */
import { createReactBlockSpec } from '@blocknote/react';
import { createContext, useContext, useEffect, useState } from 'react';
import { TypeTile } from './TypeTile';

/** The document's workspace, so pickers only offer objects and views from it. */
export const EditorEnv = createContext<{ workspaceId: string; selfId?: string | null; taskTypeId?: string | null }>({ workspaceId: '' });

interface Hit {
  id: string;
  title: string;
  type_name: string;
  type_icon: string;
  type_color: string;
}
interface CardData {
  id: string;
  title: string;
  type: { name: string; icon: string; color: string };
  props: { label: string; text: string }[];
  excerpt: string;
}
interface ViewHit {
  id: string;
  name: string;
  type_name: string;
  type_icon: string;
  type_color: string;
}
interface QueryData {
  view: { id: string; name: string };
  type: { name: string; icon: string; color: string; slug: string };
  href: string;
  total: number;
  items: { id: string; title: string; icon: string; color: string; emoji?: string | null; meta: string[]; group?: string; lines?: string[] }[];
}

const shell = 'not-prose my-1 w-full select-none rounded-xl border border-line bg-card';

function useJson<T>(url: string | null): { data: T | null; missing: boolean } {
  const [state, setState] = useState<{ data: T | null; missing: boolean }>({ data: null, missing: false });
  useEffect(() => {
    if (!url) return;
    let live = true;
    fetch(url)
      .then(async (r) => (r.ok ? setState({ data: (await r.json()) as T, missing: false }) : live && setState({ data: null, missing: true })))
      .catch(() => live && setState({ data: null, missing: true }));
    return () => {
      live = false;
    };
  }, [url]);
  return state;
}

/* ---------- object card ---------- */

function ObjectPicker({ onPick }: { onPick: (id: string) => void }) {
  const { workspaceId } = useContext(EditorEnv);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [active, setActive] = useState(0);
  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await fetch(`/api/search?ws=${encodeURIComponent(workspaceId)}&q=${encodeURIComponent(q)}`).catch(() => null);
      if (r?.ok) {
        setHits((await r.json()) as Hit[]);
        setActive(0);
      }
    }, 120);
    return () => clearTimeout(t);
  }, [q, workspaceId]);
  return (
    <div className={`${shell} p-2`} contentEditable={false}>
      <input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, hits.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
          if (e.key === 'Enter' && hits[active]) { e.preventDefault(); onPick(hits[active].id); }
        }}
        placeholder="Which object? Type to search…"
        aria-label="Object to show as a card"
        className="w-full rounded-lg bg-transparent px-2 py-1.5 text-[15px] outline-none"
      />
      <ul className="mt-1 max-h-60 overflow-y-auto">
        {hits.map((h, i) => (
          <li key={h.id}>
            <button type="button" onMouseDown={(e) => { e.preventDefault(); onPick(h.id); }} onMouseMove={() => setActive(i)}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm ${i === active ? 'bg-hover' : ''}`}>
              <TypeTile icon={h.type_icon} color={h.type_color} size={20} />
              <span className="flex-1 truncate">{h.title || 'Untitled'}</span>
              <span className="text-xs text-muted">{h.type_name}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ObjectCardView({ objectId, size, onPick, onToggleSize }: { objectId: string; size: string; onPick: (id: string) => void; onToggleSize: () => void }) {
  const { data, missing } = useJson<CardData>(objectId ? `/api/objects/${objectId}/card` : null);
  if (!objectId) return <ObjectPicker onPick={onPick} />;
  if (missing) return <div className={`${shell} px-4 py-3 text-sm text-muted`} contentEditable={false}>This object was deleted.</div>;
  if (!data) return <div className={`${shell} h-16 animate-pulse`} contentEditable={false} />;
  const wide = size !== 'small';
  return (
    <div className={`${shell} group relative ${wide ? '' : 'max-w-xs'}`} contentEditable={false} data-object-card={data.id}>
      <a href={`/o/${data.id}`} className="block p-3.5 hover:bg-hover/50" onClick={(e) => { e.preventDefault(); window.location.href = `/o/${data.id}`; }}>
        <span className="flex items-center gap-2.5">
          <TypeTile icon={data.type.icon} color={data.type.color} size={wide ? 26 : 22} />
          <span className="min-w-0">
            <span className="block truncate font-semibold">{data.title}</span>
            <span className="block text-xs text-muted">{data.type.name}</span>
          </span>
        </span>
        {wide && data.props.length > 0 && (
          <span className="mt-2.5 flex flex-wrap gap-1.5">
            {data.props.map((p) => (
              <span key={p.label} className="rounded-md bg-panel px-1.5 py-0.5 text-xs text-muted" title={p.label}>{p.text}</span>
            ))}
          </span>
        )}
        {wide && data.excerpt && <span className="mt-2 line-clamp-2 block text-sm text-ink/70">{data.excerpt}</span>}
      </a>
      <button type="button" onClick={onToggleSize}
        className="absolute right-2 top-2 rounded-md border border-line bg-card px-1.5 py-0.5 text-[11px] text-muted opacity-0 transition hover:text-ink group-hover:opacity-100 focus:opacity-100">
        {wide ? 'Small' : 'Wide'}
      </button>
    </div>
  );
}

export const ObjectCardBlock = createReactBlockSpec(
  { type: 'objectCard', propSchema: { objectId: { default: '' }, size: { default: 'wide' } }, content: 'none' },
  {
    render: ({ block, editor }) => (
      <ObjectCardView
        objectId={block.props.objectId}
        size={block.props.size}
        onPick={(id) => editor.updateBlock(block, { props: { objectId: id } })}
        onToggleSize={() => editor.updateBlock(block, { props: { size: block.props.size === 'small' ? 'wide' : 'small' } })}
      />
    ),
  },
);

/* ---------- query ---------- */

function ViewPicker({ onPick }: { onPick: (id: string) => void }) {
  const { workspaceId } = useContext(EditorEnv);
  const { data } = useJson<ViewHit[]>(`/api/views?ws=${encodeURIComponent(workspaceId)}`);
  return (
    <div className={`${shell} p-2`} contentEditable={false}>
      <p className="px-2 py-1 text-xs font-medium uppercase tracking-wider text-muted">Show a saved view</p>
      {data && data.length === 0 && (
        <p className="px-2 py-2 text-sm text-muted">
          No saved views yet. On a type page, set filters under “Filter and sort” and choose “Save view”.
        </p>
      )}
      <ul>
        {(data ?? []).map((v) => (
          <li key={v.id}>
            <button type="button" onMouseDown={(e) => { e.preventDefault(); onPick(v.id); }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-hover">
              <TypeTile icon={v.type_icon} color={v.type_color} size={20} />
              <span className="flex-1 truncate">{v.name}</span>
              <span className="text-xs text-muted">{v.type_name}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function QueryView({ viewId, onPick }: { viewId: string; onPick: (id: string) => void }) {
  const { data, missing } = useJson<QueryData>(viewId ? `/api/views/${viewId}/results` : null);
  if (!viewId) return <ViewPicker onPick={onPick} />;
  if (missing) return <div className={`${shell} px-4 py-3 text-sm text-muted`} contentEditable={false}>This saved view was deleted.</div>;
  if (!data) return <div className={`${shell} h-24 animate-pulse`} contentEditable={false} />;
  const go = (href: string) => (e: React.MouseEvent) => { e.preventDefault(); window.location.href = href; };
  return (
    <div className={shell} contentEditable={false} data-query={data.view.id}>
      <div className="flex items-center gap-2.5 border-b border-line px-3.5 py-2.5">
        <TypeTile icon={data.type.icon} color={data.type.color} size={22} />
        <span className="flex-1 truncate text-sm font-semibold">{data.view.name}</span>
        <a href={data.href} onClick={go(data.href)} className="text-xs text-muted hover:text-ink">Open {data.type.name.toLowerCase()} list →</a>
      </div>
      {data.items.length === 0 ? (
        <p className="px-3.5 py-3 text-sm text-muted">Nothing matches right now.</p>
      ) : (
        <ul className="divide-y divide-line">
          {data.items.map((o, i) => (
            <li key={`${o.group ?? ''}:${o.id}`}>
              {o.group !== undefined && o.group !== data.items[i - 1]?.group && (
                <p className="bg-panel/60 px-3.5 pb-1 pt-2 text-xs font-semibold text-muted">{o.group}</p>
              )}
              <a href={`/o/${o.id}`} onClick={go(`/o/${o.id}`)} className="flex items-center gap-3 px-3.5 py-2 text-[15px] hover:bg-hover/60">
                {o.emoji ? <TypeTile icon={o.emoji} color="transparent" size={20} /> : <TypeTile icon={o.icon} color={o.color} size={20} />}
                <span className="flex-1 truncate">{o.title}</span>
                {o.meta.map((m) => (
                  <span key={m} className="hidden max-w-[10rem] truncate rounded-md bg-panel px-1.5 py-0.5 text-xs text-muted sm:inline">{m}</span>
                ))}
              </a>
              {o.lines && (
                <ul className="space-y-1 px-3.5 pb-2.5 pl-[2.9rem]">
                  {o.lines.map((l) => <li key={l} className="border-l-2 border-line pl-2.5 text-sm text-ink/80">{l}</li>)}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.total > data.items.length && (
        <a href={data.href} onClick={go(data.href)} className="block border-t border-line px-3.5 py-2 text-xs text-muted hover:text-ink">Show all →</a>
      )}
    </div>
  );
}

export const QueryBlock = createReactBlockSpec(
  { type: 'query', propSchema: { viewId: { default: '' } }, content: 'none' },
  {
    render: ({ block, editor }) => (
      <QueryView viewId={block.props.viewId} onPick={(id) => editor.updateBlock(block, { props: { viewId: id } })} />
    ),
  },
);

/* ---------- math ---------- */

function MathView({ latex, onChange }: { latex: string; onChange: (latex: string) => void }) {
  const [editing, setEditing] = useState(!latex);
  const [draft, setDraft] = useState(latex);
  const [html, setHtml] = useState<{ ok: boolean; out: string }>({ ok: true, out: '' });
  const source = editing ? draft : latex;
  useEffect(() => {
    let live = true;
    // KaTeX loads on first use, so notes without math don't pay for it.
    void Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([{ default: katex }]) => {
      if (!live) return;
      try {
        setHtml({ ok: true, out: source.trim() ? katex.renderToString(source, { displayMode: true, throwOnError: true }) : '' });
      } catch (e) {
        setHtml({ ok: false, out: e instanceof Error ? e.message.replace(/^KaTeX parse error: /, '') : 'Invalid TeX' });
      }
    });
    return () => {
      live = false;
    };
  }, [source]);
  const done = () => {
    setEditing(false);
    if (draft !== latex) onChange(draft);
  };
  return (
    <div className={`${shell} select-text px-4 py-3`} contentEditable={false} data-math>
      {editing ? (
        <>
          <textarea autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={done} rows={Math.min(8, Math.max(2, draft.split('\n').length))}
            onKeyDown={(e) => {
              if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) { e.preventDefault(); done(); }
              e.stopPropagation();
            }}
            placeholder="TeX, e.g. E = mc^2 or \frac{a}{b}" aria-label="TeX source" spellCheck={false}
            className="w-full resize-y rounded-lg border border-line bg-panel px-3 py-2 font-mono text-sm focus:outline-none" />
          <div className="mt-2 min-h-6 overflow-x-auto text-center" aria-live="polite">
            {html.ok ? <span dangerouslySetInnerHTML={{ __html: html.out }} /> : <span className="text-sm text-red-600">{html.out}</span>}
          </div>
          <p className="mt-1 text-xs text-muted">Esc or ⌘↵ to finish</p>
        </>
      ) : (
        <button type="button" onClick={() => { setDraft(latex); setEditing(true); }} title="Edit formula"
          className="block w-full overflow-x-auto text-center">
          {html.ok ? <span dangerouslySetInnerHTML={{ __html: html.out }} /> : <span className="text-sm text-red-600">{html.out}</span>}
        </button>
      )}
    </div>
  );
}

export const MathBlock = createReactBlockSpec(
  { type: 'math', propSchema: { latex: { default: '' } }, content: 'none' },
  {
    render: ({ block, editor }) => <MathView latex={block.props.latex} onChange={(latex) => editor.updateBlock(block, { props: { latex } })} />,
  },
);

/* ---------- columns ---------- */

/** A layout block: the blocks nested under it sit side by side (stacked on phones). Tab nests, Shift+Tab un-nests. */
export const ColumnsBlock = createReactBlockSpec(
  { type: 'columns', propSchema: { count: { default: '2', values: ['2', '3'] } }, content: 'none' },
  {
    render: ({ block, editor }) => (
      <div className="flex w-full select-none items-center gap-2 text-[11px] uppercase tracking-wider text-muted" contentEditable={false} data-columns={block.props.count}>
        <span className="h-px flex-1 bg-line" />
        <button type="button" title="Switch between 2 and 3 columns" className="rounded px-1 hover:bg-hover hover:text-ink"
          onClick={() => editor.updateBlock(block, { props: { count: block.props.count === '2' ? '3' : '2' } })}>
          {block.props.count} columns
        </button>
        <span className="h-px flex-1 bg-line" />
      </div>
    ),
  },
);

/* ---------- block reference ---------- */

interface BlockList {
  id: string;
  title: string;
  type: { name: string; icon: string; color: string };
  blocks: { id: string; text: string; type: string }[];
}

/** Read-only live copy of one block from another object, with a link to it. Counts as a link to that object. */
function BlockRefView({ objectId, blockId, onPick }: { objectId: string; blockId: string; onPick: (objectId: string, blockId: string) => void }) {
  const [pickedObject, setPickedObject] = useState('');
  const target = objectId || pickedObject;
  const { data, missing } = useJson<BlockList>(target ? `/api/objects/${target}/blocks` : null);
  if (!target) return <ObjectPicker onPick={setPickedObject} />;
  if (missing) return <div className={`${shell} px-4 py-3 text-sm text-muted`} contentEditable={false}>The referenced object is gone.</div>;
  if (!data) return <div className={`${shell} h-16 animate-pulse`} contentEditable={false} />;
  if (!blockId) {
    return (
      <div className={`${shell} p-2`} contentEditable={false}>
        <p className="px-2 py-1 text-xs font-medium uppercase tracking-wider text-muted">Pick a block from {data.title}</p>
        {data.blocks.length === 0 && <p className="px-2 py-2 text-sm text-muted">That note has no text yet.</p>}
        <ul className="max-h-72 overflow-y-auto">
          {data.blocks.map((b) => (
            <li key={b.id}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); onPick(target, b.id); }}
                className="block w-full truncate rounded-lg px-2 py-1.5 text-left text-sm hover:bg-hover">{b.text}</button>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const b = data.blocks.find((x) => x.id === blockId);
  const go = (e: React.MouseEvent) => { e.preventDefault(); window.location.href = `/o/${data.id}`; };
  return (
    <div className={`${shell} select-text border-l-4 px-4 py-2.5`} contentEditable={false} data-block-ref={blockId} style={{ borderLeftColor: data.type.color }}>
      <p className="whitespace-pre-wrap text-[15px] leading-relaxed">{b ? b.text : <span className="text-muted">That block was removed from {data.title}.</span>}</p>
      <a href={`/o/${data.id}`} onClick={go} className="mt-1 inline-flex items-center gap-1.5 text-xs text-muted hover:text-ink">
        <TypeTile icon={data.type.icon} color={data.type.color} size={16} /> {data.title} ↗
      </a>
    </div>
  );
}

export const BlockRefBlock = createReactBlockSpec(
  { type: 'blockRef', propSchema: { objectId: { default: '' }, blockId: { default: '' } }, content: 'none' },
  {
    render: ({ block, editor }) => (
      <BlockRefView objectId={block.props.objectId} blockId={block.props.blockId}
        onPick={(objectId, blockId) => editor.updateBlock(block, { props: { objectId, blockId } })} />
    ),
  },
);

/* ---------- month calendar ---------- */

interface DatedTask { id: string; title: string; done: number; date: string }

const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDaysIso = (s: string, n: number) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** A month grid of the tasks that have this note as Context, by their Date. "+" on a day adds one for the note. */
function MonthCalendarView() {
  const { workspaceId, selfId, taskTypeId } = useContext(EditorEnv);
  const today = isoOf(new Date());
  const [month, setMonth] = useState(today.slice(0, 7));
  const [tasks, setTasks] = useState<DatedTask[]>([]);
  const [adding, setAdding] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!selfId) return;
    let live = true;
    fetch(`/api/objects/${selfId}/calendar?month=${month}`)
      .then(async (r) => (r.ok ? ((await r.json()) as { tasks: DatedTask[] }) : null))
      .then((d) => live && d && setTasks(d.tasks))
      .catch(() => {});
    return () => { live = false; };
  }, [selfId, month, tick]);

  const first = `${month}-01`;
  const start = addDaysIso(first, -((new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => addDaysIso(start, i));
  const label = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${first}T00:00:00Z`));
  const shift = (n: number) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  };
  const add = async (date: string, title: string) => {
    if (!title.trim() || !selfId || !taskTypeId) return;
    const r = await fetch('/api/objects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ typeId: taskTypeId, title: title.trim(), workspaceId, context: selfId, date }),
    }).catch(() => null);
    if (r?.ok) { setAdding(null); setTick((t) => t + 1); }
  };

  return (
    <div className={`${shell} select-text p-3`} contentEditable={false} data-month-calendar>
      <div className="mb-2 flex items-center justify-between">
        <button type="button" aria-label="Previous month" onClick={() => shift(-1)} className="rounded-md px-2 py-1 text-muted hover:bg-hover hover:text-ink">‹</button>
        <span className="text-sm font-semibold">{label}</span>
        <button type="button" aria-label="Next month" onClick={() => shift(1)} className="rounded-md px-2 py-1 text-muted hover:bg-hover hover:text-ink">›</button>
      </div>
      {!selfId ? (
        <p className="px-2 py-4 text-center text-sm text-muted">Write something first: this calendar shows the tasks you add for this note.</p>
      ) : (
        <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-line bg-line text-xs">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => <div key={w} className="bg-panel py-1 text-center text-[10px] uppercase text-muted">{w}</div>)}
          {days.map((d) => {
            const list = tasks.filter((t) => t.date === d);
            const out = d.slice(0, 7) !== month;
            return (
              <div key={d} data-cal-day={d} className={`group min-h-14 p-1 ${out ? 'bg-panel text-muted/60' : 'bg-card'} ${d === today ? 'ring-1 ring-inset ring-ink/40' : ''}`}>
                <div className="flex items-center justify-between">
                  <span className="tabular-nums">{Number(d.slice(8))}</span>
                  {taskTypeId && <button type="button" aria-label={`Add a task on ${d}`} onClick={() => setAdding(adding === d ? null : d)} className="rounded px-1 text-muted opacity-0 hover:bg-hover hover:text-ink focus:opacity-100 group-hover:opacity-100">+</button>}
                </div>
                {list.slice(0, 3).map((t) => (
                  <a key={t.id} href={`/o/${t.id}`} onClick={(e) => { e.preventDefault(); window.location.href = `/o/${t.id}`; }}
                    className={`mt-0.5 block truncate rounded bg-panel px-1 py-0.5 leading-tight hover:underline ${t.done ? 'text-muted line-through' : ''}`} title={t.title}>{t.title}</a>
                ))}
                {list.length > 3 && <span className="block px-1 text-[10px] text-muted">+{list.length - 3} more</span>}
                {adding === d && (
                  <input autoFocus aria-label={`New task for ${d}`} placeholder="Task…" className="mt-0.5 w-full rounded border border-line bg-card px-1 py-0.5 text-xs focus:outline-none"
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') { e.preventDefault(); void add(d, (e.target as HTMLInputElement).value); }
                      if (e.key === 'Escape') setAdding(null);
                    }} />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export const MonthCalendarBlock = createReactBlockSpec(
  { type: 'monthCalendar', propSchema: {}, content: 'none' },
  { render: () => <MonthCalendarView /> },
);
