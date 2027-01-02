// Estimated reading time for a plan day's Bible and SOP readings, measured
// from the text the readers will actually display (active Bible module, active
// SOP edition). Best-effort metadata: a missing import, an unresolved ref or
// an unreadable module yields null for that category instead of an error, so
// the day screens can always render.

import type { SqlDb } from '../db/sql';
import type { PlanData, PlanDay } from '../domain/types';
import type { OpenedBibleModule } from '../db/moduleDb';
import { openBibleModuleDb } from '../db/moduleDb';
import { countWords } from '../domain/readingTime';
import { parseBibleRef } from '../parsers/bibleRefParser';
import { loadVerseIndex, validateRangeAgainstIndex } from '../parsers/bibleValidate';
import { stripMyBibleText } from '../parsers/myBibleText';
import { getActiveBible, getVersesForRange } from '../repositories/bibleRepository';
import { loadSopReaderDay } from './sopReader';

export type BibleModuleOpener = (storedPath: string) => Promise<OpenedBibleModule>;

export interface DayReadingWords {
  bible: number | null;
  sop: number | null;
}

function planDayFor(plan: PlanData, section: number, day: number): PlanDay | undefined {
  return plan.sections.find((s) => s.section === section)?.days.find((d) => d.day === day);
}

/**
 * Word count of the verses the Bible reader will show for this day, using the
 * same range validation as the reader (unresolved ranges contribute nothing).
 * Returns null when the day has no Bible reading, no module is imported, or
 * no verse text could be read.
 */
export async function countBibleReadingWords(
  db: SqlDb,
  plan: PlanData,
  section: number,
  day: number,
  openModule: BibleModuleOpener = openBibleModuleDb,
): Promise<number | null> {
  const planDay = planDayFor(plan, section, day);
  const ref = planDay?.bible_ref.trim() ?? '';
  if (ref === '') return null;

  try {
    const active = await getActiveBible(db);
    if (!active) return null;
    const parsed = parseBibleRef(ref);
    if (parsed.ranges.length === 0) return null;

    const handle = await openModule(active.stored_path);
    try {
      const index = await loadVerseIndex(handle.db);
      let words = 0;
      for (const range of parsed.ranges) {
        if (!validateRangeAgainstIndex(index, range).ok) continue;
        const verses = await getVersesForRange(handle.db, range);
        for (const verse of verses) {
          words += countWords(stripMyBibleText(verse.text));
        }
      }
      return words > 0 ? words : null;
    } finally {
      await handle.close().catch(() => {});
    }
  } catch {
    return null;
  }
}

/**
 * Word count of the SOP paragraphs the reader will show for this day. Returns
 * null when the day has no SOP reading, the EPUB is not imported, or the ref
 * is unresolved.
 */
export async function countSopReadingWords(
  db: SqlDb,
  plan: PlanData,
  section: number,
  day: number,
): Promise<number | null> {
  try {
    const readerDay = await loadSopReaderDay(db, plan, section, day);
    if (!readerDay || readerDay.ref === '') return null;
    let words = 0;
    for (const span of readerDay.spans) {
      if (span.status !== 'ok') continue;
      for (const paragraph of span.paragraphs) {
        words += countWords(paragraph.text);
      }
    }
    return words > 0 ? words : null;
  } catch {
    return null;
  }
}

/** Word counts for both readings of a day (each null when not measurable). */
export async function countDayReadingWords(
  db: SqlDb,
  plan: PlanData,
  section: number,
  day: number,
  openModule: BibleModuleOpener = openBibleModuleDb,
): Promise<DayReadingWords> {
  const [bible, sop] = await Promise.all([
    countBibleReadingWords(db, plan, section, day, openModule),
    countSopReadingWords(db, plan, section, day),
  ]);
  return { bible, sop };
}
