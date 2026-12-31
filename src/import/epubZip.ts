// EPUB package validation + in-memory unzip.
//
// Pure module (fflate + fast-xml-parser only) so it runs unchanged under Node
// tests and on-device Hermes. Nothing is ever extracted to disk and no entry
// outside the OPF manifest (plus mimetype / container.xml / page-map.xml) is
// decompressed.
//
// Security order (sec-ops P0 item 3):
//   1. Inspect the zip central directory BEFORE inflating anything:
//      entry count, names (traversal), encryption flags, per-entry and total
//      uncompressed sizes, compression ratio, mimetype first + stored.
//   2. Parse container.xml -> OPF -> manifest/spine; resolve hrefs relative to
//      the OPF directory and reject hrefs that escape the package.
//   3. Inflate only the selected entries and parse XML with fast-xml-parser
//      with entity processing disabled (v5's equivalent of ignoreDTD) and
//      reject XML that declares its own entities.
import { strFromU8, unzipSync } from 'fflate';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type { EpubPackageData, EpubSpineDoc } from '../parsers/epubParser';
import { decodeXmlEntities, normalizePageLabel } from '../parsers/xmlText';

export const EPUB_MAX_FILE_BYTES = 200 * 1024 * 1024;
export const EPUB_MAX_ENTRIES = 5000;
export const EPUB_MAX_ENTRY_BYTES = 60 * 1024 * 1024;
export const EPUB_MAX_TOTAL_BYTES = 400 * 1024 * 1024;
export const EPUB_MAX_RATIO = 150;
export const EPUB_MIMETYPE = 'application/epub+zip';

export type EpubRejectReason =
  | 'epub_too_large'
  | 'epub_too_many_entries'
  | 'epub_entry_too_large'
  | 'epub_total_too_large'
  | 'epub_ratio_exceeded'
  | 'epub_bad_mimetype'
  | 'epub_encrypted'
  | 'epub_traversal_path'
  | 'epub_not_zip'
  | 'epub_corrupt'
  | 'epub_no_container'
  | 'epub_bad_opf'
  | 'epub_bad_href'
  | 'epub_no_pagebreaks'
  | 'epub_unsafe_xml'
  | 'epub_invalid_xml';

export const EPUB_REJECT_MESSAGES: Record<EpubRejectReason, string> = {
  epub_too_large: 'This EPUB file is too large. The maximum size is 200 MB.',
  epub_too_many_entries: 'This EPUB contains too many files (the limit is 5,000).',
  epub_entry_too_large: 'This EPUB contains a file that is too large (the limit is 60 MB per file).',
  epub_total_too_large: 'This EPUB is too large when uncompressed (the limit is 400 MB).',
  epub_ratio_exceeded: 'This EPUB looks like a compressed archive bomb and was rejected.',
  epub_bad_mimetype: 'This file is not a valid EPUB (its mimetype entry is missing or wrong).',
  epub_encrypted: 'This EPUB is DRM-protected or encrypted and cannot be imported.',
  epub_traversal_path: 'This EPUB contains unsafe file paths and was rejected.',
  epub_not_zip: 'This file is not a readable EPUB archive.',
  epub_corrupt: 'This EPUB archive is damaged and could not be read.',
  epub_no_container: 'This EPUB is missing its container file and cannot be read.',
  epub_bad_opf: "This EPUB's package file (OPF) is missing or invalid.",
  epub_bad_href: 'This EPUB contains an invalid or escaping package reference.',
  epub_no_pagebreaks: 'This EPUB has no page markers, so page and letter references cannot be resolved.',
  epub_unsafe_xml: 'This EPUB contains XML entity declarations and was rejected for safety.',
  epub_invalid_xml: 'A document inside this EPUB could not be parsed.',
};

export class EpubError extends Error {
  readonly reason: EpubRejectReason;
  readonly detail?: string;

  constructor(reason: EpubRejectReason, detail?: string) {
    super(EPUB_REJECT_MESSAGES[reason]);
    this.name = 'EpubError';
    this.reason = reason;
    if (detail !== undefined) this.detail = detail;
  }
}

export interface EpubZipLimits {
  maxFileBytes: number;
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
  maxRatio: number;
}

