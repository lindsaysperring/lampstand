import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeSqlDb } from './helpers/nodeDb';
import { loadVerseIndex } from '../src/parsers/bibleValidate';
import type { VerseIndex } from '../src/parsers/bibleValidate';
import { parseBibleRef } from '../src/parsers/bibleRefParser';
import { buildBibleQaReport } from '../src/import/bibleQa';
import type { BibleQaReport, BibleSectionQa } from '../src/import/bibleQa';
import type { PlanData } from '../src/domain/types';
import { fixturePath } from './helpers/fixtureDir';

const GOLDEN_PATH = fixturePath('NIV_11_1_.SQLite3');
if (!existsSync(GOLDEN_PATH)) {
  throw new Error(
    'Golden Bible module not found at ' +
      GOLDEN_PATH +
      '. The golden test requires the real NIV MyBible sample.',
  );
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const plan = JSON.parse(readFileSync(join(ROOT, 'assets', 'plan', 'plan.json'), 'utf8')) as PlanData;

let moduleDb: NodeSqlDb;
let index: VerseIndex;
let report: BibleQaReport;

function section(reportData: BibleQaReport, sectionNumber: number): BibleSectionQa {
  const found = reportData.sections.find((s) => s.section === sectionNumber);
  if (!found) throw new Error(`Missing section ${sectionNumber}`);
  return found;
}

beforeAll(async () => {
  moduleDb = new NodeSqlDb(GOLDEN_PATH, { readOnly: true });
  index = await loadVerseIndex(moduleDb);
  report = buildBibleQaReport(plan, index);
});

afterAll(() => {
  moduleDb.close();
});

describe('golden NIV MyBible module against bundled plan', () => {
  it('has the golden NIV module available', () => {
    expect(existsSync(GOLDEN_PATH)).toBe(true);
  });

  it('loads all 31102 verses into the index', () => {
    expect(index.totalVerses).toBe(31102);
  });

  it('reports section 1 (247 days, 347 ranges, 11871 verses) fully ok', () => {
    const s1 = section(report, 1);
    expect(s1.totalDays).toBe(247);
    expect(s1.okDays).toBe(247);
    expect(s1.issueDays).toBe(0);
    expect(s1.days.reduce((sum, d) => sum + d.rangeCount, 0)).toBe(347);
    expect(s1.days.reduce((sum, d) => sum + d.verseCount, 0)).toBe(11871);
    for (const day of s1.days) {
      expect(day.status).toBe('ok');
      expect(day.issues).toEqual([]);
    }
  });

  it('reports section 2 (245 days) fully ok', () => {
    const s2 = section(report, 2);
    expect(s2.totalDays).toBe(245);
    expect(s2.okDays).toBe(245);
    expect(s2.issueDays).toBe(0);
  });

  it('reports section 3 (219 days) fully ok', () => {
    const s3 = section(report, 3);
    expect(s3.totalDays).toBe(219);
    expect(s3.okDays).toBe(219);
    expect(s3.issueDays).toBe(0);
  });

  it('reports 711/711 days ok overall with zero unresolved issues', () => {
    expect(report.totalDays).toBe(711);
    expect(report.okDays).toBe(711);
    expect(report.issueDays).toBe(0);
    let unresolved = 0;
    for (const s of report.sections) {
      for (const day of s.days) {
        if (day.issues.length > 0) unresolved += 1;
      }
    }
    expect(unresolved).toBe(0);
  });

  it('flags S3 day 178 separator typo as a note while staying ok', () => {
    const s3 = section(report, 3);
    const day = s3.days.find((d) => d.day === 178);
    expect(day).toBeDefined();
    if (!day) return;
    expect(day.ok).toBe(true);
    expect(day.status).toBe('ok');
    expect(day.rangeCount).toBe(3);
    expect(day.verseCount).toBeGreaterThan(0);
    expect(day.notes.some((n) => n.startsWith('source_separator_typo'))).toBe(true);
  });

  it('handles S2 day 186 with two ranges (Ezek 33-34 and Obadiah)', () => {
    const s2 = section(report, 2);
    const day = s2.days.find((d) => d.day === 186);
    expect(day).toBeDefined();
    if (!day) return;
    expect(day.ok).toBe(true);
    expect(day.rangeCount).toBe(2);
    expect(day.verseCount).toBeGreaterThan(0);
  });

  it('notes suffix normalization on S3 days 72 and 73 without failing them', () => {
    const s3 = section(report, 3);
    for (const dayNumber of [72, 73]) {
      const day = s3.days.find((d) => d.day === dayNumber);
      expect(day).toBeDefined();
      if (!day) continue;
      expect(day.ok).toBe(true);
      expect(day.issues).toEqual([]);
      expect(day.notes.length).toBeGreaterThan(0);
      expect(
        day.notes.some((n) => /suffix/i.test(n) || n.includes('verse_suffix')),
      ).toBe(true);
    }
  });

  it('parses every plan bible_ref with zero parser issues', () => {
    let parserIssues = 0;
    for (const s of plan.sections) {
      for (const d of s.days) {
        if (d.bible_ref.trim() === '') continue;
        parserIssues += parseBibleRef(d.bible_ref).issues.length;
      }
    }
    expect(parserIssues).toBe(0);
  });
});
