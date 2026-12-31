// Pure calendar helpers. No I/O, no React Native imports.
//
// Progress stores UTC ISO-8601 timestamps only; local calendar date keys
// (YYYY-MM-DD) are derived at render time from the device timezone (or an
// explicit IANA timezone in tests) and are never persisted.
import { toLocalDateKey } from './dates';
import type { CompletedDay } from './types';

export interface CompletionBucket {
  dateKey: string;
  days: CompletedDay[];
  count: number;
}

/**
 * Group completed days (with their UTC completion timestamp) into local
 * calendar-date buckets using `toLocalDateKey(iso, timeZone)`.
 *
 * Within a bucket, days are ordered by completion time then (section, day).
 */
export function buildCompletionBuckets(
  completedDays: readonly CompletedDay[],
  timeZone?: string,
): Map<string, CompletionBucket> {
  const sorted = [...completedDays].sort((a, b) => {
    const ta = Date.parse(a.day_completed_at);
    const tb = Date.parse(b.day_completed_at);
    if (ta !== tb) return ta - tb;
    if (a.section !== b.section) return a.section - b.section;
    return a.day - b.day;
  });
  const buckets = new Map<string, CompletionBucket>();
  for (const item of sorted) {
    const dateKey = toLocalDateKey(item.day_completed_at, timeZone);
    let bucket = buckets.get(dateKey);
    if (!bucket) {
      bucket = { dateKey, days: [], count: 0 };
      buckets.set(dateKey, bucket);
    }
    bucket.days.push(item);
    bucket.count = bucket.days.length;
  }
  return buckets;
}

/** Group events by the local calendar date of `event.at`, preserving input order. */
export function groupEventsByLocalDate<T extends { at: string }>(
  events: readonly T[],
  timeZone?: string,
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const event of events) {
    const dateKey = toLocalDateKey(event.at, timeZone);
    const list = groups.get(dateKey);
    if (list) list.push(event);
    else groups.set(dateKey, [event]);
  }
  return groups;
}

export interface MonthCell {
  /** `YYYY-MM-DD` for in-month days; null for padding cells. */
  dateKey: string | null;
  /** Day of month 1..31; null for padding cells. */
  day: number | null;
  inMonth: boolean;
}

export interface MonthGrid {
  year: number;
  /** 1..12 */
  month: number;
  /** Weeks (Monday first), each exactly 7 cells. */
  weeks: MonthCell[][];
}

export interface DateParts {
  year: number;
  month: number;
  day: number;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function dateKeyFromParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

export function daysInMonth(year: number, month: number): number {
  if (!Number.isInteger(year) || year < 1 || year > 9999) {
    throw new Error(`Invalid year: ${String(year)}`);
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`Invalid month: ${String(month)}`);
  }
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Parse `YYYY-MM-DD` strictly (rejects impossible calendar dates). */
export function parseDateKey(dateKey: string): DateParts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) throw new Error(`Invalid local date key: ${dateKey}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) throw new Error(`Invalid local date key: ${dateKey}`);
  const max = daysInMonth(year, month);
  if (day < 1 || day > max) throw new Error(`Invalid local date key: ${dateKey}`);
  return { year, month, day };
}

export function isValidDateKey(dateKey: string): boolean {
  try {
    parseDateKey(dateKey);
    return true;
  } catch {
    return false;
  }
}

/** Local `YYYY-MM-DD` key for "now" in the given timezone (device zone when omitted). */
export function todayLocalDateKey(now: Date = new Date(), timeZone?: string): string {
  return toLocalDateKey(now.toISOString(), timeZone);
}

/** Shift a (year, month) by `delta` months; rolls over years. */
export function shiftMonth(
  year: number,
  month: number,
  delta: number,
): { year: number; month: number } {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`Invalid month: ${String(month)}`);
  }
  if (!Number.isInteger(delta)) throw new Error(`Invalid month delta: ${String(delta)}`);
  const total = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = total - nextYear * 12 + 1;
  return { year: nextYear, month: nextMonth };
}

/** Month heading, e.g. `December 2026` (locale en-AU, UTC = calendar date parts). */
export function monthLabel(year: number, month: number): string {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`Invalid month: ${String(month)}`);
  }
  const date = new Date(Date.UTC(year, month - 1, 1));
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

/** Long label for a date key, e.g. `Thursday, 31 December 2026`. */
export function formatDateKeyLabel(dateKey: string): string {
  const { year, month, day } = parseDateKey(dateKey);
  const date = new Date(Date.UTC(year, month - 1, day));
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

/**
 * Build a Monday-first month grid. Leading/trailing padding cells have
 * `dateKey: null`, `day: null`, `inMonth: false`.
 */
export function monthGrid(year: number, month: number): MonthGrid {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new Error(`Invalid year: ${String(year)}`);
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`Invalid month: ${String(month)}`);
  }
  const total = daysInMonth(year, month);
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0 = Sunday
  const leading = (firstWeekday + 6) % 7; // Monday = 0
  const cells: MonthCell[] = [];
  for (let i = 0; i < leading; i += 1) {
    cells.push({ dateKey: null, day: null, inMonth: false });
  }
  for (let day = 1; day <= total; day += 1) {
    cells.push({ dateKey: dateKeyFromParts(year, month, day), day, inMonth: true });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ dateKey: null, day: null, inMonth: false });
  }
  const weeks: MonthCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }
  return { year, month, weeks };
}

export const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** Marker intensity for a date: 0 = none, 1 = one day, 2 = two, 3 = three or more. */
export function intensityForCount(count: number): 0 | 1 | 2 | 3 {
  if (!Number.isFinite(count) || count <= 0) return 0;
  if (count >= 3) return 3;
  if (count === 2) return 2;
  return 1;
}
