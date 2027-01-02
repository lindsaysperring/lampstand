import { describe, expect, it } from 'vitest';
import {
  EMPTY_PROGRESS_STATE,
  appendEvent,
  applyCategoryToggle,
  computeDayCompletedAt,
  dayStatus,
  laterTimestamp,
  planCategoryToggle,
  presenceFromDay,
  requiredCategories,
  sortEventsNewestFirst,
  type CategoryPresence,
} from '../src/domain/progress';
import type { ProgressEvent, ProgressRow, ProgressState } from '../src/domain/types';

const BOTH: CategoryPresence = { hasBible: true, hasSop: true };
const BIBLE_ONLY: CategoryPresence = { hasBible: true, hasSop: false };
const SOP_ONLY: CategoryPresence = { hasBible: false, hasSop: true };

const T1 = '2026-12-31T00:00:01.000Z';
const T2 = '2026-12-31T00:00:02.000Z';
const T3 = '2026-12-31T00:00:03.000Z';
const T4 = '2026-12-31T00:00:04.000Z';

describe('presence + required categories', () => {
  it('derives presence from non-blank raw cells', () => {
    expect(presenceFromDay({ bible_raw: 'Gen 1', sop_raw: 'PP 44-45' })).toEqual(BOTH);
    expect(presenceFromDay({ bible_raw: 'Gen 1', sop_raw: '   ' })).toEqual(BIBLE_ONLY);
    expect(presenceFromDay({ bible_raw: '', sop_raw: 'PP 44-45' })).toEqual(SOP_ONLY);
    expect(presenceFromDay({ bible_raw: '', sop_raw: '' })).toEqual({ hasBible: false, hasSop: false });
  });

  it('lists required categories in a stable order', () => {
    expect(requiredCategories(BOTH)).toEqual(['bible', 'sop']);
    expect(requiredCategories(BIBLE_ONLY)).toEqual(['bible']);
    expect(requiredCategories(SOP_ONLY)).toEqual(['sop']);
  });
});

describe('dayStatus transitions', () => {
  it('both categories: none -> partial -> complete -> partial -> none', () => {
    let state = { ...EMPTY_PROGRESS_STATE };
    expect(dayStatus(BOTH, state)).toBe('none');

    state = applyCategoryToggle(BOTH, state, 'bible', true, T1).state;
    expect(dayStatus(BOTH, state)).toBe('partial');

    state = applyCategoryToggle(BOTH, state, 'sop', true, T2).state;
    expect(dayStatus(BOTH, state)).toBe('complete');

    state = applyCategoryToggle(BOTH, state, 'sop', false, T3).state;
    expect(dayStatus(BOTH, state)).toBe('partial');

    state = applyCategoryToggle(BOTH, state, 'bible', false, T4).state;
    expect(dayStatus(BOTH, state)).toBe('none');
  });

  it('bible-only day completes on the single check and un-checks to none', () => {
    let state = { ...EMPTY_PROGRESS_STATE };
    const checked = applyCategoryToggle(BIBLE_ONLY, state, 'bible', true, T1);
    expect(checked.state).toEqual({ bible_done_at: T1, sop_done_at: null });
    expect(checked.day_completed_at).toBe(T1);
    expect(dayStatus(BIBLE_ONLY, checked.state)).toBe('complete');

    const unchecked = applyCategoryToggle(BIBLE_ONLY, checked.state, 'bible', false, T2);
    expect(unchecked.state).toEqual({ bible_done_at: null, sop_done_at: null });
    expect(unchecked.day_completed_at).toBeNull();
    expect(dayStatus(BIBLE_ONLY, unchecked.state)).toBe('none');
  });

  it('sop-only day completes on the single check and un-checks to none', () => {
    const checked = applyCategoryToggle(SOP_ONLY, EMPTY_PROGRESS_STATE, 'sop', true, T1);
    expect(checked.state).toEqual({ bible_done_at: null, sop_done_at: T1 });
    expect(checked.day_completed_at).toBe(T1);
    expect(dayStatus(SOP_ONLY, checked.state)).toBe('complete');
    const unchecked = applyCategoryToggle(SOP_ONLY, checked.state, 'sop', false, T2);
    expect(unchecked.state).toEqual(EMPTY_PROGRESS_STATE);
    expect(unchecked.day_completed_at).toBeNull();
  });

  it('a single check on a both-category day is partial, not complete', () => {
    const r = applyCategoryToggle(BOTH, EMPTY_PROGRESS_STATE, 'bible', true, T1);
    expect(dayStatus(BOTH, r.state)).toBe('partial');
    expect(r.day_completed_at).toBeNull();
  });

  it('toggling a category that is absent throws', () => {
    expect(() => applyCategoryToggle(BIBLE_ONLY, EMPTY_PROGRESS_STATE, 'sop', true, T1)).toThrow(/not present/);
    expect(() => applyCategoryToggle(SOP_ONLY, EMPTY_PROGRESS_STATE, 'bible', true, T1)).toThrow(/not present/);
  });
});

