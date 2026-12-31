import { describe, expect, it } from 'vitest';
import type { EpubParagraph } from '../src/parsers/epubParser';
import {
  buildSopBookLookup,
  buildSopLookup,
  formatSopIssue,
  resolveSopRef,
  spanHasClamp,
  spanHasIssue,
  type ResolvedSopSpan,
  type SopBookIndex,
} from '../src/parsers/sopResolver';

interface ParagraphSpec {
  page: string;
  end?: string;
  text?: string;
  chapter?: string;
}

function makeIndex(
  code: string,
  labels: string[],
  paragraphs: ParagraphSpec[],
  introPages: number[] = [],
): SopBookIndex {
  const rows: EpubParagraph[] = paragraphs.map((spec, seq) => ({
    seq,
    page_label: spec.page,
    end_page_label: spec.end ?? spec.page,
    para_index_on_page: null,
    letter: null,
    chapter: spec.chapter ?? 'Chapter',
    chapter_raw: spec.chapter ?? 'Chapter',
    doc: 'doc.xhtml',
    text: spec.text ?? `paragraph ${seq}`,
  }));
  return { code, paragraphs: rows, pageLabels: labels, introPages };
}

const ppFields: ParagraphSpec[] = [
  { page: '1' }, // 0
  { page: '1', end: '2' }, // 1 (spans onto page 2)
  { page: '2' }, // 2
  { page: '3' }, // 3
  { page: '4' }, // 4
  { page: '4' }, // 5
  { page: '4' }, // 6
  { page: '6' }, // 7  (page 5 has no paragraphs)
  { page: '6' }, // 8
  { page: '8' }, // 9  (page 7 has no paragraphs)
];
const ppIndex = makeIndex('PP', ['1', '2', '3', '4', '5', '6', '7', '8'], ppFields);
const ppLookup = buildSopBookLookup(ppIndex);
const pp = buildSopLookup([ppIndex]);

function spanOf(ref: string, lookup = pp): ResolvedSopSpan {
  const result = resolveSopRef(ref, lookup);
  expect(result.spans.length).toBe(1);
  return result.spans[0];
}

function kinds(span: ResolvedSopSpan): string[] {
  return span.issues.map((issue) => issue.kind);
}

