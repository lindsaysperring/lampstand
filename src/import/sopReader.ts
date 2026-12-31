// Reader data access for a day's SOP reading: turns the stored sop_range rows
// into ready-to-render spans (paragraphs, missing-book state, unresolved state
// and anchor-adjustment notes). Pure on SqlDb so it is Node-testable; the
// reader screen only renders what this returns.
import type { SqlDb } from '../db/sql';
import type { PlanData } from '../domain/types';
import {
  formatSopIssue,
  parseSopIssuesJson,
  spanHasClamp,
  type SopIssue,
} from '../parsers/sopResolver';
import { parseSopRef } from '../parsers/sopRefParser';
import { SOP_BOOK_TITLES } from './importEpub';
import {
  getActiveSopBook,
  getSopParagraphRange,
  getSopRangesForDay,
  type SopBookRow,
  type SopParagraphRow,
} from '../repositories/sopRepository';

export type SopReaderSpanStatus = 'ok' | 'unresolved' | 'missing_book';

export interface SopReaderSpan {
  ord: number;
  book: string;
  bookTitle: string;
  rawSpan: string;
  status: SopReaderSpanStatus;
  startSeq: number | null;
  endSeq: number | null;
  startPage: string | null;
  endPage: string | null;
  issues: SopIssue[];
  issueMessages: string[];
  noteMessages: string[];
  anchorAdjusted: boolean;
  activeBook: SopBookRow | null;
  paragraphs: SopParagraphRow[];
}

export interface SopReaderDay {
  section: number;
  day: number;
  ref: string;
  raw: string;
  spans: SopReaderSpan[];
}

function bookTitleFor(code: string, activeBook: SopBookRow | null): string {
  if (code === '') return 'SOP';
  const key = code.toUpperCase();
  return (
    activeBook?.title ??
    SOP_BOOK_TITLES[key as keyof typeof SOP_BOOK_TITLES] ??
    key
  );
}

function toMessages(issues: SopIssue[]): { issueMessages: string[]; noteMessages: string[] } {
  return {
    issueMessages: issues
      .filter((issue) => issue.severity === 'issue')
      .map((issue) => formatSopIssue(issue)),
    noteMessages: issues
      .filter((issue) => issue.severity === 'note')
      .map((issue) => formatSopIssue(issue)),
  };
}

/**
 * Loads the reader view for one plan day. Returns null when the day is not in
 * the bundled plan; returns `{ ref: '', spans: [] }` when the day has no SOP
 * reading. With no imported editions the plan's spans are still returned with
 * status `missing_book` so the screen can show "Import the PP EPUB…".
 */
export async function loadSopReaderDay(
  db: SqlDb,
  plan: PlanData,
  section: number,
  day: number,
): Promise<SopReaderDay | null> {
  const planSection = plan.sections.find((s) => s.section === section);
  const planDay = planSection?.days.find((d) => d.day === day);
  if (!planDay) return null;
  const ref = planDay.sop_ref.trim();
  const raw = planDay.sop_raw;
  if (ref === '') return { section, day, ref: '', raw, spans: [] };

  const rows = await getSopRangesForDay(db, section, day);
  const spans: SopReaderSpan[] = [];

  if (rows.length === 0) {
    // Nothing has resolved this day yet (no book imported for its spans).
    const parsed = parseSopRef(ref);
    let ord = 0;
    for (const parsedSpan of parsed.spans) {
      const activeBook = parsedSpan.book
        ? await getActiveSopBook(db, parsedSpan.book)
        : null;
      const syntheticIssues: SopIssue[] = parsedSpan.error
        ? [
            {
              kind: parsedSpan.error.kind,
              severity: 'issue',
              book: parsedSpan.book || undefined,
              detail: parsedSpan.error.detail,
            },
          ]
        : [
            {
              kind: 'book_not_available',
              severity: 'issue',
              book: parsedSpan.book,
              detail: 'No imported edition is available for this book',
            },
          ];
      const messages = toMessages(syntheticIssues);
      spans.push({
        ord,
        book: parsedSpan.book,
        bookTitle: bookTitleFor(parsedSpan.book, activeBook),
        rawSpan: parsedSpan.raw,
        status: activeBook ? 'unresolved' : 'missing_book',
        startSeq: null,
        endSeq: null,
        startPage: null,
        endPage: null,
        issues: syntheticIssues,
        issueMessages: messages.issueMessages,
        noteMessages: messages.noteMessages,
        anchorAdjusted: false,
        activeBook,
        paragraphs: [],
      });
      ord += 1;
    }
    return { section, day, ref, raw, spans };
  }

  for (const row of rows) {
    const bookCode = row.book_code.toUpperCase();
    const activeBook = bookCode ? await getActiveSopBook(db, bookCode) : null;
    const issues = parseSopIssuesJson(row.issues_json);
    const messages = toMessages(issues);
    const base = {
      ord: row.ord,
      book: bookCode,
      bookTitle: bookTitleFor(bookCode, activeBook),
      rawSpan: row.raw_span,
      startSeq: row.start_seq,
      endSeq: row.end_seq,
      startPage: row.start_page,
      endPage: row.end_page,
      issues,
      issueMessages: messages.issueMessages,
      noteMessages: messages.noteMessages,
      anchorAdjusted: spanHasClamp({ issues }),
      activeBook,
    };

    if (!activeBook) {
      spans.push({ ...base, status: 'missing_book', paragraphs: [] });
      continue;
    }
    if (row.start_seq === null || row.end_seq === null) {
      spans.push({ ...base, status: 'unresolved', paragraphs: [] });
      continue;
    }
    const paragraphs = await getSopParagraphRange(db, activeBook.id, row.start_seq, row.end_seq);
    if (paragraphs.length === 0) {
      const extra: SopIssue = {
        kind: 'no_paragraphs_found',
        severity: 'issue',
        detail: `No stored paragraphs for seq ${row.start_seq}–${row.end_seq}`,
      };
      const nextIssues = [...issues, extra];
      const nextMessages = toMessages(nextIssues);
      spans.push({
        ...base,
        status: 'unresolved',
        issues: nextIssues,
        issueMessages: nextMessages.issueMessages,
        noteMessages: nextMessages.noteMessages,
        paragraphs: [],
      });
      continue;
    }
    spans.push({ ...base, status: 'ok', paragraphs });
  }

  return { section, day, ref, raw, spans };
}
