import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeSqlDb } from './helpers/nodeDb';
import {
  createBibleFixture,
  createTruncatedBibleFixture,
} from './helpers/bibleFixture';
import type { BibleFixtureOptions } from './helpers/bibleFixture';
import {
  BIBLE_MAX_BYTES,
  BIBLE_REJECT_MESSAGES,
  buildVerseIndex,
  loadVerseIndex,
  validateBibleModule,
  validateRangeAgainstIndex,
} from '../src/parsers/bibleValidate';
import type { BibleRejectReason } from '../src/parsers/bibleValidate';
import { parseBibleRef } from '../src/parsers/bibleRefParser';
import type { BibleRange } from '../src/parsers/bibleRefParser';

let tempDir: string;
const openDbs: NodeSqlDb[] = [];

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'lampstand-'));
});

afterEach(() => {
  for (const db of openDbs.splice(0)) {
    try {
      db.close();
    } catch {
      // already closed
    }
  }
  rmSync(tempDir, { recursive: true, force: true });
});

let fixtureCounter = 0;

function fixturePath(name?: string): string {
  fixtureCounter += 1;
  return join(tempDir, `${name ?? `fixture-${fixtureCounter}`}.sqlite`);
}

function makeFixture(overrides: Partial<BibleFixtureOptions> = {}): string {
  const path = fixturePath();
  createBibleFixture({ path, ...overrides });
  return path;
}

function openDb(path: string): NodeSqlDb {
  const db = new NodeSqlDb(path);
  openDbs.push(db);
  return db;
}

function openFixture(overrides: Partial<BibleFixtureOptions> = {}): NodeSqlDb {
  return openDb(makeFixture(overrides));
}

function firstValue(row: Record<string, unknown> | null): unknown {
  if (!row) return undefined;
  const keys = Object.keys(row);
  return keys.length ? row[keys[0]] : undefined;
}

