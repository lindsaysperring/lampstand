// Progress + event log repository.
// Every query uses bound parameters. setCategory updates progress and appends
// a progress_event row inside a single transaction.
import type {
  Category,
  CompletedDay,
  ProgressEvent,
  ProgressRow,
  ProgressState,
  SectionCounts,
} from '../domain/types';
import {
  applyCategoryToggle,
  dayStatus,
  presenceFromDay,
} from '../domain/progress';
import type { SqlDb } from '../db/sql';

export const EMPTY_PROGRESS_STATE: ProgressState = {
  bible_done_at: null,
  sop_done_at: null,
};

const PROGRESS_COLUMNS =
  'section, day, bible_done_at, sop_done_at, day_completed_at, updated_at';

export async function getProgress(
  db: SqlDb,
  section: number,
  day: number,
): Promise<ProgressRow | null> {
  return db.getFirstAsync<ProgressRow>(
    `SELECT ${PROGRESS_COLUMNS} FROM progress WHERE section = ? AND day = ?`,
    section,
    day,
  );
}

export async function listProgressForSection(
  db: SqlDb,
  section: number,
): Promise<Map<number, ProgressRow>> {
  const rows = await db.getAllAsync<ProgressRow>(
    `SELECT ${PROGRESS_COLUMNS} FROM progress WHERE section = ?`,
    section,
  );
  return new Map(rows.map((row) => [row.day, row]));
}

/**
 * Toggle one category check-off for a plan day.
 * In one transaction:
 *   (a) writes the progress row with the new bible_done_at/sop_done_at,
 *       recomputed day_completed_at and updated_at (UTC ISO-8601),
 *   (b) appends a progress_event(row) (category, action, at).
 * Unchecking never deletes event history. Throws when the category is not
 * present on that day.
 */
export async function setCategory(
  db: SqlDb,
  section: number,
  day: number,
  category: Category,
  checked: boolean,
  at: Date = new Date(),
): Promise<ProgressRow> {
  const atIso = at.toISOString();
  let result: ProgressRow | null = null;

  await db.withTransactionAsync(async () => {
    const planDay = await db.getFirstAsync<{ bible_raw: string; sop_raw: string }>(
      'SELECT bible_raw, sop_raw FROM plan_day WHERE section = ? AND day = ?',
      section,
      day,
    );
    if (!planDay) {
      throw new Error(`No plan day for section ${section}, day ${day}`);
    }

    const existing = await getProgress(db, section, day);
    const prev: ProgressState = existing
      ? { bible_done_at: existing.bible_done_at, sop_done_at: existing.sop_done_at }
      : EMPTY_PROGRESS_STATE;

    const present = presenceFromDay(planDay);
    const next = applyCategoryToggle(present, prev, category, checked, atIso);

    await db.runAsync(
      `INSERT INTO progress (section, day, bible_done_at, sop_done_at, day_completed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(section, day) DO UPDATE SET
         bible_done_at = excluded.bible_done_at,
         sop_done_at = excluded.sop_done_at,
         day_completed_at = excluded.day_completed_at,
         updated_at = excluded.updated_at`,
      section,
      day,
      next.state.bible_done_at,
      next.state.sop_done_at,
      next.day_completed_at,
      next.updated_at,
    );

    await db.runAsync(
      `INSERT INTO progress_event (section, day, category, action, at)
       VALUES (?, ?, ?, ?, ?)`,
      section,
      day,
      category,
      checked ? 'check' : 'uncheck',
      atIso,
    );

    result = {
      section,
      day,
      bible_done_at: next.state.bible_done_at,
      sop_done_at: next.state.sop_done_at,
      day_completed_at: next.day_completed_at,
      updated_at: next.updated_at,
    };
  });

  if (!result) {
    throw new Error('setCategory failed to produce a progress row');
  }
  return result;
}

/** Full event history for a day, newest first. */
export async function listEvents(
  db: SqlDb,
  section: number,
  day: number,
): Promise<ProgressEvent[]> {
  return db.getAllAsync<ProgressEvent>(
    `SELECT id, section, day, category, action, at
     FROM progress_event
     WHERE section = ? AND day = ?
     ORDER BY at DESC, id DESC`,
    section,
    day,
  );
}

/** Full event history for one section, newest first (calendar date detail). */
export async function listEventsForSection(
  db: SqlDb,
  section: number,
): Promise<ProgressEvent[]> {
  return db.getAllAsync<ProgressEvent>(
    `SELECT id, section, day, category, action, at
     FROM progress_event
     WHERE section = ?
     ORDER BY at DESC, id DESC`,
    section,
  );
}

/** Full event history across all sections, newest first (history log). */
export async function listAllEvents(db: SqlDb): Promise<ProgressEvent[]> {
  return db.getAllAsync<ProgressEvent>(
    `SELECT id, section, day, category, action, at
     FROM progress_event
     ORDER BY at DESC, id DESC`,
  );
}

/** Days that currently hold a completion timestamp (calendar/backup support). */
export async function listCompletedDays(
  db: SqlDb,
  section: number,
): Promise<CompletedDay[]> {
  return db.getAllAsync<CompletedDay>(
    `SELECT section, day, day_completed_at
     FROM progress
     WHERE section = ? AND day_completed_at IS NOT NULL
     ORDER BY day_completed_at ASC, day ASC`,
    section,
  );
}

/** Completion counts per section, derived from plan_day + progress. */
export async function countsBySection(
  db: SqlDb,
  section: number,
): Promise<SectionCounts> {
  const rows = await db.getAllAsync<{
    day: number;
    bible_raw: string;
    sop_raw: string;
    bible_done_at: string | null;
    sop_done_at: string | null;
  }>(
    `SELECT d.day AS day, d.bible_raw AS bible_raw, d.sop_raw AS sop_raw,
            p.bible_done_at AS bible_done_at, p.sop_done_at AS sop_done_at
     FROM plan_day d
     LEFT JOIN progress p ON p.section = d.section AND p.day = d.day
     WHERE d.section = ?
     ORDER BY d.day`,
    section,
  );

  const counts: SectionCounts = {
    section,
    total: rows.length,
    complete: 0,
    partial: 0,
    notStarted: 0,
  };
  for (const row of rows) {
    const status = dayStatus(presenceFromDay(row), {
      bible_done_at: row.bible_done_at ?? null,
      sop_done_at: row.sop_done_at ?? null,
    });
    if (status === 'complete') counts.complete += 1;
    else if (status === 'partial') counts.partial += 1;
    else counts.notStarted += 1;
  }
  return counts;
}
