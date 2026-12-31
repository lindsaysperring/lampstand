// Backup export: build the progress-only JSON payload from the local DB.
//
// Never includes Bible verses or SOP paragraphs: only progress rows, the
// check/uncheck event log, settings and source metadata (file names, hashes,
// titles, translation).
import type { SqlDb } from '../db/sql';
import type { PlanData } from '../domain/types';
import { getActiveBible } from '../repositories/bibleRepository';
import { getMeta, setMeta } from '../repositories/metaRepository';
import { listActiveSopBooks } from '../repositories/sopRepository';
import {
  BACKUP_APP_NAME,
  BACKUP_APP_VERSION,
  BACKUP_SCHEMA_VERSION,
  type BackupAction,
  type BackupCategory,
  type BackupEventRow,
  type BackupPayload,
  type BackupProgressRow,
} from './types';

export const DEVICE_ID_META_KEY = 'device_id';
export const DEVICE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface BackupPayloadOptions {
  now?: Date;
  deviceId?: string;
}

export interface BackupTotals {
  progressRows: number;
  events: number;
}

/** Generate a random UUID-ish device id (not a secret). */
export async function generateDeviceId(): Promise<string> {
  const globalCrypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (globalCrypto && typeof globalCrypto.randomUUID === 'function') {
    return globalCrypto.randomUUID();
  }
  try {
    const Crypto = await import('expo-crypto');
    const uuid = Crypto.randomUUID();
    if (typeof uuid === 'string' && DEVICE_ID_RE.test(uuid)) return uuid;
  } catch {
    // fall through to Math.random fallback
  }
  const hex = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const r = Math.floor(Math.random() * 16);
    const v = char === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
  return hex;
}

/** Read the persisted device id, generating + storing it once if absent/invalid. */
export async function ensureDeviceId(
  db: SqlDb,
  generate: () => string | Promise<string> = generateDeviceId,
): Promise<string> {
  const existing = await getMeta(db, DEVICE_ID_META_KEY);
  if (existing !== null && DEVICE_ID_RE.test(existing)) return existing;
  const generated = await generate();
  if (typeof generated !== 'string' || !DEVICE_ID_RE.test(generated)) {
    throw new Error('Generated device id is invalid');
  }
  await setMeta(db, DEVICE_ID_META_KEY, generated);
  return generated;
}

function parseActiveSection(value: string | null): number {
  if (value === '2') return 2;
  if (value === '3') return 3;
  return 1;
}

/**
 * Build the backup payload. `sources.sop` lists the active edition per
 * imported book code (the editions currently used for reading); inactive
 * older editions are not exported. `sources.bible` is the active Bible module
 * or null when none is imported.
 */
export async function buildBackupPayload(
  db: SqlDb,
  plan: PlanData,
  options: BackupPayloadOptions = {},
): Promise<BackupPayload> {
  const now = options.now ?? new Date();
  const deviceId =
    options.deviceId !== undefined && DEVICE_ID_RE.test(options.deviceId)
      ? options.deviceId
      : await ensureDeviceId(db);

  const progressRows = await db.getAllAsync<BackupProgressRow>(
    `SELECT section, day, bible_done_at, sop_done_at, day_completed_at, updated_at
     FROM progress ORDER BY section, day`,
  );
  const eventRows = await db.getAllAsync<{
    section: number;
    day: number;
    category: BackupCategory;
    action: BackupAction;
    at: string;
  }>(
    `SELECT section, day, category, action, at
     FROM progress_event ORDER BY at ASC, id ASC`,
  );
  const activeSection = parseActiveSection(await getMeta(db, 'active_section'));
  const activeBible = await getActiveBible(db);
  const activeSop = await listActiveSopBooks(db);

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    app: { name: BACKUP_APP_NAME, version: BACKUP_APP_VERSION },
    deviceId,
    planFingerprint: plan.planFingerprint,
    progress: progressRows.map((row) => ({
      section: row.section,
      day: row.day,
      bible_done_at: row.bible_done_at,
      sop_done_at: row.sop_done_at,
      day_completed_at: row.day_completed_at,
      updated_at: row.updated_at,
    })),
    events: eventRows.map((row) => ({
      section: row.section,
      day: row.day,
      category: row.category,
      action: row.action,
      at: row.at,
    })),
    settings: {
      activeSection,
      activeBibleSha256: activeBible ? activeBible.sha256 : null,
    },
    sources: {
      bible: activeBible
        ? {
            fileName: activeBible.file_name,
            sha256: activeBible.sha256,
            translation: activeBible.translation,
          }
        : null,
      sop: activeSop.map((book) => ({
        code: book.code,
        title: book.title,
        sha256: book.sha256,
        fileName: book.file_name,
        importedAt: book.imported_at,
      })),
    },
  };
}

/** Deterministic pretty JSON for the export file. */
export function serializeBackup(payload: BackupPayload): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/** Counts shown in the UI ("current progress: N days, M events"). */
export async function countBackupTotals(db: SqlDb): Promise<BackupTotals> {
  const rows = await db.getFirstAsync<{ progress: number; events: number }>(
    `SELECT (SELECT COUNT(*) FROM progress) AS progress,
            (SELECT COUNT(*) FROM progress_event) AS events`,
  );
  return {
    progressRows: Number(rows?.progress ?? 0),
    events: Number(rows?.events ?? 0),
  };
}
