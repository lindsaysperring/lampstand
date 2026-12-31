import { describe, expect, it } from 'vitest';
import { loadEpubPackage } from '../src/import/epubZip';
import {
  EpubParseError,
  parseEpubPackage,
  type EpubIndex,
  type EpubPackageData,
} from '../src/parsers/epubParser';
import { buildEpubFixture, pageBreak } from './helpers/epubFixture';

function packageFrom(options: Parameters<typeof buildEpubFixture>[0]): EpubPackageData {
  const bytes = buildEpubFixture(options);
  const loaded = loadEpubPackage(bytes);
  if (!loaded.ok) throw new Error(`fixture failed to load: ${loaded.reason} ${loaded.detail ?? ''}`);
  return loaded.package;
}

function parse(options: Parameters<typeof buildEpubFixture>[0]): EpubIndex {
  return parseEpubPackage(packageFrom(options));
}

describe('EPUB paragraph parser', () => {
  it('tracks page breaks mid-paragraph (first and last text pages)', () => {
    const index = parse({
      pageMapLabels: ['1', '2', '3'],
      docs: [
        {
          name: 'content.xhtml',
          body: `<h2>Chapter 1</h2>
<p>${pageBreak('1')}Alpha ${pageBreak('2')}beta ${pageBreak('3')}gamma</p>
<p>Next paragraph</p>`,
        },
      ],
    });
    expect(index.paragraphs.length).toBe(2);
    const [first, second] = index.paragraphs;
    expect(first.page_label).toBe('1');
    expect(first.end_page_label).toBe('3');
    expect(first.text).toBe('Alpha beta gamma');
    expect(first.text).not.toContain('[2]');
    expect(first.para_index_on_page).toBe(0);
    expect(first.letter).toBe('a');
    // The spanning paragraph is present on page 3 as 'a', so the next paragraph is 'b'.
    expect(second.page_label).toBe('3');
    expect(second.end_page_label).toBe('3');
    expect(second.para_index_on_page).toBe(1);
    expect(second.letter).toBe('b');
  });

  it('skips paragraphs that only contain whitespace or a page marker, but keeps the page', () => {
    const index = parse({
      pageMapLabels: ['1', '2'],
      docs: [
        {
          name: 'content.xhtml',
          body: `<p>${pageBreak('1')}First</p>
<p>${pageBreak('2')}   </p>
<p>Second</p>`,
        },
      ],
    });
    expect(index.paragraphs.map((p) => p.text)).toEqual(['First', 'Second']);
    expect(index.paragraphs[1].page_label).toBe('2');
    expect(index.paragraphs[1].end_page_label).toBe('2');
  });

  it('tracks chapters from h1-h3 and ignores h4 for chapter changes', () => {
    const index = parse({
      pageMapLabels: ['1'],
      docs: [
        {
          name: 'content.xhtml',
          body: `<h1>Top</h1>
<h2>Chapter one</h2>
<h4>Minor subhead</h4>
<p>${pageBreak('1')}Paragraph A</p>
<h3>Chapter two</h3>
<p>Paragraph B</p>`,
        },
      ],
    });
    expect(index.chapters.map((c) => `${c.level}:${c.title}`)).toEqual([
      '1:Top',
      '2:Chapter one',
      '3:Chapter two',
    ]);
    expect(index.paragraphs.map((p) => p.chapter)).toEqual(['Chapter one', 'Chapter two']);
    expect(index.paragraphs[0].chapter_raw).toBe('Chapter one');
  });

  it('converts br to newline and decodes entities once', () => {
    const index = parse({
      pageMapLabels: ['1'],
      docs: [
        {
          name: 'content.xhtml',
          body: `<p>${pageBreak('1')}Line1<br/>Line2 &amp; &lt;tag&gt; &quot;q&quot; &#39;s&#39; &amp;lt;not-a-tag&#62;</p>`,
        },
      ],
    });
    expect(index.paragraphs[0].text).toBe('Line1\nLine2 & <tag> "q" \'s\' &lt;not-a-tag>');
    expect(index.paragraphs[0].text).not.toContain('<br');
  });

  it('skips cover, titlepage, toc and aboutbook documents', () => {
    const skip = ['cover.xhtml', 'titlepage.xhtml', 'toc.xhtml', 'aboutbook.xhtml'];
    const docs = skip.map((name) => ({
      name,
      body: `<h2>${name}</h2><p>${pageBreak('1')}Skipped ${name}</p>`,
    }));
    docs.push({
      name: 'content.xhtml',
      body: `<h2>Chapter 1</h2><p>${pageBreak('1')}Real text</p>`,
    });
    const index = parse({ pageMapLabels: ['1'], docs });
    expect(index.paragraphs.map((p) => p.text)).toEqual(['Real text']);
    expect(index.skippedDocs.sort()).toEqual([...skip].sort());
  });

  it('keeps page-map order for MB roman labels instead of numeric sorting', () => {
    const labels = ['vi', 'vii', 'viii', 'ix', '1', '2'];
    const body = [`<h2>Chapter 1</h2>`]
      .concat(labels.map((label) => `<p>${pageBreak(label)}Text ${label}</p>`))
      .join('\n');
    const index = parse({
      pageMapLabels: labels,
      docs: [{ name: 'content.xhtml', body }],
    });
    expect(index.pageLabels.slice(0, 6)).toEqual(labels);
    expect(index.pageLabels.slice(0, 6)).not.toEqual(['1', '2', 'vi', 'vii', 'viii', 'ix']);
    expect(index.paragraphs.map((p) => p.page_label).slice(0, 6)).toEqual(labels);
  });

  it('derives Introduction pages and marks them validated when contiguous', () => {
    const body = `<h2>Preface</h2>
<p>${pageBreak('18')}Preface text</p>
<h2>Introduction</h2>
<p>${pageBreak('19')}Intro 19</p>
<p>${pageBreak('20')}Intro 20</p>
<h2>Chapter 1</h2>
<p>${pageBreak('21')}Body</p>`;
    const index = parse({ pageMapLabels: ['18', '19', '20', '21'], docs: [{ name: 'content.xhtml', body }] });
    expect(index.introPages).toEqual([19, 20]);
    expect(index.introPagesValidated).toBe(true);
    expect(index.chapters.map((c) => c.title)).toEqual(['Preface', 'Introduction', 'Chapter 1']);

    const gapBody = `<h2>Introduction</h2>
<p>${pageBreak('19')}Intro 19</p>
<p>${pageBreak('21')}Intro 21</p>`;
    const gapIndex = parse({
      pageMapLabels: ['19', '20', '21'],
      docs: [{ name: 'content.xhtml', body: gapBody }],
    });
    expect(gapIndex.introPages).toEqual([19, 21]);
    expect(gapIndex.introPagesValidated).toBe(false);
  });

  it('falls back to inline pagebreak order when page-map.xml is absent', () => {
    const index = parse({
      pageMapLabels: null,
      docs: [
        {
          name: 'content.xhtml',
          body: `<p>${pageBreak('1')}One</p><p>${pageBreak('2')}Two</p><p>${pageBreak('3')}Three</p>`,
        },
      ],
    });
    expect(index.pageLabels).toEqual(['1', '2', '3']);
    expect(index.paragraphs.map((p) => p.page_label)).toEqual(['1', '2', '3']);
  });

  it('reads marker labels from title, id or visible [label] text', () => {
    const index = parse({
      pageMapLabels: ['1', '39', '7'],
      docs: [
        {
          name: 'content.xhtml',
          body: `<p><span epub:type="pagebreak" title="1">[1]</span>One</p>
<p><span epub:type="pagebreak" id="p39"></span>Thirty-nine</p>
<p><span epub:type="pagebreak">[7]</span>Seven</p>`,
        },
      ],
    });
    expect(index.paragraphs.map((p) => p.page_label)).toEqual(['1', '39', '7']);
  });

  it('uses the page-map label order even if markers arrive in the same order but labels are non-numeric', () => {
    const index = parse({
      pageMapLabels: ['x', 'xi', 'xii'],
      docs: [
        {
          name: 'content.xhtml',
          body: `<p>${pageBreak('x')}Ten</p><p>${pageBreak('xi')}Eleven</p><p>${pageBreak('xii')}Twelve</p>`,
        },
      ],
    });
    expect(index.pageLabels).toEqual(['x', 'xi', 'xii']);
  });

  it('throws EpubParseError(epub_no_pagebreaks) when a package has no inline markers', () => {
    const pkg: EpubPackageData = {
      opfPath: 'OEBPS/content.opf',
      opfDir: 'OEBPS/',
      title: 'No Markers',
      pageMapLabels: ['1', '2'],
      pageMapPath: 'OEBPS/page-map.xml',
      spine: [
        {
          href: 'OEBPS/content.xhtml',
          base: 'content.xhtml',
          mediaType: 'application/xhtml+xml',
          xml: '<html><body><p>Text without markers</p></body></html>',
        },
      ],
    };
    expect(() => parseEpubPackage(pkg)).toThrowError(EpubParseError);
    try {
      parseEpubPackage(pkg);
    } catch (err) {
      expect((err as EpubParseError).reason).toBe('epub_no_pagebreaks');
    }
  });

  it('throws EpubParseError(epub_invalid_xml) for malformed XHTML', () => {
    let threw = false;
    try {
      parse({
        pageMapLabels: ['1'],
        replace: {
          'OEBPS/content.xhtml':
            '<html><body><p><span epub:type="pagebreak" title="1">[1]</span>Broken <em>nesting</p></em></body></html>',
        },
      });
    } catch (err) {
      threw = true;
      expect(err).toBeInstanceOf(EpubParseError);
      expect((err as EpubParseError).reason).toBe('epub_invalid_xml');
    }
    expect(threw).toBe(true);
  });
});
