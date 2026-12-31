// Lampstand backup format (progress-only JSON, schemaVersion 1).
// A backup contains progress rows, the check/uncheck event log, settings and
// source metadata (file names, hashes, titles) only — never Bible verses or
// SOP paragraphs.

export const BACKUP_SCHEMA_VERSION = 1;
export const BACKUP_APP_NAME = 'lampstand';
export const BACKUP_APP_VERSION = '0.1.0';

export const BACKUP_MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const BACKUP_MAX_PROGRESS_ROWS = 780; // 3 sections x 260 days
export const BACKUP_MAX_EVENTS = 20000;
export const BACKUP_MAX_SOP_SOURCES = 64;

export type BackupCategory = 'bible' | 'sop';
export type BackupAction = 'check' | 'uncheck';

export interface BackupApp {
  name: string;
  version: string;
}

/** One progress row. Timestamps are UTC ISO-8601; `updated_at` is required. */
export interface BackupProgressRow {
  section: number;
  day: number;
  bible_done_at: string | null;
  sop_done_at: string | null;
  day_completed_at: string | null;
  updated_at: string;
}

export interface BackupEventRow {
  section: number;
  day: number;
  category: BackupCategory;
  action: BackupAction;
  at: string;
}

export interface BackupSettings {
  activeSection: number;
  activeBibleSha256: string | null;
}

export interface BackupBibleSource {
  fileName: string;
  sha256: string;
  translation: string | null;
}

export interface BackupSopSource {
  code: string;
  title: string;
  sha256: string;
  fileName: string;
  importedAt: string;
}

export interface BackupSources {
  bible: BackupBibleSource | null;
  sop: BackupSopSource[];
}

export interface BackupPayload {
  schemaVersion: number;
  exportedAt: string;
  app: BackupApp;
  deviceId: string;
  planFingerprint: string;
  progress: BackupProgressRow[];
  events: BackupEventRow[];
  settings: BackupSettings;
  sources: BackupSources;
}
