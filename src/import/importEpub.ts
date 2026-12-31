// SOP EPUB import pipeline (Node-testable core + device picker/file helpers).
//
// Flow: extension/size check -> copy to app-private dir (temp name) -> hash ->
// validate zip/package -> parse paragraphs -> infer book code -> duplicate
// check -> single transaction (sop_book, sop_paragraph, lookup meta,
// sop_range rebuild for every affected day) -> move temp to final name.
// Any rejection deletes the copy/temp and registers nothing.
import type { SqlDb } from '../db/sql';
import type { PlanData } from '../domain/types';
import {
  EPUB_MAX_FILE_BYTES,
  EPUB_REJECT_MESSAGES,
  EpubError,
  loadEpubPackage,
  type EpubRejectReason,
  type EpubZipLimits,
} from './epubZip';
import {
  EpubParseError,
  parseEpubPackage,
  type EpubIndex,
  type EpubParagraph,
} from '../parsers/epubParser';
import {
  SOP_BOOK_CODES,
  parseSopRef,
  type SopBookCode,
} from '../parsers/sopRefParser';
import { resolveSopRef } from '../parsers/sopResolver';
import {
  deactivateSopCode,
  deleteSopRangesForDay,
  getSopBookByCodeAndSha,
  insertSopBook,
  insertSopParagraphs,
  insertSopRange,
  loadActiveSopLookup,
  setActiveSopBook,
  setSopLookupMeta,
  type NewSopParagraph,
  type SopBookRow,
} from '../repositories/sopRepository';

export const SOP_EXTENSION = '.epub';
export const DEFAULT_SOP_DEST_DIR = 'sops'; // device: Paths.document/sops

export const SOP_BOOK_TITLES: Record<SopBookCode, string> = {
  PP: 'Patriarchs and Prophets',
  PK: 'Prophets and Kings',
  SC: 'Steps to Christ',
  DA: 'The Desire of Ages',
  MB: 'Thoughts from the Mount of Blessing',
  COL: 'Christ’s Object Lessons',
};

const KNOWN_CODES: ReadonlySet<string> = new Set(SOP_BOOK_CODES);

export type SopRejectReason =
  | EpubRejectReason
  | 'sop_unsupported_file'
  | 'sop_file_unreadable'
  | 'sop_write_failed'
  | 'sop_unknown_book_code'
  | 'sop_invalid_book_code'
  | 'sop_import_failed';

export const SOP_REJECT_MESSAGES: Record<SopRejectReason, string> = {
  ...EPUB_REJECT_MESSAGES,
  sop_unsupported_file: 'Choose an EPUB file (.epub).',
  sop_file_unreadable: 'The selected file could not be read.',
  sop_write_failed: 'The EPUB file could not be copied into the app.',
  sop_unknown_book_code:
    'Could not tell which book this EPUB is. Pick the book code (PP, PK, SC, DA, MB or COL) before importing.',
  sop_invalid_book_code: 'That is not a recognised SOP book code.',
  sop_import_failed: 'The EPUB could not be saved. Nothing was imported.',
};

