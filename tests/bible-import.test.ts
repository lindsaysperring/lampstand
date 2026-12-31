import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeSqlDb } from './helpers/nodeDb';
import {
  createBibleFixture,
  createTruncatedBibleFixture,
} from './helpers/bibleFixture';
import type { BibleFixtureOptions } from './helpers/bibleFixture';
import { migrate } from '../src/db/migrate';
import { getMeta } from '../src/repositories/metaRepository';
import {
  getActiveBibleId,
  getImportedBible,
  listImportedBibles,
  setActiveBible,
} from '../src/repositories/bibleRepository';
import {
  BIBLE_EXTENSIONS,
  importBibleFromPath,
  isSupportedBibleFileName,
  sanitizeBibleFileName,
} from '../src/import/importBible';
import type {
  BibleImportAdapter,
  BibleImportProgress,
} from '../src/import/importBible';
import { BIBLE_REJECT_MESSAGES } from '../src/parsers/bibleValidate';
import type { BibleRejectReason } from '../src/parsers/bibleValidate';

let tempDir: string;
let appDb: NodeSqlDb;

const nodeAdapter: BibleImportAdapter = {
  ensureDir: async (dir) => {
    mkdirSync(dir, { recursive: true });
  },
  exists: async (p) => existsSync(p),
  size: async (p) => statSync(p).size,
  copy: async (s, d) => {
    copyFileSync(s, d);
  },
  move: async (s, d) => {
    renameSync(s, d);
  },
  remove: async (p) => {
    if (existsSync(p)) rmSync(p);
  },
  hashSha256: async (p) => createHash('sha256').update(readFileSync(p)).digest('hex'),
  openModule: async (p) => {
    const db = new NodeSqlDb(p, { readOnly: true });
    return { db, close: async () => db.close() };
  },
};

function fileSha(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'lampstand-import-'));
  appDb = new NodeSqlDb(':memory:');
  await migrate(appDb);
});

afterEach(() => {
  appDb.close();
  rmSync(tempDir, { recursive: true, force: true });
});

let counter = 0;
function makeFixture(overrides: Partial<BibleFixtureOptions> = {}, name?: string): string {
  counter += 1;
  const path = join(tempDir, name ?? `fixture-${counter}.sqlite3`);
  createBibleFixture({ path, ...overrides });
  return path;
}

function destDirFor(name: string): string {
  return join(tempDir, `dest-${name}`);
}

function importedCount(): Promise<number> {
  return appDb
    .getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM imported_bible')
    .then((row) => Number(row?.n ?? 0));
}

describe('filename helpers', () => {
  it('recognizes supported extensions case-insensitively', () => {
    for (const ext of BIBLE_EXTENSIONS) {
      expect(isSupportedBibleFileName(`bible${ext}`)).toBe(true);
    }
    expect(isSupportedBibleFileName('Bible.SQLite3')).toBe(true);
    expect(isSupportedBibleFileName('bible.DB')).toBe(true);
    expect(isSupportedBibleFileName('bible.txt')).toBe(false);
    expect(isSupportedBibleFileName('bible.sqlite3.txt')).toBe(false);
    expect(isSupportedBibleFileName('bible')).toBe(false);
  });

  it('sanitizes path traversal, spaces, special chars and long names', () => {
    expect(sanitizeBibleFileName('../../evil.SQLite3')).toBe('evil.SQLite3');
    expect(sanitizeBibleFileName('..\\..\\evil.DB')).toBe('evil.DB');
    expect(sanitizeBibleFileName('...hidden.sqlite')).toBe('hidden.sqlite');

    const cleaned = sanitizeBibleFileName('My Bible (NIV) [1].SQLite3');
    expect(cleaned).toBe('My_Bible__NIV___1_.SQLite3');
    expect(cleaned).not.toMatch(/[\\/]/);
    expect(cleaned).not.toContain('..');

    const longName = `${'a'.repeat(200)}.SQLite3`;
    const truncated = sanitizeBibleFileName(longName);
    expect(truncated.length).toBeLessThanOrEqual(80);
    expect(truncated.endsWith('.SQLite3')).toBe(true);
    expect(truncated.startsWith('aaaa')).toBe(true);

    const dotted = sanitizeBibleFileName('a..b.sqlite3');
    expect(dotted).not.toContain('..');
    expect(dotted).not.toMatch(/[\\/]/);

    expect(sanitizeBibleFileName('')).toBeTruthy();
    expect(sanitizeBibleFileName('   ')).toBeTruthy();
  });
});

