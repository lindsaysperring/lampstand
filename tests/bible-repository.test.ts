import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeSqlDb } from './helpers/nodeDb';
import { createBibleFixture } from './helpers/bibleFixture';
import { migrate } from '../src/db/migrate';
import { getMeta, setMeta } from '../src/repositories/metaRepository';
import {
  ACTIVE_BIBLE_META_KEY,
  countVersesForRange,
  getActiveBible,
  getActiveBibleId,
  getImportedBible,
  getImportedBibleBySha,
  getModuleBooks,
  getVersesForRange,
  listImportedBibles,
  registerImportedBible,
  setActiveBible,
} from '../src/repositories/bibleRepository';
import type { NewImportedBible } from '../src/repositories/bibleRepository';
import { parseBibleRef } from '../src/parsers/bibleRefParser';
import type { BibleRange } from '../src/parsers/bibleRefParser';
import { buildBibleQaReport } from '../src/import/bibleQa';
import { loadVerseIndex } from '../src/parsers/bibleValidate';
import type { PlanData } from '../src/domain/types';

let tempDir: string;
let appDb: NodeSqlDb;
const openDbs: NodeSqlDb[] = [];

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'lampstand-bible-repo-'));
  appDb = new NodeSqlDb(':memory:');
  await migrate(appDb);
});

