// Pure parser for Spirit of Prophecy page+letter references.
//
// Grammar (validated against the bundled plan):
//   span  := BOOK ["Introduction"] range-expr
//   ref   := span (";" span)*
//   range-expr forms:
//     33-39a            page 33 (first paragraph) -> page 39 letter a
//     39b-43            page 39 letter b -> page 43 (last paragraph)
//     347b              single paragraph: page 347 letter b
//     660a, b           letter list: page 660 a -> page 660 b
//     713b, c           letter list: page 713 b -> page 713 c
//     xiii-xvii,b       end letter after the range: page xiii -> page xvii b
//     xvii, c-xxii      start letter after the start page: page xvii c -> page xxii
//     313c-e            same-page letter range: page 313 c -> page 313 e
//     vii, viii, 1-5    page list: start page vii -> end page 5
// Intro roman tokens (xiii-xxii) are aliases for the EPUB Introduction pages and
// are flagged `intro`; literal roman page labels (MB vi-ix) stay literal.
import { romanToInt } from './xmlText';

export const SOP_BOOK_CODES = ['PP', 'PK', 'SC', 'DA', 'MB', 'COL'] as const;
export type SopBookCode = (typeof SOP_BOOK_CODES)[number];
const KNOWN_CODES: ReadonlySet<string> = new Set(SOP_BOOK_CODES);

export type SopPageKind = 'numeric' | 'roman';

export interface SopPageSpec {
  /** Page token: digits for numeric pages, lowercase roman for roman pages. */
  page: string;
  kind: SopPageKind;
  /** Optional lowercase letter a-z. */
  letter: string | null;
}

export type SopSpanFlag =
  | 'letter_list'
  | 'same_page_letter_range'
  | 'page_list'
  | 'intro';

export type SopRefParseErrorKind =
  | 'missing_book'
  | 'unknown_book'
  | 'unparseable_range';

export interface SopRefParseError {
  kind: SopRefParseErrorKind;
  detail?: string;
}

export interface ParsedSopSpan {
  raw: string;
  /** Uppercase book code token ('' when missing). */
  book: string;
  intro: boolean;
  start: SopPageSpec | null;
  end: SopPageSpec | null;
  flags: SopSpanFlag[];
  letterList: boolean;
  error: SopRefParseError | null;
}

export interface ParsedSopRef {
  raw: string;
  spans: ParsedSopSpan[];
  issues: SopRefParseError[];
}

interface ParsedPageToken {
  page: string;
  kind: SopPageKind;
}

interface ParsedItem {
  start: SopPageSpec;
  end: SopPageSpec | null;
  kind: 'single' | 'range';
}

type RangeResult =
  | {
      ok: true;
      start: SopPageSpec;
      end: SopPageSpec;
      flags: SopSpanFlag[];
      letterList: boolean;
      samePageLetterRange: boolean;
    }
  | { ok: false; detail: string };

function skipWhitespace(text: string, pos: number): number {
  let i = pos;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  return i;
}

function readPageToken(
  text: string,
  pos: number,
): { token: ParsedPageToken; nextPos: number } | null {
  const i = skipWhitespace(text, pos);
  const rest = text.slice(i);
  const numeric = /^\d+/.exec(rest);
  if (numeric) {
    return { token: { page: numeric[0], kind: 'numeric' }, nextPos: i + numeric[0].length };
  }
  const roman = /^[ivxlcdm]+/i.exec(rest);
  if (roman) {
    return { token: { page: roman[0].toLowerCase(), kind: 'roman' }, nextPos: i + roman[0].length };
  }
  return null;
}

/** Reads a letter immediately after the current position (no whitespace skip). */
function readAdjacentLetter(text: string, pos: number): { letter: string | null; nextPos: number } {
  const match = /^([a-z])(?![A-Za-z0-9])/i.exec(text.slice(pos));
  if (!match) return { letter: null, nextPos: pos };
  return { letter: match[1].toLowerCase(), nextPos: pos + 1 };
}