describe('importBibleFromPath success paths', () => {
  it('imports a valid fixture, registers it, makes it active, and copies bytes', async () => {
    const source = makeFixture({}, 'source.SQLite3');
    const destDir = destDirFor('first');
    const now = '2026-12-31T12:00:00.000Z';
    const stages: BibleImportProgress['stage'][] = [];

    const outcome = await importBibleFromPath(
      appDb,
      { sourcePath: source, fileName: 'test.SQLite3', destDir, now },
      nodeAdapter,
      (p) => stages.push(p.stage),
    );

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.status).toBe('imported');
    expect(outcome.active).toBe(true);
    expect(outcome.message).toBe('Imported and set as the active Bible.');
    expect(stages).toEqual([
      'checking',
      'copying',
      'hashing',
      'validating',
      'registering',
      'done',
    ]);

    const record = outcome.bible;
    expect(record.id).toBeGreaterThan(0);
    expect(record.file_name).toBe('test.SQLite3');
    expect(record.sha256).toBe(fileSha(source));
    expect(record.stored_path).toBe(join(destDir, 'test.SQLite3'));
    expect(record.stored_path.endsWith('/test.SQLite3')).toBe(true);
    expect(existsSync(record.stored_path)).toBe(true);
    expect(readFileSync(record.stored_path)).toEqual(readFileSync(source));
    expect(record.translation).toBe('Test Version');
    expect(record.language).toBe('en');
    expect(record.verse_count).toBe(10);
    expect(record.book_count).toBe(4);
    expect(record.versification).toBeNull();
    expect(record.imported_at).toBe(now);

    expect(record.schema_info_json).toBeTruthy();
    const schemaInfo = JSON.parse(record.schema_info_json as string) as Record<string, unknown>;
    expect(schemaInfo.version).toBe(1);
    expect(schemaInfo.description).toBe('Test Version');
    expect(schemaInfo.translation).toBe('Test Version');
    expect(schemaInfo.language).toBe('en');
    expect(schemaInfo.tables).toContain('verses');
    expect(schemaInfo.columns).toMatchObject({ books: expect.any(Array), verses: expect.any(Array) });
    expect(schemaInfo.info).toMatchObject({ description: 'Test Version', language: 'en' });

    expect(await listImportedBibles(appDb)).toHaveLength(1);
    expect(await getActiveBibleId(appDb)).toBe(record.id);
    expect(readdirSync(destDir)).toEqual(['test.SQLite3']);
  });

  it('treats a re-import as a duplicate without adding rows or leftover temp files', async () => {
    const source = makeFixture();
    const destDir = destDirFor('dup');
    const first = await importBibleFromPath(
      appDb,
      { sourcePath: source, fileName: 'first.sqlite3', destDir },
      nodeAdapter,
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = await importBibleFromPath(
      appDb,
      { sourcePath: source, fileName: 'renamed.sqlite3', destDir },
      nodeAdapter,
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.status).toBe('duplicate');
    expect(second.bible.id).toBe(first.bible.id);
    expect(second.active).toBe(true);
    expect(second.message).toBe('This Bible module is already imported.');
    expect(await importedCount()).toBe(1);
    expect(await getActiveBibleId(appDb)).toBe(first.bible.id);
    expect(readdirSync(destDir).some((f) => f.includes('.importing'))).toBe(false);
    expect(readdirSync(destDir)).toEqual(['first.sqlite3']);

    // Switch active away to another module, then duplicate returns active:false.
    const otherSource = makeFixture({ description: 'Other Version' }, 'other.sqlite3');
    const other = await importBibleFromPath(
      appDb,
      { sourcePath: otherSource, fileName: 'other.sqlite3', destDir },
      nodeAdapter,
    );
    expect(other.ok).toBe(true);
    if (!other.ok) return;
    await setActiveBible(appDb, other.bible.id);

    const third = await importBibleFromPath(
      appDb,
      { sourcePath: source, fileName: 'first.sqlite3', destDir },
      nodeAdapter,
    );
    expect(third.ok).toBe(true);
    if (!third.ok) return;
    expect(third.status).toBe('duplicate');
    expect(third.bible.id).toBe(first.bible.id);
    expect(third.active).toBe(false);
    expect(await importedCount()).toBe(2);
  }, 30000);

  it('imports a second distinct module without stealing active status', async () => {
    const destDir = destDirFor('second');
    const firstSource = makeFixture({}, 'first.sqlite3');
    const secondSource = makeFixture(
      { description: 'Second Version', language: 'de' },
      'second.sqlite3',
    );

    const first = await importBibleFromPath(
      appDb,
      { sourcePath: firstSource, fileName: 'first.sqlite3', destDir },
      nodeAdapter,
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = await importBibleFromPath(
      appDb,
      { sourcePath: secondSource, fileName: 'second.sqlite3', destDir },
      nodeAdapter,
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.status).toBe('imported');
    expect(second.active).toBe(false);
    expect(second.message).toBe('Imported.');
    expect(second.bible.translation).toBe('Second Version');
    expect(second.bible.language).toBe('de');
    expect(await getActiveBibleId(appDb)).toBe(first.bible.id);
    expect(await importedCount()).toBe(2);

    await setActiveBible(appDb, second.bible.id);
    expect(await getActiveBibleId(appDb)).toBe(second.bible.id);
    expect(await listImportedBibles(appDb)).toHaveLength(2);
  });

  it('disambiguates a filename collision using the sha256 prefix', async () => {
    const destDir = destDirFor('collision');
    const firstSource = makeFixture({ description: 'First' }, 'collision-a.sqlite3');
    const secondSource = makeFixture({ description: 'Second' }, 'collision-b.sqlite3');

    const first = await importBibleFromPath(
      appDb,
      { sourcePath: firstSource, fileName: 'same.SQLite3', destDir },
      nodeAdapter,
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const firstBytes = readFileSync(first.bible.stored_path);

    const second = await importBibleFromPath(
      appDb,
      { sourcePath: secondSource, fileName: 'same.SQLite3', destDir },
      nodeAdapter,
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const sha8 = fileSha(secondSource).slice(0, 8);
    expect(second.bible.stored_path).toBe(join(destDir, `same-${sha8}.SQLite3`));
    expect(existsSync(second.bible.stored_path)).toBe(true);
    expect(existsSync(first.bible.stored_path)).toBe(true);
    expect(readFileSync(first.bible.stored_path)).toEqual(firstBytes);
    expect(await importedCount()).toBe(2);
    expect(await listImportedBibles(appDb)).toHaveLength(2);
  }, 30000);

  it('recovers when the active meta points to a missing record', async () => {
    const destDir = destDirFor('recover');
    await appDb.runAsync(
      "INSERT INTO meta (key, value) VALUES ('active_bible_id', '999')",
    );
    const source = makeFixture();
    const outcome = await importBibleFromPath(
      appDb,
      { sourcePath: source, fileName: 'recover.sqlite3', destDir },
      nodeAdapter,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.active).toBe(true);
    expect(outcome.message).toBe('Imported and set as the active Bible.');
    expect(await getActiveBibleId(appDb)).toBe(outcome.bible.id);
    expect(await getImportedBible(appDb, outcome.bible.id)).toEqual(outcome.bible);
    expect(await getMeta(appDb, 'active_bible_id')).toBe(String(outcome.bible.id));
  });

  it('accepts a module without the optional tables', async () => {
    const source = makeFixture({ optionalTables: false });
    const destDir = destDirFor('optional');
    const outcome = await importBibleFromPath(
      appDb,
      { sourcePath: source, fileName: 'optional.sqlite3', destDir },
      nodeAdapter,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.status).toBe('imported');
    const info = JSON.parse(outcome.bible.schema_info_json as string) as { tables: string[] };
    expect(info.tables).toEqual(['books', 'info', 'verses']);
  });

  it('accepts a file whose size equals maxBytes', async () => {
    const source = makeFixture();
    const destDir = destDirFor('exact-cap');
    const size = statSync(source).size;
    const outcome = await importBibleFromPath(
      appDb,
      { sourcePath: source, fileName: 'cap.sqlite3', destDir, maxBytes: size },
      nodeAdapter,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.status).toBe('imported');
  });
});

describe('importBibleFromPath rejections', () => {
  const rejectionCases: {
    name: string;
    reason: BibleRejectReason;
    makeSource: () => string;
  }[] = [
    {
      name: 'trigger',
      reason: 'bible_trigger_present',
      makeSource: () => makeFixture({ trigger: true }),
    },
    {
      name: 'view',
      reason: 'bible_view_present',
      makeSource: () => makeFixture({ view: true }),
    },
    {
      name: 'extra table',
      reason: 'bible_unexpected_table',
      makeSource: () => makeFixture({ extraTable: true }),
    },
    {
      name: 'missing verses table',
      reason: 'bible_missing_table',
      makeSource: () => makeFixture({ missingTable: 'verses' }),
    },
    {
      name: 'wrong books columns',
      reason: 'bible_bad_schema',
      makeSource: () => makeFixture({ wrongColumns: 'books' }),
    },
    {
      name: 'wrong verses columns',
      reason: 'bible_bad_schema',
      makeSource: () => makeFixture({ wrongColumns: 'verses' }),
    },
    {
      name: 'orphan book',
      reason: 'bible_orphan_book',
      makeSource: () => makeFixture({ orphanBook: true }),
    },
    {
      name: 'bad verse number',
      reason: 'bible_bad_verse_number',
      makeSource: () => makeFixture({ badVerseNumber: true }),
    },
    {
      name: 'empty verses',
      reason: 'bible_empty',
      makeSource: () => makeFixture({ emptyVerses: true }),
    },
    {
      name: 'truncated/corrupt',
      reason: 'bible_integrity_failed',
      makeSource: () => {
        const valid = makeFixture();
        const truncated = join(tempDir, 'truncated.sqlite3');
        createTruncatedBibleFixture(truncated, valid);
        return truncated;
      },
    },
  ];

  for (const c of rejectionCases) {
    it(`rejects ${c.name} as ${c.reason} and leaves no files or rows`, async () => {
      const source = c.makeSource();
      const destDir = destDirFor(`reject-${c.name.replace(/[^a-z0-9]+/gi, '-')}`);

      const outcome = await importBibleFromPath(
        appDb,
        { sourcePath: source, fileName: 'rejected.sqlite3', destDir },
        nodeAdapter,
      );
      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(outcome.reason).toBe(c.reason);
      expect(outcome.message).toBe(BIBLE_REJECT_MESSAGES[c.reason]);
      expect(outcome.message.length).toBeGreaterThan(0);
      expect(await importedCount()).toBe(0);
      expect(await listImportedBibles(appDb)).toEqual([]);
      if (existsSync(destDir)) {
        expect(readdirSync(destDir)).toEqual([]);
      }
    });
  }

  it('rejects files over maxBytes without copying', async () => {
    const source = makeFixture();
    const destDir = destDirFor('oversize');
    const copyCalls: string[] = [];
    const spyAdapter: BibleImportAdapter = {
      ...nodeAdapter,
      copy: async (s, d) => {
        copyCalls.push(d);
        await nodeAdapter.copy(s, d);
      },
    };

    const outcome = await importBibleFromPath(
      appDb,
      { sourcePath: source, fileName: 'big.sqlite3', destDir, maxBytes: 10 },
      spyAdapter,
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe('bible_too_large');
    expect(outcome.message).toBe(BIBLE_REJECT_MESSAGES.bible_too_large);
    expect(outcome.detail).toBeTruthy();
    expect(copyCalls).toEqual([]);
    expect(await importedCount()).toBe(0);
    if (existsSync(destDir)) expect(readdirSync(destDir)).toEqual([]);
  });

  it('rejects unsupported extensions before touching the filesystem', async () => {
    const source = join(tempDir, 'file.txt');
    copyFileSync(makeFixture(), source);
    const destDir = destDirFor('unsupported');
    const copyCalls: string[] = [];
    const spyAdapter: BibleImportAdapter = {
      ...nodeAdapter,
      copy: async (s, d) => {
        copyCalls.push(d);
        await nodeAdapter.copy(s, d);
      },
    };

    const outcome = await importBibleFromPath(
      appDb,
      { sourcePath: source, fileName: 'file.txt', destDir },
      spyAdapter,
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe('bible_unsupported_file');
    expect(outcome.message).toBe(BIBLE_REJECT_MESSAGES.bible_unsupported_file);
    expect(outcome.detail).toBe('file.txt');
    expect(copyCalls).toEqual([]);
    expect(existsSync(destDir)).toBe(false);
    expect(await importedCount()).toBe(0);
  });

  it('rejects a missing source path as unreadable', async () => {
    const destDir = destDirFor('missing-source');
    const outcome = await importBibleFromPath(
      appDb,
      {
        sourcePath: join(tempDir, 'does-not-exist.SQLite3'),
        fileName: 'does-not-exist.SQLite3',
        destDir,
      },
      nodeAdapter,
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe('bible_file_unreadable');
    expect(outcome.message).toBe(BIBLE_REJECT_MESSAGES.bible_file_unreadable);
    expect(outcome.detail).toBeTruthy();
    expect(await importedCount()).toBe(0);
    if (existsSync(destDir)) expect(readdirSync(destDir)).toEqual([]);
  });
});
