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
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeSqlDb } from './helpers/nodeDb';
import { migrate } from '../src/db/migrate';
import type { PlanData, PlanDay, PlanSection } from '../src/domain/types';
import {
  buildParagraphEpub,
  buildEpubFixture,
  pageBreak,
  setZipEntryFlags,
} from './helpers/epubFixture';
import {
  inferSopCodeFromFileName,
  inferSopCodeFromTitle,
  importSopFromPath,
  isSupportedSopFileName,
  sanitizeSopFileName,
  setActiveSopEdition,
  type EpubImportAdapter,
  type SopImportOutcome,
} from '../src/import/importEpub';
import { buildSopQaReport, listSopQaIssueDays } from '../src/import/sopQa';
import {
  getActiveSopBook,
  getSopLookupMeta,
  getSopParagraphs,
  getSopRangesForDay,
  listSopBooks,
  listSopRanges,
} from '../src/repositories/sopRepository';
import { getProgress, listEvents } from '../src/repositories/progressRepository';
import { FIXTURES_DIR } from './helpers/fixtureDir';

const REAL_DIR = FIXTURES_DIR;
const ROOT = join(__dirname, '..');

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

function miniPlan(days: Array<{ section: number; day: number; ref: string }>): PlanData {
  const sections: PlanSection[] = [1, 2, 3].map((section) => ({
    section,
    title: `Section ${section}`,
    books: [],
    days: [] as PlanDay[],
  }));
  for (const entry of days) {
    const section = sections.find((s) => s.section === entry.section);
    if (!section) throw new Error('bad section');
    section.days.push({
      day: entry.day,
      bible_raw: '',
      sop_raw: entry.ref,
      bible_ref: '',
      sop_ref: entry.ref,
      issues: [],
    });
  }
  return { schemaVersion: 1, planFingerprint: 'test-plan', sections };
}

function writeFile(name: string, bytes: Uint8Array | string): string {
  const path = join(tempDir, name);
  writeFileSync(path, bytes);
  return path;
}

function destDir(name: string): string {
  return join(tempDir, `dest-${name}`);
}

async function countRows(table: string): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
  return Number(row?.n ?? 0);
}

function dirEntries(path: string): string[] {
  if (!existsSync(path)) return [];
  return readdirSync(path);
}

async function runImport(
  plan: PlanData,
  sourcePath: string,
  fileName: string,
  dest: string,
  extra: Partial<Parameters<typeof importSopFromPath>[2]> = {},
): Promise<SopImportOutcome> {
  return importSopFromPath(
    db,
    plan,
    { sourcePath, fileName, destDir: dest, ...extra },
    nodeAdapter,
  );
}

const fixtureA = buildParagraphEpub({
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

const fixtureB = buildParagraphEpub({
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

const planAB = miniPlan([
  { section: 1, day: 1, ref: 'PP 1-2a' },
  { section: 1, day: 2, ref: 'PP 2b-3' },
  { section: 1, day: 3, ref: 'PP 1a, b' },
  { section: 1, day: 4, ref: 'PP 9-10' },
  { section: 1, day: 5, ref: 'PP 1-1' },
  { section: 1, day: 6, ref: 'PP 2c-e' },
]);

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'lampstand-sop-'));
  db = new NodeSqlDb(':memory:');
  await migrate(db);
});

