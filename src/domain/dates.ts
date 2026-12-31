// UTC ISO-8601 storage -> local date/time rendering helpers.
// Store UTC; derive local calendar keys and display strings at render time.
// All functions accept an explicit IANA timeZone so they are testable
// independent of the host timezone.

function parseIso(iso: string): Date {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ISO-8601 timestamp: ${iso}`);
  }
  return date;
}

function partsToRecord(parts: Intl.DateTimeFormatPart[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of parts) {
    out[part.type] = part.value;
  }
  return out;
}

/** Local calendar date key `YYYY-MM-DD` for a UTC ISO timestamp. */
export function toLocalDateKey(iso: string, timeZone?: string): string {
  const date = parseIso(iso);
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = partsToRecord(formatter.formatToParts(date));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * Human-readable local date/time, e.g. `31 Dec 2026, 10:45 am`.
 * Defaults to the device locale and timezone.
 */
export function formatLocalDateTime(iso: string, timeZone?: string, locale?: string): string {
  const date = parseIso(iso);
  const formatter = new Intl.DateTimeFormat(locale ?? 'en-AU', {
    timeZone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return formatter
    .format(date)
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Local time `HH:mm` (24h) for a UTC ISO timestamp. */
export function toLocalTimeKey(iso: string, timeZone?: string): string {
  const date = parseIso(iso);
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = partsToRecord(formatter.formatToParts(date));
  return `${parts.hour}:${parts.minute}`;
}

/** Current UTC time as an ISO-8601 string (ms precision). */
export function nowIso(date: Date = new Date()): string {
  return date.toISOString();
}
