import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadEpubPackage } from '../src/import/epubZip';
import { parseEpubPackage, type EpubIndex } from '../src/parsers/epubParser';
import { buildSopLookup, resolveSopRef, type ResolvedSopSpan } from '../src/parsers/sopResolver';
import type { SopBookIndex } from '../src/parsers/sopResolver';
import type { PlanData, PlanDay } from '../src/domain/types';
import { FIXTURES_DIR } from './helpers/fixtureDir';

const ROOT = join(__dirname, '..');
const EPUB_DIR = FIXTURES_DIR;
const CODES = ['PP', 'PK', 'SC', 'DA', 'MB', 'COL'] as const;

function readEpub(code: string): Uint8Array {
  const path = join(EPUB_DIR, `en_${code}.epub`);
  try {
    return new Uint8Array(readFileSync(path));
  } catch {
    throw new Error(`Golden test fixture missing: ${path}`);
  }
}

function parseBook(code: string): EpubIndex {
  const loaded = loadEpubPackage(readEpub(code));
  if (!loaded.ok) throw new Error(`${code}: ${loaded.reason} ${loaded.detail ?? ''}`);
  return parseEpubPackage(loaded.package);
}

const indexes = new Map<string, EpubIndex>();
for (const code of CODES) indexes.set(code, parseBook(code));

const bookIndexes: SopBookIndex[] = CODES.map((code) => {
  const index = indexes.get(code)!;
  return {
    code,
    paragraphs: index.paragraphs,
    pageLabels: index.pageLabels,
    introPages: index.introPages,
  };
});
const lookup = buildSopLookup(bookIndexes);

const plan = JSON.parse(readFileSync(join(ROOT, 'assets', 'plan', 'plan.json'), 'utf8')) as PlanData;

function resolvedSpansForDay(section: number, day: number): ResolvedSopSpan[] {
  const sectionData = plan.sections.find((s) => s.section === section);
  const dayData: PlanDay | undefined = sectionData?.days.find((d) => d.day === day);
  if (!dayData || dayData.sop_ref.trim() === '') return [];
  return resolveSopRef(dayData.sop_ref, lookup).spans;
}

function unionCount(intervals: Array<[number, number]>): number {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let count = 0;
  let [curStart, curEnd] = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    const [start, end] = sorted[i];
    if (start <= curEnd + 1) {
      curEnd = Math.max(curEnd, end);
    } else {
      count += curEnd - curStart + 1;
      curStart = start;
      curEnd = end;
    }
  }
  count += curEnd - curStart + 1;
  return count;
}

interface SectionSummary {
  sopDays: number;
  resolvedDays: number;
  unresolvedDays: number;
  issueDays: number;
  spans: number;
  resolvedSpans: number;
  coverage: Record<string, number>;
  issueDayList: Array<{ day: number; kinds: string[] }>;
}

function summarizeSection(section: number): SectionSummary {
  const sectionData = plan.sections.find((s) => s.section === section)!;
  let sopDays = 0;
  let resolvedDays = 0;
  let unresolvedDays = 0;
  let issueDays = 0;
  let spans = 0;
  let resolvedSpans = 0;
  const intervals = new Map<string, Array<[number, number]>>();
  const issueDayList: Array<{ day: number; kinds: string[] }> = [];
  for (const dayData of sectionData.days) {
    if (dayData.sop_ref.trim() === '') continue;
    sopDays += 1;
    const result = resolveSopRef(dayData.sop_ref, lookup);
    let dayHasIssue = false;
    const kinds: string[] = [];
    for (const span of result.spans) {
      spans += 1;
      if (span.resolved && span.startSeq !== null && span.endSeq !== null) {
        resolvedSpans += 1;
        const list = intervals.get(span.book) ?? [];
        list.push([span.startSeq, span.endSeq]);
        intervals.set(span.book, list);
      }
      for (const issue of span.issues) {
        if (issue.severity === 'issue') {
          dayHasIssue = true;
          kinds.push(`${span.book}:${issue.kind}`);
        }
      }
    }
    if (result.resolved) resolvedDays += 1;
    else unresolvedDays += 1;
    if (dayHasIssue) {
      issueDays += 1;
      issueDayList.push({ day: dayData.day, kinds });
    }
  }
  const coverage: Record<string, number> = {};
  for (const [code, list] of intervals) coverage[code] = unionCount(list);
  return { sopDays, resolvedDays, unresolvedDays, issueDays, spans, resolvedSpans, coverage, issueDayList };
}