describe('day_completed_at', () => {
  it('is the later of the two timestamps regardless of check order', () => {
    const prov = applyCategoryToggle(BOTH, EMPTY_PROGRESS_STATE, 'bible', true, T1);
    const comp1 = applyCategoryToggle(BOTH, prov.state, 'sop', true, T2);
    expect(comp1.day_completed_at).toBe(T2);

    const prov2 = applyCategoryToggle(BOTH, EMPTY_PROGRESS_STATE, 'sop', true, T1);
    const comp2 = applyCategoryToggle(BOTH, prov2.state, 'bible', true, T2);
    expect(comp2.day_completed_at).toBe(T2);
  });

  it('uses timestamp comparison, not lexical ordering across offsets', () => {
    // 10:00+10:00 == 00:00Z, which is earlier than 01:00Z.
    const a = '2026-12-31T10:00:00.000+10:00';
    const b = T1; // 2027-01-01? no: 00:00:01Z
    expect(Date.parse(b)).toBeGreaterThan(Date.parse(a));
    expect(laterTimestamp(a, b)).toBe(b);
    expect(computeDayCompletedAt(BOTH, { bible_done_at: a, sop_done_at: b })).toBe(b);
    expect(computeDayCompletedAt(BOTH, { bible_done_at: b, sop_done_at: a })).toBe(b);
  });

  it('unchecking one category clears day_completed_at while the other stays checked', () => {
    const complete = {
      bible_done_at: T1,
      sop_done_at: T2,
    };
    expect(computeDayCompletedAt(BOTH, complete)).toBe(T2);
    const afterUncheck = applyCategoryToggle(BOTH, complete, 'bible', false, T3);
    expect(afterUncheck.state).toEqual({ bible_done_at: null, sop_done_at: T2 });
    expect(afterUncheck.day_completed_at).toBeNull();
    expect(dayStatus(BOTH, afterUncheck.state)).toBe('partial');
  });

  it('unchecking the second category leaves both timestamps NULL', () => {
    const onlySop = { bible_done_at: null, sop_done_at: T2 };
    const after = applyCategoryToggle(BOTH, onlySop, 'sop', false, T3);
    expect(after.state).toEqual({ bible_done_at: null, sop_done_at: null });
    expect(after.day_completed_at).toBeNull();
    expect(after.updated_at).toBe(T3);
  });

  it('re-checking after an uncheck recomputes completion from the new timestamps', () => {
    // bible T1, sop T2 -> complete at T2; uncheck bible; re-check bible at T3 -> complete at T3.
    let state: ProgressState = { bible_done_at: T1, sop_done_at: T2 };
    state = applyCategoryToggle(BOTH, state, 'bible', false, T3).state;
    expect(computeDayCompletedAt(BOTH, state)).toBeNull();
    const recheck = applyCategoryToggle(BOTH, state, 'bible', true, T4);
    expect(recheck.state).toEqual({ bible_done_at: T4, sop_done_at: T2 });
    expect(recheck.day_completed_at).toBe(T4);
  });

  it('laterTimestamp handles nulls', () => {
    expect(laterTimestamp(null, null)).toBeNull();
    expect(laterTimestamp(T1, null)).toBe(T1);
    expect(laterTimestamp(null, T2)).toBe(T2);
  });
});

