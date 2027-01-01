import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EPUB_MAX_RATIO,
  EPUB_REJECT_MESSAGES,
  loadEpubPackage,
  readZipCentralDirectory,
  validateEpubZip,
  type EpubRejectReason,
} from '../src/import/epubZip';
import { parseEpubPackage } from '../src/parsers/epubParser';
import { decodeXmlEntities } from '../src/parsers/xmlText';
import {
  buildEpubFixture,
  pageBreak,
  setZipEntryFlags,
  xhtmlDoc,
} from './helpers/epubFixture';
import { fixturePath } from './helpers/fixtureDir';

const REAL_PP = fixturePath('en_PP.epub');

function realPp(): Uint8Array {
  return new Uint8Array(readFileSync(REAL_PP));
}

describe('EPUB zip validation and package loading', () => {
  it('accepts the real en_PP.epub control', () => {
    const bytes = realPp();
    const validation = validateEpubZip(bytes);
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.entries[0].name).toBe('mimetype');
    expect(validation.entries.length).toBe(88);

    const loaded = loadEpubPackage(bytes);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.package.opfPath).toBe('OEBPS/content.opf');
    expect(loaded.package.title).toBe('Patriarchs and Prophets');
    expect(loaded.package.pageMapLabels?.length).toBe(747);
    expect(loaded.package.pageMapLabels?.[0]).toBe('18');
    expect(loaded.package.spine.length).toBeGreaterThan(70);
  });

  it('accepts a small valid synthetic fixture and parses its spine', () => {
    const bytes = buildEpubFixture({ pageMapLabels: ['1', '2'] });
    const loaded = loadEpubPackage(bytes);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.package.title).toBe('Test Book');
    const index = parseEpubPackage(loaded.package);
    expect(index.paragraphs.length).toBe(4);
    expect(index.pageLabels).toEqual(['1', '2']);
    expect(index.paragraphs.map((p) => p.text)).toEqual([
      'Alpha paragraph.',
      'Beta paragraph.',
      'Gamma paragraph.',
      'Delta paragraph.',
    ]);
    // Page-present letters: page 1 has a,b; page 2 has a,b.
    expect(index.paragraphs.map((p) => `${p.page_label}${p.letter}`)).toEqual([
      '1a',
      '1b',
      '2a',
      '2b',
    ]);
  });

  it('rejects files above the size cap (epub_too_large)', () => {
    const bytes = buildEpubFixture();
    const validation = validateEpubZip(bytes, { maxFileBytes: 10 });
    expect(validation.ok).toBe(false);
    if (validation.ok) return;
    expect(validation.reason).toBe('epub_too_large');
    expect(validation.message).toContain('too large');
  });

  it('accepts a file exactly at the cap', () => {
    const bytes = buildEpubFixture();
    const validation = validateEpubZip(bytes, { maxFileBytes: bytes.byteLength });
    expect(validation.ok).toBe(true);
  });

  it('rejects more than 5,000 entries (epub-5001-files)', () => {
    const extra: Record<string, string> = {};
    for (let i = 0; i < 4996; i += 1) extra[`OEBPS/extra/${i}.txt`] = 'x';
    const bytes = buildEpubFixture({ pageMapLabels: ['1', '2'], extra });
    const entries = readZipCentralDirectory(bytes);
    expect(entries.length).toBe(5001);
    const validation = validateEpubZip(bytes);
    expect(validation.ok).toBe(false);
    if (validation.ok) return;
    expect(validation.reason).toBe('epub_too_many_entries');
    // A cap override that allows 5,001 entries gets past the count check.
    const withOverride = validateEpubZip(bytes, { maxEntries: 5001 });
    expect(withOverride.ok).toBe(true);
  });

  it('rejects an entry above the per-entry cap (epub_entry_too_large)', () => {
    const bytes = buildEpubFixture();
    const validation = validateEpubZip(bytes, { maxEntryBytes: 100 });
    expect(validation.ok).toBe(false);
    if (validation.ok) return;
    expect(validation.reason).toBe('epub_entry_too_large');
    expect(validation.message).toContain('60 MB');
  });

  it('rejects uncompressed total above the cap (epub_total_too_large)', () => {
    const bytes = buildEpubFixture();
    const validation = validateEpubZip(bytes, { maxTotalBytes: 120 });
    expect(validation.ok).toBe(false);
    if (validation.ok) return;
    expect(validation.reason).toBe('epub_total_too_large');
  });

  it('rejects a high-ratio zip bomb (epub-bomb)', () => {
    const bomb = new Uint8Array(2_000_000); // zeros deflate to a tiny entry
    const bytes = buildEpubFixture({
      pageMapLabels: ['1', '2'],
      extra: { 'OEBPS/bomb.bin': bomb },
    });
    const validation = validateEpubZip(bytes);
    expect(validation.ok).toBe(false);
    if (validation.ok) return;
    expect(validation.reason).toBe('epub_ratio_exceeded');
    expect(validation.message).toContain('bomb');
    // The allocation is small: the archive itself is well under 1 MB.
    expect(bytes.byteLength).toBeLessThan(200_000);
    expect(EPUB_MAX_RATIO).toBe(150);
  });

  it('rejects path traversal, absolute and backslash entry names (epub-traversal-path)', () => {
    const names = ['../../../sdcard/x.xhtml', '/etc/passwd', 'OEBPS\\..\\..\\evil.xhtml'];
    for (const name of names) {
      const bytes = buildEpubFixture({
        pageMapLabels: ['1', '2'],
        extra: { [name]: '<p>evil</p>' },
      });
      const validation = validateEpubZip(bytes);
      expect(validation.ok).toBe(false);
      if (validation.ok) continue;
      expect(validation.reason).toBe('epub_traversal_path');
      expect(validation.detail).toBe(name);
    }
  });

  it('rejects encrypted entries (flag bit 0) and META-INF/encryption.xml (epub-encrypted)', () => {
    const base = buildEpubFixture({ pageMapLabels: ['1', '2'] });
    const flagged = setZipEntryFlags(base, 'OEBPS/content.xhtml', 0x0001);
    const flaggedResult = validateEpubZip(flagged);
    expect(flaggedResult.ok).toBe(false);
    if (!flaggedResult.ok) {
      expect(flaggedResult.reason).toBe('epub_encrypted');
      expect(flaggedResult.message).toContain('DRM');
    }

    const strong = setZipEntryFlags(base, 'OEBPS/content.xhtml', 0x0040);
    const strongResult = validateEpubZip(strong);
    expect(strongResult.ok).toBe(false);
    if (!strongResult.ok) expect(strongResult.reason).toBe('epub_encrypted');

    const encryptionXml = buildEpubFixture({
      pageMapLabels: ['1', '2'],
      extra: { 'META-INF/encryption.xml': '<encryption/>' },
    });
    const xmlResult = validateEpubZip(encryptionXml);
    expect(xmlResult.ok).toBe(false);
    if (!xmlResult.ok) {
      expect(xmlResult.reason).toBe('epub_encrypted');
      expect(xmlResult.detail).toContain('encryption.xml');
    }
  });

  it('rejects a bad mimetype (content, compressed, or not first entry)', () => {
    const badContent = validateEpubZip(buildEpubFixture({ mimetypeContent: 'application/zip' }));
    expect(badContent.ok).toBe(false);
    if (!badContent.ok) {
      expect(badContent.reason).toBe('epub_bad_mimetype');
      expect(badContent.detail).toContain('application/zip');
    }

    const compressed = validateEpubZip(buildEpubFixture({ mimetypeStored: false }));
    expect(compressed.ok).toBe(false);
    if (!compressed.ok) {
      expect(compressed.reason).toBe('epub_bad_mimetype');
      expect(compressed.detail).toContain('stored');
    }

    const notFirst = validateEpubZip(
      buildEpubFixture({
        beforeMimetype: { 'OEBPS/early.txt': 'x' },
        pageMapLabels: ['1', '2'],
      }),
    );
    expect(notFirst.ok).toBe(false);
    if (!notFirst.ok) {
      expect(notFirst.reason).toBe('epub_bad_mimetype');
      expect(notFirst.detail).toContain('first entry');
    }
  });

  it('rejects billion-laughs DTD entity expansion safely (epub-billion-laughs)', () => {
    const entityDoc = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html [
  <!ENTITY lol "lol">
  <!ENTITY lol1 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY lol2 "&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
]>
<html xmlns="http://www.w3.org/1999/xhtml"><body><p>${pageBreak('1')}&lol3;</p></body></html>`;
    const bytes = buildEpubFixture({
      pageMapLabels: ['1'],
      replace: { 'OEBPS/content.xhtml': entityDoc },
    });
    const started = Date.now();
    const result = loadEpubPackage(bytes);
    const elapsed = Date.now() - started;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('epub_unsafe_xml');
      expect(result.detail).toBe('OEBPS/content.xhtml');
    }
    expect(elapsed).toBeLessThan(2000);
    // Custom entities are never expanded by our own decoder either.
    expect(decodeXmlEntities('&lol3;')).toBe('&lol3;');
  });

  it('rejects an EPUB with no page markers or page labels (epub_no_pagebreaks)', () => {
    const noMarkers = buildEpubFixture({
      docs: [{ name: 'content.xhtml', body: '<h2>Chapter 1</h2><p>Just text.</p>' }],
    });
    const result = loadEpubPackage(noMarkers);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('epub_no_pagebreaks');
      expect(result.message).toContain('no page markers');
    }

    // Page-map present but no inline pagebreak markers is still unusable.
    const pageMapOnly = buildEpubFixture({
      pageMapLabels: ['1', '2'],
      docs: [{ name: 'content.xhtml', body: '<p>Just text.</p>' }],
    });
    const result2 = loadEpubPackage(pageMapOnly);
    expect(result2.ok).toBe(false);
    if (!result2.ok) expect(result2.reason).toBe('epub_no_pagebreaks');
  });

  it('rejects manifest hrefs that escape the package and spine ids not in the manifest', () => {
    const escape = loadEpubPackage(
      buildEpubFixture({
        pageMapLabels: ['1', '2'],
        extraManifestItems: [
          { id: 'bad', href: '../../../outside.xhtml', mediaType: 'application/xhtml+xml' },
        ],
      }),
    );
    expect(escape.ok).toBe(false);
    if (!escape.ok) expect(escape.reason).toBe('epub_bad_href');

    const remote = loadEpubPackage(
      buildEpubFixture({
        pageMapLabels: ['1', '2'],
        extraManifestItems: [
          { id: 'remote', href: 'https://example.com/x.xhtml', mediaType: 'application/xhtml+xml' },
        ],
      }),
    );
    expect(remote.ok).toBe(false);
    if (!remote.ok) expect(remote.reason).toBe('epub_bad_href');

    const missingIdref = loadEpubPackage(
      buildEpubFixture({ pageMapLabels: ['1', '2'], extraSpineIds: ['nope'] }),
    );
    expect(missingIdref.ok).toBe(false);
    if (!missingIdref.ok) expect(missingIdref.reason).toBe('epub_bad_href');
  });

  it('rejects a missing container and non-zip input with named reasons', () => {
    const noContainer = loadEpubPackage(
      buildEpubFixture({ pageMapLabels: ['1', '2'], omit: ['META-INF/container.xml'] }),
    );
    expect(noContainer.ok).toBe(false);
    if (!noContainer.ok) expect(noContainer.reason).toBe('epub_no_container');

    const notZip = validateEpubZip(new Uint8Array([1, 2, 3, 4, 5]));
    expect(notZip.ok).toBe(false);
    if (!notZip.ok) expect(notZip.reason).toBe('epub_not_zip');

    const truncated = realPp().slice(0, 40_000);
    const truncatedResult = validateEpubZip(truncated);
    expect(truncatedResult.ok).toBe(false);
    if (!truncatedResult.ok) {
      expect(['epub_not_zip', 'epub_corrupt']).toContain(truncatedResult.reason);
    }
  });

  it('handles script tags and event handlers as plain text only (epub-script-tags)', () => {
    const body = `<h2>Safe heading</h2>
<p onload="alert('p')">${pageBreak('1')}Safe <script>alert('inside')</script>text <b>bold</b><img src="x" onerror="alert('img')"/></p>
<script>alert('body'); document.write('evil');</script>
<p>Second &amp; last &lt;ok&gt;</p>`;
    const bytes = buildEpubFixture({
      pageMapLabels: ['1'],
      docs: [{ name: 'content.xhtml', body }],
    });
    const loaded = loadEpubPackage(bytes);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const index = parseEpubPackage(loaded.package);
    expect(index.paragraphs.map((p) => p.text)).toEqual(['Safe text bold', 'Second & last <ok>']);
    expect(index.chapters.map((c) => c.title)).toEqual(['Safe heading']);
    const serialized = JSON.stringify(index);
    expect(serialized).not.toContain('<script');
    expect(serialized).not.toContain('alert(');
    expect(serialized).not.toContain('onload');
    expect(serialized).not.toContain('onerror');
    expect(serialized).not.toContain('document.write');
  });

  it('exposes user-visible messages for every named rejection reason', () => {
    const required: EpubRejectReason[] = [
      'epub_too_large',
      'epub_too_many_entries',
      'epub_entry_too_large',
      'epub_total_too_large',
      'epub_ratio_exceeded',
      'epub_bad_mimetype',
      'epub_encrypted',
      'epub_traversal_path',
      'epub_no_pagebreaks',
    ];
    for (const reason of required) {
      const message = EPUB_REJECT_MESSAGES[reason];
      expect(typeof message, reason).toBe('string');
      expect(message.length, reason).toBeGreaterThan(10);
    }
    expect(EPUB_REJECT_MESSAGES.epub_encrypted).toContain('DRM');
  });

  it('exports a usable XML string helper for fixture documents', () => {
    expect(xhtmlDoc('T', '<p>x</p>')).toContain('<body>');
  });
});