afterEach(() => {
  for (const db of openDbs.splice(0)) {
    try {
      db.close();
    } catch {
      // already closed
    }
  }
  appDb.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function input(overrides: Partial<NewImportedBible> = {}): NewImportedBible {
  return {
    file_name: 'test.SQLite3',
    sha256: 'a'.repeat(64),
    stored_path: '/tmp/test.SQLite3',
    translation: 'Test Version',
    language: 'en',
    verse_count: 10,
    book_count: 4,
    versification: null,
    schema_info_json: '{"version":1}',
    imported_at: '2026-12-31T00:00:00.000Z',
    ...overrides,
  };
}

describe('bibleRepository registry', () => {
  it('starts empty with no active Bible', async () => {
    expect(await listImportedBibles(appDb)).toEqual([]);
    expect(await getActiveBibleId(appDb)).toBeNull();
    expect(await getActiveBible(appDb)).toBeNull();
  });

  it('registers and looks up an imported Bible by id and sha', async () => {
    const reg = await registerImportedBible(appDb, input());
    expect(reg.id).toBeGreaterThan(0);
    expect(reg).toMatchObject({
      file_name: 'test.SQLite3',
      sha256: 'a'.repeat(64),
      stored_path: '/tmp/test.SQLite3',
      translation: 'Test Version',
      language: 'en',
      verse_count: 10,
      book_count: 4,
      versification: null,
      schema_info_json: '{"version":1}',
      imported_at: '2026-12-31T00:00:00.000Z',
    });
    expect(await getImportedBible(appDb, reg.id)).toEqual(reg);
    expect(await getImportedBibleBySha(appDb, 'a'.repeat(64))).toEqual(reg);
    expect(await getImportedBible(appDb, 999)).toBeNull();
    expect(await getImportedBibleBySha(appDb, 'b'.repeat(64))).toBeNull();
  });

  it('lists multiple modules ordered by id', async () => {
    const first = await registerImportedBible(appDb, input());
    const second = await registerImportedBible(
      appDb,
      input({ sha256: 'b'.repeat(64), file_name: 'second.sqlite' }),
    );
    const rows = await listImportedBibles(appDb);
    expect(rows.map((r) => r.id)).toEqual([first.id, second.id]);
    expect(rows.map((r) => r.file_name)).toEqual(['test.SQLite3', 'second.sqlite']);
  });

  it('rejects a duplicate sha256 through UNIQUE constraint', async () => {
    await registerImportedBible(appDb, input());
    await expect(registerImportedBible(appDb, input({ file_name: 'other.sqlite' }))).rejects.toThrow();
    expect(await listImportedBibles(appDb)).toHaveLength(1);
  });

  it('sets and switches the active Bible', async () => {
    const first = await registerImportedBible(appDb, input());
    const second = await registerImportedBible(appDb, input({ sha256: 'b'.repeat(64) }));

    await setActiveBible(appDb, first.id);
    expect(await getMeta(appDb, ACTIVE_BIBLE_META_KEY)).toBe(String(first.id));
    expect(await getActiveBibleId(appDb)).toBe(first.id);
    expect(await getActiveBible(appDb)).toEqual(first);

    await setActiveBible(appDb, second.id);
    expect(await getMeta(appDb, ACTIVE_BIBLE_META_KEY)).toBe(String(second.id));
    expect(await getActiveBibleId(appDb)).toBe(second.id);
    expect(await getActiveBible(appDb)).toEqual(second);
  });

  it('throws when activating a missing Bible and returns null when active is dangling', async () => {
    await expect(setActiveBible(appDb, 999)).rejects.toThrow('Bible module 999 not found');
    await setMeta(appDb, ACTIVE_BIBLE_META_KEY, '999');
    expect(await getActiveBibleId(appDb)).toBe(999);
    expect(await getActiveBible(appDb)).toBeNull();
  });

  it('treats malformed active ids as null', async () => {
    await setMeta(appDb, ACTIVE_BIBLE_META_KEY, 'abc');
    expect(await getActiveBibleId(appDb)).toBeNull();
    await setMeta(appDb, ACTIVE_BIBLE_META_KEY, '0');
    expect(await getActiveBibleId(appDb)).toBeNull();
    await setMeta(appDb, ACTIVE_BIBLE_META_KEY, '-3');
    expect(await getActiveBibleId(appDb)).toBeNull();
  });
});

describe('bibleRepository module queries', () => {
  let moduleDb: NodeSqlDb;

  beforeEach(() => {
    const path = join(tempDir, 'module.sqlite3');
    createBibleFixture({ path });
    moduleDb = new NodeSqlDb(path, { readOnly: true });
    openDbs.push(moduleDb);
  });

  function rangeFor(ref: string): BibleRange {
    const parsed = parseBibleRef(ref);
    expect(parsed.ranges).toHaveLength(1);
    return parsed.ranges[0];
  }

  it('returns module books ordered by book_number', async () => {
    const books = await getModuleBooks(moduleDb);
    expect(books.map((b) => b.book_number)).toEqual([10, 20, 380, 470]);
    expect(books[0]).toEqual({ book_number: 10, short_name: 'Gen', long_name: 'Genesis' });
  });

  it('returns verses for a verse range ordered with raw text, and counts them', async () => {
    const range = rangeFor('Gen 1:1-3');
    const rows = await getVersesForRange(moduleDb, range);
    expect(rows.map((r) => `${r.chapter}:${r.verse}`)).toEqual(['1:1', '1:2', '1:3']);
    expect(rows[0].text).toContain('<pb/>');
    expect(rows[0].text).toContain('<J>God</J>');
    expect(await countVersesForRange(moduleDb, range)).toBe(3);
  });

  it('handles chapter ranges', async () => {
    const range = rangeFor('Gen 1-2');
    expect((await getVersesForRange(moduleDb, range)).map((r) => `${r.chapter}:${r.verse}`)).toEqual([
      '1:1',
      '1:2',
      '1:3',
      '2:1',
      '2:2',
    ]);
    expect(await countVersesForRange(moduleDb, range)).toBe(5);
  });

  it('handles cross-chapter ranges', async () => {
    const range = rangeFor('Gen 1:2-2:1');
    expect((await getVersesForRange(moduleDb, range)).map((r) => `${r.chapter}:${r.verse}`)).toEqual([
      '1:2',
      '1:3',
      '2:1',
    ]);
    expect(await countVersesForRange(moduleDb, range)).toBe(3);
  });

  it('handles whole single-chapter books', async () => {
    const range = rangeFor('Obadiah');
    expect((await getVersesForRange(moduleDb, range)).map((r) => `${r.chapter}:${r.verse}`)).toEqual([
      '1:1',
      '1:2',
    ]);
    expect(await countVersesForRange(moduleDb, range)).toBe(2);
  });

  it('returns a single verse for Matt 5:4', async () => {
    const range = rangeFor('Matt 5:4');
    const rows = await getVersesForRange(moduleDb, range);
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toContain('Blessed are those who mourn');
    expect(await countVersesForRange(moduleDb, range)).toBe(1);
  });

  it('returns empty results for missing chapters and bound book 999', async () => {
    const missingChapter = rangeFor('Gen 999');
    expect(await getVersesForRange(moduleDb, missingChapter)).toEqual([]);
    expect(await countVersesForRange(moduleDb, missingChapter)).toBe(0);

    const missingBook: BibleRange = {
      ...rangeFor('Gen 1:1'),
      book: 'Unknown',
      book_number: 999,
      book_long: 'Unknown',
    };
    expect(await getVersesForRange(moduleDb, missingBook)).toEqual([]);
    expect(await countVersesForRange(moduleDb, missingBook)).toBe(0);
  });
});

describe('buildBibleQaReport', () => {
  function makePlan(sections: { section: number; refs: { day: number; ref: string }[] }[]): PlanData {
    return {
      schemaVersion: 1,
      planFingerprint: 'test',
      sections: sections.map((s) => ({
        section: s.section,
        title: `Section ${s.section}`,
        books: [],
        days: s.refs.map((r) => ({
          day: r.day,
          bible_raw: r.ref,
          sop_raw: '',
          bible_ref: r.ref,
          sop_ref: '',
          issues: [],
        })),
      })),
    };
  }

  it('reports ok days, issue days, notes, and excludes empty refs', async () => {
    const path = join(tempDir, 'qa-module.sqlite3');
    createBibleFixture({ path });
    const moduleDb = new NodeSqlDb(path, { readOnly: true });
    openDbs.push(moduleDb);
    const index = await loadVerseIndex(moduleDb);

    const plan = makePlan([
      {
        section: 1,
        refs: [
          { day: 1, ref: 'Gen 1:1-3' },
          { day: 2, ref: 'Gen 1:1-9' },
          { day: 3, ref: '' },
          { day: 4, ref: 'Obadiah' },
        ],
      },
      {
        section: 2,
        refs: [
          { day: 1, ref: 'Luke 6:21a' },
          { day: 2, ref: 'Matt 5:4a' },
        ],
      },
    ]);

    const report = buildBibleQaReport(plan, index);
    expect(report.sections).toHaveLength(2);

    const s1 = report.sections[0];
    expect(s1.section).toBe(1);
    expect(s1.totalDays).toBe(3);
    expect(s1.okDays).toBe(2);
    expect(s1.issueDays).toBe(1);
    expect(s1.days.map((d) => d.day)).toEqual([1, 2, 4]);

    const day1 = s1.days[0];
    expect(day1).toMatchObject({
      section: 1,
      day: 1,
      ref: 'Gen 1:1-3',
      status: 'ok',
      ok: true,
      rangeCount: 1,
      verseCount: 3,
      issues: [],
      notes: [],
    });

    const day2 = s1.days[1];
    expect(day2.ok).toBe(false);
    expect(day2.status).toBe('issues');
    expect(day2.rangeCount).toBe(1);
    expect(day2.verseCount).toBe(3);
    expect(day2.issues.some((i) => i.startsWith('range:end_endpoint_missing'))).toBe(true);
    expect(day2.issues).toContain('range:end_endpoint_missing 1:9');

    const day4 = s1.days[2];
    expect(day4.ok).toBe(true);
    expect(day4.rangeCount).toBe(1);
    expect(day4.verseCount).toBe(2);
    expect(day4.issues).toEqual([]);

    const s2 = report.sections[1];
    expect(s2.section).toBe(2);
    expect(s2.totalDays).toBe(2);
    expect(s2.okDays).toBe(1);
    expect(s2.issueDays).toBe(1);

    const luke = s2.days[0];
    expect(luke.ok).toBe(false);
    expect(luke.status).toBe('issues');
    expect(luke.rangeCount).toBe(1);
    expect(luke.verseCount).toBe(0);
    expect(luke.issues).toContain('range:book_missing 490');
    expect(luke.notes).toHaveLength(1);
    expect(luke.notes[0]).toContain('partial-verse suffix');

    const matt = s2.days[1];
    expect(matt.ok).toBe(true);
    expect(matt.status).toBe('ok');
    expect(matt.verseCount).toBe(1);
    expect(matt.issues).toEqual([]);
    expect(matt.notes).toHaveLength(1);
    expect(matt.notes[0]).toContain('partial-verse suffix');

    expect(report.totalDays).toBe(5);
    expect(report.okDays).toBe(3);
    expect(report.issueDays).toBe(2);
    expect(report.totalRanges).toBe(5);
    expect(report.totalVerses).toBe(9);
  });
});
