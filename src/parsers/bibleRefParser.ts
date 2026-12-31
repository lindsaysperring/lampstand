// Pure Bible reference parser (no I/O). Ports the sop-plan-spike grammar and
// adds whole-book handling, partial-verse suffix normalization, validation
// issues, colon separator typos, and heading formatting.

export interface BibleBook {
  num: number;
  abbr: string;
  long: string;
  singleChapter: boolean;
  aliases: string[];
}

export const BOOKS: BibleBook[] = [
  { num: 10, abbr: 'Gen', long: 'Genesis', singleChapter: false, aliases: ['gen', 'ge', 'gn', 'genesis'] },
  { num: 20, abbr: 'Ex', long: 'Exodus', singleChapter: false, aliases: ['ex', 'exod', 'exo', 'exodus'] },
  { num: 30, abbr: 'Lev', long: 'Leviticus', singleChapter: false, aliases: ['lev', 'le', 'lv', 'leviticus'] },
  { num: 40, abbr: 'Num', long: 'Numbers', singleChapter: false, aliases: ['num', 'nu', 'nm', 'numbers'] },
  { num: 50, abbr: 'Deut', long: 'Deuteronomy', singleChapter: false, aliases: ['deut', 'dt', 'de', 'deuteronomy'] },
  { num: 60, abbr: 'Josh', long: 'Joshua', singleChapter: false, aliases: ['josh', 'jos', 'joshua'] },
  { num: 70, abbr: 'Jud', long: 'Judges', singleChapter: false, aliases: ['jud', 'jdg', 'judges'] },
  { num: 80, abbr: 'Ruth', long: 'Ruth', singleChapter: false, aliases: ['ruth', 'ru', 'rth'] },
  { num: 90, abbr: '1 Sam', long: '1 Samuel', singleChapter: false, aliases: ['1sam', '1sa', '1samuel', '1 sa', '1 sam'] },
  { num: 100, abbr: '2 Sam', long: '2 Samuel', singleChapter: false, aliases: ['2sam', '2sa', '2samuel', '2 sa', '2 sam'] },
  { num: 110, abbr: '1 Ki', long: '1 Kings', singleChapter: false, aliases: ['1ki', '1kgs', '1kings', '1 ki', '1 kings'] },
  { num: 120, abbr: '2 Ki', long: '2 Kings', singleChapter: false, aliases: ['2ki', '2kgs', '2kings', '2 ki', '2 kings'] },
  { num: 130, abbr: '1 Chr', long: '1 Chronicles', singleChapter: false, aliases: ['1chr', '1ch', '1chronicles', '1 ch', '1 chr'] },
  { num: 140, abbr: '2 Chr', long: '2 Chronicles', singleChapter: false, aliases: ['2chr', '2ch', '2chronicles', '2 ch', '2 chr'] },
  { num: 150, abbr: 'Ezra', long: 'Ezra', singleChapter: false, aliases: ['ezra', 'ezr', 'ez'] },
  { num: 160, abbr: 'Neh', long: 'Nehemiah', singleChapter: false, aliases: ['neh', 'ne', 'nehemiah'] },
  { num: 190, abbr: 'Esther', long: 'Esther', singleChapter: false, aliases: ['esther', 'est', 'esth'] },
  { num: 220, abbr: 'Job', long: 'Job', singleChapter: false, aliases: ['job', 'jb'] },
  { num: 230, abbr: 'Ps', long: 'Psalms', singleChapter: false, aliases: ['ps', 'psa', 'psalm', 'psalms', 'pss'] },
  { num: 240, abbr: 'Prov', long: 'Proverbs', singleChapter: false, aliases: ['prov', 'pr', 'pro', 'proverbs'] },
  { num: 250, abbr: 'Eccl', long: 'Ecclesiastes', singleChapter: false, aliases: ['eccl', 'ecc', 'ec', 'ecclesiastes'] },
  {
    num: 260,
    abbr: 'Song',
    long: 'Song of Solomon',
    singleChapter: false,
    aliases: ['song', 'song of songs', 'songofsongs', 'song of solomon', 'songofsolomon', 'ss', 'solomon', 'so'],
  },
  { num: 290, abbr: 'Isa', long: 'Isaiah', singleChapter: false, aliases: ['isa', 'is', 'isaiah'] },
  { num: 300, abbr: 'Jer', long: 'Jeremiah', singleChapter: false, aliases: ['jer', 'je', 'jeremiah'] },
  { num: 310, abbr: 'Lam', long: 'Lamentations', singleChapter: false, aliases: ['lam', 'la', 'lamentations'] },
  { num: 330, abbr: 'Ezek', long: 'Ezekiel', singleChapter: false, aliases: ['ezek', 'eze', 'ezk', 'ezekiel'] },
  { num: 340, abbr: 'Dan', long: 'Daniel', singleChapter: false, aliases: ['dan', 'da', 'dn', 'daniel'] },
  { num: 350, abbr: 'Hosea', long: 'Hosea', singleChapter: false, aliases: ['hosea', 'hos', 'ho'] },
  { num: 360, abbr: 'Joel', long: 'Joel', singleChapter: false, aliases: ['joel', 'jol', 'joe'] },
  { num: 370, abbr: 'Amos', long: 'Amos', singleChapter: false, aliases: ['amos', 'am'] },
  { num: 380, abbr: 'Obadiah', long: 'Obadiah', singleChapter: true, aliases: ['obadiah', 'ob', 'oba'] },
  { num: 390, abbr: 'Jonah', long: 'Jonah', singleChapter: false, aliases: ['jonah', 'jon', 'jnh'] },
  { num: 400, abbr: 'Micah', long: 'Micah', singleChapter: false, aliases: ['micah', 'mic', 'mi'] },
  { num: 410, abbr: 'Nahum', long: 'Nahum', singleChapter: false, aliases: ['nahum', 'nah', 'na'] },
  { num: 420, abbr: 'Hab', long: 'Habakkuk', singleChapter: false, aliases: ['hab', 'habakkuk'] },
  { num: 430, abbr: 'Zeph', long: 'Zephaniah', singleChapter: false, aliases: ['zeph', 'zep', 'zephaniah'] },
  { num: 440, abbr: 'Hag', long: 'Haggai', singleChapter: false, aliases: ['hag', 'haggai'] },
  { num: 450, abbr: 'Zech', long: 'Zechariah', singleChapter: false, aliases: ['zech', 'zec', 'zechariah'] },
  { num: 460, abbr: 'Mal', long: 'Malachi', singleChapter: false, aliases: ['mal', 'malachi'] },
  { num: 470, abbr: 'Matt', long: 'Matthew', singleChapter: false, aliases: ['matt', 'mt', 'matthew'] },
  { num: 480, abbr: 'Mark', long: 'Mark', singleChapter: false, aliases: ['mark', 'mk', 'mr'] },
  { num: 490, abbr: 'Luke', long: 'Luke', singleChapter: false, aliases: ['luke', 'lk', 'lu'] },
  { num: 500, abbr: 'John', long: 'John', singleChapter: false, aliases: ['john', 'jn', 'joh'] },
  { num: 510, abbr: 'Acts', long: 'Acts', singleChapter: false, aliases: ['acts', 'ac', 'act'] },
  { num: 520, abbr: 'Rom', long: 'Romans', singleChapter: false, aliases: ['rom', 'ro', 'romans'] },
  { num: 530, abbr: '1 Cor', long: '1 Corinthians', singleChapter: false, aliases: ['1cor', '1co', '1corinthians', '1 cor'] },
  { num: 540, abbr: '2 Cor', long: '2 Corinthians', singleChapter: false, aliases: ['2cor', '2co', '2corinthians', '2 cor'] },
  { num: 550, abbr: 'Gal', long: 'Galatians', singleChapter: false, aliases: ['gal', 'ga', 'galatians'] },
  { num: 560, abbr: 'Eph', long: 'Ephesians', singleChapter: false, aliases: ['eph', 'ephesians'] },
  { num: 570, abbr: 'Php', long: 'Philippians', singleChapter: false, aliases: ['php', 'phil', 'philippians'] },
  { num: 580, abbr: 'Col', long: 'Colossians', singleChapter: false, aliases: ['col', 'colossians'] },
  { num: 590, abbr: '1 Thes', long: '1 Thessalonians', singleChapter: false, aliases: ['1thes', '1th', '1thessalonians', '1 thes'] },
  { num: 600, abbr: '2 Thes', long: '2 Thessalonians', singleChapter: false, aliases: ['2thes', '2th', '2thessalonians', '2 thes'] },
  { num: 610, abbr: '1 Ti', long: '1 Timothy', singleChapter: false, aliases: ['1ti', '1tim', '1timothy', '1 ti'] },
  { num: 620, abbr: '2 Ti', long: '2 Timothy', singleChapter: false, aliases: ['2ti', '2tim', '2timothy', '2 ti'] },
  { num: 630, abbr: 'Tit', long: 'Titus', singleChapter: false, aliases: ['tit', 'titus'] },
  { num: 640, abbr: 'Phm', long: 'Philemon', singleChapter: true, aliases: ['phm', 'phlm', 'philemon'] },
  { num: 650, abbr: 'Heb', long: 'Hebrews', singleChapter: false, aliases: ['heb', 'hebrews'] },
  { num: 660, abbr: 'Jas', long: 'James', singleChapter: false, aliases: ['jas', 'jam', 'james'] },
  { num: 670, abbr: '1 Pe', long: '1 Peter', singleChapter: false, aliases: ['1pe', '1pet', '1peter', '1 pe'] },
  { num: 680, abbr: '2 Pe', long: '2 Peter', singleChapter: false, aliases: ['2pe', '2pet', '2peter', '2 pe'] },
  { num: 690, abbr: '1 Jn', long: '1 John', singleChapter: false, aliases: ['1jn', '1john', '1 jn', '1 john'] },
  { num: 700, abbr: '2 Jn', long: '2 John', singleChapter: true, aliases: ['2jn', '2john', '2 jn', '2 john'] },
  { num: 710, abbr: '3 Jn', long: '3 John', singleChapter: true, aliases: ['3jn', '3john', '3 jn', '3 john'] },
  { num: 720, abbr: 'Jude', long: 'Jude', singleChapter: true, aliases: ['jude'] },
  { num: 730, abbr: 'Rev', long: 'Revelation', singleChapter: false, aliases: ['rev', 're', 'revelation'] },
];

