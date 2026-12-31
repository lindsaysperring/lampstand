import { describe, expect, it } from 'vitest';
import {
  BOOKS,
  formatBibleRangeHeading,
  lookupBook,
  parseBibleRef,
} from '../src/parsers/bibleRefParser';
import type { BibleRange } from '../src/parsers/bibleRefParser';

// Same compact formatter the spike used.
const fmt = (r: BibleRange): string =>
  `${r.book} ${r.startChapter}${r.startVerse != null ? `:${r.startVerse}` : ''}-${r.endChapter}${r.endVerse != null ? `:${r.endVerse}` : ''}`;

describe('Bible reference grammar (spike port)', () => {
  it('parses chapter only and chapter range', () => {
    expect(parseBibleRef('Gen 1').ranges.map(fmt)).toEqual(['Gen 1-1']);
    expect(parseBibleRef('Gen 13-14').ranges.map(fmt)).toEqual(['Gen 13-14']);
    expect(parseBibleRef('Ps 119').ranges.map(fmt)).toEqual(['Ps 119-119']);
    const only = parseBibleRef('Gen 1').ranges[0];
    expect(only.startVerse).toBeNull();
    expect(only.endVerse).toBeNull();
    expect(only.book_number).toBe(10);
    expect(only.book_long).toBe('Genesis');
  });

  it('parses verse range and cross-chapter range', () => {
    expect(parseBibleRef('Gen 3:1-6').ranges.map(fmt)).toEqual(['Gen 3:1-3:6']);
    expect(parseBibleRef('Gen 4:16-5:17').ranges.map(fmt)).toEqual(['Gen 4:16-5:17']);
    expect(parseBibleRef('Gen 24:1-58').ranges.map(fmt)).toEqual(['Gen 24:1-24:58']);
    expect(parseBibleRef('Gen 25:1-26:33').ranges.map(fmt)).toEqual(['Gen 25:1-26:33']);
    expect(parseBibleRef('Matt 5:4').ranges.map(fmt)).toEqual(['Matt 5:4-5:4']);
  });

  it('semicolon inherits book and chapter context', () => {
    expect(parseBibleRef('Gen 15; 17: 1-15').ranges.map(fmt)).toEqual([
      'Gen 15-15',
      'Gen 17:1-17:15',
    ]);
    expect(parseBibleRef('Gen 9:18-29; 11:1-4').ranges.map(fmt)).toEqual([
      'Gen 9:18-9:29',
      'Gen 11:1-11:4',
    ]);
    expect(parseBibleRef('1 Sam 25:18-35; Ps 120; 141').ranges.map(fmt)).toEqual([
      '1 Sam 25:18-25:35',
      'Ps 120-120',
      'Ps 141-141',
    ]);
  });

  it('comma verse list inherits chapter; chapter list does not', () => {
    expect(parseBibleRef('Gen 18:1-8, 16-33').ranges.map(fmt)).toEqual([
      'Gen 18:1-18:8',
      'Gen 18:16-18:33',
    ]);
    expect(parseBibleRef('Ps 6; 12; 14-17; 22').ranges.map(fmt)).toEqual([
      'Ps 6-6',
      'Ps 12-12',
      'Ps 14-17',
      'Ps 22-22',
    ]);
    expect(parseBibleRef('2 Sam 5:4-6:11; 1 Chr 11:4-9; 13-14; Ps 30').ranges.map(fmt)).toEqual([
      '2 Sam 5:4-6:11',
      '1 Chr 11:4-11:9',
      '1 Chr 13-14',
      'Ps 30-30',
    ]);
  });

  it('book switches mid-reference and numbered books', () => {
    expect(parseBibleRef('Num 21:21-23; Deut 1:1-2:31').ranges.map(fmt)).toEqual([
      'Num 21:21-21:23',
      'Deut 1:1-2:31',
    ]);
    expect(parseBibleRef('1 Ki 3:1-15; 2 Chr 1:1-12').ranges.map(fmt)).toEqual([
      '1 Ki 3:1-3:15',
      '2 Chr 1:1-1:12',
    ]);
    expect(lookupBook('Jud')?.num).toBe(70);
    expect(lookupBook('Jude')?.num).toBe(720);
    expect(lookupBook('Solomon')?.num).toBe(260);
  });

  it('malformed refs are flagged, never silently dropped', () => {
    const bad = parseBibleRef('Zzz 1:1');
    expect(bad.issues.some((i) => i.kind === 'no_book_for_segment')).toBe(true);
    const bad2 = parseBibleRef('Gen 1:abc');
    expect(bad2.issues.some((i) => i.kind === 'unparseable_reference_part')).toBe(true);
    const bad3 = parseBibleRef('Gen 1:1-');
    expect(bad3.issues.some((i) => i.kind === 'unparseable_reference_part')).toBe(true);
    const bad4 = parseBibleRef('');
    expect(bad4.ranges).toHaveLength(0);
    expect(bad4.issues).toHaveLength(0);
  });
});

