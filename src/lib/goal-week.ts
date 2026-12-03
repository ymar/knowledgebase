/**
 * Weekly and meta goals, inspired by planners that tie each week to longer goals: meta goals are
 * long-running Goal objects; weekly goals are Goals with "Week of" set, usually "Part of" a meta goal.
 * Tasks serve a goal through their Context (directly, or through a weekly goal of that meta goal).
 * Counts only: KB has no time estimates.
 */
import { getWeekMeta, lastTouched, listGoals, weekTasks, type GoalRow, type WeekTask } from './db';
import { addDays } from './format';
import { relationIds } from './schema';
import { formatMinutes } from './duration';

/** Monday of the ISO week that holds `iso`. */
export const mondayOf = (iso: string): string => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));

/** ISO 8601 week number. */
export function weekNumber(monday: string): number {
  // The week's Thursday decides the year; week 1 holds the year's first Thursday.
  const thursday = new Date(`${addDays(mondayOf(monday), 3)}T00:00:00Z`);
  const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return Math.floor((thursday.getTime() - jan1) / 86_400_000 / 7) + 1;
}

export const isOpenGoal = (g: GoalRow) => g.status !== 'Achieved' && g.status !== 'Dropped';
const parse = (v: string | null): unknown => {
  if (!v) return null;
  try { return JSON.parse(v); } catch { return v; }
};

export interface MetaProgress {
  goal: GoalRow;
  weekly: GoalRow[];
  tasks: WeekTask[];
  open: number;
  done: number;
  /** Estimated minutes behind the finished and the open tasks. */
  doneMinutes: number;
  openMinutes: number;
  /** Nothing this week: no tasks and no weekly goal. */
  starving: boolean;
  /** For a starving goal: the last day a task served it (before this week). */
  lastTouched?: string;
}

export interface WeekPlan {
  monday: string;
  sunday: string;
  number: number;
  intention: string;
  reviewed: boolean;
  meta: MetaProgress[];
  /** Weekly goals not part of any meta goal. */
  looseWeekly: GoalRow[];
  weekly: GoalRow[];
  /** Tasks planned or finished this week that serve no goal. */
  unlinked: WeekTask[];
  /** Planned tasks this week (date in the week) that serve a goal, over all planned tasks. */
  alignment: { linked: number; total: number };
  summary: string;
  /** Tasks per weekly goal id. */
  tasksByWeekly: Record<string, WeekTask[]>;
  allGoals: GoalRow[];
}

export async function buildWeek(ws: string, monday: string): Promise<WeekPlan> {
  const sunday = addDays(monday, 6);
  const [goals, tasks, meta] = await Promise.all([listGoals(ws), weekTasks(ws, monday, sunday), getWeekMeta(ws, monday)]);
  const byId = new Map(goals.map((g) => [g.id, g]));
  const weekly = goals.filter((g) => g.week === monday && g.status !== 'Dropped');
  const metaGoals = goals.filter((g) => !g.week && g.status !== 'Dropped' && g.status !== 'Paused' && g.status !== 'Achieved');

  /** The meta goals and weekly goals a task serves. */
  const served = (t: WeekTask) => {
    const ids = relationIds(parse(t.context)).filter((id) => byId.has(id));
    const metaIds = new Set<string>();
    const weeklyIds = new Set<string>();
    for (const id of ids) {
      const g = byId.get(id)!;
      if (g.week) {
        weeklyIds.add(id);
        if (g.parent && byId.has(g.parent)) metaIds.add(g.parent);
      } else metaIds.add(id);
    }
    return { metaIds, weeklyIds, any: ids.length > 0 };
  };

  const tasksByWeekly: Record<string, WeekTask[]> = {};
  const tasksByMeta: Record<string, WeekTask[]> = {};
  const unlinked: WeekTask[] = [];
  let linked = 0;
  let total = 0;
  for (const t of tasks) {
    const s = served(t);
    for (const id of s.weeklyIds) (tasksByWeekly[id] ??= []).push(t);
    for (const id of s.metaIds) (tasksByMeta[id] ??= []).push(t);
    if (!s.any) unlinked.push(t);
    if (t.date && t.date >= monday && t.date <= sunday) {
      total++;
      if (s.any) linked++;
    }
  }

  const starvingIds = metaGoals.filter((g) => !(tasksByMeta[g.id]?.length) && !weekly.some((w) => w.parent === g.id)).map((g) => g.id);
  const touched = await lastTouched(starvingIds, monday);
  const progress: MetaProgress[] = metaGoals.map((goal) => {
    const list = tasksByMeta[goal.id] ?? [];
    const mine = weekly.filter((w) => w.parent === goal.id);
    return {
      goal,
      weekly: mine,
      tasks: list,
      open: list.filter((t) => !t.done).length,
      done: list.filter((t) => t.done).length,
      doneMinutes: list.filter((t) => t.done).reduce((n, t) => n + (t.estimate ?? 0), 0),
      openMinutes: list.filter((t) => !t.done).reduce((n, t) => n + (t.estimate ?? 0), 0),
      starving: list.length === 0 && mine.length === 0,
      lastTouched: touched[goal.id],
    };
  });
  const metaIds = new Set(metaGoals.map((g) => g.id));
  const looseWeekly = weekly.filter((w) => !w.parent || !metaIds.has(w.parent));

  return {
    monday, sunday, number: weekNumber(monday), intention: meta.intention, reviewed: meta.reviewed,
    meta: progress, looseWeekly, weekly, unlinked, alignment: { linked, total },
    summary: describeWeek(progress, unlinked, weekly), tasksByWeekly, allGoals: goals,
  };
}

