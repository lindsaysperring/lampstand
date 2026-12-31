// In-test EPUB fixture builder (fflate) used by the zip-validation, parser and
// import tests. The real EPUBs remain the golden control; these fixtures cover
// malformed / hostile archives and small synthetic books.
import { strToU8, zipSync, type Zippable } from 'fflate';

export interface EpubDocSpec {
  /** Path relative to the OPF directory, e.g. "content.xhtml". */
  name: string;
  /** Inner XHTML of the <body> element. */
  body: string;
}

export interface EpubFixtureOptions {
  title?: string;
  docs?: EpubDocSpec[];
  /** Page labels for OEBPS/page-map.xml (in order); null/undefined omits it. */
  pageMapLabels?: string[] | null;
  pageMapXml?: string;
  mimetypeContent?: string;
  /** false => mimetype deflated (bad EPUB). Default true (stored). */
  mimetypeStored?: boolean;
  /** Entries inserted before mimetype (tests "first entry is not mimetype"). */
  beforeMimetype?: Record<string, string | Uint8Array>;
  /** Override or add entries after the base ones. */
  replace?: Record<string, string | Uint8Array>;
  /** Additional archive entries (e.g. bombs, encryption.xml, traversal names). */
  extra?: Record<string, string | Uint8Array>;
  /** Entry names to omit from the base archive. */
  omit?: string[];
  /** Extra manifest items (can include escaping hrefs). */
  extraManifestItems?: Array<{ id: string; href: string; mediaType: string }>;
  /** Manifest entries to omit (e.g. page-map). */
  omitManifestIds?: string[];
  /** Extra spine itemrefs idrefs. */
  extraSpineIds?: string[];
  opfDir?: string;
  opfXml?: string;
  containerXml?: string;
  compressLevel?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
}

export function xhtmlDoc(title: string, body: string): string {
  return `<?xml version="1.0" encoding="utf-8" ?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" dir="ltr">
<head><title>${title}</title></head>
<body>
${body}
</body>
</html>
`;
}

export function pageBreak(label: string, text?: string): string {
  return `<span epub:type="pagebreak" id="p${label}" title="${label}">${text ?? `[${label}]`}</span>`;
}

export function pageMapXml(labels: string[]): string {
  const pages = labels
    .map((label) => `  <page name="${label}" href="content.xhtml#p${label}"/>`)
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>\n<page-map xmlns="http://www.idpf.org/2007/opf">\n${pages}\n</page-map>\n`;
}

function baseContainer(opfPath: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="${opfPath}" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`;
}

