import { describe, expect, it } from 'vitest';
import {
  buildCompletionBuckets,
  dateKeyFromParts,
  daysInMonth,
  formatDateKeyLabel,
  groupEventsByLocalDate,
  intensityForCount,
  isValidDateKey,
  monthGrid,
  monthLabel,
  parseDateKey,
  shiftMonth,
  todayLocalDateKey,
  WEEKDAY_LABELS,
} from '../src/domain/calendar';
import type { CompletedDay, ProgressEvent } from '../src/domain/types';

function completed(section: number, day: number, iso: string): CompletedDay {
  return { section, day, day_completed_at: iso };
}

describe('buildCompletionBuckets', () => {
  it('groups multiple completions on the same local date with a count and sorted days', () => {
    const input: CompletedDay[] = [
      completed(1, 5, '2026-12-31T10:00:00.000Z'),
      completed(1, 3, '2026-12-31T08:00:00.000Z'),
      completed(1, 8, '2026-12-31T12:00:00.000Z'),
      completed(1, 9, '2026-12-30T22:00:00.000Z'),
    ];
    const before = JSON.stringify(input);
    const buckets = buildCompletionBuckets(input, 'UTC');
    expect(JSON.stringify(input)).toBe(before); // input not mutated
    expect([...buckets.keys()].sort()).toEqual(['2026-12-30', '2026-12-31']);
    const dec31 = buckets.get('2026-12-31');
    expect(dec31?.count).toBe(3);
    expect(dec31?.days.map((d) => d.day)).toEqual([3, 5, 8]);
    expect(buckets.get('2026-12-30')?.days.map((d) => d.day)).toEqual([9]);
    expect(intensityForCount(dec31?.count ?? 0)).toBe(3);
  });

  it('derives local dates from UTC completion timestamps: UTC vs Australia/Adelaide (ACDT)', () => {
    // 23:30 UTC on 31 Dec is 10:00 ACDT on 1 Jan (UTC+10:30 in summer).
    const late = [completed(1, 1, '2026-12-31T23:30:00.000Z')];
    expect([...buildCompletionBuckets(late, 'UTC').keys()]).toEqual(['2026-12-31']);
    expect([...buildCompletionBuckets(late, 'Australia/Adelaide').keys()]).toEqual(['2027-01-01']);

    // Midnight boundary in Adelaide: 13:29:59Z is 23:59:59 ACDT; 13:30:00Z is 00:00 next day.
    expect(
      [...buildCompletionBuckets([completed(1, 1, '2026-12-31T13:29:59.000Z')], 'Australia/Adelaide').keys()],
    ).toEqual(['2026-12-31']);
    expect(
      [...buildCompletionBuckets([completed(1, 1, '2026-12-31T13:30:00.000Z')], 'Australia/Adelaide').keys()],
    ).toEqual(['2027-01-01']);
    // Same instant in UTC stays on 31 Dec.
    expect(
      [...buildCompletionBuckets([completed(1, 1, '2026-12-31T13:30:00.000Z')], 'UTC').keys()],
    ).toEqual(['2026-12-31']);
  });

  it('uses the winter offset (Australia/Adelaide ACST, UTC+9:30)', () => {
    // 14:30Z on 30 Jun is 00:00 ACST on 1 Jul; 14:29Z is 23:59 ACST on 30 Jun.
    expect(
      [...buildCompletionBuckets([completed(2, 1, '2026-06-30T14:30:00.000Z')], 'Australia/Adelaide').keys()],
    ).toEqual(['2026-07-01']);
    expect(
      [...buildCompletionBuckets([completed(2, 1, '2026-06-30T14:29:00.000Z')], 'Australia/Adelaide').keys()],
    ).toEqual(['2026-06-30']);
    // UTC stays on 30 Jun for both.
    expect(
      [
        ...buildCompletionBuckets(
          [completed(2, 1, '2026-06-30T14:29:00.000Z'), completed(2, 2, '2026-06-30T14:30:00.000Z')],
          'UTC',
        ).keys(),
      ],
    ).toEqual(['2026-06-30']);
  });

  it('handles DST boundaries (Adelaide spring forward and fall back)', () => {
    // Spring forward 2026-10-04 (02:00 -> 03:00): 15:30Z = 01:00 ACST, 16:30Z = 03:00 ACDT — same local date.
    const spring = [
      completed(1, 1, '2026-10-03T15:30:00.000Z'),
      completed(1, 2, '2026-10-03T16:30:00.000Z'),
    ];
    const springBuckets = buildCompletionBuckets(spring, 'Australia/Adelaide');
    expect([...springBuckets.keys()]).toEqual(['2026-10-04']);
    expect(springBuckets.get('2026-10-04')?.count).toBe(2);

    // Fall back 2026-04-05 (03:00 -> 02:00): 16:30Z = 02:00 ACST on 5 Apr.
    const fall = buildCompletionBuckets(
      [completed(1, 1, '2026-04-04T16:30:00.000Z')],
      'Australia/Adelaide',
    );
    expect([...fall.keys()]).toEqual(['2026-04-05']);
    const fallBefore = buildCompletionBuckets(
      [completed(1, 1, '2026-04-04T13:29:00.000Z')],
      'Australia/Adelaide',
    );
    expect([...fallBefore.keys()]).toEqual(['2026-04-04']);
  });

  it('throws on an invalid completion timestamp', () => {
    expect(() => buildCompletionBuckets([completed(1, 1, 'not-a-date')], 'UTC')).toThrow(
      /Invalid ISO/,
    );
  });

  it('returns an empty map for no completed days', () => {
    expect(buildCompletionBuckets([], 'UTC').size).toBe(0);
  });
});

