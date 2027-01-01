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
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeSqlDb } from './helpers/nodeDb';
import { migrate } from '../src/db/migrate';
import type { PlanData } from '../src/domain/types';
import {
  importSopFromPath,
  type EpubImportAdapter,
} from '../src/import/importEpub';
import { buildSopQaReport, listSopQaIssueDays } from '../src/import/sopQa';
import {
  getActiveSopBook,
  getSopLookupMeta,
  getSopParagraphRange,
  getSopRangesForDay,
  listActiveSopBooks,
  listSopRanges,
} from '../src/repositories/sopRepository';
import { FIXTURES_DIR } from './helpers/fixtureDir';

const REAL_DIR = FIXTURES_DIR;
const ROOT = join(__dirname, '..');
const CODES = ['PP', 'PK', 'SC', 'DA', 'MB', 'COL'] as const;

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

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'lampstand-sop-golden-'));
  db = new NodeSqlDb(':memory:');
  await migrate(db);
});

afterEach(() => {
  db.close();
  rmSync(tempDir, { recursive: true, force: true });
});

async function countRows(table: string): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
  return Number(row?.n ?? 0);
}

describe('SOP DB golden: all six real EPUBs imported against the bundled plan', () => {
  it('matches the S1/S2/S3 golden counts, issue days and coverage', async () => {
    const plan = JSON.parse(
      readFileSync(join(ROOT, 'assets', 'plan', 'plan.json'), 'utf8'),
    ) as PlanData;
    const dest = join(tempDir, 'sops');

    const results = [];
    for (const code of CODES) {
      const source = join(REAL_DIR, `en_${code}.epub`);
      const outcome = await importSopFromPath(
        db,
        plan,
        { sourcePath: source, fileName: `en_${code}.epub`, destDir: dest },
        nodeAdapter,
      );
      expect(outcome.ok, `${code} import`).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.status).toBe('imported');
      expect(outcome.book.code).toBe(code);
      expect(outcome.active).toBe(true);
      results.push(outcome.book);
    }

    // Book rows.
    expect(results.map((b) => b.paragraph_count)).toEqual([2368, 2025, 282, 2701, 421, 1137]);
    expect(results.map((b) => `${b.code}:${b.page_min}-${b.page_max}`)).toEqual([
      'PP:18-764',
      'PK:10-733',
      'SC:6-126',
      'DA:18-835',
      'MB:1-152',
      'COL:8-421',
    ]);
    for (const book of results) {
      expect(book.is_active).toBe(1);
      expect(book.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(results[4].epub_title).toBe('Thoughts From the Mount of Blessing');
    expect(results[5].epub_title).toBe('Christ’s Object Lessons');

    // Stored rows.
    expect(await countRows('sop_paragraph')).toBe(8934);
    expect(await countRows('sop_range')).toBe(693);
    const allRanges = await listSopRanges(db);
    const perSection = new Map<number, number>();
    for (const range of allRanges) {
      perSection.set(range.section, (perSection.get(range.section) ?? 0) + 1);
    }
    expect(perSection.get(1)).toBe(208);
    expect(perSection.get(2)).toBe(201);
    expect(perSection.get(3)).toBe(284);
    expect(allRanges.every((r) => r.start_seq !== null && r.end_seq !== null)).toBe(true);

    // Page-map lookup metadata survived the round trip (MB roman front matter included).
    const mbBook = await getActiveSopBook(db, 'MB');
    expect(mbBook).not.toBeNull();
    if (mbBook) {
      const meta = await getSopLookupMeta(db, mbBook.id);
      expect(meta?.pageLabels.slice(0, 6)).toEqual(['vi', 'vii', 'viii', 'ix', '1', '2']);
      expect(meta?.pageLabels.length).toBe(156);
      expect(meta?.endPages.length).toBe(421);
    }
    const ppBook = await getActiveSopBook(db, 'PP');
    if (ppBook) {
      const meta = await getSopLookupMeta(db, ppBook.id);
      expect(meta?.pageLabels.length).toBe(747);
      expect(meta?.pageLabels[0]).toBe('18');
      expect(meta?.endPages.length).toBe(2368);
    }

    // S3 day 70 page-list span and DA span.
    const day70 = await getSopRangesForDay(db, 3, 70);
    expect(day70.map((r) => `${r.ord}:${r.book_code}`)).toEqual(['0:DA', '1:MB']);
    expect(day70[0]).toMatchObject({
      raw_span: 'DA 298-299c',
      start_page: '298',
      end_page: '299',
    });
    expect(day70[1]).toMatchObject({
      raw_span: 'MB vii, viii, 1-5',
      start_page: 'vii',
      end_page: '5',
    });
    expect(day70[1].start_seq).not.toBeNull();
    expect(day70[1].end_seq).not.toBeNull();
    expect(day70[1].issues_json).toContain('page_list');
    expect(JSON.parse(day70[1].issues_json)).toEqual([
      { kind: 'page_list', severity: 'note' },
    ]);

    // S2 day 143: single paragraph spanning pp. 405-406 ("For more than a decade...").
    const pkBook = await getActiveSopBook(db, 'PK');
    expect(pkBook).not.toBeNull();
    const day143 = (await getSopRangesForDay(db, 2, 143))[0];
    expect(day143.start_seq).toBe(day143.end_seq);
    expect(day143.start_page).toBe('405');
    expect(day143.end_page).toBe('406');
    if (pkBook && day143.start_seq !== null && day143.end_seq !== null) {
      const paragraphs = await getSopParagraphRange(
        db,
        pkBook.id,
        day143.start_seq,
        day143.end_seq,
      );
      expect(paragraphs.length).toBe(1);
      expect(paragraphs[0].page_label).toBe('405');
      expect(
        paragraphs[0].text.startsWith(
          'For more than a decade following the celebration of the Passover',
        ),
      ).toBe(true);
    }

    // S1 intro days 1-2.
    const s1d1 = (await getSopRangesForDay(db, 1, 1))[0];
    expect([s1d1.start_seq, s1d1.end_seq]).toEqual([6, 16]);
    expect([s1d1.start_page, s1d1.end_page]).toEqual(['19', '23']);
    expect(s1d1.issues_json).toContain('intro_alias');
    const s1d2 = (await getSopRangesForDay(db, 1, 2))[0];
    expect([s1d2.start_seq, s1d2.end_seq]).toEqual([17, 31]);

    // QA report.
    const report = await buildSopQaReport(db, plan);
    expect(report.totalDays).toBe(669);
    expect(report.totalSpans).toBe(693);
    expect(report.resolvedSpans).toBe(693);
    expect(report.unresolvedDays).toBe(0);
    expect(report.issueDays).toBe(2);
    expect(report.okDays).toBe(667);

    const s1 = report.sections.find((s) => s.section === 1)!;
    expect([s1.totalDays, s1.okDays, s1.issueDays, s1.unresolvedDays]).toEqual([208, 208, 0, 0]);
    const s2 = report.sections.find((s) => s.section === 2)!;
    expect([s2.totalDays, s2.okDays, s2.issueDays, s2.unresolvedDays]).toEqual([201, 200, 1, 0]);
    const s3 = report.sections.find((s) => s.section === 3)!;
    expect([s3.totalDays, s3.okDays, s3.issueDays, s3.unresolvedDays]).toEqual([260, 259, 1, 0]);
    expect([s1.spans, s2.spans, s3.spans]).toEqual([208, 201, 284]);

    const issueDays = listSopQaIssueDays(report);
    expect(issueDays.map((d) => `${d.section}:${d.day}`)).toEqual(['2:172', '3:170']);
    const day172 = issueDays[0];
    expect(day172.anchorAdjusted).toBe(true);
    expect(day172.resolved).toBe(true);
    expect(day172.issues.some((line) => line.includes('PK: end_letter_missing_clamped_page_last'))).toBe(true);
    expect(day172.issues.some((line) => line.includes('page 463 has abcd'))).toBe(true);
    expect(day172.issues.some((line) => line.includes('asked for "e"'))).toBe(true);
    const day170 = issueDays[1];
    expect(day170.anchorAdjusted).toBe(true);
    expect(day170.issues.some((line) => line.includes('COL: end_letter_missing_clamped_page_last'))).toBe(true);
    expect(day170.issues.some((line) => line.includes('page 165 has abc'))).toBe(true);

    // Coverage per book + page ranges.
    const coverage = new Map(report.books.map((b) => [b.code, b]));
    expect(report.books.map((b) => b.code)).toEqual(['COL', 'DA', 'MB', 'PK', 'PP', 'SC']);
    const expectCoverage = (code: string, covered: number, total: number, pageRange: string) => {
      const book = coverage.get(code)!;
      expect(`${code}:${book.coveredParagraphs}/${book.totalParagraphs}/${book.pageRange}`).toBe(
        `${code}:${covered}/${total}/${pageRange}`,
      );
    };
    expectCoverage('PP', 2330, 2368, '18–764');
    expectCoverage('PK', 2001, 2025, '10–733');
    expectCoverage('SC', 276, 282, '6–126');
    expectCoverage('DA', 2693, 2701, '18–835');
    expectCoverage('MB', 415, 421, 'vi–152');
    expectCoverage('COL', 1111, 1137, '8–421');

    // One active edition per code; all six active.
    const activeBooks = await listActiveSopBooks(db);
    expect(activeBooks.map((b) => b.code)).toEqual(['COL', 'DA', 'MB', 'PK', 'PP', 'SC']);
  }, 60000);
});
