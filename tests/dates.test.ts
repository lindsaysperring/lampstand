import { describe, expect, it } from 'vitest';
import {
  formatLocalDateTime,
  nowIso,
  toLocalDateKey,
  toLocalTimeKey,
} from '../src/domain/dates';

// Fixed explicit timezones only: these tests must not depend on the host TZ.

describe('toLocalDateKey', () => {
  it('converts UTC to the local calendar date across the midnight boundary (Adelaide, UTC+10:30)', () => {
    // 13:29:59Z = 23:59:59 ACDT on 31 Dec; 13:30:00Z = 00:00:00 ACDT on 1 Jan.
    expect(toLocalDateKey('2026-12-31T13:29:59.000Z', 'Australia/Adelaide')).toBe('2026-12-31');
    expect(toLocalDateKey('2026-12-31T13:30:00.000Z', 'Australia/Adelaide')).toBe('2027-01-01');
    expect(toLocalDateKey('2026-12-31T14:30:00.000Z', 'Australia/Adelaide')).toBe('2027-01-01');
  });

  it('uses the standard-time offset in winter (Adelaide ACST, UTC+9:30)', () => {
    expect(toLocalDateKey('2026-06-30T14:29:59.000Z', 'Australia/Adelaide')).toBe('2026-06-30');
    expect(toLocalDateKey('2026-06-30T14:30:00.000Z', 'Australia/Adelaide')).toBe('2026-07-01');
    expect(toLocalDateKey('2026-07-01T00:00:00.000Z', 'Australia/Adelaide')).toBe('2026-07-01');
  });

  it('applies an explicit negative offset (America/New_York)', () => {
    // 04:59:59Z = 23:59:59 EST on 7 Mar; 05:00:00Z = 00:00:00 EST on 8 Mar 2026.
    expect(toLocalDateKey('2026-03-08T04:59:59.000Z', 'America/New_York')).toBe('2026-03-07');
    expect(toLocalDateKey('2026-03-08T05:00:00.000Z', 'America/New_York')).toBe('2026-03-08');
    expect(toLocalDateKey('2026-03-08T06:30:00.000Z', 'America/New_York')).toBe('2026-03-08');
  });

  it('supports UTC and fixed-offset zones', () => {
    expect(toLocalDateKey('2026-12-31T23:59:59.000Z', 'UTC')).toBe('2026-12-31');
    expect(toLocalDateKey('2027-01-01T00:00:00.000Z', 'UTC')).toBe('2027-01-01');
    expect(toLocalDateKey('2026-12-31T23:30:00.000Z', 'Asia/Tokyo')).toBe('2027-01-01');
    expect(toLocalDateKey('2026-12-31T23:30:00.000Z', 'Asia/Kolkata')).toBe('2027-01-01');
  });

  it('throws on an invalid timestamp', () => {
    expect(() => toLocalDateKey('not-a-date', 'UTC')).toThrow(/Invalid ISO/);
  });
});

describe('formatLocalDateTime', () => {
  it('renders local date/time with an explicit timezone and locale', () => {
    expect(formatLocalDateTime('2026-12-31T13:29:59.000Z', 'Australia/Adelaide', 'en-AU')).toBe(
      '31 Dec 2026, 11:59 pm',
    );
    expect(formatLocalDateTime('2026-12-31T13:30:00.000Z', 'Australia/Adelaide', 'en-AU')).toBe(
      '01 Jan 2027, 12:00 am',
    );
  });

  it('shows the DST offset change (America/New_York spring forward, 2026-03-08)', () => {
    // 06:30Z = 01:30 EST (UTC-5); 07:30Z = 03:30 EDT (UTC-4) — 02:00-02:59 does not exist.
    expect(formatLocalDateTime('2026-03-08T06:30:00.000Z', 'America/New_York', 'en-AU')).toBe(
      '08 Mar 2026, 1:30 am',
    );
    expect(formatLocalDateTime('2026-03-08T07:30:00.000Z', 'America/New_York', 'en-AU')).toBe(
      '08 Mar 2026, 3:30 am',
    );
  });

  it('shows the DST offset change (Adelaide spring forward 2026-10-04, fall back 2026-04-05)', () => {
    // Spring forward: 15:30Z = 01:00 ACST, 16:30Z = 03:00 ACDT (02:00-02:59 does not exist).
    expect(formatLocalDateTime('2026-10-03T15:30:00.000Z', 'Australia/Adelaide', 'en-AU')).toBe(
      '04 Oct 2026, 1:00 am',
    );
    expect(formatLocalDateTime('2026-10-03T16:30:00.000Z', 'Australia/Adelaide', 'en-AU')).toBe(
      '04 Oct 2026, 3:00 am',
    );
    // Fall back: 16:29:59Z = 02:59:59 ACDT, 16:30:00Z = 02:00:00 ACST (02:xx happens twice).
    expect(formatLocalDateTime('2026-04-04T16:29:59.000Z', 'Australia/Adelaide', 'en-AU')).toBe(
      '05 Apr 2026, 2:59 am',
    );
    expect(formatLocalDateTime('2026-04-04T16:30:00.000Z', 'Australia/Adelaide', 'en-AU')).toBe(
      '05 Apr 2026, 2:00 am',
    );
    expect(toLocalDateKey('2026-04-04T16:30:00.000Z', 'Australia/Adelaide')).toBe('2026-04-05');
  });

  it('renders UTC timestamps in the requested timezone, not the host timezone', () => {
    const iso = '2026-12-31T00:00:00.000Z';
    expect(formatLocalDateTime(iso, 'UTC', 'en-AU')).toBe('31 Dec 2026, 12:00 am');
    expect(formatLocalDateTime(iso, 'America/Los_Angeles', 'en-AU')).toBe('30 Dec 2026, 4:00 pm');
  });

  it('throws on an invalid timestamp', () => {
    expect(() => formatLocalDateTime('nope', 'UTC')).toThrow(/Invalid ISO/);
  });
});

describe('toLocalTimeKey / nowIso', () => {
  it('formats 24h local time', () => {
    expect(toLocalTimeKey('2026-12-31T13:29:59.000Z', 'Australia/Adelaide')).toBe('23:59');
    expect(toLocalTimeKey('2026-12-31T13:30:00.000Z', 'Australia/Adelaide')).toBe('00:00');
    expect(toLocalTimeKey('2026-12-31T00:00:00.000Z', 'UTC')).toBe('00:00');
  });

  it('nowIso returns a UTC ISO-8601 string', () => {
    const iso = nowIso();
    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(() => toLocalDateKey(iso, 'UTC')).not.toThrow();
    expect(nowIso(new Date('2026-12-31T00:00:00.000Z'))).toBe('2026-12-31T00:00:00.000Z');
  });
});