export interface EpubImportAdapter {
  ensureDir(dir: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  size(path: string): Promise<number>;
  copy(sourcePath: string, destPath: string): Promise<void>;
  move(sourcePath: string, destPath: string): Promise<void>;
  remove(path: string): Promise<void>;
  hashSha256(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
}

export type SopImportStage =
  | 'checking'
  | 'copying'
  | 'validating'
  | 'parsing'
  | 'resolving'
  | 'done';

export interface SopImportProgress {
  stage: SopImportStage;
  message: string;
}

export interface ImportSopRequest {
  sourcePath: string;
  fileName: string;
  destDir: string;
  /** User-picked code (PP/PK/SC/DA/MB/COL); when omitted it is inferred. */
  code?: string;
  now?: string;
  limits?: Partial<EpubZipLimits>;
}

export type SopImportOutcome =
  | {
      ok: true;
      status: 'imported' | 'duplicate';
      book: SopBookRow;
      active: boolean;
      message: string;
    }
  | {
      ok: false;
      reason: SopRejectReason;
      message: string;
      detail?: string;
      needsCode?: boolean;
      detectedTitle?: string | null;
    };

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function stripTrailingSlashes(path: string): string {
  return path.replace(/\/+$/, '');
}

function splitExtension(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return { stem: name, ext: '' };
  return { stem: name.slice(0, dot), ext: name.slice(dot) };
}

export function isSupportedSopFileName(fileName: string): boolean {
  return fileName.toLowerCase().endsWith(SOP_EXTENSION);
}

export function sanitizeSopFileName(fileName: string): string {
  const lastSegment = fileName.split(/[\\/]/).pop() ?? '';
  let safe = lastSegment.replace(/[^A-Za-z0-9._-]/g, '_');
  safe = safe.replace(/^\.+/, '');
  safe = safe.replace(/\.{2,}/g, '.');
  if (!safe) return 'sop.epub';
  if (!/^[A-Za-z0-9]/.test(safe)) {
    safe = 'sop_' + safe.replace(/^[_-]+/, '');
  }
  if (safe.length > 80) {
    const { stem, ext: rawExt } = splitExtension(safe);
    const ext = rawExt.length <= 10 ? rawExt : rawExt.slice(0, 10);
    const maxStem = Math.max(1, 80 - ext.length);
    safe = stem.slice(0, maxStem) + (ext || SOP_EXTENSION);
  }
  if (!isSupportedSopFileName(safe)) safe += SOP_EXTENSION;
  return safe;
}

/** Infers a book code from a token in the file name (`en_PP.epub` -> PP). */
export function inferSopCodeFromFileName(fileName: string): SopBookCode | null {
  const base = fileName.split(/[\\/]/).pop() ?? '';
  const stem = base.replace(/\.[^.]+$/, '');
  const tokens = stem
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((token) => token !== '');
  for (const token of tokens) {
    if (KNOWN_CODES.has(token)) return token as SopBookCode;
  }
  return null;
}

const TITLE_PATTERNS: Array<[SopBookCode, string[]]> = [
  ['PP', ['patriarchs and prophets']],
  ['PK', ['prophets and kings']],
  ['SC', ['steps to christ']],
  ['DA', ['the desire of ages', 'desire of ages']],
  ['MB', ['thoughts from the mount of blessing', 'thoughts from mount of blessing']],
  ['COL', ['christs object lessons', 'christ object lessons']],
];

/** Infers a book code from the OPF title (e.g. "Patriarchs and Prophets" -> PP). */
export function inferSopCodeFromTitle(title: string | null): SopBookCode | null {
  if (!title) return null;
  const normalized = title
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  for (const [code, patterns] of TITLE_PATTERNS) {
    if (patterns.some((pattern) => normalized.includes(pattern))) return code;
  }
  return null;
}

async function removeQuiet(adapter: EpubImportAdapter, path: string): Promise<void> {
  try {
    await adapter.remove(path);
  } catch {
    // best-effort cleanup
  }
}

function pageNumberRange(labels: string[]): { min: number | null; max: number | null } {
  const numbers = labels
    .filter((label) => /^\d+$/.test(label))
    .map((label) => Number(label));
  if (numbers.length === 0) return { min: null, max: null };
  return { min: Math.min(...numbers), max: Math.max(...numbers) };
}

export interface RebuildResult {
  days: number;
  spans: number;
  resolvedSpans: number;
}

/**
 * Re-resolves `sop_range` rows for every plan day that references any of
 * `codes` (all codes by default). Rows for other days are left untouched.
 * Progress tables are never touched: re-imports/rebuilds never reset progress.
 */
export async function rebuildSopRanges(
  appDb: SqlDb,
  plan: PlanData,
  codes: string[] = [...SOP_BOOK_CODES],
): Promise<RebuildResult> {
  const codeSet = new Set(codes.map((code) => code.toUpperCase()));
  const lookup = await loadActiveSopLookup(appDb);
  let days = 0;
  let spans = 0;
  let resolvedSpans = 0;

  for (const section of plan.sections) {
    for (const day of section.days) {
      const ref = day.sop_ref.trim();
      if (ref === '') continue;
      const parsed = parseSopRef(ref);
      const affected = parsed.spans.some(
        (span) => span.book !== '' && codeSet.has(span.book.toUpperCase()),
      );
      if (!affected) continue;
      const result = resolveSopRef(ref, lookup);
      await deleteSopRangesForDay(appDb, section.section, day.day);
      for (let ord = 0; ord < result.spans.length; ord += 1) {
        const span = result.spans[ord];
        const parsedSpan = parsed.spans[ord];
        await insertSopRange(appDb, {
          section: section.section,
          day: day.day,
          ord,
          book_code: span.book || parsedSpan?.book || '',
          raw_span: span.rawSpan || parsedSpan?.raw || ref,
          start_seq: span.startSeq,
          end_seq: span.endSeq,
          start_page: span.startPage,
          end_page: span.endPage,
          issues_json: JSON.stringify(span.issues),
        });
        spans += 1;
        if (span.resolved) resolvedSpans += 1;
      }
      days += 1;
    }
  }
  return { days, spans, resolvedSpans };
}

/**
 * Switches the active edition for a book code and rebuilds all days that
 * reference that code. Wrapped in one transaction so a failure leaves the old
 * active edition and ranges intact.
 */
export async function setActiveSopEdition(
  appDb: SqlDb,
  plan: PlanData,
  code: string,
  bookId: number,
): Promise<RebuildResult> {
  const normalized = code.toUpperCase();
  let result: RebuildResult = { days: 0, spans: 0, resolvedSpans: 0 };
  await appDb.withTransactionAsync(async () => {
    await setActiveSopBook(appDb, normalized, bookId);
    result = await rebuildSopRanges(appDb, plan, [normalized]);
  });
  return result;
}

function paragraphsToRows(paragraphs: EpubParagraph[]): NewSopParagraph[] {
  return paragraphs.map((paragraph) => ({
    seq: paragraph.seq,
    page_label: paragraph.page_label,
    para_index_on_page: paragraph.para_index_on_page,
    letter: paragraph.letter,
    chapter: paragraph.chapter,
    text: paragraph.text,
  }));
}

export async function importSopFromPath(
  appDb: SqlDb,
  plan: PlanData,
  request: ImportSopRequest,
  adapter: EpubImportAdapter,
  onProgress?: (progress: SopImportProgress) => void,
): Promise<SopImportOutcome> {
  const emit = (stage: SopImportStage, message: string) => {
    onProgress?.({ stage, message });
  };
  const maxBytes = request.limits?.maxFileBytes ?? EPUB_MAX_FILE_BYTES;
  const reject = (
    reason: SopRejectReason,
    detail?: string,
    extra: { needsCode?: boolean; detectedTitle?: string | null } = {},
  ): SopImportOutcome => {
    const outcome: Extract<SopImportOutcome, { ok: false }> = {
      ok: false,
      reason,
      message: SOP_REJECT_MESSAGES[reason],
    };
    if (detail !== undefined) outcome.detail = detail;
    if (extra.needsCode !== undefined) outcome.needsCode = extra.needsCode;
    if (extra.detectedTitle !== undefined) outcome.detectedTitle = extra.detectedTitle;
    return outcome;
  };

  if (!isSupportedSopFileName(request.fileName)) {
    return reject('sop_unsupported_file', request.fileName);
  }
  const safeName = sanitizeSopFileName(request.fileName);
  if (!isSupportedSopFileName(safeName)) {
    return reject('sop_unsupported_file', request.fileName);
  }

  let requestedCode: SopBookCode | null = null;
  if (request.code !== undefined && request.code.trim() !== '') {
    const picked = request.code.trim().toUpperCase();
    if (!KNOWN_CODES.has(picked)) {
      return reject('sop_invalid_book_code', request.code);
    }
    requestedCode = picked as SopBookCode;
  }

  emit('checking', 'Checking file…');
  try {
    await adapter.ensureDir(request.destDir);
  } catch (err) {
    return reject('sop_write_failed', errorMessage(err));
  }

  let sourceSize: number;
  try {
    sourceSize = await adapter.size(request.sourcePath);
  } catch (err) {
    return reject('sop_file_unreadable', errorMessage(err));
  }
  if (sourceSize > maxBytes) {
    return reject('epub_too_large', `${sourceSize} bytes exceeds the ${maxBytes}-byte limit`);
  }

  const destDir = stripTrailingSlashes(request.destDir);
  const tempPath = destDir + '/.' + safeName + '.importing';
  await removeQuiet(adapter, tempPath);

  emit('copying', 'Copying file…');
  try {
    await adapter.copy(request.sourcePath, tempPath);
  } catch (err) {
    await removeQuiet(adapter, tempPath);
    return reject('sop_write_failed', errorMessage(err));
  }

  let copiedSize: number;
  try {
    copiedSize = await adapter.size(tempPath);
  } catch (err) {
    await removeQuiet(adapter, tempPath);
    return reject('sop_write_failed', errorMessage(err));
  }
  if (copiedSize > maxBytes) {
    await removeQuiet(adapter, tempPath);
    return reject('epub_too_large', `${copiedSize} bytes exceeds the ${maxBytes}-byte limit`);
  }
  if (copiedSize !== sourceSize || copiedSize <= 0) {
    await removeQuiet(adapter, tempPath);
    return reject(
      'sop_write_failed',
      `size mismatch after copy (${copiedSize} vs ${sourceSize})`,
    );
  }

  emit('checking', 'Verifying file…');
  let sha256: string;
  try {
    sha256 = (await adapter.hashSha256(tempPath)).toLowerCase();
  } catch (err) {
    await removeQuiet(adapter, tempPath);
    return reject('sop_write_failed', errorMessage(err));
  }
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    await removeQuiet(adapter, tempPath);
    return reject('sop_write_failed', 'invalid SHA-256 digest');
  }

  emit('validating', 'Validating EPUB…');
  let bytes: Uint8Array;
  try {
    bytes = await adapter.readBytes(tempPath);
  } catch (err) {
    await removeQuiet(adapter, tempPath);
    return reject('sop_file_unreadable', errorMessage(err));
  }

  const limits = request.limits ?? {};
  const loaded = loadEpubPackage(bytes, limits);
  if (!loaded.ok) {
    await removeQuiet(adapter, tempPath);
    return reject(loaded.reason, loaded.detail);
  }
  const pkg = loaded.package;

  emit('parsing', 'Reading paragraphs…');
  let index: EpubIndex;
  try {
    index = parseEpubPackage(pkg);
  } catch (err) {
    await removeQuiet(adapter, tempPath);
    if (err instanceof EpubParseError) {
      return reject(err.reason as EpubRejectReason, err.detail);
    }
    if (err instanceof EpubError) {
      return reject(err.reason, err.detail);
    }
    return reject('epub_invalid_xml', errorMessage(err));
  }
  if (index.paragraphs.length === 0) {
    await removeQuiet(adapter, tempPath);
    return reject('epub_invalid_xml', 'no readable paragraphs were found in the EPUB');
  }

  // Book code: explicit pick, then file name, then OPF title.
  let code: SopBookCode | null = requestedCode;
  if (code === null) code = inferSopCodeFromFileName(request.fileName);
  if (code === null) code = inferSopCodeFromTitle(pkg.title);
  if (code === null) {
    await removeQuiet(adapter, tempPath);
    return reject(
      'sop_unknown_book_code',
      pkg.title ?? request.fileName,
      { needsCode: true, detectedTitle: pkg.title },
    );
  }

  const existing = await getSopBookByCodeAndSha(appDb, code, sha256);
  if (existing) {
    await removeQuiet(adapter, tempPath);
    return {
      ok: true,
      status: 'duplicate',
      book: existing,
      active: existing.is_active === 1,
      message: 'This EPUB edition is already imported.',
    };
  }

  // Move the validated copy into its final app-private name before registering.
  let finalName = safeName;
  let finalPath = destDir + '/' + finalName;
  if (await adapter.exists(finalPath)) {
    const { stem, ext } = splitExtension(safeName);
    finalName = stem + '-' + sha256.slice(0, 8) + ext;
    finalPath = destDir + '/' + finalName;
    if (await adapter.exists(finalPath)) {
      finalName = stem + '-' + sha256.slice(0, 16) + ext;
      finalPath = destDir + '/' + finalName;
    }
  }
  try {
    await adapter.move(tempPath, finalPath);
  } catch (err) {
    await removeQuiet(adapter, tempPath);
    return reject('sop_write_failed', errorMessage(err));
  }

  const pageRange = pageNumberRange(index.pageLabels);
  const title = pkg.title ?? SOP_BOOK_TITLES[code];
  const endPages = index.paragraphs.map((paragraph) => paragraph.end_page_label);

  emit('resolving', 'Resolving plan readings…');
  let created: SopBookRow | null = null;
  try {
    await appDb.withTransactionAsync(async () => {
      await deactivateSopCode(appDb, code as string);
      const book = await insertSopBook(appDb, {
        code,
        title,
        file_name: finalName,
        sha256,
        epub_title: pkg.title,
        imported_at: request.now ?? new Date().toISOString(),
        paragraph_count: index.paragraphs.length,
        page_min: pageRange.min,
        page_max: pageRange.max,
        intro_pages_json: JSON.stringify(index.introPages),
        is_active: 1,
      });
      created = book;
      await insertSopParagraphs(appDb, book.id, paragraphsToRows(index.paragraphs));
      await setSopLookupMeta(appDb, book.id, {
        pageLabels: index.pageLabels,
        endPages,
      });
      await rebuildSopRanges(appDb, plan, [code as string]);
    });
  } catch (err) {
    await removeQuiet(adapter, finalPath);
    return reject('sop_import_failed', errorMessage(err));
  }
  if (!created) {
    await removeQuiet(adapter, finalPath);
    return reject('sop_import_failed', 'imported record missing after transaction');
  }

  emit('done', 'Done.');
  return {
    ok: true,
    status: 'imported',
    book: created as SopBookRow,
    active: true,
    message: `${title} imported and set as the active ${code} edition.`,
  };
}

// ---------------------------------------------------------------------------
// Device helpers (lazy expo imports so the core above stays Node-testable)
// ---------------------------------------------------------------------------

export interface PickedSopFile {
  uri: string;
  name: string;
  size?: number;
}

export async function pickSopFile(): Promise<PickedSopFile | null> {
  const DocumentPicker = await import('expo-document-picker');
  const res = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (res.canceled || !res.assets || res.assets.length === 0) return null;
  const asset = res.assets[0];
  return { uri: asset.uri, name: asset.name, size: asset.size };
}

export async function createDeviceEpubAdapter(): Promise<EpubImportAdapter> {
  const fs = await import('expo-file-system');
  const { File, Directory } = fs;
  return {
    ensureDir: async (dir) => {
      const d = new Directory(dir);
      if (!d.exists) d.create({ intermediates: true, idempotent: true });
    },
    exists: async (p) => new File(p).exists,
    size: async (p) => {
      const f = new File(p);
      if (!f.exists) throw new Error('File not found: ' + p);
      return f.size;
    },
    copy: async (sourcePath, destPath) => {
      await new File(sourcePath).copy(new File(destPath), { overwrite: true });
    },
    move: async (sourcePath, destPath) => {
      await new File(sourcePath).move(new File(destPath), { overwrite: false });
    },
    remove: async (p) => {
      try {
        const f = new File(p);
        if (f.exists) f.delete();
      } catch {
        // best-effort cleanup
      }
    },
    hashSha256: async (p) => {
      // Native streaming SHA-256 (never loads the file into JS memory).
      const hex = await new File(p).digest('SHA-256');
      return hex.toLowerCase();
    },
    readBytes: async (p) => new File(p).bytes(),
  };
}

export async function importPickedSopFile(
  appDb: SqlDb,
  plan: PlanData,
  picked: PickedSopFile,
  options: { code?: string } = {},
  onProgress?: (progress: SopImportProgress) => void,
): Promise<SopImportOutcome> {
  const fs = await import('expo-file-system');
  const { Paths } = fs;
  const destDir = stripTrailingSlashes(Paths.document.uri) + '/' + DEFAULT_SOP_DEST_DIR;
  const adapter = await createDeviceEpubAdapter();
  return importSopFromPath(
    appDb,
    plan,
    {
      sourcePath: picked.uri,
      fileName: picked.name,
      destDir,
      code: options.code,
    },
    adapter,
    onProgress,
  );
}
