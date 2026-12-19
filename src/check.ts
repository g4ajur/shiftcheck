import { datePart, toMinutes, weekday } from './time.js';
import { DEFAULT_RULES, defaultNoShowPenalty, latePenaltyFor, type Rules } from './rules.js';

export interface ShiftRecord {
  riderId: string;
  /** Scheduled start, for example `2026-12-11 19:00`. */
  shiftStart: string;
  /** First login for that shift, or empty / undefined when the rider never logged in. */
  loginAt?: string | null;
  zone?: string;
}

export type Status = 'on-time' | 'late' | 'no-show' | 'invalid';

export interface CheckedShift extends ShiftRecord {
  date: string;
  /** Minutes after shift start (negative when early). Null for no-shows and invalid rows. */
  minutesLate: number | null;
  status: Status;
  penalty: number;
  /** Set when a monthly cap reduced the penalty. */
  capped?: boolean;
}

/** Checks each shift against the rules. Rows keep their order. */
export function checkShifts(records: readonly ShiftRecord[], rules: Partial<Rules> = {}): CheckedShift[] {
  const r: Rules = { ...DEFAULT_RULES, ...rules };
  const noShowPenalty = r.noShowPenalty ?? defaultNoShowPenalty(r.latePenalty);
  const spentByRiderMonth = new Map<string, number>();

  return records.map((rec) => {
    const start = toMinutes(rec.shiftStart);
    const date = datePart(rec.shiftStart);
    if (Number.isNaN(start)) return { ...rec, date, minutesLate: null, status: 'invalid', penalty: 0 };

    let status: Status;
    let minutesLate: number | null = null;
    let penalty = 0;
    const login = rec.loginAt ? toMinutes(rec.loginAt) : NaN;

    if (rec.loginAt && Number.isNaN(login)) {
      return { ...rec, date, minutesLate: null, status: 'invalid', penalty: 0 };
    }
    if (Number.isNaN(login)) {
      status = 'no-show';
      penalty = noShowPenalty;
    } else {
      minutesLate = login - start;
      if (r.noShowAfterMinutes !== undefined && minutesLate >= r.noShowAfterMinutes) {
        status = 'no-show';
        penalty = noShowPenalty;
      } else if (minutesLate > r.graceMinutes) {
        status = 'late';
        penalty = latePenaltyFor(minutesLate, r.latePenalty);
      } else {
        status = 'on-time';
      }
    }

    let capped: boolean | undefined;
    if (r.monthlyCap !== undefined && penalty > 0) {
      const key = `${rec.riderId}|${date.slice(0, 7)}`;
      const spent = spentByRiderMonth.get(key) ?? 0;
      const allowed = Math.max(0, Math.min(penalty, r.monthlyCap - spent));
      if (allowed < penalty) capped = true;
      penalty = allowed;
      spentByRiderMonth.set(key, spent + allowed);
    }
    return { ...rec, date, minutesLate, status, penalty, ...(capped ? { capped } : {}) };
  });
}

export interface Summary {
  key: string;
  shifts: number;
  onTime: number;
  late: number;
  noShows: number;
  /** Late plus no-shows, as a share of valid shifts (0 to 1). */
  lateRate: number;
  /** Median minutes late across late shifts, or null. */
  medianMinutesLate: number | null;
  penalty: number;
}

export type GroupBy = 'rider' | 'zone' | 'date' | 'month' | 'weekday';

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Groups checked shifts and totals them, worst late rate first (ties: more penalty first). */
export function summarize(checked: readonly CheckedShift[], by: GroupBy): Summary[] {
  const groups = new Map<string, CheckedShift[]>();
  for (const c of checked) {
    if (c.status === 'invalid') continue;
    const key =
      by === 'rider' ? c.riderId :
      by === 'zone' ? c.zone || '(no zone)' :
      by === 'date' ? c.date :
      by === 'month' ? c.date.slice(0, 7) :
      weekday(c.date);
    const list = groups.get(key) ?? [];
    list.push(c);
    groups.set(key, list);
  }
  const out: Summary[] = [];
  for (const [key, list] of groups) {
    const late = list.filter((c) => c.status === 'late');
    const noShows = list.filter((c) => c.status === 'no-show').length;
    out.push({
      key,
      shifts: list.length,
      onTime: list.filter((c) => c.status === 'on-time').length,
      late: late.length,
      noShows,
      lateRate: (late.length + noShows) / list.length,
      medianMinutesLate: median(late.map((c) => c.minutesLate as number)),
      penalty: list.reduce((sum, c) => sum + c.penalty, 0),
    });
  }
  return by === 'date' || by === 'month'
    ? out.sort((a, b) => a.key.localeCompare(b.key))
    : out.sort((a, b) => b.lateRate - a.lateRate || b.penalty - a.penalty || a.key.localeCompare(b.key));
}

/** Riders late (or absent) at least `minCount` times, for a follow-up list. */
export function repeatOffenders(checked: readonly CheckedShift[], minCount = 3): Summary[] {
  return summarize(checked, 'rider').filter((s) => s.late + s.noShows >= minCount);
}
