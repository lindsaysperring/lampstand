import { describe, expect, it } from 'vitest';
import {
  formatPageSpec,
  parseSopRef,
  parseSopRefSpan,
  type ParsedSopSpan,
  type SopPageSpec,
} from '../src/parsers/sopRefParser';
import { romanToInt } from '../src/parsers/xmlText';

type CompleteSpan = ParsedSopSpan & { start: SopPageSpec; end: SopPageSpec };

function ok(raw: string): CompleteSpan {
  const span = parseSopRefSpan(raw);
  expect(span.error, `unexpected parse error for ${raw}`).toBeNull();
  expect(span.start).not.toBeNull();
  expect(span.end).not.toBeNull();
  return span as CompleteSpan;
}

describe('SOP reference parser', () => {
  it('parses the basic page/letter forms', () => {
    const a = ok('PP 33-39a');
    expect(a.book).toBe('PP');
    expect(a.intro).toBe(false);
    expect(a.start).toEqual({ page: '33', kind: 'numeric', letter: null });
    expect(a.end).toEqual({ page: '39', kind: 'numeric', letter: 'a' });
    expect(a.flags).toEqual([]);

    const b = ok('PP 39b-43');
    expect(b.start).toEqual({ page: '39', kind: 'numeric', letter: 'b' });
    expect(b.end).toEqual({ page: '43', kind: 'numeric', letter: null });

    const c = ok('PP 347b');
    expect(c.start).toEqual({ page: '347', kind: 'numeric', letter: 'b' });
    expect(c.end).toEqual({ page: '347', kind: 'numeric', letter: 'b' });

    const d = ok('PP 347c-348b');
    expect(d.start).toEqual({ page: '347', kind: 'numeric', letter: 'c' });
    expect(d.end).toEqual({ page: '348', kind: 'numeric', letter: 'b' });

    const e = ok('PP 33-39');
    expect(e.start.letter).toBeNull();
    expect(e.end.letter).toBeNull();
  });

  it('parses letter lists (660a, b) and same-page letter ranges (313c-e, 302c, d)', () => {
    const a = ok('PP 660a, b');
    expect(a.start).toEqual({ page: '660', kind: 'numeric', letter: 'a' });
    expect(a.end).toEqual({ page: '660', kind: 'numeric', letter: 'b' });
    expect(a.flags).toEqual(['letter_list']);
    expect(a.letterList).toBe(true);

    const b = ok('PP 713b, c');
    expect(b.start.letter).toBe('b');
    expect(b.end).toEqual({ page: '713', kind: 'numeric', letter: 'c' });
    expect(b.flags).toEqual(['letter_list']);

    const c = ok('DA 314c,d');
    expect(c.start.letter).toBe('c');
    expect(c.end).toEqual({ page: '314', kind: 'numeric', letter: 'd' });
    expect(c.flags).toEqual(['letter_list']);

    const d = ok('DA 302c, d');
    expect(d.start.letter).toBe('c');
    expect(d.end).toEqual({ page: '302', kind: 'numeric', letter: 'd' });
    expect(d.flags).toEqual(['letter_list']);

    const e = ok('DA 313c-e');
    expect(e.start).toEqual({ page: '313', kind: 'numeric', letter: 'c' });
    expect(e.end).toEqual({ page: '313', kind: 'numeric', letter: 'e' });
    expect(e.flags).toEqual(['same_page_letter_range']);

    const f = ok('PK 463c-e');
    expect(f.start.letter).toBe('c');
    expect(f.end).toEqual({ page: '463', kind: 'numeric', letter: 'e' });
    expect(f.flags).toEqual(['same_page_letter_range']);
  });

  it('parses Introduction roman refs and applies the intro flag', () => {
    const a = ok('PP Introduction xiii-xvii,b');
    expect(a.intro).toBe(true);
    expect(a.start).toEqual({ page: 'xiii', kind: 'roman', letter: null });
    expect(a.end).toEqual({ page: 'xvii', kind: 'roman', letter: 'b' });
    expect(a.flags).toContain('intro');

    const b = ok('PP Introduction xvii, c-xxii');
    expect(b.intro).toBe(true);
    expect(b.start).toEqual({ page: 'xvii', kind: 'roman', letter: 'c' });
    expect(b.end).toEqual({ page: 'xxii', kind: 'roman', letter: null });
    expect(b.flags).toContain('intro');
  });

  it('parses the MB page-list form (start page vii -> end page 5)', () => {
    const span = ok('MB vii, viii, 1-5');
    expect(span.book).toBe('MB');
    expect(span.intro).toBe(false);
    expect(span.start).toEqual({ page: 'vii', kind: 'roman', letter: null });
    expect(span.end).toEqual({ page: '5', kind: 'numeric', letter: null });
    expect(span.flags).toEqual(['page_list']);

    const ranged = ok('PP 12-34, 56-78');
    expect(ranged.start.page).toBe('12');
    expect(ranged.end.page).toBe('78');
    expect(ranged.flags).toEqual(['page_list']);

    const simpleList = ok('PP 1, 2, 3');
    expect(simpleList.start.page).toBe('1');
    expect(simpleList.end.page).toBe('3');
    expect(simpleList.flags).toEqual(['page_list']);
  });

  it('parses multi-span refs on semicolons and normalizes book case', () => {
    const parsed = parseSopRef('DA 299d-300b; MB 6-9b');
    expect(parsed.issues).toEqual([]);
    expect(parsed.spans.length).toBe(2);
    expect(parsed.spans[0].book).toBe('DA');
    expect(parsed.spans[0].start).toEqual({ page: '299', kind: 'numeric', letter: 'd' });
    expect(parsed.spans[0].end).toEqual({ page: '300', kind: 'numeric', letter: 'b' });
    expect(parsed.spans[1].book).toBe('MB');
    expect(parsed.spans[1].start).toEqual({ page: '6', kind: 'numeric', letter: null });
    expect(parsed.spans[1].end).toEqual({ page: '9', kind: 'numeric', letter: 'b' });

    const lower = ok('Pk 579a-581');
    expect(lower.book).toBe('PK');
    expect(lower.start).toEqual({ page: '579', kind: 'numeric', letter: 'a' });
    expect(lower.end).toEqual({ page: '581', kind: 'numeric', letter: null });

    const withSpaces = parseSopRef('COL 376-379c; DA 497-503a');
    expect(withSpaces.spans.map((s) => s.book)).toEqual(['COL', 'DA']);
    expect(withSpaces.spans[0].raw).toBe('COL 376-379c');
  });

  it('reports unknown books and malformed references with named errors', () => {
    const unknown = parseSopRefSpan('ZZ 12-14');
    expect(unknown.error?.kind).toBe('unknown_book');
    expect(unknown.book).toBe('ZZ');

    const missing = parseSopRefSpan('');
    expect(missing.error?.kind).toBe('missing_book');
    expect(parseSopRef('').spans).toEqual([]);
    expect(parseSopRef('').issues[0].kind).toBe('missing_book');

    expect(parseSopRefSpan('123-145').error?.kind).toBe('missing_book');
    expect(parseSopRefSpan('PP').error?.kind).toBe('unparseable_range');
    expect(parseSopRefSpan('PP abc').error?.kind).toBe('unparseable_range');
    expect(parseSopRefSpan('PP 12x-x-34').error?.kind).toBe('unparseable_range');
    expect(parseSopRefSpan('PP 12-').error?.kind).toBe('unparseable_range');
    expect(parseSopRefSpan('PP Introduction').error?.kind).toBe('unparseable_range');

    const mixed = parseSopRef('PP 33-39a; ZZ 1-2');
    expect(mixed.issues.length).toBe(1);
    expect(mixed.issues[0].kind).toBe('unknown_book');
    expect(mixed.spans[0].error).toBeNull();
    expect(mixed.spans[1].error?.kind).toBe('unknown_book');
  });

  it('formats page specs and parses roman numerals', () => {
    expect(formatPageSpec({ page: '463', kind: 'numeric', letter: 'c' })).toBe('463c');
    expect(formatPageSpec({ page: 'xiii', kind: 'roman', letter: null })).toBe('xiii');
    expect(formatPageSpec(null)).toBe('');
    expect(romanToInt('xiii')).toBe(13);
    expect(romanToInt('xvii')).toBe(17);
    expect(romanToInt('xxii')).toBe(22);
    expect(romanToInt('xxiv')).toBe(24);
    expect(romanToInt('abc')).toBeNull();
    expect(romanToInt('')).toBeNull();
  });
});
