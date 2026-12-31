// Import QA report for SOP readings: per-day resolved/unresolved status,
// clamp notes, issue days and per-book paragraph coverage.
// Reads the stored sop_range rows + active editions (Node-testable via SqlDb).
import type { SqlDb } from '../db/sql';
import type { PlanData } from '../domain/types';
import {
  formatSopIssue,
  parseSopIssuesJson,
  resolveSopRef,
  spanHasClamp,
  type SopIssue,
} from '../parsers/sopResolver';
import {
  getSopLookupMeta,
  listActiveSopBooks,
  listSopRanges,
  type SopBookRow,
  type SopRangeRow,
} from '../repositories/sopRepository';

export interface SopQaSpan {
  ord: number;
  book: string;
  rawSpan: string;
  resolved: boolean;
  startSeq: number | null;
  endSeq: number | null;
  startPage: string | null;
  endPage: string | null;
  issues: SopIssue[];
  issueMessages: string[];
  noteMessages: string[];
}

export interface SopDayQa {
  section: number;
  day: number;
  ref: string;
  raw: string;
  status: 'ok' | 'issues';
  ok: boolean;
  resolved: boolean;
  spanCount: number;
  resolvedSpans: number;
  issueCount: number;
  anchorAdjusted: boolean;
  issues: string[];
  notes: string[];
  spans: SopQaSpan[];
  hasStoredRanges: boolean;
}

export interface SopSectionQa {
  section: number;
  totalDays: number;
  okDays: number;
  issueDays: number;
  unresolvedDays: number;
  spans: number;
  resolvedSpans: number;
  days: SopDayQa[];
}

export interface SopBookCoverage {
  code: string;
  bookId: number;
  title: string;
  fileName: string;
  sha256Prefix: string;
  totalParagraphs: number;
  coveredParagraphs: number;
  pageMin: number | null;
  pageMax: number | null;
  pageRange: string;
}

export interface SopQaReport {
  sections: SopSectionQa[];
  books: SopBookCoverage[];
  totalDays: number;
  okDays: number;
  issueDays: number;
  unresolvedDays: number;
  totalSpans: number;
  resolvedSpans: number;
}

function spanFromRow(row: SopRangeRow): SopQaSpan {
  const issues = parseSopIssuesJson(row.issues_json);
  const resolved = row.start_seq !== null && row.end_seq !== null;
  return {
    ord: row.ord,
    book: row.book_code,
    rawSpan: row.raw_span,
    resolved,
    startSeq: row.start_seq,
    endSeq: row.end_seq,
    startPage: row.start_page,
    endPage: row.end_page,
    issues,
    issueMessages: issues
      .filter((issue) => issue.severity === 'issue')
      .map((issue) => formatSopIssue(issue)),
    noteMessages: issues
      .filter((issue) => issue.severity === 'note')
      .map((issue) => formatSopIssue(issue)),
  };
}

function unionIntervals(intervals: Array<[number, number]>): number {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let count = 0;
  let [curStart, curEnd] = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    const [start, end] = sorted[i];
    if (start <= curEnd + 1) {
      curEnd = Math.max(curEnd, end);
    } else {
      count += curEnd - curStart + 1;
      curStart = start;
      curEnd = end;
    }
  }
  count += curEnd - curStart + 1;
  return count;
}

function dedupeActiveBooks(rows: SopBookRow[]): SopBookRow[] {
  const byCode = new Map<string, SopBookRow>();
  for (const row of rows) {
    const code = row.code.toUpperCase();
    const existing = byCode.get(code);
    if (!existing || row.id > existing.id) byCode.set(code, row);
  }
  return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));
}

