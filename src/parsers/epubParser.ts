// Pure EPUB XHTML -> paragraph index parser.
//
// Takes the package data produced by `loadEpubPackage` (zip validation and
// container/OPF/page-map parsing live in src/import/epubZip.ts) and walks the
// spine in order, extracting headings, paragraphs and inline pagebreak
// markers. No React Native/expo imports: runs unchanged under Node.
//
// Paragraph page tracking follows the plan's page-present convention:
//   - page_label      = page active at the paragraph's first non-whitespace text
//   - end_page_label  = page active at the paragraph's last non-whitespace text
//   - para_index_on_page / letter = ordinal among the paragraphs PRESENT on the
//     paragraph's start page (paragraphs starting there plus any continuing
//     from an earlier page), using page-map order.
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { decodeXmlEntities, letterForIndex, normalizeParagraphText } from './xmlText';

export interface EpubSpineDoc {
  href: string;
  base: string;
  mediaType: string;
  xml: string;
}

export interface EpubPackageData {
  opfPath: string;
  opfDir: string;
  title: string | null;
  spine: EpubSpineDoc[];
  /** Page labels from page-map.xml in document order (authoritative), or null. */
  pageMapLabels: string[] | null;
  pageMapPath: string | null;
}

export interface EpubParagraph {
  seq: number;
  page_label: string | null;
  end_page_label: string | null;
  para_index_on_page: number | null;
  letter: string | null;
  chapter: string | null;
  chapter_raw: string | null;
  doc: string;
  text: string;
}

export interface EpubChapter {
  doc: string;
  level: number;
  title: string;
}

export interface EpubIndex {
  title: string | null;
  paragraphs: EpubParagraph[];
  chapters: EpubChapter[];
  /** All page labels in reading (page-map) order; includes pages without paragraphs. */
  pageLabels: string[];
  /** Numeric EPUB page labels of the Introduction chapter (PP: 19-28). */
  introPages: number[];
  introPagesValidated: boolean;
  skippedDocs: string[];
}

export type EpubParseErrorReason = 'epub_invalid_xml' | 'epub_no_pagebreaks';

export class EpubParseError extends Error {
  readonly reason: EpubParseErrorReason;
  readonly detail?: string;

  constructor(reason: EpubParseErrorReason, detail?: string) {
    super(
      reason === 'epub_no_pagebreaks'
        ? 'This EPUB has no page markers.'
        : 'A document inside this EPUB could not be parsed.',
    );
    this.name = 'EpubParseError';
    this.reason = reason;
    if (detail !== undefined) this.detail = detail;
  }
}

export const SKIP_DOC_BASENAMES: ReadonlySet<string> = new Set([
  'cover.xhtml',
  'titlepage.xhtml',
  'toc.xhtml',
  'aboutbook.xhtml',
]);

const xhtmlParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  // Never expand DTD entities (fast-xml-parser v5 replacement for ignoreDTD).
  processEntities: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
  parseTagValue: false,
  trimValues: false,
  allowBooleanAttributes: true,
});