describe('SOP resolver (page-present rule + edge cases)', () => {
  it('builds page-present lists (spanning paragraphs count on each page)', () => {
    expect(ppLookup.byPage.get('1')?.map((p) => p.seq)).toEqual([0, 1]);
    expect(ppLookup.byPage.get('2')?.map((p) => p.seq)).toEqual([1, 2]);
    expect(ppLookup.byPage.get('3')?.map((p) => p.seq)).toEqual([3]);
    expect(ppLookup.byPage.get('4')?.map((p) => p.seq)).toEqual([4, 5, 6]);
    expect(ppLookup.byPage.get('5')).toBeUndefined();
    expect(ppLookup.byPage.get('6')?.map((p) => p.seq)).toEqual([7, 8]);
    expect(ppLookup.byPage.get('7')).toBeUndefined();
    expect(ppLookup.byPage.get('8')?.map((p) => p.seq)).toEqual([9]);
  });

  it('applies defaults: first paragraph present on start page, last present on end page', () => {
    const a = spanOf('PP 2-2');
    expect(a.resolved).toBe(true);
    expect(a.startSeq).toBe(1);
    expect(a.endSeq).toBe(2);
    expect(a.startPage).toBe('2');
    expect(a.endPage).toBe('2');

    const b = spanOf('PP 1-4');
    expect(b.resolved).toBe(true);
    expect(b.startSeq).toBe(0);
    expect(b.endSeq).toBe(6);

    const c = spanOf('PP 2a');
    expect(c.resolved).toBe(true);
    expect(c.startSeq).toBe(1);
    expect(c.endSeq).toBe(1);

    const d = spanOf('PP 2b');
    expect(d.resolved).toBe(true);
    expect(d.startSeq).toBe(2);
    expect(d.endSeq).toBe(2);
  });

  it('clamps an end letter past the page last (end_letter_missing_clamped_page_last)', () => {
    const span = spanOf('PP 4b-d');
    expect(span.resolved).toBe(true);
    expect(span.startSeq).toBe(5);
    expect(span.endSeq).toBe(6);
    const issue = span.issues.find((i) => i.kind === 'end_letter_missing_clamped_page_last');
    expect(issue).toBeDefined();
    expect(issue?.severity).toBe('issue');
    expect(issue?.page).toBe('4');
    expect(issue?.letter).toBe('d');
    expect(issue?.letters_on_page).toBe('abc');
    expect(issue?.clamped_to_seq).toBe(6);
    expect(spanHasClamp(span)).toBe(true);
    expect(formatSopIssue(issue!)).toContain('page 4 has abc');
  });

  it('clamps a start letter past the page last to the next page with paragraphs', () => {
    const span = spanOf('PP 4d-6');
    expect(span.resolved).toBe(true);
    // Page 5 has no paragraphs; the next page with paragraphs after 4 is page 6.
    expect(span.startSeq).toBe(7);
    expect(span.endSeq).toBe(8);
    expect(span.startPage).toBe('6');
    expect(span.endPage).toBe('6');
    const issue = span.issues.find((i) => i.kind === 'start_letter_missing_clamped_next_page');
    expect(issue).toBeDefined();
    expect(issue?.page).toBe('4');
    expect(issue?.clamped_to_page).toBe('6');
    expect(issue?.letters_on_page).toBe('abc');
  });

  it('falls back to the last paragraph on the page when a missing start letter has no next page', () => {
    const span = spanOf('PP 8b-8');
    expect(span.resolved).toBe(true);
    expect(span.startSeq).toBe(9);
    expect(span.endSeq).toBe(9);
    const startClamp = span.issues.find((i) => i.kind === 'start_letter_missing_clamped_next_page');
    expect(startClamp?.clamped_to_page).toBeNull();
    expect(kinds(span)).toEqual(['start_letter_missing_clamped_next_page']);
    expect(spanHasIssue(span)).toBe(true);
  });

  it('walks forward for a start page with no paragraphs (no_paragraph_on_page)', () => {
    const span = spanOf('PP 5-6');
    expect(span.resolved).toBe(true);
    expect(span.startSeq).toBe(7);
    expect(span.endSeq).toBe(8);
    expect(span.startPage).toBe('6');
    expect(span.endPage).toBe('6');
    const issue = span.issues.find((i) => i.kind === 'no_paragraph_on_page');
    expect(issue).toBeDefined();
    expect(issue?.page).toBe('5');
    expect(issue?.role).toBe('start');
  });

  it('walks backward for an end page with no paragraphs (no_paragraph_on_page)', () => {
    const span = spanOf('PP 4-5');
    expect(span.resolved).toBe(true);
    expect(span.startSeq).toBe(4);
    expect(span.endSeq).toBe(6);
    expect(span.endPage).toBe('4');
    const issue = span.issues.find((i) => i.kind === 'no_paragraph_on_page');
    expect(issue?.page).toBe('5');
    expect(issue?.role).toBe('end');

    const farther = spanOf('PP 1-7');
    expect(farther.resolved).toBe(true);
    expect(farther.startSeq).toBe(0);
    expect(farther.endSeq).toBe(8);
    expect(farther.endPage).toBe('6');
  });

  it('reports unresolved_no_paragraph_before_end when no earlier page has paragraphs', () => {
    const tiny = makeIndex('PP', ['1', '2'], [{ page: '2' }]);
    const lookup = buildSopLookup([tiny]);
    const span = spanOf('PP 1-1', lookup);
    expect(span.resolved).toBe(false);
    expect(span.startSeq).toBeNull();
    expect(span.endSeq).toBeNull();
    expect(kinds(span)).toContain('no_paragraph_on_page');
    expect(kinds(span)).toContain('unresolved_no_paragraph_before_end');
  });

  it('reports unresolved_no_paragraph_after_start when no later page has paragraphs', () => {
    const tiny = makeIndex('PP', ['1', '2'], [{ page: '1' }]);
    const lookup = buildSopLookup([tiny]);
    const span = spanOf('PP 2-2', lookup);
    expect(span.resolved).toBe(false);
    expect(kinds(span)).toContain('no_paragraph_on_page');
    expect(kinds(span)).toContain('unresolved_no_paragraph_after_start');
  });

  it('marks out-of-range pages unresolved', () => {
    const both = spanOf('PP 99-100');
    expect(both.resolved).toBe(false);
    expect(both.startSeq).toBeNull();
    expect(both.endSeq).toBeNull();
    expect(kinds(both).filter((k) => k === 'out_of_range_page').length).toBe(2);

    const one = spanOf('PP 1-99');
    expect(one.resolved).toBe(false);
    expect(one.startSeq).toBeNull();
    expect(one.startPage).toBe('1');
    expect(one.endPage).toBeNull();
    expect(kinds(one)).toContain('out_of_range_page');
  });

  it('marks start > end unresolved with start_after_end', () => {
    const span = spanOf('PP 4-3');
    expect(span.resolved).toBe(false);
    expect(span.startSeq).toBeNull();
    expect(span.endSeq).toBeNull();
    const issue = span.issues.find((i) => i.kind === 'start_after_end');
    expect(issue).toBeDefined();
    expect(issue?.startSeq).toBe(4);
    expect(issue?.endSeq).toBe(3);
  });

  it('surfaces unparseable refs and unknown/missing books as unresolved issues', () => {
    const unknown = spanOf('ZZ 1-2');
    expect(unknown.resolved).toBe(false);
    expect(kinds(unknown)).toContain('unknown_book');

    const bad = spanOf('PP abc');
    expect(bad.resolved).toBe(false);
    expect(kinds(bad)).toContain('unparseable_range');

    const missingBook = spanOf('PP 1-2', buildSopLookup([makeIndex('PK', ['1'], [{ page: '1' }])]));
    expect(missingBook.resolved).toBe(false);
    expect(kinds(missingBook)).toContain('book_not_available');
    expect(missingBook.issues[0].book).toBe('PP');

    const empty = resolveSopRef('', pp);
    expect(empty.resolved).toBe(false);
    expect(empty.spans[0].issues[0].kind).toBe('empty_reference');
  });

  it('resolves MB roman labels literally and supports the page-list form', () => {
    const mb = makeIndex('MB', ['vi', 'vii', 'viii', 'ix', '1', '2', '3', '4', '5', '6'], [
      { page: 'vii' }, // 0
      { page: 'vii', end: 'viii' }, // 1
      { page: 'viii' }, // 2
      { page: '1' }, // 3
      { page: '5' }, // 4
      { page: '5' }, // 5
    ]);
    const lookup = buildSopLookup([mb]);
    const span = spanOf('MB vii, viii, 1-5', lookup);
    expect(span.resolved).toBe(true);
    expect(span.startPage).toBe('vii');
    expect(span.endPage).toBe('5');
    expect(span.startSeq).toBe(0);
    expect(span.endSeq).toBe(5);
    expect(span.issues.map((i) => `${i.kind}:${i.severity}`)).toEqual(['page_list:note']);
    expect(spanHasIssue(span)).toBe(false);

    const romanLiteral = spanOf('MB vii', lookup);
    expect(romanLiteral.resolved).toBe(true);
    expect(romanLiteral.startPage).toBe('vii');
    expect(romanLiteral.startSeq).toBe(0);
    // vii has [0, 1] present -> last without letter is seq 1.
    expect(romanLiteral.endSeq).toBe(1);
    expect(kinds(romanLiteral)).not.toContain('intro_alias');
  });

  it('maps Introduction roman pages through the intro alias and flags intro refs', () => {
    const pages: ParagraphSpec[] = [
      { page: '19' },
      { page: '20' },
      { page: '21' },
      { page: '22' },
      { page: '23' },
      { page: '23' },
      { page: '23' },
      { page: '24' },
      { page: '25' },
      { page: '26' },
      { page: '27' },
      { page: '28' },
      { page: '29' },
    ];
    const intro = makeIndex(
      'PP',
      ['18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29'],
      [{ page: '18' }, ...pages],
      [19, 20, 21, 22, 23, 24, 25, 26, 27, 28],
    );
    const lookup = buildSopLookup([intro]);

    const day1 = spanOf('PP Introduction xiii-xvii,b', lookup);
    expect(day1.resolved).toBe(true);
    expect(day1.startPage).toBe('19');
    expect(day1.endPage).toBe('23');
    expect(day1.startSeq).toBe(1); // seq 0 is page 18
    expect(day1.endSeq).toBe(6); // page 23 b = seq 6 (1 + 4 + 1)
    expect(day1.issues.some((i) => i.kind === 'intro_alias' && i.severity === 'note')).toBe(true);
    expect(spanHasIssue(day1)).toBe(false);

    const day2 = spanOf('PP Introduction xvii, c-xxii', lookup);
    expect(day2.resolved).toBe(true);
    expect(day2.startPage).toBe('23');
    expect(day2.endPage).toBe('28');
    expect(day2.startSeq).toBe(7); // page 23 c
    expect(day2.endSeq).toBe(12); // page 28

    const low = spanOf('PP Introduction x-xii', lookup);
    expect(low.resolved).toBe(false);
    expect(kinds(low)).toContain('intro_page_out_of_range');
    expect(low.issues.find((i) => i.kind === 'intro_page_out_of_range')?.introPages?.length).toBe(10);

    const high = spanOf('PP Introduction xxiii-xxiv', lookup);
    expect(high.resolved).toBe(false);
    expect(kinds(high)).toContain('intro_page_out_of_range');

    // Roman tokens without the Introduction keyword stay literal labels.
    const literal = spanOf('PP xiii-xvii', lookup);
    expect(literal.resolved).toBe(false);
    expect(kinds(literal)).toContain('out_of_range_page');

    // Numeric intro pages resolve literally.
    const numeric = spanOf('PP Introduction 19-21', lookup);
    expect(numeric.resolved).toBe(true);
    expect(numeric.startPage).toBe('19');
    expect(numeric.endPage).toBe('21');
  });

  it('resolves multi-span refs across books and notes letter-list normalizations', () => {
    const da = makeIndex('DA', ['1', '2'], [{ page: '1' }, { page: '2' }, { page: '2' }]);
    const mb = makeIndex('MB', ['1', '2'], [{ page: '1' }, { page: '2' }]);
    const lookup = buildSopLookup([da, mb]);

    const result = resolveSopRef('DA 1a-2a; MB 1-2', lookup);
    expect(result.resolved).toBe(true);
    expect(result.spans.length).toBe(2);
    expect(result.spans[0].book).toBe('DA');
    expect(result.spans[0].startSeq).toBe(0);
    expect(result.spans[0].endSeq).toBe(1);
    expect(result.spans[1].book).toBe('MB');
    expect(result.spans[1].startSeq).toBe(0);
    expect(result.spans[1].endSeq).toBe(1);

    // A missing book makes the whole ref unresolved, but the present span still resolves.
    const partial = resolveSopRef('DA 1-1; COL 1-1', lookup);
    expect(partial.resolved).toBe(false);
    expect(partial.spans[0].resolved).toBe(true);
    expect(partial.spans[1].resolved).toBe(false);
    expect(partial.spans[1].issues[0].kind).toBe('book_not_available');

    const letterList = spanOf('PP 1a, b');
    expect(letterList.resolved).toBe(true);
    expect(letterList.startSeq).toBe(0);
    expect(letterList.endSeq).toBe(1);
    expect(letterList.issues.map((i) => `${i.kind}:${i.severity}`)).toEqual(['letter_list:note']);
    expect(spanHasIssue(letterList)).toBe(false);

    const samePage = spanOf('PP 4a-c');
    expect(samePage.resolved).toBe(true);
    expect(samePage.startSeq).toBe(4);
    expect(samePage.endSeq).toBe(6);
    expect(samePage.issues.map((i) => `${i.kind}:${i.severity}`)).toEqual([
      'same_page_letter_range:note',
    ]);
  });

  it('accepts a single per-book lookup as well as a combined lookup', () => {
    const result = resolveSopRef('PP 1-1', ppLookup);
    expect(result.resolved).toBe(true);
    expect(result.spans[0].startSeq).toBe(0);
    // Page 1 has seq 0 and the spanning paragraph seq 1 present on it.
    expect(result.spans[0].endSeq).toBe(1);
  });
});