function normBookKey(s: string): string {
  return s.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
}

function compactBookKey(s: string): string {
  return normBookKey(s).replace(/\s+/g, '');
}

const ALIAS = new Map<string, BibleBook>();
for (const b of BOOKS) {
  for (const a of [b.abbr, b.long, ...b.aliases]) {
    ALIAS.set(normBookKey(a), b);
    ALIAS.set(compactBookKey(a), b);
  }
}

export function lookupBook(raw: string): BibleBook | null {
  if (!raw) return null;
  return ALIAS.get(normBookKey(raw)) ?? ALIAS.get(compactBookKey(raw)) ?? null;
}

export interface BibleRange {
  book: string;
  book_number: number;
  book_long: string;
  startChapter: number;
  startVerse: number | null;
  endChapter: number;
  endVerse: number | null;
  rawPart: string;
  flags: string[];
  versePartNote: string | null;
}

export interface BibleRefIssue {
  kind: string;
  detail?: string;
  segment?: string;
  part?: string;
  book?: string;
}

export interface ParsedBibleRef {
  raw: string;
  ranges: BibleRange[];
  issues: BibleRefIssue[];
}

function splitBook(segment: string): { book: BibleBook; rest: string } | null {
  const t = segment.trim();
  const m = t.match(/^((?:[1-3]\s*)?[A-Za-z]+(?:\s+[A-Za-z]+)*)\.?\s*(.*)$/);
  if (!m) return null;
  const words = m[1].trim().split(/\s+/);
  const tail = m[2].trim();
  for (let len = words.length; len >= 1; len--) {
    const book = lookupBook(words.slice(0, len).join(' '));
    if (book) {
      const rest = [...words.slice(len), ...(tail ? [tail] : [])].join(' ').trim();
      return { book, rest };
    }
  }
  return null;
}

