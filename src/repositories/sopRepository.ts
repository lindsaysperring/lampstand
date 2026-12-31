// SOP book registry, paragraph storage, page-present lookup metadata and
// resolved range rows. Node-testable: no Expo imports. Every query uses bound
// parameters.
import type { SqlDb, SqlParam } from '../db/sql';
import type { EpubParagraph } from '../parsers/epubParser';
import type { SopBookIndex, SopBookLookup, SopLookup } from '../parsers/sopResolver';
import { buildSopBookLookup } from '../parsers/sopResolver';
import { getMeta, setMeta } from './metaRepository';

export interface SopBookRow {
  id: number;
  code: string;
  title: string;
  file_name: string;
  sha256: string;
  epub_title: string | null;
  imported_at: string;
  paragraph_count: number;
  page_min: number | null;
  page_max: number | null;
  intro_pages_json: string | null;
  is_active: number;
}

export type NewSopBook = Omit<SopBookRow, 'id'>;

export interface SopParagraphRow {
  book_id: number;
  seq: number;
  page_label: string | null;
  para_index_on_page: number | null;
  letter: string | null;
  chapter: string | null;
  text: string;
}

export interface NewSopParagraph {
  seq: number;
  page_label: string | null;
  para_index_on_page: number | null;
  letter: string | null;
  chapter: string | null;
  text: string;
}

export interface SopRangeRow {
  id: number;
  section: number;
  day: number;
  ord: number;
  book_code: string;
  raw_span: string;
  start_seq: number | null;
  end_seq: number | null;
  start_page: string | null;
  end_page: string | null;
  issues_json: string;
}

export type NewSopRange = Omit<SopRangeRow, 'id'>;

const BOOK_COLUMNS =
  'id, code, title, file_name, sha256, epub_title, imported_at, paragraph_count, page_min, page_max, intro_pages_json, is_active';

export async function listSopBooks(db: SqlDb): Promise<SopBookRow[]> {
  return db.getAllAsync<SopBookRow>(
    `SELECT ${BOOK_COLUMNS} FROM sop_book ORDER BY code, is_active DESC, id`,
  );
}

export async function getSopBook(db: SqlDb, id: number): Promise<SopBookRow | null> {
  return db.getFirstAsync<SopBookRow>(
    `SELECT ${BOOK_COLUMNS} FROM sop_book WHERE id = ?`,
    id,
  );
}

export async function getSopBookByCodeAndSha(
  db: SqlDb,
  code: string,
  sha256: string,
): Promise<SopBookRow | null> {
  return db.getFirstAsync<SopBookRow>(
    `SELECT ${BOOK_COLUMNS} FROM sop_book WHERE code = ? AND sha256 = ?`,
    code.toUpperCase(),
    sha256.toLowerCase(),
  );
}

export async function getActiveSopBook(db: SqlDb, code: string): Promise<SopBookRow | null> {
  return db.getFirstAsync<SopBookRow>(
    `SELECT ${BOOK_COLUMNS} FROM sop_book
     WHERE code = ? AND is_active = 1
     ORDER BY id DESC LIMIT 1`,
    code.toUpperCase(),
  );
}

export async function listActiveSopBooks(db: SqlDb): Promise<SopBookRow[]> {
  return db.getAllAsync<SopBookRow>(
    `SELECT ${BOOK_COLUMNS} FROM sop_book WHERE is_active = 1 ORDER BY code`,
  );
}

