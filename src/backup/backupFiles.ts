// Backup file helpers shared by export, import and safety copies.
// Filesystem operations go through BackupFileAdapter so the logic is
// Node-testable with a simple fs adapter (device uses expo-file-system).
import type { SqlDb } from '../db/sql';
import type { PlanData } from '../domain/types';
import { buildBackupPayload, serializeBackup } from './exportBackup';

export interface BackupFileAdapter {
  ensureDir(dir: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  size(path: string): Promise<number>;
  readText(path: string): Promise<string>;
  writeText(path: string, text: string): Promise<void>;
  /** File names (not full paths) directly inside `dir`; empty when missing. */
  listFiles(dir: string): Promise<string[]>;
  remove(path: string): Promise<void>;
}

export const SAFETY_COPY_DIR = 'safety-copies';
export const SAFETY_COPY_RETENTION = 3;
export const SAFETY_COPY_PREFIX = 'backup-';

export function joinBackupPath(dir: string, name: string): string {
  return `${dir.replace(/\/+$/, '')}/${name}`;
}

export function isSafetyCopyName(name: string): boolean {
  return name.startsWith(SAFETY_COPY_PREFIX) && name.endsWith('.json');
}

/**
 * Write a safety copy of the current progress (same backup JSON format) into
 * `<baseDir>/safety-copies/backup-<ISO timestamp>.json` and keep only the last
 * `retention` (default 3) safety copies. Returns the absolute path written.
 */
export async function writeSafetyCopy(
  db: SqlDb,
  plan: PlanData,
  baseDir: string,
  adapter: BackupFileAdapter,
  options: { now?: Date; deviceId?: string; retention?: number } = {},
): Promise<string> {
  const now = options.now ?? new Date();
  const dir = joinBackupPath(baseDir, SAFETY_COPY_DIR);
  await adapter.ensureDir(dir);

  const payload = await buildBackupPayload(db, plan, {
    now,
    ...(options.deviceId !== undefined ? { deviceId: options.deviceId } : {}),
  });
  const text = serializeBackup(payload);

  const baseName = safetyCopyFileName(now);
  const root = baseName.slice(0, -'.json'.length);
  let name = baseName;
  let path = joinBackupPath(dir, name);
  let counter = 2;
  while (await adapter.exists(path)) {
    name = `${root}-${counter}.json`;
    path = joinBackupPath(dir, name);
    counter += 1;
  }
  await adapter.writeText(path, text);

  const retention = options.retention ?? SAFETY_COPY_RETENTION;
  await pruneSafetyCopies(dir, adapter, retention);
  return path;
}

/** Keep only the newest `retention` safety copies (names sort chronologically). */
export async function pruneSafetyCopies(
  dir: string,
  adapter: BackupFileAdapter,
  retention: number = SAFETY_COPY_RETENTION,
): Promise<void> {
  const files = (await adapter.listFiles(dir)).filter(isSafetyCopyName).sort();
  if (files.length <= retention) return;
  const excess = files.length - retention;
  for (let i = 0; i < excess; i += 1) {
    await adapter.remove(joinBackupPath(dir, files[i]));
  }
}

export async function listSafetyCopies(
  baseDir: string,
  adapter: BackupFileAdapter,
): Promise<string[]> {
  const dir = joinBackupPath(baseDir, SAFETY_COPY_DIR);
  const files = (await adapter.listFiles(dir)).filter(isSafetyCopyName).sort();
  return files.reverse();
}

export function safetyCopyFileName(date: Date): string {
  return `backup-${backupFileStamp(date)}.json`;
}

export function exportBackupFileName(date: Date): string {
  return `lampstand-backup-${backupFileStamp(date)}.json`;
}

export function backupFileStamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-');
}