function isBookThenNumber(suffix: string): boolean {
  const split = splitBook(suffix);
  return split !== null && /^\d/.test(split.rest);
}

// Treat a colon after a numeric reference followed by a book name + reference
// as a segment separator (S3 day 178 source typo). Flag the following range(s).
function splitColonTypo(segment: string): { text: string; typo: boolean }[] {
  const pieces: { text: string; typo: boolean }[] = [];
  let remaining = segment.trim();
  let typo = false;
  for (;;) {
    let cut = -1;
    for (let i = 0; i < remaining.length; i++) {
      if (remaining[i] === ':' && isBookTypedFollowing(remaining.slice(i + 1))) {
        cut = i;
        break;
      }
    }
    if (cut === -1) {
      if (remaining) pieces.push({ text: remaining, typo });
      break;
    }
    const before = remaining.slice(0, cut).trim();
    if (before) pieces.push({ text: before, typo });
    remaining = remaining.slice(cut + 1).trim();
    typo = true;
  }
  return pieces;
}

function isBookTypedFollowing(suffix: string): boolean {
  return isBookThenNumber(suffix.trim());
}

interface TokenPart {
  num: number;
  suffix: string | null;
}

interface ColonPart {
  chapter: number;
  verse: number;
  suffix: string | null;
}