describe('append-only event log helper', () => {
  it('appendEvent returns a new array and never mutates the input', () => {
    const initial: ProgressEvent[] = [];
    const e1: ProgressEvent = { id: 1, section: 1, day: 5, category: 'bible', action: 'check', at: T1 };
    const after1 = appendEvent(initial, e1);
    expect(initial).toHaveLength(0);
    expect(after1).toHaveLength(1);
    expect(after1).toEqual([e1]);

    const e2: ProgressEvent = { id: 2, section: 1, day: 5, category: 'sop', action: 'check', at: T2 };
    const after2 = appendEvent(after1, e2);
    expect(after1).toHaveLength(1);
    expect(after2).toEqual([e1, e2]);

    const e3: ProgressEvent = { id: 3, section: 1, day: 5, category: 'bible', action: 'uncheck', at: T3 };
    const after3 = appendEvent(after2, e3);
    expect(after3).toHaveLength(3);
    expect(after3.map((e) => e.action)).toEqual(['check', 'check', 'uncheck']);
    expect(after3).toContainEqual(e1); // unchecking never removes history
  });

  it('sorts events newest first, ties broken by descending id', () => {
    const events: ProgressEvent[] = [
      { id: 1, section: 1, day: 5, category: 'bible', action: 'check', at: T1 },
      { id: 2, section: 1, day: 5, category: 'sop', action: 'check', at: T2 },
      { id: 3, section: 1, day: 5, category: 'bible', action: 'uncheck', at: T2 },
    ];
    expect(sortEventsNewestFirst(events).map((e) => e.id)).toEqual([3, 2, 1]);
    expect(events.map((e) => e.id)).toEqual([1, 2, 3]); // input not mutated
  });
});

describe('planCategoryToggle (optimistic check-off)', () => {
  it('checks an unchecked category immediately and derives the row', () => {
    const plan = planCategoryToggle(2, 12, BOTH, null, 'bible', T1);
    expect(plan.checked).toBe(true);
    expect(plan.row).toEqual({
      section: 2,
      day: 12,
      bible_done_at: T1,
      sop_done_at: null,
      day_completed_at: null,
      updated_at: T1,
    });
  });

  it('flips a checked category back to unchecked from the latest row', () => {
    const prev: ProgressRow = {
      section: 2,
      day: 12,
      bible_done_at: T1,
      sop_done_at: null,
      day_completed_at: null,
      updated_at: T1,
    };
    const plan = planCategoryToggle(2, 12, BOTH, prev, 'bible', T2);
    expect(plan.checked).toBe(false);
    expect(plan.row).toEqual({
      section: 2,
      day: 12,
      bible_done_at: null,
      sop_done_at: null,
      day_completed_at: null,
      updated_at: T2,
    });
    expect(prev.bible_done_at).toBe(T1); // input row not mutated
  });

  it('completes the day when the second category is checked and keeps the first timestamp', () => {
    const prev: ProgressRow = {
      section: 1,
      day: 1,
      bible_done_at: T1,
      sop_done_at: null,
      day_completed_at: null,
      updated_at: T1,
    };
    const plan = planCategoryToggle(1, 1, BOTH, prev, 'sop', T2);
    expect(plan.checked).toBe(true);
    expect(plan.row.bible_done_at).toBe(T1);
    expect(plan.row.sop_done_at).toBe(T2);
    expect(plan.row.day_completed_at).toBe(T2);
  });

  it('completes a single-category day on the first check', () => {
    const plan = planCategoryToggle(3, 260, BIBLE_ONLY, null, 'bible', T1);
    expect(plan.checked).toBe(true);
    expect(plan.row.day_completed_at).toBe(T1);
    expect(plan.row.sop_done_at).toBeNull();
  });
});
