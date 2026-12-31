// Pure completion logic. No I/O, no React Native imports: covered by unit tests.
//
// Semantics (confirmed product decision):
// - A day is complete when every category present in plan_day is checked
//   (bible_raw / sop_raw non-blank). Both present -> both checked. Single
//   category -> that one checked.
// - day_completed_at is the later of the checked timestamps (or the single one).
// - Unchecking clears an incomplete day's day_completed_at; when neither
//   category is checked both timestamps are null.
// - Status is one of none | partial | complete.

import type { Category, DayStatus, ProgressState } from './types';

export interface CategoryPresence {
  hasBible: boolean;
  hasSop: boolean;
}

export const EMPTY_PROGRESS_STATE: ProgressState = {
  bible_done_at: null,
  sop_done_at: null,
};

export function presenceFromDay(day: { bible_raw: string; sop_raw: string }): CategoryPresence {
  return {
    hasBible: day.bible_raw.trim() !== '',
    hasSop: day.sop_raw.trim() !== '',
  };
}

export function isCategoryPresent(present: CategoryPresence, category: Category): boolean {
  return category === 'bible' ? present.hasBible : present.hasSop;
}

export function requiredCategories(present: CategoryPresence): Category[] {
  const required: Category[] = [];
  if (present.hasBible) required.push('bible');
  if (present.hasSop) required.push('sop');
  return required;
}

export function getCategoryTimestamp(state: ProgressState, category: Category): string | null {
  return category === 'bible' ? state.bible_done_at : state.sop_done_at;
}

/** Later of two nullable ISO timestamps (null when both are null). */
export function laterTimestamp(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isNaN(ta) || Number.isNaN(tb)) {
    throw new Error(`Invalid timestamp(s): ${String(a)}, ${String(b)}`);
  }
  return ta >= tb ? a : b;
}

export function dayStatus(present: CategoryPresence, state: ProgressState): DayStatus {
  const required = requiredCategories(present);
  if (required.length === 0) return 'none';
  const checkedCount = required.filter((c) => getCategoryTimestamp(state, c) !== null).length;
  if (checkedCount === 0) return 'none';
  if (checkedCount === required.length) return 'complete';
  return 'partial';
}

/**
 * Derived day_completed_at: the later timestamp among the required categories
 * when the day is complete, otherwise null.
 */
export function computeDayCompletedAt(present: CategoryPresence, state: ProgressState): string | null {
  if (dayStatus(present, state) !== 'complete') return null;
  let completed: string | null = null;
  for (const category of requiredCategories(present)) {
    completed = laterTimestamp(completed, getCategoryTimestamp(state, category));
  }
  return completed;
}

export interface ToggleResult {
  state: ProgressState;
  day_completed_at: string | null;
  updated_at: string;
}

/**
 * Apply a check/uncheck to a category and derive the new progress fields.
 * Throws when the category is not present on that day.
 */
export function applyCategoryToggle(
  present: CategoryPresence,
  prev: ProgressState,
  category: Category,
  checked: boolean,
  atIso: string,
): ToggleResult {
  if (!isCategoryPresent(present, category)) {
    throw new Error(`Category "${category}" is not present on this day`);
  }
  const next: ProgressState = {
    bible_done_at: category === 'bible' ? (checked ? atIso : null) : prev.bible_done_at,
    sop_done_at: category === 'sop' ? (checked ? atIso : null) : prev.sop_done_at,
  };
  return {
    state: next,
    day_completed_at: computeDayCompletedAt(present, next),
    updated_at: atIso,
  };
}

/**
 * Pure append-only event log helper: returns a new array with the event
 * appended; the input array is never mutated. The DB repository appends
 * progress_event rows in the same transaction as the progress update.
 */
export function appendEvent<T>(events: readonly T[], event: T): T[] {
  return [...events, event];
}

/** Sort events newest-first by timestamp, then by descending id. */
export function sortEventsNewestFirst<
  T extends { at: string; id?: number },
>(events: readonly T[]): T[] {
  return [...events].sort((a, b) => {
    const diff = Date.parse(b.at) - Date.parse(a.at);
    if (diff !== 0) return diff;
    return (b.id ?? 0) - (a.id ?? 0);
  });
}