function parseBareToken(tok: string): TokenPart | null {
  const m = tok.match(/^(\d+)([A-Za-z](?:\/[A-Za-z])?)?$/);
  if (!m) return null;
  return { num: Number(m[1]), suffix: m[2] ?? null };
}

function parseColonToken(tok: string): ColonPart | null {
  const m = tok.match(/^(\d+):(\d+)([A-Za-z](?:\/[A-Za-z])?)?$/);
  if (!m) return null;
  return { chapter: Number(m[1]), verse: Number(m[2]), suffix: m[3] ?? null };
}

function makeRange(
  book: BibleBook,
  sc: number,
  sv: number | null,
  ec: number,
  ev: number | null,
  rawPart: string,
  baseFlags: string[],
  suffixInfo: { start?: string | null; end?: string | null } | null,
): BibleRange {
  const flags = [...baseFlags];
  let versePartNote: string | null = null;
  if (suffixInfo?.start || suffixInfo?.end) {
    flags.push('verse_suffix_normalized');
    const pieces: string[] = [];
    if (suffixInfo.start) pieces.push(`"${suffixInfo.start}" (start)`);
    if (suffixInfo.end) pieces.push(`"${suffixInfo.end}" (end)`);
    const label = sv != null && ev != null
      ? `${book.abbr} ${sc}:${sv}${sv !== ev || sc !== ec ? `-${ec}:${ev}` : ''}`
      : `${book.abbr} ${sc}-${ec}`;
    versePartNote = `Normalized partial-verse suffix ${pieces.join(' and ')} to whole verse(s) (${label})`;
  }
  return {
    book: book.abbr,
    book_number: book.num,
    book_long: book.long,
    startChapter: sc,
    startVerse: sv,
    endChapter: ec,
    endVerse: ev,
    rawPart,
    flags,
    versePartNote,
  };
}

function parseRefParts(
  rest: string,
  book: BibleBook,
  issues: BibleRefIssue[],
  baseFlags: string[],
  segment: string,
): BibleRange[] {
  const rawParts = rest.split(',').map((p) => p.trim()).filter(Boolean);
  const ranges: BibleRange[] = [];
  let verseModeChapter: number | null = null;

  const failPart = (kind: string, rawPart: string) => {
    issues.push({ kind, part: rawPart, segment, book: book.abbr });
  };

  for (const rawPart of rawParts) {
    const part = rawPart.replace(/\s+/g, '');
    const bad = () => failPart('unparseable_reference_part', rawPart);
    if (!part || !/^\d/.test(part)) {
      bad();
      continue;
    }
    const dash = part.indexOf('-');
    if (dash !== -1 && part.indexOf('-', dash + 1) !== -1) {
      bad();
      continue;
    }
    const lhs = dash === -1 ? part : part.slice(0, dash);
    const rhs = dash === -1 ? null : part.slice(dash + 1);
    if (!lhs || (rhs !== null && rhs === '')) {
      bad();
      continue;
    }

    const lhsColon = lhs.includes(':');
    const firstColon = lhsColon ? parseColonToken(lhs) : null;
    const firstBare = lhsColon ? null : parseBareToken(lhs);
    if (lhsColon && !firstColon) {
      bad();
      continue;
    }
    if (!lhsColon && !firstBare) {
      bad();
      continue;
    }

    let firstHasColon = false;
    let firstIsVerseContext = false;
    let firstChapter: number;
    let firstVerse: number | null;
    let startSuffix: string | null = null;

    if (firstColon) {
      firstHasColon = true;
      firstChapter = firstColon.chapter;
      firstVerse = firstColon.verse;
      startSuffix = firstColon.suffix;
    } else {
      const bare = firstBare as TokenPart;
      if (verseModeChapter !== null) {
        firstIsVerseContext = true;
        firstChapter = verseModeChapter;
        firstVerse = bare.num;
        startSuffix = bare.suffix;
      } else {
        if (bare.suffix) {
          bad();
          continue;
        }
        firstChapter = bare.num;
        firstVerse = null;
      }
    }

    let rhsHasColon = false;
    let rhsColon: ColonPart | null = null;
    let rhsBare: TokenPart | null = null;
    if (rhs !== null) {
      rhsHasColon = rhs.includes(':');
      if (rhsHasColon) {
        rhsColon = parseColonToken(rhs);
        if (!rhsColon) {
          bad();
          continue;
        }
      } else {
        rhsBare = parseBareToken(rhs);
        if (!rhsBare) {
          bad();
          continue;
        }
      }
      if (!firstHasColon && !firstIsVerseContext && !rhsHasColon && rhsBare?.suffix) {
        // A letter suffix on a chapter-level range is invalid.
        bad();
        continue;
      }
    }

    let sc: number;
    let sv: number | null;
    let ec: number;
    let ev: number | null;
    let endSuffix: string | null = null;

    if (firstHasColon || firstIsVerseContext) {
      sc = firstChapter;
      sv = firstVerse;
      if (rhs === null) {
        ec = sc;
        ev = sv;
      } else if (rhsColon) {
        ec = rhsColon.chapter;
        ev = rhsColon.verse;
        endSuffix = rhsColon.suffix;
      } else {
        const bare = rhsBare as TokenPart;
        ec = sc;
        ev = bare.num;
        endSuffix = bare.suffix;
      }
    } else {
      sc = firstChapter;
      sv = null;
      if (rhs === null) {
        ec = sc;
        ev = null;
      } else if (rhsColon) {
        ec = rhsColon.chapter;
        ev = rhsColon.verse;
        endSuffix = rhsColon.suffix;
      } else {
        ec = (rhsBare as TokenPart).num;
        ev = null;
      }
    }

    if (firstHasColon) {
      verseModeChapter = firstChapter;
    }

    if (sc < 1 || ec < 1) {
      issues.push({
        kind: 'invalid_chapter',
        detail: `${book.abbr} ${sc}-${ec}`,
        part: rawPart,
        segment,
        book: book.abbr,
      });
      continue;
    }

    let startAfterEnd = false;
    if (sc > ec) startAfterEnd = true;
    else if (sc === ec && sv !== null && ev !== null && sv > ev) startAfterEnd = true;
    if (startAfterEnd) {
      issues.push({
        kind: 'start_after_end',
        detail: `${book.abbr} ${sc}${sv != null ? `:${sv}` : ''}-${ec}${ev != null ? `:${ev}` : ''}`,
        part: rawPart,
        segment,
        book: book.abbr,
      });
      continue;
    }

    ranges.push(
      makeRange(book, sc, sv, ec, ev, rawPart, baseFlags, { start: startSuffix, end: endSuffix }),
    );
  }

  return ranges;
}

