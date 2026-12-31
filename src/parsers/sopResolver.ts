// Pure SOP reference resolver: parsed spans + paragraph index -> seq ranges.
//
// Implements the plan's page-present letter rule and edge rules:
//   - defaults: no start letter -> first paragraph present on start page;
//     no end letter -> last paragraph present on end page
//   - start letter past the page's last -> first paragraph of the next page
//     with paragraphs (start_letter_missing_clamped_next_page)
//   - end letter past the page's last -> last paragraph present on the page
//     (end_letter_missing_clamped_page_last)
//   - page with no paragraphs -> walk next (start) / previous (end)
//     (no_paragraph_on_page)
//   - out-of-range page -> unresolved (out_of_range_page)
//   - start after end -> unresolved (start_after_end)
//   - unknown/unparseable book -> unresolved with a visible issue
//   - PP "Introduction xiii-xxii" roman tokens alias to the Introduction
//     chapter's numeric EPUB pages (xiii -> introPages[0]); MB's roman labels
//     (vi-ix) are literal page-map labels and never use the intro alias.
//
// Issues carry a severity: 'issue' (something needed attention / a clamp /
// resolution failure) or 'note' (normalization info such as letter_list,
// same_page_letter_range, page_list, intro_alias). "Issue days" in QA count
// only severity 'issue' entries.
import type { EpubParagraph } from './epubParser';
import { buildPagePresentLists } from './epubParser';
import { letterForIndex, letterIndex, romanToInt } from './xmlText';
import { parseSopRef, type ParsedSopSpan, type SopPageSpec } from './sopRefParser';

export interface SopBookIndex {
  code: string;
  paragraphs: EpubParagraph[];
  /** Page labels in page-map (reading) order. */
  pageLabels: string[];
  introPages: number[];
}

export interface SopBookLookup {
  code: string;
  paragraphs: EpubParagraph[];
  bySeq: Map<number, EpubParagraph>;
  labels: string[];
  labelIndex: Map<string, number>;
  allLabels: Set<string>;
  /** Page-present lists: each paragraph appears on every page it spans. */
  byPage: Map<string, EpubParagraph[]>;
  introPages: number[];
}

export interface SopLookup {
  books: Map<string, SopBookLookup>;
}

export type SopIssueSeverity = 'issue' | 'note';

export interface SopIssue {
  kind: string;
  severity: SopIssueSeverity;
  detail?: string;
  book?: string;
  page?: string;
  role?: 'start' | 'end';
  letter?: string;
  letters_on_page?: string;
  clamped_to_page?: string | null;
  clamped_to_seq?: number;
  startSeq?: number;
  endSeq?: number;
  introPages?: number[];
  [key: string]: unknown;
}

export interface ResolvedSopSpan {
  book: string;
  rawSpan: string;
  intro: boolean;
  resolved: boolean;
  startSeq: number | null;
  endSeq: number | null;
  startPage: string | null;
  endPage: string | null;
  issues: SopIssue[];
}

export interface ResolvedSopRef {
  raw: string;
  resolved: boolean;
  spans: ResolvedSopSpan[];
}

// Extra trailing record kept for the PP Introduction alias (xiii..xxii).
export const INTRO_ROMAN_OFFSET = 13;

export function buildSopBookLookup(index: SopBookIndex): SopBookLookup {
  const labels = [...index.pageLabels];
  const labelIndex = new Map<string, number>();
  labels.forEach((label, i) => {
    if (!labelIndex.has(label)) labelIndex.set(label, i);
  });
  const bySeq = new Map<number, EpubParagraph>();
  for (const paragraph of index.paragraphs) bySeq.set(paragraph.seq, paragraph);
  const byPage = buildPagePresentLists(index.paragraphs, labels);
  const introPages = [...new Set(index.introPages)].sort((a, b) => a - b);
  return {
    code: index.code,
    paragraphs: index.paragraphs,
    bySeq,
    labels,
    labelIndex,
    allLabels: new Set(labels),
    byPage,
    introPages,
  };
}