/** Peeks a standalone single letter after whitespace (e.g. `660a, b`). */
function peekSingleLetter(text: string, pos: number): string | null {
  const i = skipWhitespace(text, pos);
  const match = /^([a-z])(?![A-Za-z0-9])/i.exec(text.slice(i));
  return match ? match[1].toLowerCase() : null;
}

function parseRangeExpression(expr: string): RangeResult {
  let pos = 0;
  let letterList = false;
  let samePageLetterRange = false;

  const parseHyphenEnd = (
    startPage: ParsedPageToken,
    startLetter: string | null,
  ): SopPageSpec | null => {
    // Caller guarantees text[pos] === '-'.
    pos += 1;
    pos = skipWhitespace(expr, pos);
    const singleLetter = peekSingleLetter(expr, pos);
    if (singleLetter !== null && startLetter !== null) {
      // Same-page letter range: `313c-e`.
      pos += 1;
      samePageLetterRange = true;
      return { page: startPage.page, kind: startPage.kind, letter: singleLetter };
    }
    const endToken = readPageToken(expr, pos);
    if (!endToken) return null;
    pos = endToken.nextPos;
    const endLetter = readAdjacentLetter(expr, pos);
    pos = endLetter.nextPos;
    return { page: endToken.token.page, kind: endToken.token.kind, letter: endLetter.letter };
  };

  const parsePageItem = (): ParsedItem | null => {
    pos = skipWhitespace(expr, pos);
    const token = readPageToken(expr, pos);
    if (!token) return null;
    pos = token.nextPos;
    const letter = readAdjacentLetter(expr, pos);
    pos = letter.nextPos;
    pos = skipWhitespace(expr, pos);
    if (expr[pos] === '-') {
      const end = parseHyphenEnd(token.token, letter.letter);
      if (!end) return null;
      return {
        start: { page: token.token.page, kind: token.token.kind, letter: letter.letter },
        end,
        kind: 'range',
      };
    }
    return {
      start: { page: token.token.page, kind: token.token.kind, letter: letter.letter },
      end: null,
      kind: 'single',
    };
  };

  const firstItem = parsePageItem();
  if (!firstItem) return { ok: false, detail: 'expected a page number' };
  const items: ParsedItem[] = [firstItem];

  // Continue reading comma-separated continuations: letter lists or page lists.
  for (;;) {
    pos = skipWhitespace(expr, pos);
    if (pos >= expr.length) break;
    if (expr[pos] !== ',') {
      return { ok: false, detail: `unexpected "${expr.slice(pos)}"` };
    }
    pos += 1;
    pos = skipWhitespace(expr, pos);
    const last = items[items.length - 1];
    const singleLetter = peekSingleLetter(expr, pos);
    if (singleLetter !== null) {
      pos += 1;
      pos = skipWhitespace(expr, pos);
      if (expr[pos] === '-') {
        pos += 1;
        pos = skipWhitespace(expr, pos);
        const endToken = readPageToken(expr, pos);
        if (!endToken) return { ok: false, detail: 'expected an end page after "-"' };
        pos = endToken.nextPos;
        const endLetter = readAdjacentLetter(expr, pos);
        pos = endLetter.nextPos;
        if (last.kind === 'single' && last.start.letter === null) {
          // `xvii, c-xxii`: the letter belongs to the start page.
          last.start.letter = singleLetter;
          last.end = {
            page: endToken.token.page,
            kind: endToken.token.kind,
            letter: endLetter.letter,
          };
          last.kind = 'range';
        } else if (last.kind === 'single') {
          last.start.letter = singleLetter;
          last.end = {
            page: endToken.token.page,
            kind: endToken.token.kind,
            letter: endLetter.letter,
          };
          last.kind = 'range';
          letterList = true;
        } else {
          // e.g. `33-39a, b-c` is not a form used by the plan.
          return { ok: false, detail: 'letter range after an existing range is not supported' };
        }
      } else if (last.kind === 'range') {
        if (!last.end) return { ok: false, detail: 'internal range state error' };
        // `xiii-xvii,b`: the letter is the end letter of the range.
        last.end.letter = singleLetter;
      } else if (last.start.letter === null) {
        // `xvii, c`: single page with a letter.
        last.start.letter = singleLetter;
        last.end = {
          page: last.start.page,
          kind: last.start.kind,
          letter: singleLetter,
        };
        last.kind = 'range';
      } else {
        // `660a, b`: letter list on the same page.
        last.end = {
          page: last.start.page,
          kind: last.start.kind,
          letter: singleLetter,
        };
        last.kind = 'range';
        letterList = true;
      }
      continue;
    }

    const nextItem = parsePageItem();
    if (!nextItem) return { ok: false, detail: 'expected a page after ","' };
    items.push(nextItem);
  }

  const first = items[0];
  const last = items[items.length - 1];
  const endSpec = last.end ?? {
    page: last.start.page,
    kind: last.start.kind,
    letter: last.start.letter,
  };
  const flags: SopSpanFlag[] = [];
  if (items.length > 1) flags.push('page_list');
  if (letterList) flags.push('letter_list');
  if (samePageLetterRange) flags.push('same_page_letter_range');
  return {
    ok: true,
    start: first.start,
    end: endSpec,
    flags,
    letterList,
    samePageLetterRange,
  };
}

