import { describe, expect, it } from 'vitest';
import { stripMyBibleText } from '../src/parsers/myBibleText';

describe('stripMyBibleText tags', () => {
  it('renders <pb/> variants as a paragraph break and trims leading breaks', () => {
    expect(stripMyBibleText('A<pb/>B')).toBe('A\n\nB');
    expect(stripMyBibleText('A<pb />B')).toBe('A\n\nB');
    expect(stripMyBibleText('A<pb>B')).toBe('A\n\nB');
    expect(stripMyBibleText('A<PB/>B')).toBe('A\n\nB');
    expect(stripMyBibleText('<pb/>Leading paragraph')).toBe('Leading paragraph');
    expect(stripMyBibleText('A <pb/> B')).toBe('A\n\nB');
  });

  it('renders <br/> variants as a single newline', () => {
    expect(stripMyBibleText('Line one<br/>Line two')).toBe('Line one\nLine two');
    expect(stripMyBibleText('Line one<br>Line two')).toBe('Line one\nLine two');
    expect(stripMyBibleText('Line one<br />Line two')).toBe('Line one\nLine two');
    expect(stripMyBibleText('Line one<BR/>Line two')).toBe('Line one\nLine two');
  });

  it('removes footnote markers including inner text and self-closing footnotes', () => {
    expect(stripMyBibleText('Before<f>[1]</f>After')).toBe('BeforeAfter');
    expect(stripMyBibleText('Word<f>[2] note text</f> next')).toBe('Word next');
    expect(stripMyBibleText('Word<f x="1"/> next')).toBe('Word next');
    expect(stripMyBibleText('Word<F>[1]</F> next')).toBe('Word next');
  });

  it('keeps inner text for each MyBible inline tag', () => {
    for (const tag of ['J', 'e', 'i', 't', 'n', 'S', 'm', 'h']) {
      expect(stripMyBibleText(`<${tag}>inner</${tag}>`)).toBe('inner');
      expect(stripMyBibleText(`<${tag.toLowerCase()}>inner</${tag.toLowerCase()}>`)).toBe('inner');
      expect(stripMyBibleText(`<${tag} class="x">inner</${tag}>`)).toBe('inner');
    }
  });

  it('keeps inner text for nested tags and strips other tags', () => {
    expect(stripMyBibleText('<t><J>Lord</J> God</t>')).toBe('Lord God');
    expect(stripMyBibleText('<span class="sc">Lord</span> <b>God</b>')).toBe('Lord God');
    expect(stripMyBibleText('<i/>after')).toBe('after');
    const result = stripMyBibleText('<J>A</J><e>B</e><unknown attr="1">C</unknown>');
    expect(result).toBe('ABC');
    expect(result).not.toMatch(/<[^>]*>/);
  });
});

describe('stripMyBibleText whitespace and entities', () => {
  it('normalizes CRLF and CR to LF', () => {
    expect(stripMyBibleText('Line one\r\nLine two\rLine three')).toBe(
      'Line one\nLine two\nLine three',
    );
  });

  it('decodes named, decimal, and hex entities after tag stripping', () => {
    expect(stripMyBibleText('&amp; &lt; &gt; &quot; &apos; &nbsp; &#8212; &#x2014;')).toBe(
      '& < > " \' \u00A0 \u2014 \u2014',
    );
    expect(stripMyBibleText('A &#8212; B &#x2014; C')).toBe('A \u2014 B \u2014 C');
    expect(stripMyBibleText('&amp;lt;')).toBe('&lt;');
  });

  it('leaves unknown and invalid entities untouched without throwing', () => {
    expect(stripMyBibleText('&ldquo;quoted&rdquo;')).toBe('&ldquo;quoted&rdquo;');
    expect(stripMyBibleText('bad &#99999999; and &#xD800; and &#;')).toBe(
      'bad &#99999999; and &#xD800; and &#;',
    );
  });

  it('strips tags before decoding entities so decoded text is not re-parsed', () => {
    expect(stripMyBibleText('&lt;b&gt;plain&lt;/b&gt;')).toBe('<b>plain</b>');
  });

  it('tidies whitespace around breaks and preserves internal spacing', () => {
    expect(stripMyBibleText('  A  B  ')).toBe('A  B');
    expect(stripMyBibleText('A \n B')).toBe('A\nB');
    expect(stripMyBibleText('A<pb/><pb/><pb/>B')).toBe('A\n\nB');
    expect(stripMyBibleText('A\n\n\n\nB')).toBe('A\n\nB');
    expect(stripMyBibleText('\n\n  Text  \n\n')).toBe('Text');
  });
});

describe('stripMyBibleText real NIV samples', () => {
  it('handles paragraph/footnote markup and keeps plain text', () => {
    const sample =
      '<pb/>Then God said, “Let there be light,” and there was light.<f>[1]</f> And God saw that the light was good.';
    expect(stripMyBibleText(sample)).toBe(
      'Then God said, “Let there be light,” and there was light. And God saw that the light was good.',
    );
  });

  it('handles an inline paragraph break with footnotes', () => {
    const sample =
      'In the beginning God created the heavens and the earth.<f>[1]</f><pb/><J>God</J> said, “Let there be light.”<br/>And there was light.';
    expect(stripMyBibleText(sample)).toBe(
      'In the beginning God created the heavens and the earth.\n\nGod said, “Let there be light.”\nAnd there was light.',
    );
  });
});