export function buildSopLookup(indexes: SopBookIndex[]): SopLookup {
  const books = new Map<string, SopBookLookup>();
  for (const index of indexes) {
    books.set(index.code.toUpperCase(), buildSopBookLookup(index));
  }
  return { books };
}

function isSopLookup(value: SopLookup | SopBookLookup): value is SopLookup {
  return 'books' in value;
}

function toBooks(lookup: SopLookup | SopBookLookup): Map<string, SopBookLookup> {
  if (isSopLookup(lookup)) return lookup.books;
  return new Map([[lookup.code.toUpperCase(), lookup]]);
}

function labelsForIssue(kind: string, severity: SopIssueSeverity, extra: Partial<SopIssue> = {}): SopIssue {
  return { kind, severity, ...extra };
}

function resolvePageSpec(
  spec: SopPageSpec,
  intro: boolean,
  book: SopBookLookup,
  role: 'start' | 'end',
  issues: SopIssue[],
): string | null {
  if (spec.kind === 'roman' && intro) {
    const romanValue = romanToInt(spec.page);
    const introIndex = romanValue === null ? -1 : romanValue - INTRO_ROMAN_OFFSET;
    if (introIndex < 0 || introIndex >= book.introPages.length) {
      issues.push(
        labelsForIssue('intro_page_out_of_range', 'issue', {
          page: spec.page,
          role,
          introPages: [...book.introPages],
        }),
      );
      return null;
    }
    const target = String(book.introPages[introIndex]);
    if (!book.allLabels.has(target)) {
      issues.push(
        labelsForIssue('intro_page_out_of_range', 'issue', {
          page: spec.page,
          role,
          introPages: [...book.introPages],
        }),
      );
      return null;
    }
    return target;
  }

  if (spec.kind === 'roman') {
    // Literal roman page label (MB front matter vi..ix).
    const label = spec.page.toLowerCase();
    if (!book.allLabels.has(label)) {
      issues.push(labelsForIssue('out_of_range_page', 'issue', { page: spec.page, role }));
      return null;
    }
    return label;
  }

  const label = String(Number(spec.page));
  if (!book.allLabels.has(label)) {
    issues.push(labelsForIssue('out_of_range_page', 'issue', { page: String(spec.page), role }));
    return null;
  }
  return label;
}

function walkPageWithParagraphs(
  book: SopBookLookup,
  page: string,
  direction: 1 | -1,
): string | null {
  const startIndex = book.labelIndex.get(page);
  if (startIndex === undefined) return null;
  for (let i = startIndex + direction; i >= 0 && i < book.labels.length; i += direction) {
    const label = book.labels[i];
    const list = book.byPage.get(label);
    if (list && list.length > 0) return label;
  }
  return null;
}

interface ParagraphAnchor {
  seq: number;
  page: string;
}

function resolveStartAnchor(
  book: SopBookLookup,
  startPage: string,
  letter: string | null,
  issues: SopIssue[],
): ParagraphAnchor | null {
  let page = startPage;
  let list = book.byPage.get(page) ?? [];
  if (list.length === 0) {
    issues.push(labelsForIssue('no_paragraph_on_page', 'issue', { page, role: 'start' }));
    const next = walkPageWithParagraphs(book, page, 1);
    if (next === null) {
      issues.push(labelsForIssue('unresolved_no_paragraph_after_start', 'issue', { page }));
      return null;
    }
    page = next;
    list = book.byPage.get(page) ?? [];
  }

  let index = letter === null ? 0 : letterIndex(letter);
  if (letter !== null && index >= list.length) {
    const next = walkPageWithParagraphs(book, page, 1);
    issues.push(
      labelsForIssue('start_letter_missing_clamped_next_page', 'issue', {
        page,
        letter,
        letters_on_page: list.map((_, i) => letterForIndex(i)).join(''),
        clamped_to_page: next,
      }),
    );
    if (next === null) {
      index = list.length - 1;
    } else {
      page = next;
      list = book.byPage.get(page) ?? [];
      index = 0;
    }
  }
  const paragraph = list[index];
  if (!paragraph) return null;
  return { seq: paragraph.seq, page };
}