export async function buildSopQaReport(db: SqlDb, plan: PlanData): Promise<SopQaReport> {
  const [activeBookRows, allRanges] = await Promise.all([
    listActiveSopBooks(db),
    listSopRanges(db),
  ]);
  const activeBooks = dedupeActiveBooks(activeBookRows);
  const activeByCode = new Map(activeBooks.map((book) => [book.code.toUpperCase(), book]));

  const rangesByDay = new Map<string, SopRangeRow[]>();
  for (const row of allRanges) {
    const key = `${row.section}:${row.day}`;
    const list = rangesByDay.get(key);
    if (list) list.push(row);
    else rangesByDay.set(key, [row]);
  }

  const emptyLookup = { books: new Map() };
  const sections: SopSectionQa[] = [];
  let totalDays = 0;
  let okDays = 0;
  let issueDays = 0;
  let unresolvedDays = 0;
  let totalSpans = 0;
  let resolvedSpans = 0;

  for (const section of plan.sections) {
    const days: SopDayQa[] = [];
    let sectionOkDays = 0;
    let sectionIssueDays = 0;
    let sectionUnresolvedDays = 0;
    let sectionSpans = 0;
    let sectionResolvedSpans = 0;

    for (const day of section.days) {
      const ref = day.sop_ref.trim();
      if (ref === '') continue;
      const rows = rangesByDay.get(`${section.section}:${day.day}`) ?? [];
      let spans: SopQaSpan[];
      let hasStoredRanges = true;
      if (rows.length > 0) {
        spans = rows.map(spanFromRow);
      } else {
        hasStoredRanges = false;
        const fallback = resolveSopRef(ref, emptyLookup);
        spans = fallback.spans.map((span, index) => ({
          ord: index,
          book: span.book,
          rawSpan: span.rawSpan,
          resolved: span.resolved,
          startSeq: span.startSeq,
          endSeq: span.endSeq,
          startPage: span.startPage,
          endPage: span.endPage,
          issues: span.issues,
          issueMessages: span.issues
            .filter((issue) => issue.severity === 'issue')
            .map((issue) => formatSopIssue(issue)),
          noteMessages: span.issues
            .filter((issue) => issue.severity === 'note')
            .map((issue) => formatSopIssue(issue)),
        }));
      }

      const issues: string[] = [];
      const notes: string[] = [];
      let issueCount = 0;
      let resolvedSpanCount = 0;
      let anchorAdjusted = false;
      for (const span of spans) {
        if (span.resolved) resolvedSpanCount += 1;
        for (const message of span.issueMessages) {
          issues.push(span.book ? `${span.book}: ${message}` : message);
          issueCount += 1;
        }
        for (const message of span.noteMessages) {
          notes.push(span.book ? `${span.book}: ${message}` : message);
        }
        if (spanHasClamp(span)) anchorAdjusted = true;
      }
      const resolved = spans.length > 0 && resolvedSpanCount === spans.length;
      const ok = resolved && issueCount === 0;
      const entry: SopDayQa = {
        section: section.section,
        day: day.day,
        ref,
        raw: day.sop_raw,
        status: ok ? 'ok' : 'issues',
        ok,
        resolved,
        spanCount: spans.length,
        resolvedSpans: resolvedSpanCount,
        issueCount,
        anchorAdjusted,
        issues,
        notes,
        spans,
        hasStoredRanges,
      };
      days.push(entry);
      sectionSpans += spans.length;
      sectionResolvedSpans += resolvedSpanCount;
      if (ok) sectionOkDays += 1;
      else sectionIssueDays += 1;
      if (!resolved) sectionUnresolvedDays += 1;
    }

    sections.push({
      section: section.section,
      totalDays: days.length,
      okDays: sectionOkDays,
      issueDays: sectionIssueDays,
      unresolvedDays: sectionUnresolvedDays,
      spans: sectionSpans,
      resolvedSpans: sectionResolvedSpans,
      days,
    });
    totalDays += days.length;
    okDays += sectionOkDays;
    issueDays += sectionIssueDays;
    unresolvedDays += sectionUnresolvedDays;
    totalSpans += sectionSpans;
    resolvedSpans += sectionResolvedSpans;
  }

  // Coverage per active book: distinct paragraph seq in the union of resolved ranges.
  const intervalsByCode = new Map<string, Array<[number, number]>>();
  for (const row of allRanges) {
    if (row.start_seq === null || row.end_seq === null) continue;
    const code = row.book_code.toUpperCase();
    if (!activeByCode.has(code)) continue;
    const list = intervalsByCode.get(code) ?? [];
    list.push([row.start_seq, row.end_seq]);
    intervalsByCode.set(code, list);
  }

  const books: SopBookCoverage[] = [];
  for (const book of activeBooks) {
    const code = book.code.toUpperCase();
    const meta = await getSopLookupMeta(db, book.id);
    const labels = meta?.pageLabels ?? [];
    const pageRange =
      labels.length > 0
        ? `${labels[0]}–${labels[labels.length - 1]}`
        : book.page_min !== null && book.page_max !== null
          ? `${book.page_min}–${book.page_max}`
          : '—';
    books.push({
      code,
      bookId: book.id,
      title: book.title,
      fileName: book.file_name,
      sha256Prefix: book.sha256.slice(0, 12),
      totalParagraphs: book.paragraph_count,
      coveredParagraphs: unionIntervals(intervalsByCode.get(code) ?? []),
      pageMin: book.page_min,
      pageMax: book.page_max,
      pageRange,
    });
  }

  return {
    sections,
    books,
    totalDays,
    okDays,
    issueDays,
    unresolvedDays,
    totalSpans,
    resolvedSpans,
  };
}

/** Flattened list of days with any issue or unresolved span (for QA screens). */
export function listSopQaIssueDays(report: SopQaReport): SopDayQa[] {
  const out: SopDayQa[] = [];
  for (const section of report.sections) {
    for (const day of section.days) {
      if (!day.ok) out.push(day);
    }
  }
  return out;
}

export function listSopQaAllDays(report: SopQaReport): SopDayQa[] {
  const out: SopDayQa[] = [];
  for (const section of report.sections) out.push(...section.days);
  return out;
}