const short = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
const joinList = (parts: string[]) => (parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

/** Where the finished work went, which goals got nothing, and how the weekly goals did, in plain sentences. */
export function describeWeek(meta: MetaProgress[], unlinked: WeekTask[], weekly: GoalRow[]): string {
  if (!meta.length && !weekly.length) return 'No goals yet. Add a meta goal, then a few weekly goals that serve it.';
  const lines: string[] = [];
  const doneTotal = meta.reduce((n, m) => n + m.done, 0) + unlinked.filter((t) => t.done).length;
  const withDone = meta.filter((m) => m.done > 0).sort((a, b) => b.done - a.done);
  // With estimates, say where the finished time went; without, count tasks.
  const offMinutes = unlinked.filter((t) => t.done).reduce((n, t) => n + (t.estimate ?? 0), 0);
  const minutesTotal = meta.reduce((n, m) => n + m.doneMinutes, 0) + offMinutes;
  if (doneTotal === 0) lines.push('Nothing finished yet this week.');
  else if (minutesTotal > 0) {
    const timed = meta.filter((m) => m.doneMinutes > 0).sort((a, b) => b.doneMinutes - a.doneMinutes);
    const pct = (n: number) => `${Math.round((n / minutesTotal) * 100)}%`;
    const parts = timed.map((m, i) => (i === 0
      ? `${pct(m.doneMinutes)} of your finished time went to ${m.goal.title} (${formatMinutes(m.doneMinutes)})`
      : `${m.goal.title} got ${formatMinutes(m.doneMinutes)}`));
    if (!parts.length) parts.push('None of the estimated work you finished was on a goal');
    lines.push(`${joinList(parts)}.${offMinutes && timed.length ? ` ${pct(offMinutes)} (${formatMinutes(offMinutes)}) wasn’t on any goal.` : ''}`);
  } else {
    const parts = withDone.map((m, i) => (i === 0 ? `Most finished work went to ${m.goal.title} (${m.done} done)` : `${m.goal.title} had ${m.done} done`));
    const offGoal = unlinked.filter((t) => t.done).length;
    if (!parts.length) parts.push('None of the finished work was on a goal');
    lines.push(`${joinList(parts)}.${offGoal && withDone.length ? ` ${offGoal} finished ${offGoal === 1 ? 'task wasn’t' : 'tasks weren’t'} on any goal.` : ''}`);
  }
  const starving = meta.filter((m) => m.starving);
  if (starving.length) {
    lines.push(`Nothing this week for ${joinList(starving.map((m) => `${m.goal.title} (${m.lastTouched ? `last touched ${short(m.lastTouched)}` : 'never touched'})`))}.`);
  } else if (meta.length) lines.push('Every meta goal has something this week.');
  if (weekly.length) {
    const achieved = weekly.filter((w) => w.status === 'Achieved').length;
    lines.push(`${achieved} of ${weekly.length} weekly ${weekly.length === 1 ? 'goal' : 'goals'} achieved.`);
  }
  return lines.join(' ');
}