export function parseSopRefSpan(rawSpan: string): ParsedSopSpan {
  const raw = rawSpan.trim();
  const empty: ParsedSopSpan = {
    raw,
    book: '',
    intro: false,
    start: null,
    end: null,
    flags: [],
    letterList: false,
    error: null,
  };
  if (raw === '') {
    return { ...empty, error: { kind: 'missing_book', detail: 'empty reference' } };
  }

  const bookMatch = /^([A-Za-z]+)(?:\s+([\s\S]*))?$/.exec(raw);
  if (!bookMatch) {
    return { ...empty, error: { kind: 'missing_book', detail: raw } };
  }
  const book = bookMatch[1].toUpperCase();
  if (!KNOWN_CODES.has(book)) {
    return { ...empty, book, error: { kind: 'unknown_book', detail: book } };
  }
  let rest = (bookMatch[2] ?? '').trim();
  if (rest === '') {
    return { ...empty, book, error: { kind: 'unparseable_range', detail: raw } };
  }

  let intro = false;
  const introMatch = /^Introduction(?:\s+|$)/i.exec(rest);
  if (introMatch) {
    intro = true;
    rest = rest.slice(introMatch[0].length).trim();
  }
  if (rest === '') {
    return { ...empty, book, intro, error: { kind: 'unparseable_range', detail: raw } };
  }

  const parsed = parseRangeExpression(rest);
  if (!parsed.ok) {
    return {
      ...empty,
      book,
      intro,
      flags: intro ? ['intro'] : [],
      error: { kind: 'unparseable_range', detail: parsed.detail },
    };
  }
  if (parsed.start.kind === 'roman' && romanToInt(parsed.start.page) === null) {
    return {
      ...empty,
      book,
      intro,
      flags: intro ? ['intro'] : [],
      error: { kind: 'unparseable_range', detail: `bad roman page: ${parsed.start.page}` },
    };
  }

  const flags: SopSpanFlag[] = intro ? ['intro', ...parsed.flags] : [...parsed.flags];
  return {
    raw,
    book,
    intro,
    start: parsed.start,
    end: parsed.end,
    flags,
    letterList: parsed.letterList,
    error: null,
  };
}

export function parseSopRef(raw: string): ParsedSopRef {
  const trimmed = raw.trim();
  const parts = trimmed
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (parts.length === 0) {
    return {
      raw,
      spans: [],
      issues: [{ kind: 'missing_book', detail: 'empty reference' }],
    };
  }
  const spans = parts.map(parseSopRefSpan);
  const issues = spans
    .map((span) => span.error)
    .filter((error): error is SopRefParseError => error !== null);
  return { raw, spans, issues };
}

/** Formats a page spec for user-visible notes (e.g. `463c`). */
export function formatPageSpec(spec: SopPageSpec | null): string {
  if (!spec) return '';
  return spec.page + (spec.letter ?? '');
}
