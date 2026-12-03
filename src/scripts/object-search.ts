/**
 * A small search picker for objects, like the @ menu: type to search (empty shows recent ones),
 * arrows to move, Enter to pick, Esc to close. Used by relation fields (a task's Context) and by
 * "Link existing task". Results come from /api/search, so it covers every object, not a fixed list.
 */
export interface Hit {
  id: string;
  title: string;
  type_id: string;
  type_name: string;
  type_color: string;
  icon?: string | null;
}

export function attachObjectSearch(
  input: HTMLInputElement,
  opts: { ws: string; typeId?: string; exclude?: () => Set<string>; onPick: (hit: Hit) => void },
) {
  const list = document.createElement('ul');
  list.setAttribute('role', 'listbox');
  list.id = `${input.id || 'os'}-results`;
  list.className = 'absolute left-0 top-full z-30 mt-1 max-h-72 w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-line bg-card p-1 shadow-lg';
  list.hidden = true;
  input.parentElement!.classList.add('relative');
  input.parentElement!.appendChild(list);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', list.id);
  input.autocomplete = 'off';

  let hits: Hit[] = [];
  let active = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;

  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const render = () => {
    list.replaceChildren();
    if (!hits.length) {
      const li = document.createElement('li');
      li.className = 'px-2.5 py-2 text-sm text-muted';
      li.textContent = input.value.trim() ? 'No matches.' : 'Nothing yet.';
      list.appendChild(li);
    }
    hits.forEach((h, i) => {
      const li = document.createElement('li');
      li.id = `${list.id}-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === active));
      li.dataset.hit = h.id;
      li.className = 'flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm aria-selected:bg-hover';
      const dot = document.createElement('span');
      dot.className = 'shrink-0';
      if (h.icon) dot.textContent = h.icon;
      else {
        dot.className = 'h-2 w-2 shrink-0 rounded-full';
        dot.style.background = h.type_color;
      }
      const title = document.createElement('span');
      title.className = 'min-w-0 flex-1 truncate';
      title.textContent = h.title || 'Untitled';
      const kind = document.createElement('span');
      kind.className = 'shrink-0 text-xs text-muted';
      kind.textContent = h.type_name;
      li.appendChild(dot);
      li.appendChild(title);
      li.appendChild(kind);
      li.addEventListener('mousedown', (e) => {
        e.preventDefault();
        pick(i);
      });
      list.appendChild(li);
    });
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (hits[active]) input.setAttribute('aria-activedescendant', `${list.id}-${active}`);
  };
  const search = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const mine = ++seq;
      const q = new URLSearchParams({ ws: opts.ws, q: input.value.trim() });
      if (opts.typeId) q.set('type', opts.typeId);
      const res = await fetch(`/api/search?${q}`).catch(() => null);
      if (!res?.ok || mine !== seq) return;
      const skip = opts.exclude?.() ?? new Set<string>();
      hits = ((await res.json()) as Hit[]).filter((h) => !skip.has(h.id) && h.type_id !== 'type_day');
      active = 0;
      render();
    }, 120);
  };
  const pick = (i: number) => {
    const h = hits[i];
    if (!h) return;
    opts.onPick(h);
    input.value = '';
    close();
  };

  input.addEventListener('focus', search);
  input.addEventListener('input', search);
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (list.hidden) return search();
      active = Math.max(0, Math.min(hits.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
      render();
      list.querySelector(`[aria-selected="true"]`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      // Enter picks; it never submits the surrounding form.
      e.preventDefault();
      if (!list.hidden) pick(active);
    } else if (e.key === 'Escape' && !list.hidden) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });
}