describe('validateBibleModule: valid modules', () => {
  it('accepts a valid six-table fixture and reports metadata', async () => {
    const db = openFixture({ versification: 'eng', russianNumbering: 'synodal' });
    const result = await validateBibleModule(db, { byteSize: 4096 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.meta.translation).toBe('Test Version');
    expect(result.meta.description).toBe('Test Version');
    expect(result.meta.language).toBe('en');
    expect(result.meta.versification).toBe('eng');
    expect(result.meta.russianNumbering).toBe('synodal');
    expect(result.meta.verseCount).toBe(10);
    expect(result.meta.bookCount).toBe(4);
    expect(result.meta.tables).toEqual([
      'books',
      'books_all',
      'info',
      'introductions',
      'stories',
      'verses',
    ]);
    expect(result.meta.columns.info).toEqual(['name', 'value']);
    expect(result.meta.columns.books).toEqual([
      'book_number',
      'short_name',
      'long_name',
      'book_color',
      'sorting_order',
    ]);
    expect(result.meta.columns.verses).toEqual(['book_number', 'chapter', 'verse', 'text']);
    expect(result.meta.columns.books_all).toBeTruthy();
    expect(result.meta.columns.stories).toBeTruthy();
    expect(result.meta.columns.introductions).toBeTruthy();
    expect(result.meta.info).toMatchObject({
      description: 'Test Version',
      language: 'en',
      versification: 'eng',
      russian_numbering: 'synodal',
    });
  });

  it('treats metadata fields as null when not supplied', async () => {
    const db = openFixture();
    const result = await validateBibleModule(db, { byteSize: 4096 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.meta.versification).toBeNull();
    expect(result.meta.russianNumbering).toBeNull();
    expect(result.meta.translation).toBe('Test Version');
  });

  it('accepts a module without optional tables', async () => {
    const db = openFixture({ optionalTables: false });
    const result = await validateBibleModule(db, { byteSize: 4096 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.meta.tables).toEqual(['books', 'info', 'verses']);
    expect(result.meta.verseCount).toBe(10);
  });

  it('sets query_only=ON and trusted_schema=OFF on the connection', async () => {
    const db = openFixture();
    const result = await validateBibleModule(db, { byteSize: 4096 });
    expect(result.ok).toBe(true);
    const queryOnlyRow = await db.getFirstAsync<Record<string, unknown>>('PRAGMA query_only');
    const trustedRow = await db.getFirstAsync<Record<string, unknown>>('PRAGMA trusted_schema');
    expect(Number(firstValue(queryOnlyRow))).toBe(1);
    expect(Number(firstValue(trustedRow))).toBe(0);
  });
});

describe('validateBibleModule: rejection reasons', () => {
  it('rejects triggers with bible_trigger_present', async () => {
    const db = openFixture({ trigger: true });
    const result = await validateBibleModule(db, { byteSize: 4096 });
    expect(result).toMatchObject({
      ok: false,
      reason: 'bible_trigger_present',
      detail: 'fixture_trigger',
    });
  });

  it('rejects views with bible_view_present', async () => {
    const db = openFixture({ view: true });
    const result = await validateBibleModule(db, { byteSize: 4096 });
    expect(result).toMatchObject({
      ok: false,
      reason: 'bible_view_present',
      detail: 'fixture_view',
    });
  });

  it('rejects unexpected tables with bible_unexpected_table', async () => {
    const db = openFixture({ extraTable: true });
    const result = await validateBibleModule(db, { byteSize: 4096 });
    expect(result).toMatchObject({
      ok: false,
      reason: 'bible_unexpected_table',
      detail: 'extra_table',
    });
  });

  it('rejects missing required tables with bible_missing_table', async () => {
    const dbVerses = openFixture({ missingTable: 'verses' });
    const resVerses = await validateBibleModule(dbVerses, { byteSize: 4096 });
    expect(resVerses).toMatchObject({ ok: false, reason: 'bible_missing_table' });
    if (!resVerses.ok) expect(resVerses.detail).toContain('verses');

    const dbBooks = openFixture({ missingTable: 'books' });
    const resBooks = await validateBibleModule(dbBooks, { byteSize: 4096 });
    expect(resBooks).toMatchObject({ ok: false, reason: 'bible_missing_table' });
    if (!resBooks.ok) expect(resBooks.detail).toContain('books');

    const dbInfo = openFixture({ missingTable: 'info' });
    const resInfo = await validateBibleModule(dbInfo, { byteSize: 4096 });
    expect(resInfo).toMatchObject({ ok: false, reason: 'bible_missing_table' });
    if (!resInfo.ok) expect(resInfo.detail).toContain('info');
  });

  it('rejects wrong columns with bible_bad_schema', async () => {
    const dbBooks = openFixture({ wrongColumns: 'books' });
    const resBooks = await validateBibleModule(dbBooks, { byteSize: 4096 });
    expect(resBooks).toMatchObject({ ok: false, reason: 'bible_bad_schema' });
    if (!resBooks.ok) expect(resBooks.detail).toContain('long_name');

    const dbVerses = openFixture({ wrongColumns: 'verses' });
    const resVerses = await validateBibleModule(dbVerses, { byteSize: 4096 });
    expect(resVerses).toMatchObject({ ok: false, reason: 'bible_bad_schema' });
    if (!resVerses.ok) expect(resVerses.detail).toContain('text');
  });

  it('rejects corrupt/truncated fixtures with bible_integrity_failed', async () => {
    const validPath = makeFixture();
    const truncatedPath = fixturePath('truncated');
    createTruncatedBibleFixture(truncatedPath, validPath);

    let db: NodeSqlDb;
    try {
      db = openDb(truncatedPath);
    } catch (err) {
      // Some SQLite builds reject truncated files at open time.
      expect(err).toBeTruthy();
      return;
    }
    const result = await validateBibleModule(db, { byteSize: 1000 });
    expect(result).toMatchObject({ ok: false, reason: 'bible_integrity_failed' });
    if (!result.ok) expect(result.detail).toBeTruthy();
  });

  it('enforces the size cap with strict greater-than comparison', async () => {
    const db = openFixture();
    const tooLarge = await validateBibleModule(db, { byteSize: BIBLE_MAX_BYTES + 1 });
    expect(tooLarge).toMatchObject({ ok: false, reason: 'bible_too_large' });
    if (!tooLarge.ok) expect(tooLarge.detail).toContain(String(BIBLE_MAX_BYTES));

    const customTooLarge = await validateBibleModule(db, { byteSize: 101, maxBytes: 100 });
    expect(customTooLarge).toMatchObject({ ok: false, reason: 'bible_too_large' });

    const atCap = await validateBibleModule(db, { byteSize: 100, maxBytes: 100 });
    expect(atCap.ok).toBe(true);

    const atDefaultCap = await validateBibleModule(db, { byteSize: BIBLE_MAX_BYTES });
    expect(atDefaultCap.ok).toBe(true);
  });

  it('rejects empty verses with bible_empty', async () => {
    const db = openFixture({ emptyVerses: true });
    const result = await validateBibleModule(db, { byteSize: 4096 });
    expect(result).toMatchObject({ ok: false, reason: 'bible_empty' });
  });

  it('rejects orphan books with bible_orphan_book', async () => {
    const db = openFixture({ orphanBook: true });
    const result = await validateBibleModule(db, { byteSize: 4096 });
    expect(result).toMatchObject({ ok: false, reason: 'bible_orphan_book' });
  });

  it('rejects bad verse numbers with bible_bad_verse_number', async () => {
    const db = openFixture({ badVerseNumber: true });
    const result = await validateBibleModule(db, { byteSize: 4096 });
    expect(result).toMatchObject({ ok: false, reason: 'bible_bad_verse_number' });
  });

  it('provides a non-empty user message for every reject reason', () => {
    const reasons: BibleRejectReason[] = [
      'bible_too_large',
      'bible_integrity_failed',
      'bible_trigger_present',
      'bible_view_present',
      'bible_unexpected_table',
      'bible_missing_table',
      'bible_bad_schema',
      'bible_empty',
      'bible_orphan_book',
      'bible_bad_verse_number',
      'bible_not_readonly',
      'bible_unsupported_file',
      'bible_file_unreadable',
      'bible_write_failed',
      'bible_import_failed',
    ];
    for (const reason of reasons) {
      expect(typeof BIBLE_REJECT_MESSAGES[reason]).toBe('string');
      expect(BIBLE_REJECT_MESSAGES[reason].trim().length).toBeGreaterThan(0);
    }
  });
});

describe('verse index and range validation', () => {
  async function validateRaw(db: NodeSqlDb, raw: string) {
    const parsed = parseBibleRef(raw);
    expect(parsed.issues).toEqual([]);
    expect(parsed.ranges).toHaveLength(1);
    const index = await loadVerseIndex(db);
    return validateRangeAgainstIndex(index, parsed.ranges[0]);
  }

  it('builds the index and resolves fixture ranges with exact verse counts', async () => {
    const db = openFixture();
    const index = await loadVerseIndex(db);
    expect(index.totalVerses).toBe(10);
    expect(index.books.size).toBe(4);

    const gen1 = await validateRaw(db, 'Gen 1:1-3');
    expect(gen1).toMatchObject({ ok: true, verseCount: 3, issues: [] });

    const gen12 = await validateRaw(db, 'Gen 1-2');
    expect(gen12).toMatchObject({ ok: true, verseCount: 5, issues: [] });

    const cross = await validateRaw(db, 'Gen 1:2-2:1');
    expect(cross).toMatchObject({ ok: true, verseCount: 3, issues: [] });

    const obadiah = await validateRaw(db, 'Obadiah');
    expect(obadiah).toMatchObject({ ok: true, verseCount: 2, issues: [] });

    const matt = await validateRaw(db, 'Matt 5:4');
    expect(matt).toMatchObject({ ok: true, verseCount: 1, issues: [] });
  });

  it('reports missing end endpoints and chapters', async () => {
    const db = openFixture();

    const endMissing = await validateRaw(db, 'Gen 1:1-4');
    expect(endMissing.ok).toBe(false);
    expect(endMissing.issues).toContainEqual({
      kind: 'end_endpoint_missing',
      detail: '1:4',
    });

    const crossEndMissing = await validateRaw(db, 'Gen 1:1-2:3');
    expect(crossEndMissing.ok).toBe(false);
    expect(crossEndMissing.issues).toContainEqual({
      kind: 'end_endpoint_missing',
      detail: '2:3',
    });

    const chapterMissing = await validateRaw(db, 'Gen 3:1');
    expect(chapterMissing.ok).toBe(false);
    expect(chapterMissing.issues).toContainEqual({
      kind: 'chapter_missing',
      detail: '3',
    });
    expect(chapterMissing.verseCount).toBe(0);
  });

  it('flags a gap in the middle of a range', () => {
    const index = buildVerseIndex([
      { book_number: 10, chapter: 1, verse: 1 },
      { book_number: 10, chapter: 1, verse: 2 },
      { book_number: 10, chapter: 1, verse: 4 },
    ]);
    const range = parseBibleRef('Gen 1:1-4').ranges[0];
    const result = validateRangeAgainstIndex(index, range);
    expect(result.ok).toBe(false);
    expect(result.issues).toContainEqual({
      kind: 'missing_verse_mid_range',
      detail: '1:3',
    });
    expect(result.verseCount).toBe(3);
  });

  it('flags start_after_end and book_missing ranges', () => {
    const index = buildVerseIndex([{ book_number: 10, chapter: 1, verse: 1 }]);
    const base = parseBibleRef('Gen 1:1-2').ranges[0];
    const reversed: BibleRange = { ...base, startVerse: 2, endVerse: 1 };
    const reversedResult = validateRangeAgainstIndex(index, reversed);
    expect(reversedResult.ok).toBe(false);
    expect(reversedResult.issues[0].kind).toBe('start_after_end');

    const missingBook: BibleRange = { ...base, book_number: 999 };
    const missingResult = validateRangeAgainstIndex(index, missingBook);
    expect(missingResult.ok).toBe(false);
    expect(missingResult.issues[0].kind).toBe('book_missing');
  });
});