describe('Bible book table and lookups', () => {
  it('has all 66 books with MyBible numbers 10..730', () => {
    expect(BOOKS).toHaveLength(66);
    expect(BOOKS.map((b) => b.num)).toEqual(expect.arrayContaining([10, 380, 640, 700, 710, 720, 730]));
    for (const b of BOOKS) {
      expect(b.singleChapter).toBeTypeOf('boolean');
      for (const alias of b.aliases) expect(alias).toBe(alias.toLowerCase());
    }
  });

  it('resolves aliases, punctuation, and compact numbered books', () => {
    expect(lookupBook('Jud')?.long).toBe('Judges');
    expect(lookupBook('Jude')?.num).toBe(720);
    expect(lookupBook('Solomon')?.long).toBe('Song of Solomon');
    expect(lookupBook('Song of Solomon')?.num).toBe(260);
    expect(lookupBook('Ps')?.num).toBe(230);
    expect(lookupBook('Psalm')?.num).toBe(230);
    expect(lookupBook('Psalms')?.num).toBe(230);
    expect(lookupBook('Psalms')?.long).toBe('Psalms');
    expect(lookupBook('1Sam')?.num).toBe(90);
    expect(lookupBook('1 Sam')?.num).toBe(90);
    expect(lookupBook('1Sam')?.num).toBe(lookupBook('1 Sam')?.num);
    expect(lookupBook('1Kings')?.num).toBe(110);
    expect(lookupBook('2Chr')?.num).toBe(140);
    expect(lookupBook('1. Sam.')?.num).toBe(90);
    expect(lookupBook('Jude')?.singleChapter).toBe(true);
  });
});

describe('whole-book single-chapter references', () => {
  const cases: { input: string; num: number; abbr: string; long: string }[] = [
    { input: 'Obadiah', num: 380, abbr: 'Obadiah', long: 'Obadiah' },
    { input: 'Jude', num: 720, abbr: 'Jude', long: 'Jude' },
    { input: 'Philemon', num: 640, abbr: 'Phm', long: 'Philemon' },
    { input: '2 John', num: 700, abbr: '2 Jn', long: '2 John' },
    { input: '3 John', num: 710, abbr: '3 Jn', long: '3 John' },
  ];

  for (const c of cases) {
    it(`treats bare ${c.input} as the whole book`, () => {
      const parsed = parseBibleRef(c.input);
      expect(parsed.issues).toEqual([]);
      expect(parsed.ranges).toHaveLength(1);
      const r = parsed.ranges[0];
      expect(r.book).toBe(c.abbr);
      expect(r.book_number).toBe(c.num);
      expect(r.book_long).toBe(c.long);
      expect(r.startChapter).toBe(1);
      expect(r.startVerse).toBeNull();
      expect(r.endChapter).toBe(1);
      expect(r.endVerse).toBeNull();
      expect(r.flags).toContain('whole_book');
      expect(r.rawPart).toBe(c.input);
      expect(r.versePartNote).toBeNull();
    });
  }

  it('flags a bare non-single-chapter book as missing_chapter', () => {
    const parsed = parseBibleRef('Gen');
    expect(parsed.ranges).toHaveLength(0);
    expect(parsed.issues).toEqual([
      expect.objectContaining({ kind: 'missing_chapter', segment: 'Gen', book: 'Gen' }),
    ]);
  });
});