describe('groupEventsByLocalDate', () => {
  const events: Array<Pick<ProgressEvent, 'id' | 'section' | 'day' | 'category' | 'action' | 'at'>> = [
    { id: 3, section: 1, day: 5, category: 'sop', action: 'check', at: '2026-12-31T23:30:00.000Z' },
    { id: 2, section: 1, day: 5, category: 'bible', action: 'check', at: '2026-12-31T12:00:00.000Z' },
    { id: 1, section: 1, day: 5, category: 'bible', action: 'uncheck', at: '2026-12-30T12:00:00.000Z' },
  ];

  it('groups by local date preserving order and handles check/uncheck/multiple events', () => {
    const utc = groupEventsByLocalDate(events, 'UTC');
    expect([...utc.keys()]).toEqual(['2026-12-31', '2026-12-30']);
    expect(utc.get('2026-12-31')?.map((e) => e.id)).toEqual([3, 2]);
    expect(utc.get('2026-12-30')?.map((e) => e.id)).toEqual([1]);

    const adelaide = groupEventsByLocalDate(events, 'Australia/Adelaide');
    expect([...adelaide.keys()]).toEqual(['2027-01-01', '2026-12-31', '2026-12-30']);
    // 23:30Z -> 1 Jan ACDT; 12:00Z -> 31 Dec 22:30 ACDT; 30 Dec 12:00Z -> 30 Dec 22:30 ACDT.
    expect(adelaide.get('2027-01-01')?.map((e) => e.id)).toEqual([3]);
    expect(adelaide.get('2026-12-31')?.map((e) => e.id)).toEqual([2]);
    expect(adelaide.get('2026-12-30')?.map((e) => e.id)).toEqual([1]);
  });

  it('returns empty for no events', () => {
    expect(groupEventsByLocalDate([], 'UTC').size).toBe(0);
  });
});