describe('EPUB parse golden', () => {
  it('parses the six supplied EPUBs with the expected paragraph/label/chapter counts', () => {
    const pp = indexes.get('PP')!;
    const pk = indexes.get('PK')!;
    const sc = indexes.get('SC')!;
    const da = indexes.get('DA')!;
    const mb = indexes.get('MB')!;
    const col = indexes.get('COL')!;

    expect(pp.paragraphs.length).toBe(2368);
    expect(pp.pageLabels.length).toBe(747);
    expect(pp.pageLabels[0]).toBe('18');
    expect(pp.pageLabels[pp.pageLabels.length - 1]).toBe('764');
    expect(pp.chapters.length).toBe(76);
    expect(pp.introPages).toEqual([19, 20, 21, 22, 23, 24, 25, 26, 27, 28]);
    expect(pp.introPagesValidated).toBe(true);

    expect(pk.paragraphs.length).toBe(2025);
    expect(pk.pageLabels.length).toBe(724);
    expect(sc.paragraphs.length).toBe(282);
    expect(sc.pageLabels.length).toBe(121);
    expect(da.paragraphs.length).toBe(2701);
    expect(da.pageLabels.length).toBe(818);
    expect(mb.paragraphs.length).toBe(421);
    expect(mb.pageLabels.length).toBe(156);
    expect(mb.pageLabels.slice(0, 6)).toEqual(['vi', 'vii', 'viii', 'ix', '1', '2']);
    expect(col.paragraphs.length).toBe(1137);
    expect(col.pageLabels.length).toBe(414);
  });

  it('resolves the PP golden (S1)', () => {
    const summary = summarizeSection(1);
    expect(summary.sopDays).toBe(208);
    expect(summary.resolvedDays).toBe(208);
    expect(summary.unresolvedDays).toBe(0);
    expect(summary.issueDays).toBe(0);
    expect(summary.issueDayList).toEqual([]);
    expect(summary.coverage.PP).toBe(2330);

    const d1 = resolveSopRef(
      plan.sections[0].days.find((d) => d.day === 1)!.sop_ref,
      lookup,
    );
    const d2 = resolveSopRef(
      plan.sections[0].days.find((d) => d.day === 2)!.sop_ref,
      lookup,
    );
    expect(d1.resolved).toBe(true);
    expect(d2.resolved).toBe(true);
    expect(d1.spans[0].startSeq).toBe(6);
    expect(d1.spans[0].endSeq).toBe(16);
    expect(d2.spans[0].startSeq).toBe(17);
    expect(d2.spans[0].endSeq).toBe(31);
    expect(d1.spans[0].issues.some((i) => i.kind === 'intro_alias' && i.severity === 'note')).toBe(true);
    expect(d2.spans[0].issues.some((i) => i.kind === 'intro_alias' && i.severity === 'note')).toBe(true);
  });

  it('resolves the PK golden (S2)', () => {
    const summary = summarizeSection(2);
    expect(summary.sopDays).toBe(201);
    expect(summary.resolvedDays).toBe(201);
    expect(summary.unresolvedDays).toBe(0);
    expect(summary.issueDays).toBe(1);
    expect(summary.issueDayList.map((d) => d.day)).toEqual([172]);
    expect(summary.coverage.PK).toBe(2001);

    const day172 = resolvedSpansForDay(2, 172);
    expect(day172[0].issues.map((i) => i.kind)).toContain('end_letter_missing_clamped_page_last');

    const day143 = resolvedSpansForDay(2, 143);
    const pkParagraphs = indexes.get('PK')!.paragraphs;
    const start = pkParagraphs[day143[0].startSeq!];
    const end = pkParagraphs[day143[0].endSeq!];
    expect(day143[0].resolved).toBe(true);
    expect(day143[0].startSeq).toBe(day143[0].endSeq);
    expect(start.page_label).toBe('405');
    expect(start.end_page_label).toBe('406');
    expect(start.text.startsWith('For more than a decade following the celebration of the Passover')).toBe(true);
    expect(end.seq).toBe(start.seq);
  });

  it('resolves the SC/DA/MB/COL golden (S3)', () => {
    const summary = summarizeSection(3);
    expect(summary.sopDays).toBe(260);
    expect(summary.resolvedDays).toBe(260);
    expect(summary.unresolvedDays).toBe(0);
    expect(summary.issueDays).toBe(1);
    expect(summary.issueDayList.map((d) => d.day)).toEqual([170]);
    expect(summary.spans).toBe(284);
    expect(summary.resolvedSpans).toBe(284);
    expect(summary.coverage.SC).toBe(276);
    expect(summary.coverage.DA).toBe(2693);
    expect(summary.coverage.MB).toBe(415);
    expect(summary.coverage.COL).toBe(1111);

    const day170 = resolvedSpansForDay(3, 170);
    expect(day170[0].issues.map((i) => i.kind)).toContain('end_letter_missing_clamped_page_last');

    const day70 = resolvedSpansForDay(3, 70);
    expect(day70.length).toBe(2);
    expect(day70[0].book).toBe('DA');
    expect(day70[0].startPage).toBe('298');
    expect(day70[0].endPage).toBe('299');
    expect(day70[0].resolved).toBe(true);
    expect(day70[1].book).toBe('MB');
    expect(day70[1].resolved).toBe(true);
    expect(day70[1].startPage).toBe('vii');
    expect(day70[1].endPage).toBe('5');
    expect(day70[1].issues.some((i) => i.kind === 'page_list' && i.severity === 'note')).toBe(true);
  });
});
