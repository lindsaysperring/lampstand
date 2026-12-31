// MyBible verse text -> plain text for React Native <Text> (never HTML).
// Rules:
// 1. Normalize \r\n / \r to \n.
// 2. Remove footnote markers entirely: <f>...</f> including inner text, plus
//    self-closing <f .../>; the marker label is not shown.
// 3. <pb/> / <pb /> / <pb> -> paragraph break as \n\n (blank line).
// 4. <br/> / <br> / <br /> -> single \n.
// 5. Strip <J>, <e>, <i>, <t>, <n>, <S>, <m>, <h> tags (case-insensitive,
//    attributes/self-closing allowed) while keeping inner text.
// 6. Strip any other residual <...> tag so no HTML reaches the UI.
// 7. Decode named entities &amp; &lt; &gt; &quot; &apos; &nbsp; and numeric
//    decimal &#NNN; / hex &#xHHH; AFTER tag stripping; invalid codepoints are
//    left as-is (never throw); &nbsp; becomes U+00A0; unknown entities remain.
// 8. Remove spaces/tabs around newlines, collapse 3+ newlines to \n\n, trim
//    leading/trailing whitespace (including leading <pb/> blank lines). Normal
//    spaces inside text are not otherwise collapsed.

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00A0',
};

export function stripMyBibleText(text: string): string {
  let out = text.replace(/\r\n?/g, '\n');

  // Footnotes (opening/closing, then self-closing).
  out = out.replace(/<f\b[^>]*>[\s\S]*?<\/f\s*>/gi, '');
  out = out.replace(/<f\b[^>]*\/\s*>/gi, '');

  // Paragraph breaks and line breaks.
  out = out.replace(/<pb\b[^>]*>/gi, '\n\n');
  out = out.replace(/<br\b[^>]*>/gi, '\n');

  // Allowed inline tags: strip tags, keep inner text.
  out = out.replace(/<\/?(?:J|e|i|t|n|S|m|h)\b[^>]*\/?>/gi, '');

  // Any other residual tag.
  out = out.replace(/<[^>]*>/g, '');

  // Decode entities in a single pass so '&amp;lt;' does not double-decode.
  out = out.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d+|#[xX][0-9a-fA-F]+);/g, (match, body: string) => {
    if (body.startsWith('#')) {
      const isHex = body[1] === 'x' || body[1] === 'X';
      const cp = Number.parseInt(isHex ? body.slice(2) : body.slice(1), isHex ? 16 : 10);
      if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
        return match;
      }
      return String.fromCodePoint(cp);
    }
    return NAMED_ENTITIES[body] ?? match;
  });

  // Tidy breaks and trim outer whitespace.
  out = out.replace(/[ \t]*\n[ \t]*/g, '\n');
  out = out.replace(/\n{3,}/g, '\n\n');
  out = out.trim();
  return out;
}
