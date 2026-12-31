// Core Bible import pipeline (Node-testable) plus device picker/file helpers.
import type { SqlDb } from '../db/sql';
import type { ImportedBible, NewImportedBible } from '../repositories/bibleRepository';
import {
  getActiveBibleId,
  getImportedBible,
  getImportedBibleBySha,
  registerImportedBible,
  setActiveBible,
} from '../repositories/bibleRepository';
import type { BibleRejectReason, BibleValidationResult } from '../parsers/bibleValidate';
import {
  BIBLE_MAX_BYTES,
  BIBLE_REJECT_MESSAGES,
  validateBibleModule,
} from '../parsers/bibleValidate';
import { modulePathToFsPath } from '../db/moduleDb';

export const BIBLE_EXTENSIONS = ['.sqlite3', '.sqlite', '.db'] as const;
export const DEFAULT_BIBLE_DEST_DIR = 'bibles'; // device: Paths.document/bibles

export interface OpenModuleHandle {
  db: SqlDb;
  close: () => Promise<void>;
}

export interface BibleImportAdapter {
  ensureDir(dir: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  size(path: string): Promise<number>;
  copy(sourcePath: string, destPath: string): Promise<void>;
  move(sourcePath: string, destPath: string): Promise<void>;
  remove(path: string): Promise<void>;
  hashSha256(path: string): Promise<string>;
  openModule(path: string): Promise<OpenModuleHandle>;
}

export type BibleImportStage =
  | 'checking'
  | 'copying'
  | 'hashing'
  | 'validating'
  | 'registering'
  | 'done';

export interface BibleImportProgress {
  stage: BibleImportStage;
  message: string;
}

export interface ImportBibleRequest {
  sourcePath: string; // picked source file (cache URI on device / path in tests)
  fileName: string; // original display file name (for extension check + metadata)
  destDir: string; // app-private dest dir (Paths.document/bibles URI on device / temp dir in tests)
  maxBytes?: number; // default BIBLE_MAX_BYTES (200 MB)
  now?: string; // ISO timestamp for imported_at; default new Date().toISOString()
}

export type ImportBibleOutcome =
  | { ok: true; status: 'imported' | 'duplicate'; bible: ImportedBible; active: boolean; message: string }
  | { ok: false; reason: BibleRejectReason; message: string; detail?: string };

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

export function isSupportedBibleFileName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return BIBLE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function sanitizeBibleFileName(fileName: string): string {
  const lastSegment = fileName.split(/[\\/]/).pop() ?? '';
  let safe = lastSegment.replace(/[^A-Za-z0-9._-]/g, '_');
  safe = safe.replace(/^\.+/, '');
  safe = safe.replace(/\.{2,}/g, '.');
  if (!safe) return 'bible';
  if (!/^[A-Za-z0-9]/.test(safe)) {
    safe = 'bible_' + safe.replace(/^[_-]+/, '');
  }
  if (safe.length > 80) {
    const { stem, ext: rawExt } = splitExtension(safe);
    const ext = rawExt.length <= 10 ? rawExt : rawExt.slice(0, 10);
    const maxStem = Math.max(1, 80 - ext.length);
    safe = stem.slice(0, maxStem) + ext;
  }
  return safe;
}

async function removeQuiet(adapter: BibleImportAdapter, path: string): Promise<void> {
  try {
    await adapter.remove(path);
  } catch {
    // best-effort cleanup
  }
}

export async function importBibleFromPath(
  appDb: SqlDb,
  request: ImportBibleRequest,
  adapter: BibleImportAdapter,
  onProgress?: (progress: BibleImportProgress) => void,
): Promise<ImportBibleOutcome> {
  const emit = (stage: BibleImportStage, message: string) => {
    onProgress?.({ stage, message });
  };
  const maxBytes = request.maxBytes ?? BIBLE_MAX_BYTES;
  const reject = (
    reason: BibleRejectReason,
    detail?: string,
  ): ImportBibleOutcome => {
    const outcome: { ok: false; reason: BibleRejectReason; message: string; detail?: string } = {
      ok: false,
      reason,
      message: BIBLE_REJECT_MESSAGES[reason],
    };
    if (detail !== undefined) outcome.detail = detail;
    return outcome;
  };

  if (!isSupportedBibleFileName(request.fileName)) {
    return reject('bible_unsupported_file', request.fileName);
  }
  const safeName = sanitizeBibleFileName(request.fileName);
  if (!safeName || !isSupportedBibleFileName(safeName)) {
    return reject('bible_unsupported_file', request.fileName);
  }

  emit('checking', 'Checking file...');
  try {
    await adapter.ensureDir(request.destDir);
  } catch (err) {
    return reject('bible_write_failed', errorMessage(err));
  }

  let sourceSize: number;
  try {
    sourceSize = await adapter.size(request.sourcePath);
  } catch (err) {
    return reject('bible_file_unreadable', errorMessage(err));
  }
  if (sourceSize > maxBytes) {
    return reject('bible_too_large', `${sourceSize} bytes exceeds limit of ${maxBytes} bytes`);
  }

  const destDir = stripTrailingSlashes(request.destDir);
  const tempPath = destDir + '/.' + safeName + '.importing';
  await removeQuiet(adapter, tempPath);

  emit('copying', 'Copying file...');
  try {
    await adapter.copy(request.sourcePath, tempPath);
  } catch (err) {
    await removeQuiet(adapter, tempPath);
    return reject('bible_write_failed', errorMessage(err));
  }

  let copiedSize: number;
  try {
    copiedSize = await adapter.size(tempPath);
  } catch (err) {
    await removeQuiet(adapter, tempPath);
    return reject('bible_write_failed', errorMessage(err));
  }
  if (copiedSize > maxBytes) {
    await removeQuiet(adapter, tempPath);
    return reject('bible_too_large', `${copiedSize} bytes exceeds limit of ${maxBytes} bytes`);
  }
  if (copiedSize !== sourceSize || copiedSize <= 0) {
    await removeQuiet(adapter, tempPath);
    return reject(
      'bible_write_failed',
      `size mismatch after copy (${copiedSize} vs ${sourceSize})`,
    );
  }

  emit('hashing', 'Verifying file...');
  let sha256: string;
  try {
    sha256 = (await adapter.hashSha256(tempPath)).toLowerCase();
  } catch (err) {
    await removeQuiet(adapter, tempPath);
    return reject('bible_write_failed', errorMessage(err));
  }
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    await removeQuiet(adapter, tempPath);
    return reject('bible_write_failed', 'invalid SHA-256 digest');
  }

