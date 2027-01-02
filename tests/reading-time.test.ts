import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeSqlDb } from './helpers/nodeDb';
import { createBibleFixture } from './helpers/bibleFixture';
import { buildParagraphEpub } from './helpers/epubFixture';
import { migrate } from '../src/db/migrate';
import type { OpenedBibleModule } from '../src/db/moduleDb';
import type { PlanData, PlanDay, PlanSection } from '../src/domain/types';
import {
  countWords,
  countWordsInTexts,
  estimateReadingMinutes,
  formatReadingMinutes,
  formatReadingTime,
} from '../src/domain/readingTime';
import {
  countBibleReadingWords,
  countDayReadingWords,
  countSopReadingWords,
} from '../src/import/dayReadingTime';
import {
  registerImportedBible,
  setActiveBible,
} from '../src/repositories/bibleRepository';
import {
  importSopFromPath,
  type EpubImportAdapter,
} from '../src/import/importEpub';

describe('reading time helpers', () => {
  it('counts words across prose, punctuation, apostrophes and numbers', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('   \n\t ')).toBe(0);
    expect(countWords('— … !')).toBe(0);
    expect(countWords('In the beginning God created the heavens & the earth.')).toBe(9);
    expect(countWords("God's love endures forever.")).toBe(4);
    expect(countWords('God\u2019s love endures forever.')).toBe(4);
    expect(countWords('self-sacrifice')).toBe(2);
    expect(countWords('\u201cLet there be light.\u201d')).toBe(4);
    expect(countWords('1844 and 2300')).toBe(3);
  });

  it('sums word counts across a list of texts', () => {
    expect(countWordsInTexts([])).toBe(0);
    expect(countWordsInTexts(['one two', 'three', ''])).toBe(3);
  });

  it('rounds to whole minutes with a one-minute floor for any text', () => {
    expect(estimateReadingMinutes(0)).toBeNull();
    expect(estimateReadingMinutes(-5)).toBeNull();
    expect(estimateReadingMinutes(Number.NaN)).toBeNull();
    expect(estimateReadingMinutes(1)).toBe(1);
    expect(estimateReadingMinutes(100)).toBe(1);
    expect(estimateReadingMinutes(200)).toBe(1);
    expect(estimateReadingMinutes(300)).toBe(2);
    expect(estimateReadingMinutes(1000)).toBe(5);
  });

  it('formats approximate minutes and hours', () => {
    expect(formatReadingTime(0)).toBeNull();
    expect(formatReadingTime(1000)).toBe('\u2248 5 min read');
    expect(formatReadingMinutes(59)).toBe('\u2248 59 min read');
    expect(formatReadingMinutes(60)).toBe('\u2248 1 hr read');
    expect(formatReadingMinutes(61)).toBe('\u2248 1 hr 1 min read');
    expect(formatReadingTime(12000)).toBe('\u2248 1 hr read');
    expect(formatReadingTime(12500)).toBe('\u2248 1 hr 3 min read');
  });
});

function planWith(
  days: Array<{ day: number; bible?: string; sop?: string }>,
): PlanData {
  const sections: PlanSection[] = [1, 2, 3].map((section) => ({
    section,
    title: `Section ${section}`,
    books: [],
    days: [] as PlanDay[],
  }));
  for (const entry of days) {
    sections[0].days.push({
      day: entry.day,
      bible_raw: entry.bible ?? '',
      sop_raw: entry.sop ?? '',
      bible_ref: entry.bible ?? '',
      sop_ref: entry.sop ?? '',
      issues: [],
    });
  }
  return { schemaVersion: 1, planFingerprint: 'reading-time-test', sections };
}

let tempDir: string;
let appDb: NodeSqlDb;

const nodeAdapter: EpubImportAdapter = {
  ensureDir: async (dir) => {
    mkdirSync(dir, { recursive: true });
  },
  exists: async (p) => existsSync(p),
  size: async (p) => statSync(p).size,
  copy: async (source, dest) => {
    copyFileSync(source, dest);
  },
  move: async (source, dest) => {
    renameSync(source, dest);
  },
  remove: async (p) => {
    if (existsSync(p)) rmSync(p, { force: true });
  },
  hashSha256: async (p) => createHash('sha256').update(readFileSync(p)).digest('hex'),
  readBytes: async (p) => new Uint8Array(readFileSync(p)),
};

const nodeOpener = async (storedPath: string): Promise<OpenedBibleModule> => {
  const moduleDb = new NodeSqlDb(storedPath, { readOnly: true });
  let closed = false;
  return {
    db: moduleDb,
    close: async () => {
      if (closed) return;
      closed = true;
      moduleDb.close();
    },
  };
};

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'lampstand-reading-time-'));
  appDb = new NodeSqlDb(':memory:');
  await migrate(appDb);
});

afterEach(() => {
  try {
    appDb.close();
  } catch {
    // already closed
  }
  rmSync(tempDir, { recursive: true, force: true });
});