const DEFAULT_LIMITS: EpubZipLimits = {
  maxFileBytes: EPUB_MAX_FILE_BYTES,
  maxEntries: EPUB_MAX_ENTRIES,
  maxEntryBytes: EPUB_MAX_ENTRY_BYTES,
  maxTotalBytes: EPUB_MAX_TOTAL_BYTES,
  maxRatio: EPUB_MAX_RATIO,
};

export interface ZipEntryInfo {
  name: string;
  /** Compression method: 0 = stored, 8 = deflate. */
  compression: number;
  /** General purpose bit flags from the central directory. */
  flags: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export interface EpubPackageFailure {
  ok: false;
  reason: EpubRejectReason;
  message: string;
  detail?: string;
}

export type EpubValidationResult =
  | { ok: true; entries: ZipEntryInfo[] }
  | EpubPackageFailure;

export type EpubPackageResult =
  | { ok: true; package: EpubPackageData }
  | EpubPackageFailure;

function failure(reason: EpubRejectReason, detail?: string): EpubPackageFailure {
  const out: EpubPackageFailure = { ok: false, reason, message: EPUB_REJECT_MESSAGES[reason] };
  if (detail !== undefined) out.detail = detail;
  return out;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const PAGEBREAK_ATTR_RE = /epub:type\s*=\s*["'][^"']*\bpagebreak\b[^"']*["']/i;

function findEndOfCentralDirectory(view: DataView): number {
  const min = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let i = view.byteLength - 22; i >= min; i -= 1) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) return i;
  }
  return -1;
}

/** True when a zip entry name is absolute or could escape the package root. */
export function isUnsafeEntryName(name: string): boolean {
  if (name.length === 0) return true;
  if (name.startsWith('/') || name.startsWith('\\')) return true;
  if (name.includes('\\')) return true;
  if (/^[A-Za-z]:/.test(name)) return true;
  if (name.includes('\0')) return true;
  return name.split('/').some((segment) => segment === '..');
}

/**
 * Reads and validates the central directory without inflating any entry data.
 * Returns the entries in central-directory order (which must start with
 * `mimetype` for a valid EPUB).
 */
export function readZipCentralDirectory(data: Uint8Array): ZipEntryInfo[] {
  if (data.byteLength < 22) throw new EpubError('epub_not_zip');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const eocd = findEndOfCentralDirectory(view);
  if (eocd < 0) throw new EpubError('epub_not_zip');
  const diskNumber = view.getUint16(eocd + 4, true);
  const cdDisk = view.getUint16(eocd + 6, true);
  const entriesOnDisk = view.getUint16(eocd + 8, true);
  const totalEntries = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (
    totalEntries === 0xffff ||
    entriesOnDisk === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    // ZIP64 archives are not an allowed EPUB shape here (file cap is 200 MB).
    throw new EpubError('epub_corrupt', 'ZIP64 archives are not supported');
  }
  if (diskNumber !== 0 || cdDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new EpubError('epub_corrupt', 'multi-disk archives are not supported');
  }
  if (cdOffset + cdSize > data.byteLength || cdOffset > data.byteLength) {
    throw new EpubError('epub_corrupt', 'central directory is out of bounds');
  }

  const entries: ZipEntryInfo[] = [];
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;
  for (let i = 0; i < totalEntries; i += 1) {
    if (pos + 46 > cdEnd || pos + 46 > data.byteLength) {
      throw new EpubError('epub_corrupt', 'truncated central directory');
    }
    if (view.getUint32(pos, true) !== CENTRAL_DIR_SIGNATURE) {
      throw new EpubError('epub_corrupt', 'bad central directory signature');
    }
    const flags = view.getUint16(pos + 8, true);
    const compression = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);
    const nameStart = pos + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > data.byteLength) throw new EpubError('epub_corrupt', 'truncated entry name');
    const name = strFromU8(data.subarray(nameStart, nameEnd));
    entries.push({
      name,
      compression,
      flags,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    pos = nameEnd + extraLen + commentLen;
    if (pos > cdEnd) throw new EpubError('epub_corrupt', 'central directory entry overruns');
  }
  if (entries.length !== totalEntries) throw new EpubError('epub_corrupt', 'entry count mismatch');
  return entries;
}

