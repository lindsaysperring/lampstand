// Bible module registry and module verse queries. Node-testable: no Expo imports.
import type { SqlDb } from '../db/sql';
import type { BibleRange } from '../parsers/bibleRefParser';
import { getMeta, setMeta } from './metaRepository';

export const ACTIVE_BIBLE_META_KEY = 'active_bible_id';

export interface ImportedBible {
  id: number;
  file_name: string;
  sha256: string;
  stored_path: string;
  translation: string | null;
  language: string | null;
  verse_count: number | null;
  book_count: number | null;
  versification: string | null;
  schema_info_json: string | null;
  imported_at: string;
}

export interface NewImportedBible {
  file_name: string;
  sha256: string;
  stored_path: string;
  translation: string | null;
  language: string | null;
  verse_count: number | null;
  book_count: number | null;
  versification: string | null;
  schema_info_json: string | null;
  imported_at: string;
}

export interface ModuleBookRow {
  book_number: number;
  short_name: string;
  long_name: string;
}

export interface VerseRow {
  book_number: number;
  chapter: number;
  verse: number;
  text: string;
}

export async function listImportedBibles(db: SqlDb): Promise<ImportedBible[]> {
  return db.getAllAsync<ImportedBible>(
    `SELECT id, file_name, sha256, stored_path, translation, language, verse_count,
            book_count, versification, schema_info_json, imported_at
     FROM imported_bible ORDER BY id`,
  );
}

export async function getImportedBible(db: SqlDb, id: number): Promise<ImportedBible | null> {
  return db.getFirstAsync<ImportedBible>(
    `SELECT id, file_name, sha256, stored_path, translation, language, verse_count,
            book_count, versification, schema_info_json, imported_at
     FROM imported_bible WHERE id = ?`,
    id,
  );
}

export async function getImportedBibleBySha(
  db: SqlDb,
  sha256: string,
): Promise<ImportedBible | null> {
  return db.getFirstAsync<ImportedBible>(
    `SELECT id, file_name, sha256, stored_path, translation, language, verse_count,
            book_count, versification, schema_info_json, imported_at
     FROM imported_bible WHERE sha256 = ?`,
    sha256,
  );
}

export async function registerImportedBible(
  db: SqlDb,
  input: NewImportedBible,
): Promise<ImportedBible> {
  const result = await db.runAsync(
    `INSERT INTO imported_bible
       (file_name, sha256, stored_path, translation, language, verse_count,
        book_count, versification, schema_info_json, imported_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.file_name,
    input.sha256,
    input.stored_path,
    input.translation,
    input.language,
    input.verse_count,
    input.book_count,
    input.versification,
    input.schema_info_json,
    input.imported_at,
  );
  const row = await getImportedBible(db, result.lastInsertRowId);
  if (!row) throw new Error('Imported Bible row was not found after insert.');
  return row;
}

export async function getActiveBibleId(db: SqlDb): Promise<number | null> {
  const value = await getMeta(db, ACTIVE_BIBLE_META_KEY);
  if (value === null || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function getActiveBible(db: SqlDb): Promise<ImportedBible | null> {
  const id = await getActiveBibleId(db);
  if (id === null) return null;
  return getImportedBible(db, id);
}

export async function setActiveBible(db: SqlDb, id: number): Promise<void> {
  const row = await db.getFirstAsync<{ one: number }>(
    'SELECT 1 AS one FROM imported_bible WHERE id = ?',
    id,
  );
  if (!row) throw new Error('Bible module ' + id + ' not found');
  await setMeta(db, ACTIVE_BIBLE_META_KEY, String(id));
}

export async function getModuleBooks(moduleDb: SqlDb): Promise<ModuleBookRow[]> {
  return moduleDb.getAllAsync<ModuleBookRow>(
    'SELECT book_number, short_name, long_name FROM books ORDER BY book_number',
  );
}

export async function getVersesForRange(moduleDb: SqlDb, range: BibleRange): Promise<VerseRow[]> {
  const effStartVerse = range.startVerse ?? 1;
  const effEndVerse = range.endVerse ?? 2147483647;
  return moduleDb.getAllAsync<VerseRow>(
    `SELECT book_number, chapter, verse, text FROM verses
     WHERE book_number = ?
       AND (chapter > ? OR (chapter = ? AND verse >= ?))
       AND (chapter < ? OR (chapter = ? AND verse <= ?))
     ORDER BY chapter, verse`,
    range.book_number,
    range.startChapter,
    range.startChapter,
    effStartVerse,
    range.endChapter,
    range.endChapter,
    effEndVerse,
  );
}

export async function countVersesForRange(moduleDb: SqlDb, range: BibleRange): Promise<number> {
  const effStartVerse = range.startVerse ?? 1;
  const effEndVerse = range.endVerse ?? 2147483647;
  const row = await moduleDb.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM verses
     WHERE book_number = ?
       AND (chapter > ? OR (chapter = ? AND verse >= ?))
       AND (chapter < ? OR (chapter = ? AND verse <= ?))`,
    range.book_number,
    range.startChapter,
    range.startChapter,
    effStartVerse,
    range.endChapter,
    range.endChapter,
    effEndVerse,
  );
  return Number(row?.n ?? 0);
}