interface WalkState {
  currentPage: string | null;
  currentChapter: string | null;
  currentChapterRaw: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function elementKeys(node: Record<string, unknown>): string[] {
  return Object.keys(node).filter((key) => key !== ':@');
}

function pagebreakAttributes(node: Record<string, unknown>): Record<string, unknown> | null {
  const attrs = node[':@'];
  if (!isRecord(attrs)) return null;
  return attrs;
}

function isPagebreakSpan(tag: string, node: Record<string, unknown>): boolean {
  if (tag !== 'span' && !tag.endsWith(':span')) return false;
  const attrs = pagebreakAttributes(node);
  if (!attrs) return false;
  const typeValue = attrs['@_epub:type'] ?? attrs['@_type'];
  if (typeof typeValue !== 'string') return false;
  return typeValue.split(/\s+/).includes('pagebreak');
}

/** Text content of a node list, skipping script/style subtrees and pagebreak markers. */
function textFromNodes(nodes: unknown[]): string {
  let out = '';
  for (const node of nodes) {
    if (!isRecord(node)) continue;
    for (const key of elementKeys(node)) {
      if (key === '#text') {
        out += String(node['#text'] ?? '');
        continue;
      }
      if (key.startsWith('#')) continue;
      if (key === 'br') {
        out += '\n';
        continue;
      }
      if (key === 'script' || key === 'style') continue;
      if (isPagebreakSpan(key, node)) continue;
      const child = node[key];
      if (Array.isArray(child)) out += textFromNodes(child);
      else if (typeof child === 'string') out += child;
    }
  }
  return out;
}

function normalizeHeading(text: string): string {
  return decodeXmlEntities(text).replace(/\s+/g, ' ').trim();
}

function pageLabelFromMarker(attrs: Record<string, unknown>, markerText: string): string | null {
  const title = attrs['@_title'];
  if (typeof title === 'string') {
    const trimmed = title.trim();
    if (/^\d+$/.test(trimmed)) return trimmed;
    if (/^[ivxlcdm]+$/i.test(trimmed)) return trimmed.toLowerCase();
  }
  const id = attrs['@_id'];
  if (typeof id === 'string') {
    const numeric = /^p(\d+)$/.exec(id);
    if (numeric) return numeric[1];
    const roman = /^p([ivxlcdm]+)$/i.exec(id);
    if (roman) return roman[1].toLowerCase();
  }
  if (typeof title === 'string') {
    const embedded = /(\d+)/.exec(title);
    if (embedded) return embedded[1];
  }
  const visible = markerText.replace(/[[\]\s]/g, '');
  if (/^\d+$/.test(visible)) return visible;
  if (/^[ivxlcdm]+$/i.test(visible)) return visible.toLowerCase();
  return null;
}

/** Builds the page-present lists keyed by page label, using page-map order. */
export function buildPagePresentLists(
  paragraphs: EpubParagraph[],
  pageLabels: string[],
): Map<string, EpubParagraph[]> {
  const labelIndex = new Map<string, number>();
  pageLabels.forEach((label, index) => {
    if (!labelIndex.has(label)) labelIndex.set(label, index);
  });
  const byPage = new Map<string, EpubParagraph[]>();
  for (const paragraph of paragraphs) {
    if (paragraph.page_label === null) continue;
    const start = labelIndex.get(paragraph.page_label);
    if (start === undefined) continue;
    let end =
      paragraph.end_page_label !== null
        ? labelIndex.get(paragraph.end_page_label)
        : undefined;
    if (end === undefined) end = start;
    if (end < start) end = start;
    for (let k = start; k <= end; k += 1) {
      const label = pageLabels[k];
      let list = byPage.get(label);
      if (!list) {
        list = [];
        byPage.set(label, list);
      }
      if (list[list.length - 1] !== paragraph) list.push(paragraph);
    }
  }
  return byPage;
}

/**
 * Parses the spine documents of an EPUB package into the paragraph index.
 * Throws EpubParseError for invalid XHTML or an EPUB without page markers.
 */
export function parseEpubPackage(pkg: EpubPackageData): EpubIndex {
  const paragraphs: EpubParagraph[] = [];
  const chapters: EpubChapter[] = [];
  const skippedDocs: string[] = [];
  const markers: string[] = [];
  const state: WalkState = {
    currentPage: null,
    currentChapter: null,
    currentChapterRaw: null,
  };

  for (const doc of pkg.spine) {
    const base = doc.base;
    if (SKIP_DOC_BASENAMES.has(base.toLowerCase())) {
      skippedDocs.push(base);
      continue;
    }
    const bodyMatch =
      /<(?:[A-Za-z0-9_-]+:)?body\b[^>]*>([\s\S]*)<\/(?:[A-Za-z0-9_-]+:)?body\s*>/i.exec(doc.xml);
    if (!bodyMatch) continue;
    const bodyXml = `<body>${bodyMatch[1]}</body>`;
    const validation = XMLValidator.validate(bodyXml);
    if (validation !== true) {
      const err = validation.err;
      throw new EpubParseError(
        'epub_invalid_xml',
        `${base}: ${err?.msg ?? 'malformed XHTML'} (line ${err?.line ?? '?'})`,
      );
    }
    let parsed: unknown[];
    try {
      const parsedDoc = xhtmlParser.parse(bodyXml) as unknown;
      if (!Array.isArray(parsedDoc)) throw new Error('XML did not produce a node list');
      parsed = parsedDoc;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new EpubParseError('epub_invalid_xml', `${base}: ${message}`);
    }
    const bodyNode = parsed.find((node) => {
      if (!isRecord(node)) return false;
      return elementKeys(node).some((key) => key === 'body' || key.endsWith(':body'));
    });
    if (!isRecord(bodyNode)) continue;
    const bodyKey = elementKeys(bodyNode).find((key) => key === 'body' || key.endsWith(':body'));
    if (!bodyKey) continue;
    const bodyChildren = bodyNode[bodyKey];
    if (!Array.isArray(bodyChildren)) continue;

    const recordMarker = (label: string | null): string | null => {
      if (label !== null) markers.push(label);
      return label;
    };

    const visitParagraph = (children: unknown[]): boolean => {
      let sawText = false;
      let pageAtStart: string | null = null;
      let pageAtEnd: string | null = null;
      const parts: string[] = [];

      const visit = (nodes: unknown[]): void => {
        for (const node of nodes) {
          if (!isRecord(node)) continue;
          for (const key of elementKeys(node)) {
            if (key === '#text') {
              const chunk = decodeXmlEntities(String(node['#text'] ?? ''));
              if (/\S/.test(chunk)) {
                if (!sawText) {
                  sawText = true;
                  pageAtStart = state.currentPage;
                }
                pageAtEnd = state.currentPage;
              }
              parts.push(chunk);
              continue;
            }
            if (key.startsWith('#')) continue;
            if (key === 'br') {
              parts.push('\n');
              continue;
            }
            if (key === 'script' || key === 'style') continue;
            if (isPagebreakSpan(key, node)) {
              const child = node[key];
              const markerText = Array.isArray(child) ? textFromNodes(child) : '';
              const label = pageLabelFromMarker(pagebreakAttributes(node) ?? {}, markerText);
              if (label !== null) {
                if (!sawText) state.currentPage = label;
                state.currentPage = label;
                recordMarker(label);
              }
              parts.push(' ');
              continue;
            }
            const child = node[key];
            if (Array.isArray(child)) visit(child);
            else if (typeof child === 'string') parts.push(decodeXmlEntities(child));
          }
        }
      };

      visit(children);
      const text = normalizeParagraphText(parts.join(''));
      if (text === '') return false;
      if (pageAtStart === null) pageAtStart = state.currentPage;
      if (pageAtEnd === null) pageAtEnd = pageAtStart;
      paragraphs.push({
        seq: paragraphs.length,
        page_label: pageAtStart,
        end_page_label: pageAtEnd,
        para_index_on_page: null,
        letter: null,
        chapter: state.currentChapter,
        chapter_raw: state.currentChapterRaw,
        doc: base,
        text,
      });
      return true;
    };

    const walkBlocks = (nodes: unknown[]): void => {
      for (const node of nodes) {
        if (!isRecord(node)) continue;
        for (const key of elementKeys(node)) {
          if (key.startsWith('#')) continue;
          if (key === 'script' || key === 'style') continue;
          const headingMatch = /^(?:[A-Za-z0-9_-]+:)?h([1-4])$/.exec(key);
          if (headingMatch) {
            const level = Number(headingMatch[1]);
            const children = node[key];
            const rawText = Array.isArray(children) ? textFromNodes(children) : '';
            const title = normalizeHeading(rawText);
            if (title !== '' && level <= 3) {
              state.currentChapter = title;
              state.currentChapterRaw = title;
              chapters.push({ doc: base, level, title });
            }
            continue;
          }
          if (isPagebreakSpan(key, node)) {
            const children = node[key];
            const markerText = Array.isArray(children) ? textFromNodes(children) : '';
            const label = pageLabelFromMarker(pagebreakAttributes(node) ?? {}, markerText);
            if (label !== null) {
              state.currentPage = label;
              recordMarker(label);
            }
            continue;
          }
          if (key === 'p' || key.endsWith(':p')) {
            const children = node[key];
            if (Array.isArray(children)) visitParagraph(children);
            continue;
          }
          if (key === 'br') continue;
          const child = node[key];
          if (Array.isArray(child)) walkBlocks(child);
        }
      }
    };

    walkBlocks(bodyChildren);
  }

  if (markers.length === 0) {
    throw new EpubParseError('epub_no_pagebreaks', 'no inline pagebreak marker was found');
  }

  // Page order: page-map labels are authoritative; any inline marker label not
  // present in the page-map is spliced after the previous marker's position.
  const uniqueMarkers: string[] = [];
  const seenMarkers = new Set<string>();
  for (const label of markers) {
    if (!seenMarkers.has(label)) {
      seenMarkers.add(label);
      uniqueMarkers.push(label);
    }
  }
  const pageLabels: string[] = pkg.pageMapLabels ? [...pkg.pageMapLabels] : [];
  let lastMarkerIndex = -1;
  for (const label of uniqueMarkers) {
    const existing = pageLabels.indexOf(label);
    if (existing >= 0) {
      lastMarkerIndex = existing;
      continue;
    }
    const insertAt =
      pageLabels.length === 0
        ? 0
        : lastMarkerIndex >= 0
          ? lastMarkerIndex + 1
          : pkg.pageMapLabels
            ? 0
            : pageLabels.length;
    pageLabels.splice(insertAt, 0, label);
    lastMarkerIndex = insertAt;
  }

  // Page-present letter assignment: a paragraph's letter is its ordinal among
  // the paragraphs present on its start page.
  const byPage = buildPagePresentLists(paragraphs, pageLabels);
  for (const paragraph of paragraphs) {
    if (paragraph.page_label === null) continue;
    const list = byPage.get(paragraph.page_label);
    const index = list ? list.indexOf(paragraph) : -1;
    const safeIndex = index >= 0 ? index : 0;
    paragraph.para_index_on_page = safeIndex;
    paragraph.letter = letterForIndex(safeIndex);
  }

  // Introduction pages (heading text "Introduction") for the roman alias.
  const introSet = new Set<number>();
  for (const paragraph of paragraphs) {
    if (paragraph.chapter !== 'Introduction') continue;
    for (const label of [paragraph.page_label, paragraph.end_page_label]) {
      if (label !== null && /^\d+$/.test(label)) introSet.add(Number(label));
    }
  }
  const introPages = [...introSet].sort((a, b) => a - b);
  let introPagesValidated = introPages.length > 0;
  for (let i = 1; i < introPages.length; i += 1) {
    if (introPages[i] !== introPages[i - 1] + 1) introPagesValidated = false;
  }

  return {
    title: pkg.title,
    paragraphs,
    chapters,
    pageLabels,
    introPages,
    introPagesValidated,
    skippedDocs,
  };
}
