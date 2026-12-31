// Read-side plan repository: sections, days, per-section day lists with
// status, next incomplete day and completion counts.
import type {
  DayWithStatus,
  PlanBook,
  PlanDayRow,
  PlanSectionInfo,
  PlanSectionRow,
  SectionCounts,
} from '../domain/types';
import { dayStatus, EMPTY_PROGRESS_STATE, presenceFromDay } from '../domain/progress';
import type { SqlDb } from '../db/sql';
import { countsBySection, listProgressForSection } from './progressRepository';

function parseBooks(json: string, sectionNumber: number): PlanBook[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) throw new Error('not an array');
    return parsed.map((item) => {
      const book = item as { code?: unknown; name?: unknown };
      return { code: String(book.code ?? ''), name: String(book.name ?? '') };
    });
  } catch (err) {
    throw new Error(`plan_section ${sectionNumber}: invalid books_json (${String(err)})`);
  }
}

export async function getSections(db: SqlDb): Promise<PlanSectionInfo[]> {
  const rows = await db.getAllAsync<PlanSectionRow>(
    'SELECT number, title, books_json FROM plan_section ORDER BY number',
  );
  return rows.map((row) => ({
    number: row.number,
    title: row.title,
    books: parseBooks(row.books_json, row.number),
  }));
}

export async function getDay(
  db: SqlDb,
  section: number,
  day: number,
): Promise<PlanDayRow | null> {
  return db.getFirstAsync<PlanDayRow>(
    'SELECT section, day, bible_raw, sop_raw FROM plan_day WHERE section = ? AND day = ?',
    section,
    day,
  );
}

export async function listDays(db: SqlDb, section: number): Promise<PlanDayRow[]> {
  return db.getAllAsync<PlanDayRow>(
    'SELECT section, day, bible_raw, sop_raw FROM plan_day WHERE section = ? ORDER BY day',
    section,
  );
}

export async function listDaysWithStatus(
  db: SqlDb,
  section: number,
): Promise<DayWithStatus[]> {
  const days = await listDays(db, section);
  const progress = await listProgressForSection(db, section);
  return days.map((day) => {
    const row = progress.get(day.day);
    const state = row
      ? { bible_done_at: row.bible_done_at, sop_done_at: row.sop_done_at }
      : EMPTY_PROGRESS_STATE;
    return {
      ...day,
      status: dayStatus(presenceFromDay(day), state),
    };
  });
}

/** The lowest-numbered day that is not yet complete, or null when all done. */
export async function getNextIncompleteDay(
  db: SqlDb,
  section: number,
): Promise<DayWithStatus | null> {
  const days = await listDaysWithStatus(db, section);
  return days.find((day) => day.status !== 'complete') ?? null;
}

export async function getCompletionCounts(
  db: SqlDb,
  section: number,
): Promise<SectionCounts> {
  return countsBySection(db, section);
}