export async function insertSopBook(db: SqlDb, input: NewSopBook): Promise<SopBookRow> {
  const result = await db.runAsync(
    `INSERT INTO sop_book
       (code, title, file_name, sha256, epub_title, imported_at, paragraph_count,
        page_min, page_max, intro_pages_json, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.code,
    input.title,
    input.file_name,
    input.sha256,
    input.epub_title,
    input.imported_at,
    input.paragraph_count,
    input.page_min,
    input.page_max,
    input.intro_pages_json,
    input.is_active,
  );
  const row = await getSopBook(db, result.lastInsertRowId);
  if (!row) throw new Error('SOP book row was not found after insert.');
  return row;
}

/** Clears the active flag for every edition of a book code. */
export async function deactivateSopCode(db: SqlDb, code: string): Promise<void> {
  await db.runAsync('UPDATE sop_book SET is_active = 0 WHERE code = ?', code.toUpperCase());
}

/**
 * Makes one edition the active edition for its code (exactly one active row
 * per code). Callers that need atomicity wrap this in a transaction; this
 * function runs two plain statements so it is safe inside withTransactionAsync.
 */
export async function setActiveSopBook(db: SqlDb, code: string, bookId: number): Promise<void> {
  const normalized = code.toUpperCase();
  const row = await db.getFirstAsync<{ code: string }>(
    'SELECT code FROM sop_book WHERE id = ?',
    bookId,
  );
  if (!row) throw new Error(`SOP book ${bookId} not found`);
  if (row.code.toUpperCase() !== normalized) {
    throw new Error(`SOP book ${bookId} is ${row.code}, not ${normalized}`);
  }
  await db.runAsync('UPDATE sop_book SET is_active = 0 WHERE code = ?', normalized);
  await db.runAsync('UPDATE sop_book SET is_active = 1 WHERE id = ?', bookId);
}

export async function insertSopParagraphs(
  db: SqlDb,
  bookId: number,
  paragraphs: NewSopParagraph[],
): Promise<void> {
  const CHUNK = 50;
  for (let start = 0; start < paragraphs.length; start += CHUNK) {
    const chunk = paragraphs.slice(start, start + CHUNK);
    const tuples: string[] = [];
    const params: SqlParam[] = [];
    for (const paragraph of chunk) {
      tuples.push('(?, ?, ?, ?, ?, ?, ?)');
      params.push(
        bookId,
        paragraph.seq,
        paragraph.page_label,
        paragraph.para_index_on_page,
        paragraph.letter,
        paragraph.chapter,
        paragraph.text,
      );
    }
    await db.runAsync(
      `INSERT INTO sop_paragraph
         (book_id, seq, page_label, para_index_on_page, letter, chapter, text)
       VALUES ${tuples.join(', ')}`,
      ...params,
    );
  }
}

export async function getSopParagraphs(db: SqlDb, bookId: number): Promise<SopParagraphRow[]> {
  return db.getAllAsync<SopParagraphRow>(
    `SELECT book_id, seq, page_label, para_index_on_page, letter, chapter, text
     FROM sop_paragraph WHERE book_id = ? ORDER BY seq`,
    bookId,
  );
}

export async function getSopParagraphRange(
  db: SqlDb,
  bookId: number,
  startSeq: number,
  endSeq: number,
): Promise<SopParagraphRow[]> {
  return db.getAllAsync<SopParagraphRow>(
    `SELECT book_id, seq, page_label, para_index_on_page, letter, chapter, text
     FROM sop_paragraph WHERE book_id = ? AND seq BETWEEN ? AND ? ORDER BY seq`,
    bookId,
    startSeq,
    endSeq,
  );
}

export async function countSopParagraphs(db: SqlDb, bookId: number): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM sop_paragraph WHERE book_id = ?',
    bookId,
  );
  return Number(row?.n ?? 0);
}

// ---------------------------------------------------------------------------
// Lookup metadata (page-map order + per-paragraph end pages)
//
// The v1 schema stores only the start page on sop_paragraph. The page-present
// lookup needs the page-map label order (including empty pages) and each
// paragraph's end page to rebuild ranges from the DB (active-edition switch,
// mixed-book days). That derived data is kept in `meta` per book id in the
// same transaction as the paragraphs; it is rebuilt from the EPUB on import.
// ---------------------------------------------------------------------------

export const SOP_LOOKUP_META_VERSION = 1;

export interface SopLookupMeta {
  version: number;
  pageLabels: string[];
  endPages: Array<string | null>;
}

export function sopLookupMetaKey(bookId: number): string {
  return `sop_lookup_v${SOP_LOOKUP_META_VERSION}:${bookId}`;
}

export async function setSopLookupMeta(
  db: SqlDb,
  bookId: number,
  meta: Omit<SopLookupMeta, 'version'>,
): Promise<void> {
  const value: SopLookupMeta = {
    version: SOP_LOOKUP_META_VERSION,
    pageLabels: meta.pageLabels,
    endPages: meta.endPages,
  };
  await setMeta(db, sopLookupMetaKey(bookId), JSON.stringify(value));
}

export async function getSopLookupMeta(db: SqlDb, bookId: number): Promise<SopLookupMeta | null> {
  const raw = await getMeta(db, sopLookupMetaKey(bookId));
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') return null;
    const record = parsed as Record<string, unknown>;
    if (!Array.isArray(record.pageLabels) || !Array.isArray(record.endPages)) return null;
    const pageLabels = record.pageLabels.filter((v): v is string => typeof v === 'string');
    const endPages = record.endPages.map((v) => (typeof v === 'string' ? v : null));
    return {
      version: typeof record.version === 'number' ? record.version : SOP_LOOKUP_META_VERSION,
      pageLabels,
      endPages,
    };
  } catch {
    return null;
  }
}

export function parseIntroPages(json: string | null): number[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value))
      .sort((a, b) => a - b);
  } catch {
    return [];
  }
}

function reconstructPageLabels(paragraphs: EpubParagraph[]): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const paragraph of paragraphs) {
    for (const label of [paragraph.page_label, paragraph.end_page_label]) {
      if (label !== null && !seen.has(label)) {
        seen.add(label);
        labels.push(label);
      }
    }
  }
  return labels;
}

/** Rebuilds the resolver's per-book index from the stored paragraph rows. */
export async function loadSopBookIndex(db: SqlDb, book: SopBookRow): Promise<SopBookIndex> {
  const rows = await getSopParagraphs(db, book.id);
  const meta = await getSopLookupMeta(db, book.id);
  const paragraphs: EpubParagraph[] = rows.map((row) => ({
    seq: row.seq,
    page_label: row.page_label,
    end_page_label: meta?.endPages[row.seq] ?? row.page_label,
    para_index_on_page: row.para_index_on_page,
    letter: row.letter,
    chapter: row.chapter,
    chapter_raw: row.chapter,
    doc: '',
    text: row.text,
  }));
  const metaLabels = meta?.pageLabels ?? [];
  const pageLabels = metaLabels.length > 0 ? metaLabels : reconstructPageLabels(paragraphs);
  return {
    code: book.code.toUpperCase(),
    paragraphs,
    pageLabels,
    introPages: parseIntroPages(book.intro_pages_json),
  };
}

/** Builds the combined lookup for every active SOP edition from the DB. */
export async function loadActiveSopLookup(db: SqlDb): Promise<SopLookup> {
  const activeRows = await listActiveSopBooks(db);
  const books = new Map<string, SopBookLookup>();
  for (const row of activeRows) {
    const index = await loadSopBookIndex(db, row);
    books.set(index.code.toUpperCase(), buildSopBookLookup(index));
  }
  return { books };
}

export async function getSopRangesForDay(
  db: SqlDb,
  section: number,
  day: number,
): Promise<SopRangeRow[]> {
  return db.getAllAsync<SopRangeRow>(
    `SELECT id, section, day, ord, book_code, raw_span, start_seq, end_seq,
            start_page, end_page, issues_json
     FROM sop_range WHERE section = ? AND day = ? ORDER BY ord, id`,
    section,
    day,
  );
}

export async function listSopRanges(db: SqlDb): Promise<SopRangeRow[]> {
  return db.getAllAsync<SopRangeRow>(
    `SELECT id, section, day, ord, book_code, raw_span, start_seq, end_seq,
            start_page, end_page, issues_json
     FROM sop_range ORDER BY section, day, ord, id`,
  );
}

export async function deleteSopRangesForDay(db: SqlDb, section: number, day: number): Promise<void> {
  await db.runAsync('DELETE FROM sop_range WHERE section = ? AND day = ?', section, day);
}

export async function insertSopRange(db: SqlDb, input: NewSopRange): Promise<void> {
  await db.runAsync(
    `INSERT INTO sop_range
       (section, day, ord, book_code, raw_span, start_seq, end_seq, start_page, end_page, issues_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.section,
    input.day,
    input.ord,
    input.book_code,
    input.raw_span,
    input.start_seq,
    input.end_seq,
    input.start_page,
    input.end_page,
    input.issues_json,
  );
}
