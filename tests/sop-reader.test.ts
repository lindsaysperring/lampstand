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
import { migrate } from '../src/db/migrate';
import type { PlanData, PlanDay, PlanSection } from '../src/domain/types';
import { buildParagraphEpub } from './helpers/epubFixture';
import {
  importSopFromPath,
  setActiveSopEdition,
  type EpubImportAdapter,
} from '../src/import/importEpub';
import { loadSopReaderDay } from '../src/import/sopReader';

let tempDir: string;
let db: NodeSqlDb;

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

function planWith(days: Array<{ day: number; ref: string }>): PlanData {
  const sections: PlanSection[] = [1, 2, 3].map((section) => ({
    section,
    title: `Section ${section}`,
    books: [],
    days: [] as PlanDay[],
  }));
  for (const entry of days) {
    sections[0].days.push({
      day: entry.day,
      bible_raw: '',
      sop_raw: entry.ref,
      bible_ref: '',
      sop_ref: entry.ref,
      issues: [],
    });
  }
  return { schemaVersion: 1, planFingerprint: 'reader-test', sections };
}

const editionA = buildParagraphEpub({
  code: 'PP',
  title: 'Patriarchs and Prophets',
  paragraphs: [
    { page: '1', text: 'A1 one' },
    { page: '1', text: 'A1 two' },
    { page: '2', text: 'A2 one' },
    { page: '2', text: 'A2 two' },
    { page: '2', text: 'A2 three' },
    { page: '3', text: 'A3 one' },
  ],
});

const editionB = buildParagraphEpub({
  code: 'PP',
  title: 'Patriarchs and Prophets',
  paragraphs: [
    { page: '1', text: 'B1 one' },
    { page: '1', text: 'B1 two' },
    { page: '1', text: 'B1 three' },
    { page: '2', text: 'B2 one' },
    { page: '2', text: 'B2 two' },
    { page: '2', text: 'B2 three' },
    { page: '3', text: 'B3 one' },
    { page: '3', text: 'B3 two' },
  ],
});

const plan = planWith([
  { day: 1, ref: 'PP 1-2a' },
  { day: 2, ref: 'PP 2c-e' },
  { day: 3, ref: 'PP 9-10' },
  { day: 4, ref: 'DA 1-1' },
  { day: 5, ref: '' },
]);

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'lampstand-sop-reader-'));
  db = new NodeSqlDb(':memory:');
  await migrate(db);
});

afterEach(() => {
  db.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function writeFixture(name: string, bytes: Uint8Array): string {
  const path = join(tempDir, name);
  writeFileSync(path, bytes);
  return path;
}

describe('SOP reader data access', () => {
  it('reports missing books before any import and renders stored paragraphs after import', async () => {
    const before = await loadSopReaderDay(db, plan, 1, 1);
    expect(before).not.toBeNull();
    expect(before?.ref).toBe('PP 1-2a');
    expect(before?.spans.length).toBe(1);
    expect(before?.spans[0].status).toBe('missing_book');
    expect(before?.spans[0].activeBook).toBeNull();
    expect(before?.spans[0].bookTitle).toBe('Patriarchs and Prophets');
    expect(before?.spans[0].issueMessages.some((m) => m.includes('book_not_available'))).toBe(true);

    const sourceA = writeFixture('en_PP.epub', editionA);
    const importedA = await importSopFromPath(
      db,
      plan,
      { sourcePath: sourceA, fileName: 'en_PP.epub', destDir: join(tempDir, 'sops') },
      nodeAdapter,
    );
    expect(importedA.ok).toBe(true);
    if (!importedA.ok) return;
    const bookA = importedA.book;

    const day1 = await loadSopReaderDay(db, plan, 1, 1);
    expect(day1?.spans[0].status).toBe('ok');
    expect(day1?.spans[0].activeBook?.id).toBe(bookA.id);
    expect(day1?.spans[0].paragraphs.map((p) => p.text)).toEqual([
      'A1 one',
      'A1 two',
      'A2 one',
    ]);
    expect(day1?.spans[0].paragraphs.map((p) => `${p.page_label}${p.letter}`)).toEqual([
      '1a',
      '1b',
      '2a',
    ]);
    expect(day1?.spans[0].anchorAdjusted).toBe(false);
    expect(day1?.spans[0].issueMessages).toEqual([]);

    // Clamped end letter -> resolved paragraph plus an anchor-adjusted note.
    const day2 = await loadSopReaderDay(db, plan, 1, 2);
    expect(day2?.spans[0].status).toBe('ok');
    expect(day2?.spans[0].anchorAdjusted).toBe(true);
    expect(day2?.spans[0].paragraphs.map((p) => p.text)).toEqual(['A2 three']);
    expect(day2?.spans[0].issueMessages.some((m) => m.includes('clamped to last paragraph'))).toBe(true);

    // Out-of-range ref -> unresolved error card with the issues but no paragraphs.
    const day3 = await loadSopReaderDay(db, plan, 1, 3);
    expect(day3?.spans[0].status).toBe('unresolved');
    expect(day3?.spans[0].paragraphs).toEqual([]);
    expect(day3?.spans[0].startSeq).toBeNull();
    expect(day3?.spans[0].issueMessages.filter((m) => m.includes('out_of_range_page')).length).toBe(2);

    // A day whose book is not imported still shows the missing-book state.
    const day4 = await loadSopReaderDay(db, plan, 1, 4);
    expect(day4?.spans[0].status).toBe('missing_book');
    expect(day4?.spans[0].book).toBe('DA');
    expect(day4?.spans[0].bookTitle).toBe('The Desire of Ages');

    // Day without an SOP reading.
    const day5 = await loadSopReaderDay(db, plan, 1, 5);
    expect(day5?.ref).toBe('');
    expect(day5?.spans).toEqual([]);

    // Day not in plan.
    expect(await loadSopReaderDay(db, plan, 1, 999)).toBeNull();
    expect(await loadSopReaderDay(db, plan, 2, 1)).toBeNull();

    // Second edition becomes active -> reader shows the new paragraphs; switching back restores A.
    const sourceB = writeFixture('en_PP_v2.epub', editionB);
    const importedB = await importSopFromPath(
      db,
      plan,
      { sourcePath: sourceB, fileName: 'en_PP_v2.epub', destDir: join(tempDir, 'sops') },
      nodeAdapter,
    );
    expect(importedB.ok).toBe(true);
    if (!importedB.ok) return;
    const bookB = importedB.book;

    const day1B = await loadSopReaderDay(db, plan, 1, 1);
    expect(day1B?.spans[0].activeBook?.id).toBe(bookB.id);
    expect(day1B?.spans[0].paragraphs.map((p) => p.text)).toEqual([
      'B1 one',
      'B1 two',
      'B1 three',
      'B2 one',
    ]);

    await setActiveSopEdition(db, plan, 'PP', bookA.id);
    const day1A = await loadSopReaderDay(db, plan, 1, 1);
    expect(day1A?.spans[0].activeBook?.id).toBe(bookA.id);
    expect(day1A?.spans[0].paragraphs.map((p) => p.text)).toEqual([
      'A1 one',
      'A1 two',
      'A2 one',
    ]);
  });
});