function readStoredMimetype(data: Uint8Array, entry: ZipEntryInfo): string {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const offset = entry.localHeaderOffset;
  if (offset + 30 > data.byteLength) throw new EpubError('epub_corrupt', 'missing local header');
  if (view.getUint32(offset, true) !== LOCAL_HEADER_SIGNATURE) {
    throw new EpubError('epub_corrupt', 'bad local header signature');
  }
  const nameLen = view.getUint16(offset + 26, true);
  const extraLen = view.getUint16(offset + 28, true);
  const start = offset + 30 + nameLen + extraLen;
  const end = start + entry.compressedSize;
  if (end > data.byteLength) throw new EpubError('epub_corrupt', 'mimetype data out of bounds');
  return strFromU8(data.subarray(start, end));
}

/**
 * Validates an EPUB byte buffer from its zip headers before any inflation.
 * Named rejection reasons are returned for every cap / shape violation.
 */
export function validateEpubZip(
  data: Uint8Array,
  limits: Partial<EpubZipLimits> = {},
): EpubValidationResult {
  const opts: EpubZipLimits = { ...DEFAULT_LIMITS, ...limits };

  if (data.byteLength > opts.maxFileBytes) {
    return failure(
      'epub_too_large',
      `${data.byteLength} bytes exceeds the ${opts.maxFileBytes}-byte limit`,
    );
  }
  if (data.byteLength < 22) return failure('epub_not_zip');

  let entries: ZipEntryInfo[];
  try {
    entries = readZipCentralDirectory(data);
  } catch (err) {
    if (err instanceof EpubError) return failure(err.reason, err.detail);
    return failure('epub_corrupt', errorMessage(err));
  }

  if (entries.length === 0) return failure('epub_bad_mimetype', 'archive has no entries');
  if (entries.length > opts.maxEntries) {
    return failure('epub_too_many_entries', `${entries.length} entries exceeds limit ${opts.maxEntries}`);
  }

  let totalUncompressed = 0;
  for (const entry of entries) {
    if (isUnsafeEntryName(entry.name)) {
      return failure('epub_traversal_path', entry.name);
    }
    if ((entry.flags & 0x0001) !== 0 || (entry.flags & 0x0040) !== 0) {
      return failure('epub_encrypted', `encrypted entry: ${entry.name}`);
    }
    if (entry.name.toLowerCase() === 'meta-inf/encryption.xml') {
      return failure('epub_encrypted', 'META-INF/encryption.xml present');
    }
    if (entry.compression !== 0 && entry.compression !== 8) {
      return failure('epub_corrupt', `unsupported compression method ${entry.compression} on ${entry.name}`);
    }
    if (entry.uncompressedSize > opts.maxEntryBytes) {
      return failure(
        'epub_entry_too_large',
        `${entry.name}: ${entry.uncompressedSize} bytes exceeds limit ${opts.maxEntryBytes}`,
      );
    }
    totalUncompressed += entry.uncompressedSize;
    if (totalUncompressed > opts.maxTotalBytes) {
      return failure(
        'epub_total_too_large',
        `uncompressed total exceeds ${opts.maxTotalBytes} bytes`,
      );
    }
    if (entry.uncompressedSize > 0) {
      if (entry.compressedSize === 0) {
        return failure('epub_ratio_exceeded', `${entry.name}: non-empty entry with zero compressed size`);
      }
      const ratio = entry.uncompressedSize / entry.compressedSize;
      if (ratio > opts.maxRatio) {
        return failure(
          'epub_ratio_exceeded',
          `${entry.name}: ratio ${ratio.toFixed(1)}:1 exceeds ${opts.maxRatio}:1`,
        );
      }
    }
  }

  const first = entries[0];
  if (!first || first.name !== 'mimetype') {
    return failure('epub_bad_mimetype', `first entry is ${first ? first.name : '(none)'}`);
  }
  if (first.compression !== 0) {
    return failure('epub_bad_mimetype', 'mimetype must be stored uncompressed');
  }
  if (first.uncompressedSize > 256) {
    return failure(
      'epub_bad_mimetype',
      `mimetype is ${first.uncompressedSize} bytes, expected ${EPUB_MIMETYPE.length}`,
    );
  }
  try {
    const content = readStoredMimetype(data, first);
    if (content !== EPUB_MIMETYPE) {
      return failure('epub_bad_mimetype', `mimetype content is ${JSON.stringify(content)}`);
    }
  } catch (err) {
    if (err instanceof EpubError) return failure(err.reason, err.detail);
    return failure('epub_corrupt', errorMessage(err));
  }

  return { ok: true, entries };
}

