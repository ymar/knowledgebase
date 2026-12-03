/** Durations ("2h", "90m", "1h30", "1:30", "2.5h", "30 min") stored as minutes; shown as "1h30". */

/** Minutes, or null when it isn't a duration (or is zero). A bare number up to 24 reads as hours. */
export function parseMinutes(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  let m: RegExpExecArray | null;
  const ok = (n: number) => (Number.isFinite(n) && n > 0 && n <= 24 * 60 * 14 ? Math.round(n) : null);
  if ((m = /^(\d{1,2}):(\d{2})h?$/.exec(s))) return ok(Number(m[1]) * 60 + Number(m[2]));
  if ((m = /^(\d+)(?:h|hr|hrs|hour|hours)(\d{1,2})(?:m|min|mins)?$/.exec(s))) return ok(Number(m[1]) * 60 + Number(m[2]));
  if ((m = /^(\d+(?:[.,]\d+)?)(?:h|hr|hrs|hour|hours|u|uur)$/.exec(s))) return ok(Number(m[1].replace(',', '.')) * 60);
  if ((m = /^(\d+)(?:m|min|mins|minute|minutes|minuten)$/.exec(s))) return ok(Number(m[1]));
  if ((m = /^(\d+(?:[.,]\d+)?)$/.exec(s))) {
    const n = Number(m[1].replace(',', '.'));
    return ok(n <= 24 ? n * 60 : n);
  }
  return null;
}

/** 45 -> "45m", 60 -> "1h", 90 -> "1h30". */
export function formatMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (h === 0) return `${m}m`;
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
}

/** A duration token anywhere in a task title ("Write the report 2h friday"). Needs a unit, so "Run 5k" stays. */
export const DURATION_TOKEN = /\s(\d+(?:[.,]\d+)?\s?(?:h|hrs?|hours?)|\d+h\d{1,2}m?|\d+\s?(?:m|min|mins|minutes?)|\d{1,2}:\d{2}h)(?=\s)/i;