  const existing = await getImportedBibleBySha(appDb, sha256);
  if (existing) {
    await removeQuiet(adapter, tempPath);
    const activeId = await getActiveBibleId(appDb);
    return {
      ok: true,
      status: 'duplicate',
      bible: existing,
      active: activeId === existing.id,
      message: 'This Bible module is already imported.',
    };
  }

  emit('validating', 'Validating Bible module...');
  let handle: OpenModuleHandle;
  try {
    handle = await adapter.openModule(tempPath);
  } catch (err) {
    await removeQuiet(adapter, tempPath);
    return reject('bible_integrity_failed', errorMessage(err));
  }

  let validation: BibleValidationResult;
  try {
    validation = await validateBibleModule(handle.db, { byteSize: copiedSize, maxBytes });
  } catch (err) {
    await removeQuiet(adapter, tempPath);
    return reject('bible_integrity_failed', errorMessage(err));
  } finally {
    try {
      await handle.close();
    } catch {
      // ignore close failure
    }
  }
  if (!validation.ok) {
    await removeQuiet(adapter, tempPath);
    return reject(validation.reason, validation.detail);
  }

  emit('registering', 'Registering Bible module...');
  const finalDir = stripTrailingSlashes(request.destDir);
  let finalPath = finalDir + '/' + safeName;
  if (await adapter.exists(finalPath)) {
    const { stem, ext } = splitExtension(safeName);
    finalPath = finalDir + '/' + stem + '-' + sha256.slice(0, 8) + ext;
    if (await adapter.exists(finalPath)) {
      finalPath = finalDir + '/' + stem + '-' + sha256.slice(0, 16) + ext;
    }
  }
  try {
    await adapter.move(tempPath, finalPath);
  } catch (err) {
    await removeQuiet(adapter, tempPath);
    return reject('bible_write_failed', errorMessage(err));
  }