function resolveEndAnchor(
  book: SopBookLookup,
  endPage: string,
  letter: string | null,
  issues: SopIssue[],
): ParagraphAnchor | null {
  let page = endPage;
  let list = book.byPage.get(page) ?? [];
  if (list.length === 0) {
    issues.push(labelsForIssue('no_paragraph_on_page', 'issue', { page, role: 'end' }));
    const previous = walkPageWithParagraphs(book, page, -1);
    if (previous === null) {
      issues.push(labelsForIssue('unresolved_no_paragraph_before_end', 'issue', { page }));
      return null;
    }
    page = previous;
    list = book.byPage.get(page) ?? [];
  }

  let index: number;
  if (letter !== null) {
    index = letterIndex(letter);
    if (index >= list.length) {
      issues.push(
        labelsForIssue('end_letter_missing_clamped_page_last', 'issue', {
          page,
          letter,
          letters_on_page: list.map((_, i) => letterForIndex(i)).join(''),
          clamped_to_seq: list[list.length - 1].seq,
        }),
      );
      index = list.length - 1;
    }
  } else {
    index = list.length - 1;
  }
  const paragraph = list[index];
  if (!paragraph) return null;
  return { seq: paragraph.seq, page };
}

function resolveSpan(span: ParsedSopSpan, books: Map<string, SopBookLookup>): ResolvedSopSpan {
  const issues: SopIssue[] = [];
  const base = {
    book: span.book,
    rawSpan: span.raw,
    intro: span.intro,
  };
  const unresolved = (
    startPage: string | null = null,
    endPage: string | null = null,
  ): ResolvedSopSpan => ({
    ...base,
    resolved: false,
    startSeq: null,
    endSeq: null,
    startPage,
    endPage,
    issues,
  });

  if (span.error) {
    issues.push(
      labelsForIssue(span.error.kind, 'issue', {
        book: span.book || undefined,
        detail: span.error.detail,
      }),
    );
    return unresolved();
  }
  if (!span.start || !span.end) {
    issues.push(labelsForIssue('unparseable_range', 'issue', { detail: span.raw }));
    return unresolved();
  }

  // Normalization notes (never counted as issue days).
  if (span.flags.includes('intro')) {
    issues.push(labelsForIssue('intro_alias', 'note'));
  }
  if (span.flags.includes('letter_list')) {
    issues.push(labelsForIssue('letter_list', 'note'));
  }
  if (span.flags.includes('same_page_letter_range')) {
    issues.push(labelsForIssue('same_page_letter_range', 'note'));
  }
  if (span.flags.includes('page_list')) {
    issues.push(labelsForIssue('page_list', 'note'));
  }

  const book = books.get(span.book);
  if (!book) {
    issues.push(
      labelsForIssue('book_not_available', 'issue', {
        book: span.book,
        detail: 'No imported edition is available for this book',
      }),
    );
    return unresolved();
  }

  const startPage = resolvePageSpec(span.start, span.intro, book, 'start', issues);
  const endPage = resolvePageSpec(span.end, span.intro, book, 'end', issues);
  if (startPage === null || endPage === null) {
    return unresolved(startPage, endPage);
  }

  const startAnchor = resolveStartAnchor(book, startPage, span.start.letter, issues);
  const endAnchor = resolveEndAnchor(book, endPage, span.end.letter, issues);
  const effectiveStartPage = startAnchor ? startAnchor.page : startPage;
  const effectiveEndPage = endAnchor ? endAnchor.page : endPage;
  if (startAnchor === null || endAnchor === null) {
    return unresolved(effectiveStartPage, effectiveEndPage);
  }

  if (startAnchor.seq > endAnchor.seq) {
    issues.push(
      labelsForIssue('start_after_end', 'issue', {
        startSeq: startAnchor.seq,
        endSeq: endAnchor.seq,
      }),
    );
    return unresolved(effectiveStartPage, effectiveEndPage);
  }

  return {
    ...base,
    resolved: true,
    startSeq: startAnchor.seq,
    endSeq: endAnchor.seq,
    startPage: effectiveStartPage,
    endPage: effectiveEndPage,
    issues,
  };
}