describe('partial-verse suffixes', () => {
  for (const input of ['Luke 6:21a', 'Luke 6:21b', 'Luke 6:21a/b']) {
    it(`normalizes ${input} to Luke 6:21 with a note and flag`, () => {
      const parsed = parseBibleRef(input);
      expect(parsed.issues).toEqual([]);
      expect(parsed.ranges).toHaveLength(1);
      const r = parsed.ranges[0];
      expect(r.book).toBe('Luke');
      expect(r.startChapter).toBe(6);
      expect(r.startVerse).toBe(21);
      expect(r.endChapter).toBe(6);
      expect(r.endVerse).toBe(21);
      expect(r.flags).toContain('verse_suffix_normalized');
      expect(r.versePartNote).toBeTruthy();
    });
  }

  it('normalizes suffixes on a range start and end', () => {
    const parsed = parseBibleRef('Luke 6:21a-22b');
    expect(parsed.issues).toEqual([]);
    expect(parsed.ranges).toHaveLength(1);
    const r = parsed.ranges[0];
    expect([r.startChapter, r.startVerse, r.endChapter, r.endVerse]).toEqual([6, 21, 6, 22]);
    expect(r.flags).toContain('verse_suffix_normalized');
    expect(r.versePartNote).toBeTruthy();
  });
});

describe('S3 day 178 colon separator typo', () => {
  it('splits the colon before Luke and flags only the following range', () => {
    const parsed = parseBibleRef('Matt 19:16-22; Mark 10:17-22: Luke 18:18-23');
    expect(parsed.issues).toEqual([]);
    expect(parsed.ranges.map(fmt)).toEqual([
      'Matt 19:16-19:22',
      'Mark 10:17-10:22',
      'Luke 18:18-18:23',
    ]);
    const [matt, mark, luke] = parsed.ranges;
    expect(matt.flags).not.toContain('source_separator_typo');
    expect(mark.flags).not.toContain('source_separator_typo');
    expect(luke.flags).toContain('source_separator_typo');
  });
});

describe('malformed / invalid references', () => {
  it('reports unknown books with the raw segment', () => {
    const parsed = parseBibleRef('Zzz 1:1');
    expect(parsed.ranges).toHaveLength(0);
    expect(parsed.issues[0]).toEqual(
      expect.objectContaining({ kind: 'no_book_for_segment', segment: 'Zzz 1:1' }),
    );
  });

  it('reports unparseable reference parts with raw part', () => {
    for (const raw of ['Gen 1:abc', 'Gen 1:1-']) {
      const parsed = parseBibleRef(raw);
      expect(parsed.ranges).toHaveLength(0);
      const issue = parsed.issues.find((i) => i.kind === 'unparseable_reference_part');
      expect(issue).toBeTruthy();
      expect(issue?.part).toBeTruthy();
      expect(issue?.segment).toBeTruthy();
      expect(issue?.book).toBe('Gen');
    }
  });

  it('rejects chapter zero as invalid_chapter without emitting a range', () => {
    for (const raw of ['Gen 0', 'Gen 0:1']) {
      const parsed = parseBibleRef(raw);
      expect(parsed.ranges).toHaveLength(0);
      expect(parsed.issues).toEqual([
        expect.objectContaining({ kind: 'invalid_chapter', book: 'Gen' }),
      ]);
    }
  });

  it('rejects start > end as start_after_end without emitting a range', () => {
    for (const raw of ['Gen 3:5-2', 'Gen 5-3', 'Gen 2:5-1:2']) {
      const parsed = parseBibleRef(raw);
      expect(parsed.ranges).toHaveLength(0);
      expect(parsed.issues).toEqual([
        expect.objectContaining({ kind: 'start_after_end', book: 'Gen' }),
      ]);
    }
  });

  it('returns empty ranges and issues for empty/whitespace input', () => {
    expect(parseBibleRef('')).toEqual({ raw: '', ranges: [], issues: [] });
    expect(parseBibleRef('   \t ')).toEqual({ raw: '   \t ', ranges: [], issues: [] });
  });
});

describe('formatBibleRangeHeading', () => {
  it('formats verse ranges, chapter ranges, whole books, and cross-chapter ranges', () => {
    const heading = (raw: string) => formatBibleRangeHeading(parseBibleRef(raw).ranges[0]);
    expect(heading('Gen 4:16-5:17')).toBe('Genesis 4:16\u20135:17');
    expect(heading('Gen 1:1-31')).toBe('Genesis 1:1-31');
    expect(heading('Gen 13-14')).toBe('Genesis 13-14');
    expect(heading('Gen 1')).toBe('Genesis 1');
    expect(heading('Matt 5:4')).toBe('Matthew 5:4');
    expect(heading('Obadiah')).toBe('Obadiah 1');
    expect(heading('Jude')).toBe('Jude 1');
    expect(heading('2 John')).toBe('2 John 1');
    expect(heading('Luke 6:21a')).toBe('Luke 6:21');
  });
});
