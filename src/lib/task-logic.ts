import { DURATION_TOKEN, parseMinutes } from './duration';
/** Pure task helpers: recurrence and the inline title syntax. Dates are YYYY-MM-DD (UTC math). */

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (x: Date) => x.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => {
  const x = d(s);
  x.setUTCDate(x.getUTCDate() + n);
  return iso(x);
};

export const REPEATS = ['Daily', 'Weekdays', 'Chosen days', 'Weekly', 'Monthly', 'Yearly'] as const;
/** "Repeat on" values for "Chosen days", Monday first; index = (UTC weekday + 6) % 7. */
export const REPEAT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/**
 * Next occurrence after `from` for a repeat rule. Monthly/yearly keep the day of
 * month of `anchor` (clamped to the month's length, e.g. 31 Jan -> 28 Feb).
 */
export function nextOccurrence(from: string, repeat: string, anchor = from, days: readonly string[] = []): string {
  switch (repeat) {
    case 'Chosen days': {
      // The next day after `from` that is one of the chosen weekdays; with none chosen, weekly.
      const want = new Set(days.filter((x) => (REPEAT_DAYS as readonly string[]).includes(x)));
      if (!want.size) return addDays(from, 7);
      let n = addDays(from, 1);
      for (let i = 0; i < 7 && !want.has(REPEAT_DAYS[(d(n).getUTCDay() + 6) % 7]); i++) n = addDays(n, 1);
      return n;
    }
    case 'Daily':
      return addDays(from, 1);
    case 'Weekdays': {
      let n = addDays(from, 1);
      while ([0, 6].includes(d(n).getUTCDay())) n = addDays(n, 1);
      return n;
    }
    case 'Weekly':
      return addDays(from, 7);
    case 'Monthly':
    case 'Yearly': {
      const f = d(from);
      const day = d(anchor).getUTCDate();
      const y = f.getUTCFullYear() + (repeat === 'Yearly' ? 1 : 0);
      const m = f.getUTCMonth() + (repeat === 'Monthly' ? 1 : 0);
      const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      return iso(new Date(Date.UTC(y, m, Math.min(day, last))));
    }
    default:
      return from;
  }
}

/**
 * Where a recurring task goes when ticked. "Schedule" keeps the rhythm (next slot after
 * the planned date, skipping slots already in the past); "Completion" counts from today.
 */
export function nextDateOnComplete(date: string | null, repeat: string, repeatFrom: string | null, today: string, days: readonly string[] = []): string {
  if (repeatFrom === 'Completion' || !date) return nextOccurrence(today, repeat, date ?? today, days);
  let next = nextOccurrence(date, repeat, date, days);
  for (let i = 0; i < 1000 && next <= today; i++) next = nextOccurrence(next, repeat, date, days);
  return next;
}

const PRIORITY = { '!': 'Low', '!!': 'Medium', '!!!': 'High' } as const;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/**
 * Inline syntax in a new task's title, like Capacities: "!" .. "!!!" for priority and a
 * date word (today, tomorrow, a weekday, "next week", YYYY-MM-DD). The tokens are removed
 * from the title. Unknown text is left alone.
 */
export function parseTaskTitle(raw: string, today: string): { title: string; priority?: string; date?: string; time?: string; estimate?: number } {
  let title = ` ${raw} `;
  let priority: string | undefined;
  let date: string | undefined;
  let time: string | undefined;
  let estimate: number | undefined;

  // An estimate: "2h", "30m", "1h30", "90 min" (needs a unit, so "Run 5k" stays as written).
  const dm = title.match(DURATION_TOKEN);
  if (dm) {
    const minutes = parseMinutes(dm[1]);
    if (minutes) {
      estimate = minutes;
      title = title.replace(dm[0], ' ');
    }
  }

  // A time: "2pm", "9:30am", "14:00", "at 14:00".
  const tm = title.match(/\s(?:at\s)?(\d{1,2})(?::(\d{2}))?\s?(am|pm)(?=\s)/i) ?? title.match(/\s(?:at\s)?([01]?\d|2[0-3]):([0-5]\d)(?=\s)/);
  if (tm) {
    let h = Number(tm[1]);
    const m = Number(tm[2] ?? 0);
    const ap = tm[3]?.toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    if (h <= 23 && m <= 59) {
      time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      title = title.replace(tm[0], ' ');
    }
  }

  const p = title.match(/\s(!{1,3})(?=\s)/);
  if (p) {
    priority = PRIORITY[p[1] as keyof typeof PRIORITY];
    title = title.replace(p[0], ' ');
  }

  const words: [RegExp, () => string][] = [
    [/\s(\d{4}-\d{2}-\d{2})(?=\s)/i, () => ''],
    [/\snext week(?=\s)/i, () => {
      const dow = d(today).getUTCDay();
      return addDays(today, ((8 - dow) % 7) || 7);
    }],
    [/\stomorrow(?=\s)/i, () => addDays(today, 1)],
    [/\stoday(?=\s)/i, () => today],
    [new RegExp(`\\s(?:on\\s)?(${WEEKDAYS.join('|')})(?=\\s)`, 'i'), () => ''],
  ];
  for (const [re, fn] of words) {
    const m = title.match(re);
    if (!m) continue;
    if (/^\s\d{4}/.test(m[0])) {
      if (!Number.isNaN(Date.parse(m[1]))) date = m[1];
      else continue;
    } else if (WEEKDAYS.includes((m[1] ?? '').toLowerCase())) {
      const want = WEEKDAYS.indexOf(m[1].toLowerCase());
      const dow = d(today).getUTCDay();
      date = addDays(today, ((want - dow + 7) % 7) || 7);
    } else {
      date = fn();
    }
    title = title.replace(m[0], ' ');
    break;
  }
  // A time without a day means today.
  if (time && !date) date = today;
  return { title: title.replace(/\s+/g, ' ').trim() || raw.trim(), priority, date, time, estimate };
}

export const PRIORITY_RANK: Record<string, number> = { High: 0, Medium: 1, Low: 2 };