function extractEntries(data: Uint8Array, names: Set<string>): Record<string, Uint8Array> {
  if (names.size === 0) return {};
  try {
    return unzipSync(data, { filter: (file) => names.has(file.name) });
  } catch (err) {
    throw new EpubError('epub_corrupt', `unzip failed: ${errorMessage(err)}`);
  }
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  // fast-xml-parser v5 replaced ignoreDTD with processEntities:false; with it
  // off the parser never resolves DTD or external entities (and we reject XML
  // that declares custom entities before parsing anyway).
  processEntities: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
  parseTagValue: false,
  trimValues: true,
  allowBooleanAttributes: true,
});

function containsEntityDeclaration(xml: string): boolean {
  return /<!ENTITY\b/i.test(xml);
}

function parseXml(xml: string, label: string): Record<string, unknown> {
  try {
    const validation = XMLValidator.validate(xml);
    if (validation !== true) {
      const err = validation.err;
      throw new Error(`${err?.msg ?? 'malformed XML'} (line ${err?.line ?? '?'})`);
    }
    const parsed: unknown = xmlParser.parse(xml);
    if (parsed === null || typeof parsed !== 'object') {
      throw new Error('XML did not produce an element tree');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    throw new EpubError('epub_invalid_xml', `${label}: ${errorMessage(err)}`);
  }
}

function asArray<T>(value: T | T[] | null | undefined): T[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function attr(node: unknown, name: string): string | null {
  if (!isRecord(node)) return null;
  const value = node[`@_${name}`];
  if (value === null || value === undefined) return null;
  return String(value);
}

function nodeText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (isRecord(node) && node['#text'] !== undefined) return String(node['#text']);
  return '';
}

interface ResolvedHref {
  path: string;
}

/** Resolves a manifest href relative to the OPF directory; rejects escapes. */
export function resolvePackageHref(opfDir: string, href: string): ResolvedHref {
  let clean = href.trim();
  if (clean === '') throw new EpubError('epub_bad_href', 'empty href');
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(clean)) {
    throw new EpubError('epub_bad_href', `absolute or remote href: ${href}`);
  }
  const hash = clean.indexOf('#');
  if (hash >= 0) clean = clean.slice(0, hash);
  const query = clean.indexOf('?');
  if (query >= 0) clean = clean.slice(0, query);
  try {
    clean = decodeURIComponent(clean);
  } catch {
    throw new EpubError('epub_bad_href', `bad percent-encoding: ${href}`);
  }
  if (clean.startsWith('/') || clean.includes('\\')) {
    throw new EpubError('epub_bad_href', `unsafe href: ${href}`);
  }
  const baseParts = opfDir === '' ? [] : opfDir.split('/').filter((part) => part !== '');
  const parts = [...baseParts, ...clean.split('/')];
  const out: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length === 0) throw new EpubError('epub_bad_href', `href escapes package: ${href}`);
      out.pop();
      continue;
    }
    out.push(part);
  }
  if (out.length === 0) throw new EpubError('epub_bad_href', `href resolves to nothing: ${href}`);
  return { path: out.join('/') };
}

function opfDirectory(opfPath: string): string {
  const slash = opfPath.lastIndexOf('/');
  return slash < 0 ? '' : opfPath.slice(0, slash + 1);
}

function baseName(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? path : path.slice(slash + 1);
}

/**
 * Validates the zip, parses container.xml -> OPF -> manifest/spine and the
 * page-map, and inflates only the entries needed for reading.
 */
