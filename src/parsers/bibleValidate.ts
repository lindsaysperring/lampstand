// Pure validation over SqlDb for MyBible SQLite modules + verse index/range
// QA helpers. No Expo/React Native imports.
import type { SqlDb } from '../db/sql';
import type { BibleRange } from './bibleRefParser';

export const BIBLE_MAX_BYTES = 200 * 1024 * 1024; // 200 MB
export const BIBLE_ALLOWED_TABLES = [
  'info',
  'books',
  'books_all',
  'verses',
  'stories',
  'introductions',
] as const;
export const BIBLE_REQUIRED_TABLES = ['info', 'books', 'verses'] as const;

export type BibleRejectReason =
  | 'bible_too_large'
  | 'bible_integrity_failed'
  | 'bible_trigger_present'
  | 'bible_view_present'
  | 'bible_unexpected_table'
  | 'bible_missing_table'
  | 'bible_bad_schema'
  | 'bible_empty'
  | 'bible_orphan_book'
  | 'bible_bad_verse_number'
  | 'bible_not_readonly'
  | 'bible_unsupported_file'
  | 'bible_file_unreadable'
  | 'bible_write_failed'
  | 'bible_import_failed';

export const BIBLE_REJECT_MESSAGES: Record<BibleRejectReason, string> = {
  bible_too_large: 'This Bible file is too large to import.',
  bible_integrity_failed: 'This Bible file is corrupted or incomplete.',
  bible_trigger_present: 'This Bible file contains triggers and cannot be imported.',
  bible_view_present: 'This Bible file contains views and cannot be imported.',
  bible_unexpected_table: 'This Bible file contains unexpected tables.',
  bible_missing_table: 'This Bible file is missing required tables.',
  bible_bad_schema: 'This Bible file has an incompatible schema.',
  bible_empty: 'This Bible file contains no verses.',
  bible_orphan_book: 'This Bible file has verses referring to missing books.',
  bible_bad_verse_number: 'This Bible file has invalid verse numbers.',
  bible_not_readonly: 'This Bible file could not be opened read-only.',
  bible_unsupported_file: 'This file type is not supported.',
  bible_file_unreadable: 'The Bible file could not be read.',
  bible_write_failed: 'The imported Bible file could not be saved.',
  bible_import_failed: 'The Bible import failed.',
};

export interface BibleModuleMeta {
  translation: string | null;
  description: string | null;
  language: string | null;
  versification: string | null;
  russianNumbering: string | null;
  verseCount: number;
  bookCount: number;
  tables: string[];
  columns: Record<string, string[]>;
  info: Record<string, string>;
}

export type BibleValidationResult =
  | { ok: true; meta: BibleModuleMeta }
  | { ok: false; reason: BibleRejectReason; message: string; detail?: string };

function fail(reason: BibleRejectReason, detail?: string): BibleValidationResult {
  const result: { ok: false; reason: BibleRejectReason; message: string; detail?: string } = {
    ok: false,
    reason,
    message: BIBLE_REJECT_MESSAGES[reason],
  };
  if (detail !== undefined) result.detail = detail;
  return result;
}