/** Builds a small, valid EPUB archive as bytes (override options to break it). */
export function buildEpubFixture(options: EpubFixtureOptions = {}): Uint8Array {
  const title = options.title ?? 'Test Book';
  const opfDir = options.opfDir ?? 'OEBPS';
  const docs = options.docs ?? [
    {
      name: 'content.xhtml',
      body: `<h2>Chapter 1</h2>
<p>${pageBreak('1')}Alpha paragraph.</p>
<p>Beta paragraph.</p>
<p>${pageBreak('2')}Gamma paragraph.</p>
<p>Delta paragraph.</p>`,
    },
  ];
  const opfPath = `${opfDir}/content.opf`;

  const manifestItems: Array<{ id: string; href: string; mediaType: string }> = docs.map(
    (doc, index) => ({
      id: `doc${index}`,
      href: doc.name,
      mediaType: 'application/xhtml+xml',
    }),
  );
  if (options.pageMapLabels || options.pageMapXml) {
    manifestItems.push({
      id: 'pagemap',
      href: 'page-map.xml',
      mediaType: 'application/oebps-page-map+xml',
    });
  }
  if (options.extraManifestItems) manifestItems.push(...options.extraManifestItems);
  const omitManifest = new Set(options.omitManifestIds ?? []);
  const filteredManifest = manifestItems.filter((item) => !omitManifest.has(item.id));
  const spineIds = [...docs.map((_, index) => `doc${index}`), ...(options.extraSpineIds ?? [])];

  const opfXml =
    options.opfXml ??
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="uuid" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:language>en</dc:language>
    <dc:identifier id="uuid">urn:uuid:test-fixture</dc:identifier>
  </metadata>
  <manifest>
${filteredManifest
  .map(
    (item) =>
      `    <item id="${item.id}" href="${item.href}" media-type="${item.mediaType}"/>`,
  )
  .join('\n')}
  </manifest>
  <spine>
${spineIds.map((id) => `    <itemref idref="${id}"/>`).join('\n')}
  </spine>
</package>
`;
  const containerXml = options.containerXml ?? baseContainer(opfPath);

  const baseEntries: Record<string, string | Uint8Array> = {};
  const mimetypeContent = options.mimetypeContent ?? 'application/epub+zip';
  baseEntries['mimetype'] = mimetypeContent;
  baseEntries['META-INF/container.xml'] = containerXml;
  baseEntries[opfPath] = opfXml;
  if (options.pageMapLabels || options.pageMapXml) {
    baseEntries[`${opfDir}/page-map.xml`] = options.pageMapXml ?? pageMapXml(options.pageMapLabels ?? []);
  }
  for (const doc of docs) {
    baseEntries[`${opfDir}/${doc.name}`] = xhtmlDoc(title, doc.body);
  }

  const omitted = new Set(options.omit ?? []);
  const lib: Record<string, string | Uint8Array> = {};
  if (options.beforeMimetype) {
    for (const [name, data] of Object.entries(options.beforeMimetype)) {
      if (!omitted.has(name)) lib[name] = data;
    }
  }
  for (const [name, data] of Object.entries(baseEntries)) {
    if (!omitted.has(name)) lib[name] = data;
  }
  for (const [name, data] of Object.entries(options.replace ?? {})) {
    lib[name] = data;
  }
  for (const [name, data] of Object.entries(options.extra ?? {})) {
    lib[name] = data;
  }

  const zippable: Zippable = {};
  const level = options.compressLevel ?? 6;
  for (const [name, data] of Object.entries(lib)) {
    const bytes = typeof data === 'string' ? strToU8(data) : data;
    if (name === 'mimetype' && options.mimetypeStored !== false) {
      zippable[name] = [bytes, { level: 0 }];
    } else {
      zippable[name] = [bytes, { level }];
    }
  }
  return zipSync(zippable);
}

/**
 * Sets general-purpose flag bits on one entry in both the central directory
 * and the local header (fflate's zipSync has no flag option).
 */
export function setZipEntryFlags(bytes: Uint8Array, entryName: string, mask: number): Uint8Array {
  const out = new Uint8Array(bytes);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  let eocd = -1;
  for (let i = out.byteLength - 22; i >= Math.max(0, out.byteLength - 22 - 0xffff); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('fixture: EOCD not found');
  const total = view.getUint16(eocd + 10, true);
  let pos = view.getUint32(eocd + 16, true);
  for (let i = 0; i < total; i += 1) {
    if (view.getUint32(pos, true) !== 0x02014b50) throw new Error('fixture: bad CD signature');
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = new TextDecoder().decode(out.subarray(pos + 46, pos + 46 + nameLen));
    if (name === entryName) {
      view.setUint16(pos + 8, view.getUint16(pos + 8, true) | mask, true);
      view.setUint16(localOffset + 6, view.getUint16(localOffset + 6, true) | mask, true);
      return out;
    }
    pos += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`fixture: entry not found: ${entryName}`);
}

/** Small synthetic EPUB with the given paragraphs spread on page labels. */
export function buildParagraphEpub(options: {
  code: string;
  title: string;
  paragraphs: Array<{ page: string; text: string }>;
  extraBody?: string;
  includePageMap?: boolean;
}): Uint8Array {
  const labels: string[] = [];
  for (const paragraph of options.paragraphs) {
    if (!labels.includes(paragraph.page)) labels.push(paragraph.page);
  }
  const bodyParts: string[] = ['<h2>Chapter 1</h2>'];
  let currentPage: string | null = null;
  for (const paragraph of options.paragraphs) {
    let marker = '';
    if (paragraph.page !== currentPage) {
      marker = pageBreak(paragraph.page);
      currentPage = paragraph.page;
    }
    bodyParts.push(`<p>${marker}${paragraph.text}</p>`);
  }
  if (options.extraBody) bodyParts.push(options.extraBody);
  return buildEpubFixture({
    title: options.title,
    pageMapLabels: options.includePageMap === false ? null : labels,
    docs: [{ name: 'content.xhtml', body: bodyParts.join('\n') }],
  });
}
