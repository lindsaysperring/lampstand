// Pure Bible QA report over the bundled plan and a module verse index.
import type { PlanData } from '../domain/types';
import type { VerseIndex } from '../parsers/bibleValidate';
import { validateRangeAgainstIndex } from '../parsers/bibleValidate';
import { parseBibleRef } from '../parsers/bibleRefParser';

export interface BibleDayQa {
  section: number;
  day: number;
  ref: string;
  status: 'ok' | 'issues';
  ok: boolean;
  rangeCount: number;
  verseCount: number;
  issues: string[];
  notes: string[];
}

export interface BibleSectionQa {
  section: number;
  totalDays: number;
  okDays: number;
  issueDays: number;
  days: BibleDayQa[];
}

export interface BibleQaReport {
  sections: BibleSectionQa[];
  totalDays: number;
  okDays: number;
  issueDays: number;
  totalRanges: number;
  totalVerses: number;
}

export function buildBibleQaReport(plan: PlanData, index: VerseIndex): BibleQaReport {
  const sections: BibleSectionQa[] = [];
  let totalDays = 0;
  let totalOkDays = 0;
  let totalIssueDays = 0;
  let totalRanges = 0;
  let totalVerses = 0;

  for (const section of plan.sections) {
    const days: BibleDayQa[] = [];
    let okDays = 0;
    let issueDays = 0;

    for (const day of section.days) {
      if (day.bible_ref.trim() === '') continue;

      const parsed = parseBibleRef(day.bible_ref);
      const issues: string[] = [];
      const notes: string[] = [];

      for (const issue of parsed.issues) {
        issues.push('parser:' + issue.kind + (issue.detail ? ' ' + issue.detail : ''));
      }

      let verseCount = 0;
      let rangeChecksOk = true;
      for (const range of parsed.ranges) {
        const check = validateRangeAgainstIndex(index, range);
        if (!check.ok) rangeChecksOk = false;
        verseCount += check.verseCount;
        for (const issue of check.issues) {
          issues.push('range:' + issue.kind + (issue.detail ? ' ' + issue.detail : ''));
        }
        if (range.flags.includes('source_separator_typo')) {
          notes.push('source_separator_typo: ' + range.rawPart);
        }
        if (range.flags.includes('verse_suffix_normalized')) {
          notes.push(range.versePartNote ?? 'verse_suffix_normalized');
        }
      }

      if (parsed.ranges.length === 0 && parsed.issues.length === 0) {
        issues.push('range:no_ranges');
      }

      const rangeCount = parsed.ranges.length;
      const ok = issues.length === 0 && rangeCount > 0 && verseCount > 0 && rangeChecksOk;
      const entry: BibleDayQa = {
        section: section.section,
        day: day.day,
        ref: day.bible_ref,
        status: ok ? 'ok' : 'issues',
        ok,
        rangeCount,
        verseCount,
        issues,
        notes,
      };
      days.push(entry);
      totalRanges += rangeCount;
      totalVerses += verseCount;
      if (ok) okDays += 1;
      else issueDays += 1;
    }

    const total = days.length;
    sections.push({
      section: section.section,
      totalDays: total,
      okDays,
      issueDays,
      days,
    });
    totalDays += total;
    totalOkDays += okDays;
    totalIssueDays += issueDays;
  }

  return {
    sections,
    totalDays,
    okDays: totalOkDays,
    issueDays: totalIssueDays,
    totalRanges,
    totalVerses,
  };
}