afterEach(() => {
  db.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('SOP filename helpers and code inference', () => {
  it('recognizes .epub case-insensitively and sanitizes names', () => {
    expect(isSupportedSopFileName('en_PP.epub')).toBe(true);
    expect(isSupportedSopFileName('BOOK.EPUB')).toBe(true);
    expect(isSupportedSopFileName('book.pdf')).toBe(false);
    expect(isSupportedSopFileName('epub')).toBe(false);

    expect(sanitizeSopFileName('../../evil.epub')).toBe('evil.epub');
    expect(sanitizeSopFileName('..\\..\\evil.epub')).toBe('evil.epub');
    expect(sanitizeSopFileName('...hidden.epub')).toBe('hidden.epub');
    expect(sanitizeSopFileName('My Book (1).epub')).toBe('My_Book__1_.epub');
    expect(sanitizeSopFileName('noextension')).toBe('noextension.epub');
    expect(sanitizeSopFileName('')).toBe('sop.epub');
  });

  it('infers the book code from the file name or the OPF title', () => {
    expect(inferSopCodeFromFileName('en_PP.epub')).toBe('PP');
    expect(inferSopCodeFromFileName('en_COL.epub')).toBe('COL');
    expect(inferSopCodeFromFileName('C:\\books\\en_PK.epub')).toBe('PK');
    expect(inferSopCodeFromFileName('en_DA_v2.epub')).toBe('DA');
    expect(inferSopCodeFromFileName('MB.epub')).toBe('MB');
    expect(inferSopCodeFromFileName('patriarchs-and-prophets.epub')).toBeNull();

    expect(inferSopCodeFromTitle('Patriarchs and Prophets')).toBe('PP');
    expect(inferSopCodeFromTitle('Prophets and Kings')).toBe('PK');
    expect(inferSopCodeFromTitle('Steps to Christ')).toBe('SC');
    expect(inferSopCodeFromTitle('The Desire of Ages')).toBe('DA');
    expect(inferSopCodeFromTitle('Thoughts From the Mount of Blessing')).toBe('MB');
    expect(inferSopCodeFromTitle("Christ's Object Lessons")).toBe('COL');
    expect(inferSopCodeFromTitle('Christ’s Object Lessons')).toBe('COL');
    expect(inferSopCodeFromTitle('Mystery Volume')).toBeNull();
    expect(inferSopCodeFromTitle(null)).toBeNull();
  });
});

describe('SOP import persistence, editions and rebuilds', () => {
  it('imports a synthetic PP edition and persists book, paragraphs, lookup and ranges', async () => {
    const source = writeFile('en_PP.epub', fixtureA);
    const progressBefore = await (async () => {
      await db.runAsync(
        `INSERT INTO progress (section, day, bible_done_at, sop_done_at, day_completed_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        1,
        1,
        null,
        '2026-12-30T10:00:00.000Z',
        '2026-12-30T10:00:00.000Z',
        '2026-12-30T10:00:00.000Z',
      );
      await db.runAsync(
        'INSERT INTO progress_event (section, day, category, action, at) VALUES (?, ?, ?, ?, ?)',
        1,
        1,
        'sop',
        'check',
        '2026-12-30T10:00:00.000Z',
      );
      return getProgress(db, 1, 1);
    })();

    const outcome = await runImport(planAB, source, 'en_PP.epub', destDir('A'));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.status).toBe('imported');
    expect(outcome.active).toBe(true);

    const book = outcome.book;
    expect(book.code).toBe('PP');
    expect(book.title).toBe('Patriarchs and Prophets');
    expect(book.epub_title).toBe('Patriarchs and Prophets');
    expect(book.file_name).toBe('en_PP.epub');
    expect(book.sha256).toBe(createHash('sha256').update(fixtureA).digest('hex'));
    expect(book.paragraph_count).toBe(6);
    expect(book.page_min).toBe(1);
    expect(book.page_max).toBe(3);
    expect(book.is_active).toBe(1);
    expect(JSON.parse(book.intro_pages_json ?? '[]')).toEqual([]);
    expect(existsSync(join(destDir('A'), 'en_PP.epub'))).toBe(true);
    expect(dirEntries(destDir('A'))).toEqual(['en_PP.epub']);

    const paragraphs = await getSopParagraphs(db, book.id);
    expect(paragraphs.length).toBe(6);
    expect(paragraphs.map((p) => p.text)).toEqual([
      'A1 one',
      'A1 two',
      'A2 one',
      'A2 two',
      'A2 three',
      'A3 one',
    ]);
    expect(paragraphs.map((p) => `${p.page_label}${p.letter}`)).toEqual([
      '1a',
      '1b',
      '2a',
      '2b',
      '2c',
      '3a',
    ]);
    expect(paragraphs[0].chapter).toBe('Chapter 1');
    expect(paragraphs[0].para_index_on_page).toBe(0);

    const lookup = await getSopLookupMeta(db, book.id);
    expect(lookup?.pageLabels).toEqual(['1', '2', '3']);
    expect(lookup?.endPages).toEqual(['1', '1', '2', '2', '2', '3']);

    const day1 = (await getSopRangesForDay(db, 1, 1))[0];
    expect(day1).toMatchObject({
      section: 1,
      day: 1,
      ord: 0,
      book_code: 'PP',
      raw_span: 'PP 1-2a',
      start_seq: 0,
      end_seq: 2,
      start_page: '1',
      end_page: '2',
    });
    expect(JSON.parse(day1.issues_json)).toEqual([]);

    const day2 = (await getSopRangesForDay(db, 1, 2))[0];
    expect([day2.start_seq, day2.end_seq]).toEqual([3, 5]);

    const day3 = (await getSopRangesForDay(db, 1, 3))[0];
    expect([day3.start_seq, day3.end_seq]).toEqual([0, 1]);
    expect(day3.issues_json).toContain('letter_list');

    const day4 = (await getSopRangesForDay(db, 1, 4))[0];
    expect(day4.start_seq).toBeNull();
    expect(day4.end_seq).toBeNull();
    const day4Issues = JSON.parse(day4.issues_json) as Array<{ kind: string }>;
    expect(day4Issues.filter((i) => i.kind === 'out_of_range_page').length).toBe(2);

    const day5 = (await getSopRangesForDay(db, 1, 5))[0];
    expect([day5.start_seq, day5.end_seq]).toEqual([0, 1]);

    const day6 = (await getSopRangesForDay(db, 1, 6))[0];
    expect([day6.start_seq, day6.end_seq]).toEqual([4, 4]);
    expect(day6.issues_json).toContain('end_letter_missing_clamped_page_last');

    // Import must never touch progress.
    expect(await getProgress(db, 1, 1)).toEqual(progressBefore);
    expect((await listEvents(db, 1, 1)).length).toBe(1);
  });

  it('handles a second edition, active switching, rebuilds and duplicates without touching progress', async () => {
    await db.runAsync(
      `INSERT INTO progress (section, day, bible_done_at, sop_done_at, day_completed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      1,
      1,
      null,
      '2026-12-30T10:00:00.000Z',
      '2026-12-30T10:00:00.000Z',
      '2026-12-30T10:00:00.000Z',
    );
    await db.runAsync(
      'INSERT INTO progress_event (section, day, category, action, at) VALUES (?, ?, ?, ?, ?)',
      1,
      1,
      'sop',
      'check',
      '2026-12-30T10:00:00.000Z',
    );
    const progressBefore = await getProgress(db, 1, 1);
    const eventsBefore = await listEvents(db, 1, 1);

    const sourceA = writeFile('en_PP.epub', fixtureA);
    const sourceB = writeFile('en_PP_v2.epub', fixtureB);
    const first = await runImport(planAB, sourceA, 'en_PP.epub', destDir('editions'));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const bookA = first.book;

    const second = await runImport(planAB, sourceB, 'en_PP_v2.epub', destDir('editions'));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.status).toBe('imported');
    const bookB = second.book;
    expect(bookB.id).not.toBe(bookA.id);
    expect(bookB.sha256).not.toBe(bookA.sha256);
    expect(bookB.paragraph_count).toBe(8);

    const books = await listSopBooks(db);
    expect(books.length).toBe(2);
    expect(books.find((b) => b.id === bookA.id)?.is_active).toBe(0);
    expect(books.find((b) => b.id === bookB.id)?.is_active).toBe(1);
    expect((await getActiveSopBook(db, 'PP'))?.id).toBe(bookB.id);
    // Both editions' paragraphs are retained.
    expect(await countRows('sop_paragraph')).toBe(14);

    // Ranges were rebuilt against edition B.
    const bDay1 = (await getSopRangesForDay(db, 1, 1))[0];
    expect([bDay1.start_seq, bDay1.end_seq]).toEqual([0, 3]);
    const bDay2 = (await getSopRangesForDay(db, 1, 2))[0];
    expect([bDay2.start_seq, bDay2.end_seq]).toEqual([4, 7]);
    const bDay5 = (await getSopRangesForDay(db, 1, 5))[0];
    expect([bDay5.start_seq, bDay5.end_seq]).toEqual([0, 2]);
    const bDay6 = (await getSopRangesForDay(db, 1, 6))[0];
    expect([bDay6.start_seq, bDay6.end_seq]).toEqual([5, 5]);
    expect(bDay6.issues_json).toContain('end_letter_missing_clamped_page_last');
    const bDay3 = (await getSopRangesForDay(db, 1, 3))[0];
    expect([bDay3.start_seq, bDay3.end_seq]).toEqual([0, 1]);

    // Switch back to edition A -> ranges rebuild for A.
    await setActiveSopEdition(db, planAB, 'PP', bookA.id);
    expect((await getActiveSopBook(db, 'PP'))?.id).toBe(bookA.id);
    const aDay2 = (await getSopRangesForDay(db, 1, 2))[0];
    expect([aDay2.start_seq, aDay2.end_seq]).toEqual([3, 5]);
    const aDay5 = (await getSopRangesForDay(db, 1, 5))[0];
    expect([aDay5.start_seq, aDay5.end_seq]).toEqual([0, 1]);

    // Duplicate re-import of A while A is active: no new row, no re-activation side effects.
    await setActiveSopEdition(db, planAB, 'PP', bookB.id);
    const duplicate = await runImport(planAB, sourceA, 'en_PP.epub', destDir('editions'));
    expect(duplicate.ok).toBe(true);
    if (!duplicate.ok) return;
    expect(duplicate.status).toBe('duplicate');
    expect(duplicate.book.id).toBe(bookA.id);
    expect(duplicate.active).toBe(false);
    expect(await countRows('sop_book')).toBe(2);
    expect((await getActiveSopBook(db, 'PP'))?.id).toBe(bookB.id);
    // Only the two final files remain in the dest dir (no temp leftovers).
    expect(dirEntries(destDir('editions')).sort()).toEqual(['en_PP.epub', 'en_PP_v2.epub']);
    const stillB = (await getSopRangesForDay(db, 1, 1))[0];
    expect([stillB.start_seq, stillB.end_seq]).toEqual([0, 3]);

    // Progress and event history survived every import/switch/rebuild.
    expect(await getProgress(db, 1, 1)).toEqual(progressBefore);
    expect(await listEvents(db, 1, 1)).toEqual(eventsBefore);
  });

  it('asks for the book code when it cannot be inferred, then imports with the picked code', async () => {
    const fixture = buildEpubFixture({
      title: 'Mystery Volume',
      pageMapLabels: ['1'],
      docs: [
        {
          name: 'content.xhtml',
          body: `<h2>Chapter 1</h2><p>${pageBreak('1')}Mystery text</p>`,
        },
      ],
    });
    const source = writeFile('mystery.epub', fixture);
    const plan = miniPlan([{ section: 1, day: 1, ref: 'PP 1-1' }]);

    const unknown = await runImport(plan, source, 'mystery.epub', destDir('unknown'));
    expect(unknown.ok).toBe(false);
    if (unknown.ok) return;
    expect(unknown.reason).toBe('sop_unknown_book_code');
    expect(unknown.needsCode).toBe(true);
    expect(unknown.detectedTitle).toBe('Mystery Volume');
    expect(await countRows('sop_book')).toBe(0);
    expect(dirEntries(destDir('unknown'))).toEqual([]);

    const invalid = await runImport(plan, source, 'mystery.epub', destDir('invalid'), {
      code: 'ZZ',
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.reason).toBe('sop_invalid_book_code');

    const picked = await runImport(plan, source, 'mystery.epub', destDir('picked'), {
      code: 'pp',
    });
    expect(picked.ok).toBe(true);
    if (!picked.ok) return;
    expect(picked.book.code).toBe('PP');
    expect(picked.book.title).toBe('Mystery Volume');
    expect(picked.book.epub_title).toBe('Mystery Volume');
    const range = (await getSopRangesForDay(db, 1, 1))[0];
    expect([range.start_seq, range.end_seq]).toEqual([0, 0]);
  });

  it('resolves mixed-book days per span and keeps other spans when a book is not yet imported', async () => {
    const daFixture = buildParagraphEpub({
      code: 'DA',
      title: 'The Desire of Ages',
      paragraphs: [
        { page: '298', text: 'DA 298 a' },
        { page: '298', text: 'DA 298 b' },
        { page: '299', text: 'DA 299 a' },
        { page: '299', text: 'DA 299 b' },
        { page: '299', text: 'DA 299 c' },
      ],
    });
    const mbFixture = buildParagraphEpub({
      code: 'MB',
      title: 'Thoughts From the Mount of Blessing',
      paragraphs: [
        { page: 'vii', text: 'MB vii' },
        { page: 'viii', text: 'MB viii' },
        { page: '1', text: 'MB 1' },
        { page: '5', text: 'MB 5 a' },
        { page: '5', text: 'MB 5 b' },
      ],
    });
    const sourceDa = writeFile('en_DA.epub', daFixture);
    const sourceMb = writeFile('en_MB.epub', mbFixture);
    const plan = miniPlan([{ section: 3, day: 70, ref: 'DA 298-299c; MB vii, viii, 1-5' }]);

    const daImport = await runImport(plan, sourceDa, 'en_DA.epub', destDir('mixed'));
    expect(daImport.ok).toBe(true);
    if (!daImport.ok) return;
    const daBook = daImport.book;

    let ranges = await getSopRangesForDay(db, 3, 70);
    expect(ranges.length).toBe(2);
    expect(ranges[0]).toMatchObject({
      ord: 0,
      book_code: 'DA',
      raw_span: 'DA 298-299c',
      start_seq: 0,
      end_seq: 4,
      start_page: '298',
      end_page: '299',
    });
    expect(ranges[1].ord).toBe(1);
    expect(ranges[1].book_code).toBe('MB');
    expect(ranges[1].raw_span).toBe('MB vii, viii, 1-5');
    expect(ranges[1].start_seq).toBeNull();
    expect(ranges[1].end_seq).toBeNull();
    const mbPendingIssues = JSON.parse(ranges[1].issues_json) as Array<{
      kind: string;
      severity?: string;
    }>;
    expect(mbPendingIssues.some((i) => i.kind === 'book_not_available')).toBe(true);

    const pendingReport = await buildSopQaReport(db, plan);
    expect(pendingReport.totalDays).toBe(1);
    expect(pendingReport.unresolvedDays).toBe(1);
    expect(pendingReport.issueDays).toBe(1);
    expect(pendingReport.books.map((b) => b.code)).toEqual(['DA']);
    expect(pendingReport.books[0].coveredParagraphs).toBe(5);

    const mbImport = await runImport(plan, sourceMb, 'en_MB.epub', destDir('mixed'));
    expect(mbImport.ok).toBe(true);

    ranges = await getSopRangesForDay(db, 3, 70);
    expect(ranges.length).toBe(2);
    // The DA span is still resolved against the active DA edition.
    expect(ranges[0]).toMatchObject({
      book_code: 'DA',
      start_seq: 0,
      end_seq: 4,
    });
    expect(ranges[1]).toMatchObject({
      book_code: 'MB',
      start_seq: 0,
      end_seq: 4,
      start_page: 'vii',
      end_page: '5',
    });
    const mbIssues = JSON.parse(ranges[1].issues_json) as Array<{
      kind: string;
      severity?: string;
    }>;
    expect(mbIssues.some((i) => i.kind === 'page_list' && i.severity === 'note')).toBe(true);
    expect(mbIssues.some((i) => i.severity === 'issue')).toBe(false);

    const finalReport = await buildSopQaReport(db, plan);
    expect(finalReport.totalDays).toBe(1);
    expect(finalReport.okDays).toBe(1);
    expect(finalReport.issueDays).toBe(0);
    expect(finalReport.unresolvedDays).toBe(0);
    expect(finalReport.books.map((b) => `${b.code}:${b.coveredParagraphs}/${b.totalParagraphs}`)).toEqual([
      'DA:5/5',
      'MB:5/5',
    ]);
    expect(listSopQaIssueDays(finalReport)).toEqual([]);
    expect((await getActiveSopBook(db, 'DA'))?.id).toBe(daBook.id);
  });

  it('leaves no rows and no files behind for every rejection path', async () => {
    const plan = miniPlan([{ section: 1, day: 1, ref: 'PP 1-1' }]);
    const validFixture = buildEpubFixture({ pageMapLabels: ['1', '2'] });
    const entityDoc = `<?xml version="1.0"?>
<!DOCTYPE html [ <!ENTITY lol "lol"> <!ENTITY lol1 "&lol;&lol;"> ]>
<html xmlns="http://www.w3.org/1999/xhtml"><body><p><span epub:type="pagebreak" title="1">[1]</span>&lol1;</p></body></html>`;
    const cases: Array<{
      label: string;
      fixture: Uint8Array | string;
      fileName: string;
      extra?: Partial<Parameters<typeof importSopFromPath>[2]>;
      reason: string;
    }> = [
      {
        label: 'unsupported extension',
        fixture: 'plain text',
        fileName: 'notes.txt',
        reason: 'sop_unsupported_file',
      },
      {
        label: 'bad mimetype',
        fixture: buildEpubFixture({ mimetypeContent: 'application/zip', pageMapLabels: ['1', '2'] }),
        fileName: 'en_PP.epub',
        reason: 'epub_bad_mimetype',
      },
      {
        label: 'zip bomb',
        fixture: buildEpubFixture({
          pageMapLabels: ['1', '2'],
          extra: { 'OEBPS/bomb.bin': new Uint8Array(2_000_000) },
        }),
        fileName: 'en_PP.epub',
        reason: 'epub_ratio_exceeded',
      },
      {
        label: 'encrypted flag',
        fixture: setZipEntryFlags(validFixture, 'OEBPS/content.xhtml', 0x0001),
        fileName: 'en_PP.epub',
        reason: 'epub_encrypted',
      },
      {
        label: 'traversal entry',
        fixture: buildEpubFixture({
          pageMapLabels: ['1', '2'],
          extra: { '../../../sdcard/x.xhtml': '<p>x</p>' },
        }),
        fileName: 'en_PP.epub',
        reason: 'epub_traversal_path',
      },
      {
        label: 'no page markers',
        fixture: buildEpubFixture({
          docs: [{ name: 'content.xhtml', body: '<h2>Chapter</h2><p>No markers here.</p>' }],
        }),
        fileName: 'en_PP.epub',
        reason: 'epub_no_pagebreaks',
      },
      {
        label: 'too large (override)',
        fixture: validFixture,
        fileName: 'en_PP.epub',
        extra: { limits: { maxFileBytes: 50 } },
        reason: 'epub_too_large',
      },
      {
        label: 'entity declaration',
        fixture: buildEpubFixture({
          pageMapLabels: ['1'],
          replace: { 'OEBPS/content.xhtml': entityDoc },
        }),
        fileName: 'en_PP.epub',
        reason: 'epub_unsafe_xml',
      },
      {
        label: 'malformed XHTML',
        fixture: buildEpubFixture({
          pageMapLabels: ['1'],
          replace: {
            'OEBPS/content.xhtml':
              '<html><body><p><span epub:type="pagebreak" title="1">[1]</span>Broken <em>nesting</p></em></body></html>',
          },
        }),
        fileName: 'en_PP.epub',
        reason: 'epub_invalid_xml',
      },
    ];

    let index = 0;
    for (const testCase of cases) {
      index += 1;
      const source = writeFile(`case-${index}.bin`, testCase.fixture);
      const dest = destDir(`reject-${index}`);
      const outcome = await runImport(plan, source, testCase.fileName, dest, testCase.extra);
      expect(outcome.ok, testCase.label).toBe(false);
      if (outcome.ok) continue;
      expect(outcome.reason, testCase.label).toBe(testCase.reason as typeof outcome.reason);
      expect(outcome.message.length, testCase.label).toBeGreaterThan(0);
      expect(await countRows('sop_book'), testCase.label).toBe(0);
      expect(await countRows('sop_paragraph'), testCase.label).toBe(0);
      expect(await countRows('sop_range'), testCase.label).toBe(0);
      expect(dirEntries(dest), testCase.label).toEqual([]);
    }

    // Missing source file is reported as unreadable and leaves nothing.
    const missing = await runImport(
      plan,
      join(tempDir, 'does-not-exist.epub'),
      'en_PP.epub',
      destDir('missing'),
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.reason).toBe('sop_file_unreadable');
    expect(await countRows('sop_book')).toBe(0);
  });

  it('imports the real en_PP.epub against the bundled plan (S1 golden ranges + QA)', async () => {
    const plan = JSON.parse(
      readFileSync(join(ROOT, 'assets', 'plan', 'plan.json'), 'utf8'),
    ) as PlanData;
    const source = join(REAL_DIR, 'en_PP.epub');
    const dest = destDir('real-pp');

    const outcome = await runImport(plan, source, 'en_PP.epub', dest);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const book = outcome.book;
    expect(book.code).toBe('PP');
    expect(book.title).toBe('Patriarchs and Prophets');
    expect(book.paragraph_count).toBe(2368);
    expect(book.page_min).toBe(18);
    expect(book.page_max).toBe(764);
    expect(book.is_active).toBe(1);
    expect(JSON.parse(book.intro_pages_json ?? '[]')).toEqual([
      19, 20, 21, 22, 23, 24, 25, 26, 27, 28,
    ]);
    expect(await countRows('sop_paragraph')).toBe(2368);

    const ranges = await listSopRanges(db);
    expect(ranges.length).toBe(208);
    expect(ranges.every((r) => r.section === 1)).toBe(true);
    expect(ranges.every((r) => r.start_seq !== null && r.end_seq !== null)).toBe(true);
    expect(ranges.every((r) => JSON.parse(r.issues_json).every((i: { severity?: string }) => i.severity === 'note'))).toBe(true);

    const day1 = (await getSopRangesForDay(db, 1, 1))[0];
    expect(day1).toMatchObject({
      book_code: 'PP',
      raw_span: 'PP Introduction xiii-xvii,b',
      start_seq: 6,
      end_seq: 16,
      start_page: '19',
      end_page: '23',
    });
    expect(day1.issues_json).toContain('intro_alias');
    const day2 = (await getSopRangesForDay(db, 1, 2))[0];
    expect([day2.start_seq, day2.end_seq]).toEqual([17, 31]);

    const report = await buildSopQaReport(db, plan);
    const s1 = report.sections.find((s) => s.section === 1)!;
    expect(s1.totalDays).toBe(208);
    expect(s1.okDays).toBe(208);
    expect(s1.issueDays).toBe(0);
    expect(s1.unresolvedDays).toBe(0);
    expect(s1.spans).toBe(208);
    expect(s1.resolvedSpans).toBe(208);
    const coverage = report.books.find((b) => b.code === 'PP')!;
    expect(coverage.coveredParagraphs).toBe(2330);
    expect(coverage.totalParagraphs).toBe(2368);
    expect(coverage.pageRange).toBe('18–764');
    // S2/S3 have no SOP book imported yet -> unresolved, not ok.
    expect(report.sections.find((s) => s.section === 2)!.unresolvedDays).toBe(201);
    expect(report.sections.find((s) => s.section === 3)!.unresolvedDays).toBe(260);
    const issueDays = listSopQaIssueDays(report);
    expect(issueDays.length).toBe(201 + 260);
  });
});