describe('monthGrid', () => {
  function inMonthCells(grid: ReturnType<typeof monthGrid>) {
    return grid.weeks.flat().filter((cell) => cell.inMonth);
  }

  it('builds December 2026 (starts Tuesday, Monday-first -> 1 leading blank, 5 weeks)', () => {
    const grid = monthGrid(2026, 12);
    expect(grid.year).toBe(2026);
    expect(grid.month).toBe(12);
    expect(grid.weeks).toHaveLength(5);
    for (const week of grid.weeks) expect(week).toHaveLength(7);
    expect(grid.weeks[0][0]).toEqual({ dateKey: null, day: null, inMonth: false });
    expect(grid.weeks[0][1]).toEqual({ dateKey: '2026-12-01', day: 1, inMonth: true });
    const cells = inMonthCells(grid);
    expect(cells).toHaveLength(31);
    expect(cells.map((c) => c.dateKey)).toEqual(
      Array.from({ length: 31 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`),
    );
    // Last cell of December is a Thursday (column 3), followed by 3 padding cells.
    expect(grid.weeks[4][3]?.dateKey).toBe('2026-12-31');
    expect(grid.weeks[4][4]).toEqual({ dateKey: null, day: null, inMonth: false });
    expect(grid.weeks[4][6]).toEqual({ dateKey: null, day: null, inMonth: false });
  });

  it('handles a leap February (2024, 29 days)', () => {
    const grid = monthGrid(2024, 2);
    const cells = inMonthCells(grid);
    expect(cells).toHaveLength(29);
    expect(cells[28]?.dateKey).toBe('2024-02-29');
    // 1 Feb 2024 is a Thursday -> 3 leading blanks (Mon, Tue, Wed).
    expect(grid.weeks[0][3]?.dateKey).toBe('2024-02-01');
  });

  it('handles a 4-week month starting on Monday (February 2027)', () => {
    const grid = monthGrid(2027, 2);
    expect(grid.weeks).toHaveLength(4);
    expect(grid.weeks[0][0]).toEqual({ dateKey: '2027-02-01', day: 1, inMonth: true });
    expect(grid.weeks[3][6]).toEqual({ dateKey: '2027-02-28', day: 28, inMonth: true });
    expect(inMonthCells(grid)).toHaveLength(28);
  });

  it('handles a 6-week month (August 2026 starts Saturday: 5 leading blanks + 31 days)', () => {
    const grid = monthGrid(2026, 8);
    expect(grid.weeks).toHaveLength(6);
    expect(grid.weeks[0].slice(0, 5).every((c) => !c.inMonth && c.dateKey === null)).toBe(true);
    expect(grid.weeks[0][5]).toEqual({ dateKey: '2026-08-01', day: 1, inMonth: true });
    expect(inMonthCells(grid)).toHaveLength(31);
    expect(grid.weeks[5].filter((c) => c.inMonth)).toHaveLength(1);
    expect(grid.weeks[5][0]?.dateKey).toBe('2026-08-31');
  });

  it('aligns every month with the UTC weekday of its first day and keeps cells contiguous', () => {
    for (let year = 2025; year <= 2027; year += 1) {
      for (let month = 1; month <= 12; month += 1) {
        const grid = monthGrid(year, month);
        const total = daysInMonth(year, month);
        const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
        const expectedColumn = (firstWeekday + 6) % 7; // Monday-first
        const firstWeek = grid.weeks[0];
        expect(firstWeek.findIndex((c) => c.inMonth)).toBe(expectedColumn);
        const cells = inMonthCells(grid);
        expect(cells).toHaveLength(total);
        for (let i = 0; i < cells.length; i += 1) {
          expect(cells[i]?.day).toBe(i + 1);
          expect(cells[i]?.dateKey).toBe(dateKeyFromParts(year, month, i + 1));
        }
        expect(WEEKDAY_LABELS).toHaveLength(7);
      }
    }
  });

  it('rejects invalid month/year input', () => {
    expect(() => monthGrid(2026, 0)).toThrow(/Invalid month/);
    expect(() => monthGrid(2026, 13)).toThrow(/Invalid month/);
    expect(() => monthGrid(2026, 1.5)).toThrow(/Invalid month/);
    expect(() => monthGrid(1999, 1)).toThrow(/Invalid year/);
    expect(() => monthGrid(2101, 1)).toThrow(/Invalid year/);
  });
});

describe('month navigation and labels', () => {
  it('shiftMonth rolls over years in both directions', () => {
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth(2026, 6, 12)).toEqual({ year: 2027, month: 6 });
    expect(shiftMonth(2026, 6, -18)).toEqual({ year: 2024, month: 12 });
    expect(shiftMonth(2026, 12, 0)).toEqual({ year: 2026, month: 12 });
    expect(() => shiftMonth(2026, 13, 1)).toThrow(/Invalid month/);
    expect(() => shiftMonth(2026, 1, 1.5)).toThrow(/Invalid month delta/);
  });

  it('daysInMonth handles leap years and 30/31-day months', () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
    expect(() => daysInMonth(2026, 0)).toThrow(/Invalid month/);
  });

  it('monthLabel and formatDateKeyLabel render calendar labels in UTC', () => {
    expect(monthLabel(2026, 12)).toBe('December 2026');
    expect(monthLabel(2027, 1)).toBe('January 2027');
    const label = formatDateKeyLabel('2026-12-31');
    expect(label).toContain('Thursday');
    expect(label).toContain('31 December 2026');
    expect(formatDateKeyLabel('2027-01-01')).toContain('Friday');
    expect(() => formatDateKeyLabel('2026-02-30')).toThrow(/Invalid local date key/);
  });

  it('parseDateKey / isValidDateKey validate strictly', () => {
    expect(parseDateKey('2026-12-31')).toEqual({ year: 2026, month: 12, day: 31 });
    expect(isValidDateKey('2024-02-29')).toBe(true);
    expect(isValidDateKey('2026-02-29')).toBe(false);
    expect(isValidDateKey('2026-13-01')).toBe(false);
    expect(isValidDateKey('2026-1-1')).toBe(false);
    expect(isValidDateKey('31-12-2026')).toBe(false);
    expect(() => parseDateKey('2026-04-31')).toThrow(/Invalid local date key/);
  });

  it("todayLocalDateKey derives today's local date in the given timezone", () => {
    const now = new Date('2026-12-31T23:30:00.000Z');
    expect(todayLocalDateKey(now, 'UTC')).toBe('2026-12-31');
    expect(todayLocalDateKey(now, 'Australia/Adelaide')).toBe('2027-01-01');
    expect(todayLocalDateKey(now, 'America/Los_Angeles')).toBe('2026-12-31');
  });

  it('intensityForCount maps counts to marker levels', () => {
    expect(intensityForCount(0)).toBe(0);
    expect(intensityForCount(-1)).toBe(0);
    expect(intensityForCount(1)).toBe(1);
    expect(intensityForCount(2)).toBe(2);
    expect(intensityForCount(3)).toBe(3);
    expect(intensityForCount(9)).toBe(3);
  });
});
