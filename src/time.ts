/**
 * Parses a local date-time such as `2026-12-11 19:30`, `2026-12-11T19:30:15`
 * or an ISO string with an offset. Times without an offset are treated as
 * wall-clock times in one shared time zone, which is what fleet exports use.
 * Returns minutes since the Unix epoch, or NaN when it cannot be read.
 */
export function toMinutes(value: string | Date): number {
  if (value instanceof Date) return Math.floor(value.getTime() / 60000);
  const text = value.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (m) {
    const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0);
    return Math.floor(ms / 60000);
  }
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? NaN : Math.floor(parsed / 60000);
}

/** Calendar date part (YYYY-MM-DD) of a local date-time string. */
export function datePart(value: string): string {
  return value.trim().slice(0, 10);
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function weekday(date: string): (typeof DAYS)[number] {
  const [y, mo, d] = date.split('-').map(Number);
  return DAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()];
}