export function parseBibleRef(raw: string): ParsedBibleRef {
  const issues: BibleRefIssue[] = [];
  const ranges: BibleRange[] = [];
  let currentBook: BibleBook | null = null;
  const segments = raw.split(';').map((s) => s.trim()).filter(Boolean);

  for (const seg of segments) {
    for (const piece of splitColonTypo(seg)) {
      const pieceFlags = piece.typo ? ['source_separator_typo'] : [];
      const split = splitBook(piece.text);
      let book: BibleBook | null = currentBook;
      let rest = piece.text;
      if (split) {
        book = split.book;
        rest = split.rest;
        currentBook = book;
      } else if (!book) {
        issues.push({ kind: 'no_book_for_segment', segment: piece.text });
        continue;
      }

      if (!book) continue;

      if (rest === '') {
        if (book.singleChapter) {
          ranges.push(
            makeRange(book, 1, null, 1, null, piece.text, [...pieceFlags, 'whole_book'], null),
          );
        } else {
          issues.push({
            kind: 'missing_chapter',
            segment: piece.text,
            book: book.abbr,
          });
        }
        continue;
      }

      if (!/^\d/.test(rest)) {
        issues.push({
          kind: 'segment_not_numeric',
          segment: piece.text,
          book: book.abbr,
        });
        continue;
      }

      const parsed = parseRefParts(rest, book, issues, pieceFlags, piece.text);
      ranges.push(...parsed);
    }
  }

  return { raw, ranges, issues };
}

export function formatBibleRangeHeading(range: BibleRange): string {
  const name = range.book_long;
  const { startChapter: sc, startVerse: sv, endChapter: ec, endVerse: ev } = range;

  if (sv === null && ev === null) {
    if (sc === ec) return `${name} ${sc}`;
    return `${name} ${sc}-${ec}`;
  }
  if (sc === ec && sv !== null && ev !== null) {
    if (sv === ev) return `${name} ${sc}:${sv}`;
    return `${name} ${sc}:${sv}-${ev}`;
  }
  if (sv !== null && ev !== null) {
    return `${name} ${sc}:${sv}\u2013${ec}:${ev}`;
  }
  const startLabel = `${sc}${sv !== null ? `:${sv}` : ''}`;
  const endLabel = `${ec}${ev !== null ? `:${ev}` : ''}`;
  return `${name} ${startLabel}${sc === ec ? '-' : '\u2013'}${endLabel}`;
}