function errorDetail(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function firstValue(row: Record<string, unknown> | null): unknown {
  if (!row) return undefined;
  const keys = Object.keys(row);
  return keys.length ? row[keys[0]] : undefined;
}

function nonEmpty(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

const REQUIRED_COLUMNS: Record<(typeof BIBLE_REQUIRED_TABLES)[number], readonly string[]> = {
  info: ['name', 'value'],
  books: ['book_number', 'short_name', 'long_name'],
  verses: ['book_number', 'chapter', 'verse', 'text'],
};

interface SchemaRow {
  type: string;
  name: string;
  tbl_name: string;
}

interface CountRow {
  n: number;
}

export async function validateBibleModule(
  db: SqlDb,
  options: { byteSize: number; maxBytes?: number },
): Promise<BibleValidationResult> {
  const maxBytes = options.maxBytes ?? BIBLE_MAX_BYTES;
  if (options.byteSize > maxBytes) {
    return fail('bible_too_large', `${options.byteSize} bytes exceeds limit of ${maxBytes} bytes`);
  }

  // Read-only discipline: turn off schema trust and block writes; verify both.
  try {
    await db.execAsync('PRAGMA trusted_schema = OFF;');
    await db.execAsync('PRAGMA query_only = ON;');
    const trustedRow = await db.getFirstAsync<Record<string, unknown>>('PRAGMA trusted_schema');
    const queryOnlyRow = await db.getFirstAsync<Record<string, unknown>>('PRAGMA query_only');
    const trusted = Number(firstValue(trustedRow));
    const queryOnly = Number(firstValue(queryOnlyRow));
    if (trusted !== 0 || queryOnly !== 1) {
      return fail(
        'bible_not_readonly',
        `trusted_schema=${String(firstValue(trustedRow))}, query_only=${String(firstValue(queryOnlyRow))}`,
      );
    }
  } catch (err) {
    return fail('bible_not_readonly', errorDetail(err));
  }

  // Integrity check: exactly one row whose first value is 'ok'.
  let integrityRows: Record<string, unknown>[];
  try {
    integrityRows = await db.getAllAsync<Record<string, unknown>>('PRAGMA integrity_check');
  } catch (err) {
    return fail('bible_integrity_failed', errorDetail(err));
  }
  if (integrityRows.length !== 1) {
    return fail('bible_integrity_failed', `integrity_check returned ${integrityRows.length} rows`);
  }
  const integrityValue = firstValue(integrityRows[0]);
  if (typeof integrityValue !== 'string' || integrityValue.toLowerCase() !== 'ok') {
    return fail('bible_integrity_failed', String(integrityValue));
  }

  try {
    // Schema allowlist from sqlite_master (triggers/views checked first).
    const schemaRows = await db.getAllAsync<SchemaRow>(
      'SELECT type, name, tbl_name FROM sqlite_master ORDER BY type, name',
    );
    const trigger = schemaRows.find((r) => r.type === 'trigger');
    if (trigger) {
      return fail('bible_trigger_present', trigger.name);
    }
    const view = schemaRows.find((r) => r.type === 'view');
    if (view) {
      return fail('bible_view_present', view.name);
    }

    const allowed = new Set<string>(BIBLE_ALLOWED_TABLES);
    const presentTables: string[] = [];
    for (const row of schemaRows) {
      if (row.type === 'table') {
        if (row.name.startsWith('sqlite_')) continue;
        if (!allowed.has(row.name)) {
          return fail('bible_unexpected_table', row.name);
        }
        presentTables.push(row.name);
      }
    }
    for (const row of schemaRows) {
      if (row.type === 'index') {
        if (row.name.startsWith('sqlite_') || allowed.has(row.tbl_name)) continue;
        return fail('bible_bad_schema', `index ${row.name} on ${row.tbl_name}`);
      }
      if (row.type !== 'table' && row.type !== 'index') {
        return fail('bible_bad_schema', `${row.type} ${row.name}`);
      }
    }
    presentTables.sort();

    // Required tables.
    for (const required of BIBLE_REQUIRED_TABLES) {
      if (!presentTables.includes(required)) {
        return fail('bible_missing_table', `missing table: ${required}`);
      }
    }

    // Required columns for required tables; record columns for all present allowed tables.
    const columns: Record<string, string[]> = {};
    for (const table of presentTables) {
      const colRows = await db.getAllAsync<{ name: string }>(
        'SELECT name FROM pragma_table_info(?)',
        table,
      );
      columns[table] = colRows.map((r) => r.name);
    }
    for (const table of BIBLE_REQUIRED_TABLES) {
      for (const col of REQUIRED_COLUMNS[table]) {
        if (!columns[table]?.includes(col)) {
          return fail('bible_bad_schema', `missing column: ${table}.${col}`);
        }
      }
    }

    // Sanity queries (parameterless or bound only).
    const verseCountRow = await db.getFirstAsync<CountRow>('SELECT COUNT(*) AS n FROM verses');
    const verseCount = Number(verseCountRow?.n ?? 0);
    if (!(verseCount > 0)) {
      return fail('bible_empty', `verses count: ${verseCount}`);
    }

    const badNumberRow = await db.getFirstAsync<CountRow>(
      'SELECT COUNT(*) AS n FROM verses WHERE chapter IS NULL OR verse IS NULL OR chapter < 1 OR verse < 1',
    );
    const badNumberCount = Number(badNumberRow?.n ?? 0);
    if (badNumberCount > 0) {
      return fail('bible_bad_verse_number', `${badNumberCount} verse row(s) with invalid numbers`);
    }

    const orphanRow = await db.getFirstAsync<CountRow>(
      'SELECT COUNT(*) AS n FROM verses v WHERE NOT EXISTS (SELECT 1 FROM books b WHERE b.book_number = v.book_number)',
    );
    const orphanCount = Number(orphanRow?.n ?? 0);
    if (orphanCount > 0) {
      return fail('bible_orphan_book', `${orphanCount} verse row(s) reference missing books`);
    }

    const bookCountRow = await db.getFirstAsync<CountRow>('SELECT COUNT(*) AS n FROM books');
    const bookCount = Number(bookCountRow?.n ?? 0);

    const infoRows = await db.getAllAsync<{ name: string; value: string | null }>(
      'SELECT name, value FROM info',
    );
    const info: Record<string, string> = {};
    for (const row of infoRows) {
      info[String(row.name)] = row.value == null ? '' : String(row.value);
    }

    const description = nonEmpty(info.description);
    const translation = description ?? nonEmpty(info.translation);
    const language = nonEmpty(info.language);
    const versification = nonEmpty(info.versification) ?? nonEmpty(info.versification_scheme);
    const russianNumbering = nonEmpty(info.russian_numbering);

    const meta: BibleModuleMeta = {
      translation,
      description,
      language,
      versification,
      russianNumbering,
      verseCount,
      bookCount,
      tables: presentTables,
      columns,
      info,
    };
    return { ok: true, meta };
  } catch (err) {
    return fail('bible_bad_schema', errorDetail(err));
  }
}

export interface VerseIndexRow {
  book_number: number;
  chapter: number;
  verse: number;
}

export interface VerseIndex {
  books: Map<number, Map<number, { verses: Set<number>; min: number; max: number; count: number }>>;
  totalVerses: number;
}

export function buildVerseIndex(rows: VerseIndexRow[]): VerseIndex {
  const books = new Map<number, Map<number, { verses: Set<number>; min: number; max: number; count: number }>>();
  let totalVerses = 0;
  for (const row of rows) {
    const bookNumber = Number(row.book_number);
    const chapter = Number(row.chapter);
    const verse = Number(row.verse);
    let bookMap = books.get(bookNumber);
    if (!bookMap) {
      bookMap = new Map();
      books.set(bookNumber, bookMap);
    }
    let entry = bookMap.get(chapter);
    if (!entry) {
      entry = { verses: new Set<number>(), min: Infinity, max: -Infinity, count: 0 };
      bookMap.set(chapter, entry);
    }
    if (!entry.verses.has(verse)) {
      entry.verses.add(verse);
      entry.count = entry.verses.size;
      if (verse < entry.min) entry.min = verse;
      if (verse > entry.max) entry.max = verse;
      totalVerses += 1;
    }
  }
  return { books, totalVerses };
}

export async function loadVerseIndex(db: SqlDb): Promise<VerseIndex> {
  const rows = await db.getAllAsync<VerseIndexRow>(
    'SELECT book_number, chapter, verse FROM verses',
  );
  return buildVerseIndex(rows);
}

export interface RangeCheckIssue {
  kind: string;
  detail?: string;
}

export interface RangeValidationResult {
  ok: boolean;
  verseCount: number;
  issues: RangeCheckIssue[];
}

const MAX_MID_RANGE_ISSUES = 20;

export function validateRangeAgainstIndex(
  index: VerseIndex,
  range: BibleRange,
): RangeValidationResult {
  const issues: RangeCheckIssue[] = [];
  const shortDetail = `${range.startChapter}${range.startVerse != null ? `:${range.startVerse}` : ''}-${range.endChapter}${range.endVerse != null ? `:${range.endVerse}` : ''}`;

  let startAfterEnd = false;
  if (range.startChapter > range.endChapter) startAfterEnd = true;
  else if (
    range.startChapter === range.endChapter &&
    range.startVerse != null &&
    range.endVerse != null &&
    range.startVerse > range.endVerse
  ) {
    startAfterEnd = true;
  }
  if (startAfterEnd) {
    issues.push({ kind: 'start_after_end', detail: shortDetail });
    return { ok: false, verseCount: 0, issues };
  }

  const bookMap = index.books.get(range.book_number);
  if (!bookMap) {
    issues.push({ kind: 'book_missing', detail: String(range.book_number) });
    return { ok: false, verseCount: 0, issues };
  }

  let verseCount = 0;
  let midRangeIssueCount = 0;

  for (let ch = range.startChapter; ch <= range.endChapter; ch++) {
    const entry = bookMap.get(ch);
    if (!entry || entry.verses.size === 0 || entry.count === 0) {
      issues.push({ kind: 'chapter_missing', detail: String(ch) });
      continue;
    }

    const st = range.startChapter === ch ? range.startVerse : null;
    const en = range.endChapter === ch ? range.endVerse : null;
    const lower = st != null ? st : entry.min;
    const upper = en != null ? en : entry.max;

    if (st != null && !entry.verses.has(st)) {
      issues.push({ kind: 'start_endpoint_missing', detail: `${ch}:${st}` });
    }
    if (en != null && !entry.verses.has(en)) {
      issues.push({ kind: 'end_endpoint_missing', detail: `${ch}:${en}` });
    }

    const loopStart = Math.max(lower, entry.min);
    const loopEnd = Math.min(upper, entry.max);
    for (let v = loopStart; v <= loopEnd; v++) {
      if (entry.verses.has(v)) {
        verseCount += 1;
      } else if (midRangeIssueCount < MAX_MID_RANGE_ISSUES) {
        issues.push({ kind: 'missing_verse_mid_range', detail: `${ch}:${v}` });
        midRangeIssueCount += 1;
      }
    }
  }

  if (verseCount === 0 && issues.length === 0) {
    issues.push({ kind: 'empty_range' });
  }

  return {
    ok: issues.length === 0 && verseCount > 0,
    verseCount,
    issues,
  };
}