/**
 * Resolves one day's SOP reference (possibly multi-span) against one book
 * lookup or a map of book lookups.
 */
export function resolveSopRef(
  raw: string,
  lookup: SopLookup | SopBookLookup,
): ResolvedSopRef {
  const books = toBooks(lookup);
  const parsed = parseSopRef(raw);
  if (parsed.spans.length === 0) {
    return {
      raw,
      resolved: false,
      spans: [
        {
          book: '',
          rawSpan: raw.trim(),
          intro: false,
          resolved: false,
          startSeq: null,
          endSeq: null,
          startPage: null,
          endPage: null,
          issues: [labelsForIssue('empty_reference', 'issue')],
        },
      ],
    };
  }
  const spans = parsed.spans.map((span) => resolveSpan(span, books));
  return {
    raw,
    resolved: spans.length > 0 && spans.every((span) => span.resolved),
    spans,
  };
}

/** Convenience for QA: true when a span has any severity-'issue' entry. */
export function spanHasIssue(span: { issues: SopIssue[] }): boolean {
  return span.issues.some((issue) => issue.severity === 'issue');
}

export function spanHasClamp(span: { issues: SopIssue[] }): boolean {
  return span.issues.some(
    (issue) =>
      issue.kind === 'end_letter_missing_clamped_page_last' ||
      issue.kind === 'start_letter_missing_clamped_next_page' ||
      issue.kind === 'no_paragraph_on_page',
  );
}

/** Parses a stored `issues_json` string defensively into SopIssue objects. */
export function parseSopIssuesJson(json: string | null | undefined): SopIssue[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => item !== null && typeof item === 'object')
      .map((item) => ({
        ...(item as Record<string, unknown>),
        kind: typeof item.kind === 'string' ? item.kind : 'unknown_issue',
        severity: item.severity === 'note' ? ('note' as const) : ('issue' as const),
      }));
  } catch {
    return [];
  }
}

export function formatSopIssue(issue: SopIssue): string {
  const parts: string[] = [issue.kind];
  if (issue.kind === 'end_letter_missing_clamped_page_last') {
    parts.push(
      `page ${issue.page ?? '?'} has ${issue.letters_on_page || '(no paragraphs)'}; asked for "${issue.letter ?? '?'}", clamped to last paragraph`,
    );
  } else if (issue.kind === 'start_letter_missing_clamped_next_page') {
    parts.push(
      `page ${issue.page ?? '?'} has ${issue.letters_on_page || '(no paragraphs)'}; asked for "${issue.letter ?? '?'}", clamped to ${
        issue.clamped_to_page ? `page ${issue.clamped_to_page} a` : 'last paragraph on page'
      }`,
    );
  } else if (issue.kind === 'no_paragraph_on_page') {
    parts.push(`page ${issue.page ?? '?'} has no paragraphs (${issue.role ?? '?'} anchor walked)`);
  } else if (issue.kind === 'start_after_end') {
    parts.push(`start seq ${issue.startSeq ?? '?'} is after end seq ${issue.endSeq ?? '?'}`);
  } else if (issue.kind === 'out_of_range_page') {
    parts.push(`page ${issue.page ?? '?'} is not in this edition (${issue.role ?? '?'})`);
  } else if (issue.kind === 'intro_page_out_of_range') {
    parts.push(`Introduction page "${issue.page ?? '?'}" is outside the alias table`);
  } else if (issue.kind === 'book_not_available') {
    parts.push(`no imported edition for ${issue.book ?? 'this book'}`);
  } else if (issue.detail) {
    parts.push(issue.detail);
  }
  return parts.join(' — ');
}