  const meta = validation.meta;
  const newRecord: NewImportedBible = {
    file_name: request.fileName,
    sha256,
    stored_path: finalPath,
    translation: meta.translation,
    language: meta.language,
    verse_count: meta.verseCount,
    book_count: meta.bookCount,
    versification: meta.versification,
    schema_info_json: JSON.stringify({
      version: 1,
      description: meta.description,
      translation: meta.translation,
      language: meta.language,
      versification: meta.versification,
      russian_numbering: meta.russianNumbering,
      tables: meta.tables,
      columns: meta.columns,
      info: meta.info,
    }),
    imported_at: request.now ?? new Date().toISOString(),
  };

  let record: ImportedBible | null = null;
  let madeActive = false;
  try {
    await appDb.withTransactionAsync(async () => {
      const inserted = await registerImportedBible(appDb, newRecord);
      record = inserted;
      const activeId = await getActiveBibleId(appDb);
      const activeRow = activeId !== null ? await getImportedBible(appDb, activeId) : null;
      if (activeId === null || activeRow === null) {
        await setActiveBible(appDb, inserted.id);
        madeActive = true;
      }
    });
  } catch (err) {
    await removeQuiet(adapter, finalPath);
    return reject('bible_import_failed', errorMessage(err));
  }
  if (!record) {
    await removeQuiet(adapter, finalPath);
    return reject('bible_import_failed', 'imported record missing after transaction');
  }

  emit('done', 'Done.');
  return {
    ok: true,
    status: 'imported',
    bible: record,
    active: madeActive,
    message: madeActive ? 'Imported and set as the active Bible.' : 'Imported.',
  };
}

export interface PickedBibleFile {
  uri: string;
  name: string;
  size?: number;
}

export async function pickBibleFile(): Promise<PickedBibleFile | null> {
  const DocumentPicker = await import('expo-document-picker');
  // .SQLite3 often reports application/octet-stream, so a broad MIME filter + extension check is used.
  const res = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (res.canceled || !res.assets || res.assets.length === 0) return null;
  const asset = res.assets[0];
  return { uri: asset.uri, name: asset.name, size: asset.size };
}

export async function createDeviceBibleAdapter(): Promise<BibleImportAdapter> {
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
      // SHA-256 computed natively with expo-file-system File.digest('SHA-256'),
      // streaming without loading the file into JS memory.
      const hex = await new File(p).digest('SHA-256');
      return hex.toLowerCase();
    },
    openModule: async (p) => {
      const SQLite = await import('expo-sqlite');
      const fsPath = modulePathToFsPath(p);
      const slash = fsPath.lastIndexOf('/');
      const dir = slash > 0 ? fsPath.slice(0, slash) : '/';
      const base = slash >= 0 ? fsPath.slice(slash + 1) : fsPath;
      const raw = await SQLite.openDatabaseAsync(base, undefined, dir);
      const db = raw as unknown as SqlDb;
      return {
        db,
        close: async () => {
          await raw.closeAsync();
        },
      };
    },
  };
}

export async function importPickedBibleFile(
  appDb: SqlDb,
  picked: PickedBibleFile,
  onProgress?: (progress: BibleImportProgress) => void,
): Promise<ImportBibleOutcome> {
  const fs = await import('expo-file-system');
  const { Paths } = fs;
  const destDir = stripTrailingSlashes(Paths.document.uri) + '/' + DEFAULT_BIBLE_DEST_DIR;
  const adapter = await createDeviceBibleAdapter();
  return importBibleFromPath(
    appDb,
    { sourcePath: picked.uri, fileName: picked.name, destDir },
    adapter,
    onProgress ?? undefined,
  );
}