export function loadEpubPackage(
  data: Uint8Array,
  limits: Partial<EpubZipLimits> = {},
): EpubPackageResult {
  const validation = validateEpubZip(data, limits);
  if (!validation.ok) return validation;
  const entryNames = validation.entries.map((entry) => entry.name);
  const entrySet = new Set(entryNames);
  const findEntryName = (path: string): string | null => {
    if (entrySet.has(path)) return path;
    const lower = path.toLowerCase();
    return entryNames.find((name) => name.toLowerCase() === lower) ?? null;
  };

  try {
    const containerName = findEntryName('META-INF/container.xml');
    if (!containerName) throw new EpubError('epub_no_container');
    const containerXml = extractEntryText(data, containerName);
    if (containerXml === null) throw new EpubError('epub_no_container');
    if (containsEntityDeclaration(containerXml)) {
      throw new EpubError('epub_unsafe_xml', containerName);
    }
    const containerRoot = parseXml(containerXml, containerName);
    const containerNode = (containerRoot['container'] ?? containerRoot['ocf:container']) as unknown;
    const rootfiles = asArray(
      isRecord(containerNode) ? (containerNode['rootfiles'] ?? null) : null,
    );
    const rootfileNodes = rootfiles.flatMap((rootfilesNode) =>
      asArray(isRecord(rootfilesNode) ? rootfilesNode['rootfile'] : null),
    );
    const rootfile =
      rootfileNodes.find(
        (candidate) => attr(candidate, 'media-type') === 'application/oebps-package+xml',
      ) ?? rootfileNodes[0];
    const opfRawPath = attr(rootfile, 'full-path');
    if (!opfRawPath) throw new EpubError('epub_no_container', 'rootfile full-path missing');
    if (isUnsafeEntryName(opfRawPath)) {
      throw new EpubError('epub_traversal_path', `container full-path: ${opfRawPath}`);
    }
    const opfEntryName = findEntryName(opfRawPath);
    if (!opfEntryName) throw new EpubError('epub_bad_opf', `OPF entry not found: ${opfRawPath}`);
    const opfXml = extractEntryText(data, opfEntryName);
    if (opfXml === null) throw new EpubError('epub_bad_opf', `OPF entry unreadable: ${opfRawPath}`);
    if (containsEntityDeclaration(opfXml)) {
      throw new EpubError('epub_unsafe_xml', opfEntryName);
    }
    const opfRoot = parseXml(opfXml, opfEntryName);
    const pkgNode = opfRoot['package'] ?? opfRoot['opf:package'];
    if (!isRecord(pkgNode)) throw new EpubError('epub_bad_opf', 'missing package element');
    const opfDir = opfDirectory(opfEntryName);

    let title = '';
    if (isRecord(pkgNode['metadata'])) {
      const metadata = pkgNode['metadata'];
      const titleNode = metadata['dc:title'] ?? metadata['title'];
      const firstTitle = asArray(titleNode)[0];
      title = decodeXmlEntities(nodeText(firstTitle)).replace(/\s+/g, ' ').trim();
    }

    interface ManifestItem {
      id: string;
      href: string;
      path: string;
      mediaType: string;
      properties: string;
    }
    const manifestNode = pkgNode['manifest'];
    const itemNodes = asArray(isRecord(manifestNode) ? manifestNode['item'] : null);
    if (itemNodes.length === 0) throw new EpubError('epub_bad_opf', 'manifest is empty');
    const manifest = new Map<string, ManifestItem>();
    for (const itemNode of itemNodes) {
      const id = attr(itemNode, 'id');
      const href = attr(itemNode, 'href');
      if (!id || !href) throw new EpubError('epub_bad_opf', 'manifest item missing id or href');
      const resolved = resolvePackageHref(opfDir, href);
      manifest.set(id, {
        id,
        href,
        path: resolved.path,
        mediaType: attr(itemNode, 'media-type') ?? '',
        properties: attr(itemNode, 'properties') ?? '',
      });
    }

    const spineNode = pkgNode['spine'];
    const itemRefNodes = asArray(isRecord(spineNode) ? spineNode['itemref'] : null);
    if (itemRefNodes.length === 0) throw new EpubError('epub_bad_opf', 'spine is empty');

    const spineItems: ManifestItem[] = [];
    for (const itemRef of itemRefNodes) {
      const idref = attr(itemRef, 'idref');
      if (!idref) throw new EpubError('epub_bad_opf', 'spine itemref missing idref');
      const item = manifest.get(idref);
      if (!item) {
        throw new EpubError('epub_bad_href', `spine itemref ${idref} is not in the manifest`);
      }
      const isDocument =
        item.mediaType === 'application/xhtml+xml' ||
        /\.x?html?$/i.test(item.path);
      if (isDocument) spineItems.push(item);
    }
    if (spineItems.length === 0) throw new EpubError('epub_bad_opf', 'spine has no documents');

    for (const item of spineItems) {
      if (!findEntryName(item.path)) {
        throw new EpubError('epub_corrupt', `spine document missing from archive: ${item.path}`);
      }
    }

    // Page-map: manifest-declared page-map, else a sibling page-map.xml.
    let pageMapPath: string | null = null;
    const declaredPageMap = [...manifest.values()].find(
      (item) =>
        item.mediaType === 'application/oebps-page-map+xml' ||
        baseName(item.path).toLowerCase() === 'page-map.xml',
    );
    if (declaredPageMap) {
      if (!findEntryName(declaredPageMap.path)) {
        throw new EpubError('epub_corrupt', `page-map missing from archive: ${declaredPageMap.path}`);
      }
      pageMapPath = findEntryName(declaredPageMap.path);
    } else {
      const sibling = findEntryName(`${opfDir}page-map.xml`);
      if (sibling) pageMapPath = sibling;
    }

    const selected = new Set<string>([containerName, opfEntryName]);
    for (const item of spineItems) {
      const name = findEntryName(item.path);
      if (name) selected.add(name);
    }
    if (pageMapPath) selected.add(pageMapPath);
    const files = extractEntries(data, selected);

    let pageMapLabels: string[] | null = null;
    if (pageMapPath) {
      const bytes = files[pageMapPath];
      if (!bytes) throw new EpubError('epub_corrupt', `page-map unreadable: ${pageMapPath}`);
      const pageMapXml = strFromU8(bytes);
      if (containsEntityDeclaration(pageMapXml)) {
        throw new EpubError('epub_unsafe_xml', pageMapPath);
      }
      const pageMapRoot = parseXml(pageMapXml, pageMapPath);
      const mapNode =
        pageMapRoot['page-map'] ??
        pageMapRoot['opf:page-map'] ??
        Object.entries(pageMapRoot).find(([key]) => key.toLowerCase().endsWith('page-map'))?.[1];
      const pageNodes = asArray(isRecord(mapNode) ? mapNode['page'] : null);
      const labels: string[] = [];
      const seen = new Set<string>();
      for (const pageNode of pageNodes) {
        const rawLabel = attr(pageNode, 'name');
        const label = normalizePageLabel(rawLabel);
        if (label === null) continue;
        if (seen.has(label)) continue;
        seen.add(label);
        labels.push(label);
      }
      pageMapLabels = labels.length > 0 ? labels : null;
    }

    const spine: EpubSpineDoc[] = [];
    for (const item of spineItems) {
      const entryName = findEntryName(item.path);
      if (!entryName) throw new EpubError('epub_corrupt', `missing spine entry: ${item.path}`);
      const bytes = files[entryName];
      if (!bytes) throw new EpubError('epub_corrupt', `spine entry unreadable: ${item.path}`);
      const xml = strFromU8(bytes);
      if (containsEntityDeclaration(xml)) {
        throw new EpubError('epub_unsafe_xml', entryName);
      }
      spine.push({ href: entryName, base: baseName(entryName), mediaType: item.mediaType, xml });
    }

    const hasInlineMarker = spine.some((doc) => PAGEBREAK_ATTR_RE.test(doc.xml));
    if (!hasInlineMarker) throw new EpubError('epub_no_pagebreaks');

    return {
      ok: true,
      package: {
        opfPath: opfEntryName,
        opfDir,
        title: title === '' ? null : title,
        spine,
        pageMapLabels,
        pageMapPath,
      },
    };
  } catch (err) {
    if (err instanceof EpubError) return failure(err.reason, err.detail);
    return failure('epub_corrupt', errorMessage(err));
  }
}

function extractEntryText(data: Uint8Array, name: string): string | null {
  const files = extractEntries(data, new Set([name]));
  const bytes = files[name];
  return bytes ? strFromU8(bytes) : null;
}
