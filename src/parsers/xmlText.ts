// Shared text helpers for XML/XHTML parsing (pure, no runtime deps).
// Entity decoding is single-pass so `&amp;lt;` becomes `&lt;`, never `<`.

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
};

/** Decodes XML/XHTML predefined and numeric character references in one pass. */
export function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]+);/g, (match, body: string) => {
    if (body.startsWith('#')) {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = hex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named ?? match;
  });
}

/** Normalizes a page label: trims and lowercases roman numerals; numeric labels stay strings. */
export function normalizePageLabel(label: string | null | undefined): string | null {
  if (label === null || label === undefined) return null;
  const trimmed = label.trim();
  if (trimmed === '') return null;
  if (/^[ivxlcdm]+$/i.test(trimmed)) return trimmed.toLowerCase();
  return trimmed;
}

/** Collapses whitespace line by line, drops empty lines, collapses blank lines. */
export function normalizeParagraphText(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** a, b, ... z, aa, ab, ... for paragraph letter indices. */
export function letterForIndex(index: number): string {
  let n = Math.max(0, Math.floor(index));
  let out = '';
  do {
    out = String.fromCharCode(97 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/** a -> 0, b -> 1, ... (returns 0 for missing/invalid input). */
export function letterIndex(letter: string | null | undefined): number {
  if (!letter) return 0;
  const first = letter.trim().toLowerCase().charCodeAt(0);
  if (first < 97 || first > 122) return 0;
  return first - 97;
}

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };

/** Parses a roman numeral (e.g. xiii) into an integer, or null when invalid. */
export function romanToInt(input: string): number | null {
  const text = input.trim().toLowerCase();
  if (text === '' || !/^[ivxlcdm]+$/.test(text)) return null;
  let total = 0;
  for (let i = 0; i < text.length; i += 1) {
    const value = ROMAN[text[i]];
    if (!value) return null;
    const next = ROMAN[text[i + 1]] ?? 0;
    total += value < next ? -value : value;
  }
  return total;
}