async function activateBibleFixture(): Promise<void> {
  const modulePath = join(tempDir, 'bible.SQLite3');
  createBibleFixture({ path: modulePath });
  const row = await registerImportedBible(appDb, {
    file_name: 'bible.SQLite3',
    sha256: 'b'.repeat(64),
    stored_path: modulePath,
    translation: 'Test Version',
    language: 'en',
    verse_count: 10,
    book_count: 4,
    versification: null,
    schema_info_json: null,
    imported_at: '2027-01-01T00:00:00.000Z',
  });
  await setActiveBible(appDb, row.id);
}

describe('Bible reading word estimates', () => {
  const plan = planWith([
    { day: 1, bible: 'Gen 1:1-3' },
    { day: 2, bible: 'Gen 1-2' },
    { day: 3, bible: 'Gen 999' },
    { day: 4 },
    { day: 5, bible: 'Gen 1:1-2; Matt 5:4' },
    { day: 6, bible: 'Gen 999; Matt 5:4' },
    { day: 7, bible: 'Ex 1' },
  ]);

  it('returns null before any Bible module is imported', async () => {
    expect(await countBibleReadingWords(appDb, plan, 1, 1, nodeOpener)).toBeNull();
  });

  it('counts the stripped verse text for each parsed range (empty ranges add nothing)', async () => {
    await activateBibleFixture();

    // Gen 1:1-3 = 9 + 7 + 7 words after stripping <pb/>, <J>, <f> and &amp;.
    expect(await countBibleReadingWords(appDb, plan, 1, 1, nodeOpener)).toBe(23);
    // Gen 1-2 adds 2:1 (8) + 2:2 (9).
    expect(await countBibleReadingWords(appDb, plan, 1, 2, nodeOpener)).toBe(40);
    // Missing chapter / empty range -> nothing measurable.
    expect(await countBibleReadingWords(appDb, plan, 1, 3, nodeOpener)).toBeNull();
    // Day without a Bible reading.
    expect(await countBibleReadingWords(appDb, plan, 1, 4, nodeOpener)).toBeNull();
    // Verse range plus a single-chapter-book verse: 9 + 7 + 10.
    expect(await countBibleReadingWords(appDb, plan, 1, 5, nodeOpener)).toBe(26);
    // An unresolved range contributes nothing; the resolved range still counts.
    expect(await countBibleReadingWords(appDb, plan, 1, 6, nodeOpener)).toBe(10);
    // Whole chapter: Ex 1:1 (9) + 1:2 (5).
    expect(await countBibleReadingWords(appDb, plan, 1, 7, nodeOpener)).toBe(14);
  });

  it('returns null instead of throwing when the module cannot be opened', async () => {
    await activateBibleFixture();
    const failingOpener = async (): Promise<OpenedBibleModule> => {
      throw new Error('module unreadable');
    };
    expect(await countBibleReadingWords(appDb, plan, 1, 1, failingOpener)).toBeNull();
  });
});

describe('SOP reading word estimates', () => {
  const plan = planWith([
    { day: 1, sop: 'PP 1-2' },
    { day: 2 },
  ]);
  const edition = buildParagraphEpub({
    code: 'PP',
    title: 'Patriarchs and Prophets',
    paragraphs: [
      { page: '1', text: 'One two three four five' },
      { page: '1', text: 'six seven eight nine ten' },
      { page: '2', text: 'eleven twelve thirteen' },
    ],
  });

  it('returns null before the EPUB is imported and counts paragraphs after', async () => {
    expect(await countSopReadingWords(appDb, plan, 1, 1)).toBeNull();

    const sourcePath = join(tempDir, 'en_PP.epub');
    writeFileSync(sourcePath, edition);
    const imported = await importSopFromPath(
      appDb,
      plan,
      { sourcePath, fileName: 'en_PP.epub', destDir: join(tempDir, 'sops') },
      nodeAdapter,
    );
    expect(imported.ok).toBe(true);

    expect(await countSopReadingWords(appDb, plan, 1, 1)).toBe(13);
    expect(await countSopReadingWords(appDb, plan, 1, 2)).toBeNull();
    expect(await countSopReadingWords(appDb, plan, 2, 1)).toBeNull();
  });
});

describe('countDayReadingWords', () => {
  it('returns both word counts for a day with Bible and SOP readings', async () => {
    const plan = planWith([{ day: 1, bible: 'Matt 5:4', sop: 'PP 1' }]);
    const edition = buildParagraphEpub({
      code: 'PP',
      title: 'Patriarchs and Prophets',
      paragraphs: [{ page: '1', text: 'One two three four five' }],
    });
    const sourcePath = join(tempDir, 'en_PP.epub');
    writeFileSync(sourcePath, edition);
    const imported = await importSopFromPath(
      appDb,
      plan,
      { sourcePath, fileName: 'en_PP.epub', destDir: join(tempDir, 'sops') },
      nodeAdapter,
    );
    expect(imported.ok).toBe(true);
    await activateBibleFixture();

    expect(await countDayReadingWords(appDb, plan, 1, 1, nodeOpener)).toEqual({
      bible: 10,
      sop: 5,
    });
    expect(await countDayReadingWords(appDb, plan, 2, 1, nodeOpener)).toEqual({
      bible: null,
      sop: null,
    });
  });
});
