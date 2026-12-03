/**
 * Planning a set of tasks on working days (Monday to Friday), from their estimates and dependencies.
 * Pure functions: dates are YYYY-MM-DD, math is UTC. A task's length is its estimate in working days
 * (minutes / the work day, rounded up, at least one); no estimate counts as one day.
 */

export interface PlanTask {
  id: string;
  /** Length in working days (>= 1). */
  days: number;
  /** Ids of tasks that must finish first; ids outside the set are ignored. */
  deps: string[];
}
export interface Slot { start: string; end: string }
export interface Plan {
  slots: Map<string, Slot>;
  /** The earliest start and the latest end of the plan. */
  from: string;
  to: string;
}

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (x: Date) => x.toISOString().slice(0, 10);
const shift = (s: string, n: number) => {
  const x = d(s);
  x.setUTCDate(x.getUTCDate() + n);
  return iso(x);
};
export const isWorkday = (s: string) => ![0, 6].includes(d(s).getUTCDay());
/** `s` itself if it is a working day, else the next one. */
export const onOrAfter = (s: string) => { let x = s; while (!isWorkday(x)) x = shift(x, 1); return x; };
/** `s` itself if it is a working day, else the previous one. */
export const onOrBefore = (s: string) => { let x = s; while (!isWorkday(x)) x = shift(x, -1); return x; };
/** Moves `n` working days from a working day `s` (negative goes back). */
export function addWorkdays(s: string, n: number): string {
  let x = s;
  const step = n < 0 ? -1 : 1;
  for (let left = Math.abs(n); left > 0; ) {
    x = shift(x, step);
    if (isWorkday(x)) left--;
  }
  return x;
}
/** Working days a task takes: its estimate over the work day, rounded up, at least one. */
export const taskDays = (estimateMinutes: number | null | undefined, dayMinutes: number): number =>
  estimateMinutes && estimateMinutes > 0 ? Math.max(1, Math.ceil(estimateMinutes / dayMinutes)) : 1;

/** Tasks in an order where every task comes after the tasks it depends on. Throws when they loop. */
function inOrder(tasks: PlanTask[]): PlanTask[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out: PlanTask[] = [];
  const state = new Map<string, 1 | 2>(); // 1 = on the way down, 2 = done
  const visit = (t: PlanTask) => {
    if (state.get(t.id) === 2) return;
    if (state.get(t.id) === 1) throw new Error('loop');
    state.set(t.id, 1);
    for (const dep of t.deps) {
      const next = byId.get(dep);
      if (next && next !== t) visit(next);
    }
    state.set(t.id, 2);
    out.push(t);
  };
  tasks.forEach(visit);
  return out;
}

/** Forward from `start`: tasks that wait for nothing begin on the first working day, the rest the day after what they wait for. */
export function planForward(tasks: PlanTask[], start: string): Plan {
  const slots = new Map<string, Slot>();
  for (const t of inOrder(tasks)) {
    let s = onOrAfter(start);
    for (const dep of t.deps) {
      const end = slots.get(dep)?.end;
      if (end && addWorkdays(end, 1) > s) s = addWorkdays(end, 1);
    }
    slots.set(t.id, { start: s, end: addWorkdays(s, t.days - 1) });
  }
  return summary(slots);
}

/** Backward from `due`: the last tasks end on `due` (or the working day before it); everything else ends the day before what needs it starts. */
export function planBack(tasks: PlanTask[], due: string): Plan {
  const slots = new Map<string, Slot>();
  const ordered = inOrder(tasks).reverse(); // dependents before the tasks they wait for
  const needs = new Map<string, string[]>(); // task id -> the tasks that depend on it
  for (const t of tasks) for (const dep of t.deps) if (dep !== t.id) needs.set(dep, [...(needs.get(dep) ?? []), t.id]);
  for (const t of ordered) {
    let end = onOrBefore(due);
    for (const later of needs.get(t.id) ?? []) {
      const s = slots.get(later)?.start;
      if (s && addWorkdays(s, -1) < end) end = addWorkdays(s, -1);
    }
    slots.set(t.id, { start: addWorkdays(end, -(t.days - 1)), end });
  }
  return summary(slots);
}

function summary(slots: Map<string, Slot>): Plan {
  let from = '9999-12-31';
  let to = '0000-01-01';
  for (const s of slots.values()) {
    if (s.start < from) from = s.start;
    if (s.end > to) to = s.end;
  }
  return { slots, from, to };
}

/** Tasks that start before (or on the day) something they depend on ends. */
export function conflicts(tasks: { id: string; start: string; end: string; deps: string[] }[]): Set<string> {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const bad = new Set<string>();
  for (const t of tasks) for (const dep of t.deps) {
    const x = byId.get(dep);
    if (x && x.end >= t.start) bad.add(t.id);
  }
  return bad;
}
