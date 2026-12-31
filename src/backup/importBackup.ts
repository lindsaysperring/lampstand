// Backup import: merge (newer-wins per category) or replace (with safety copy).
//
// Merge:
// - progress: for each (section, day) in the file, combine current + imported
//   by taking the latest non-null timestamp per category; recompute
//   day_completed_at from the merged state via src/domain/progress.ts.
// - events: append imported events whose (section, day, category, action, at)
//   is not already present (timestamp compared at ms precision).
// - settings: activeSection applied; activeBibleSha256 only compared.
// Replace:
// - writes a safety copy of the current progress (same export JSON format) to
//   <baseDir>/safety-copies/backup-<ISO>.json, retaining the last 3, before
//   touching the DB;
// - then deletes progress + progress_event and inserts the imported rows in
//   one transaction.
import type { SqlDb } from '../db/sql';
import {
  computeDayCompletedAt,
  laterTimestamp,
  presenceFromDay,
  type CategoryPresence,
} from '../domain/progress';
import { setMeta } from '../repositories/metaRepository';
import type { PlanData } from '../domain/types';
import { writeSafetyCopy, type BackupFileAdapter } from './backupFiles';
import {
  BACKUP_REJECT_MESSAGES,
  type BackupReject,
  type BackupRejectReason,
} from './validateBackup';
import type { BackupEventRow, BackupPayload, BackupProgressRow } from './types';

export type BackupImportMode = 'merge' | 'replace';

export interface BackupImportOptions {
  mode: BackupImportMode;
  now?: Date;
  /** Base directory that holds `safety-copies/` (required for replace). */
  baseDir?: string;
  /** Filesystem adapter for the safety copy (required for replace). */
  fileAdapter?: BackupFileAdapter;
  safetyRetention?: number;
  deviceId?: string;
}

export interface BackupImportSummary {
  mode: BackupImportMode;
  daysInBackup: number;
  daysBefore: number;
  daysAfter: number;
  eventsInFile: number;
  eventsInserted: number;
  eventsSkipped: number;
  eventsAfter: number;
  activeSectionApplied: number;
  safetyCopyPath: string | null;
  missingSources: string[];
  planFingerprintMatches: boolean;
  warnings: string[];
}

export type BackupImportResult =
  | { ok: true; summary: BackupImportSummary }
  | BackupReject;

interface CurrentProgressRow {
  section: number;
  day: number;
  bible_done_at: string | null;
  sop_done_at: string | null;
  day_completed_at: string | null;
  updated_at: string;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function failResult(reason: BackupRejectReason, detail?: string): BackupReject {
  const out: BackupReject = { ok: false, reason, message: BACKUP_REJECT_MESSAGES[reason] };
  if (detail !== undefined) out.detail = detail;
  return out;
}

/** Canonical dedupe key for an event (timestamp compared at ms precision). */
export function eventDedupeKey(event: BackupEventRow): string {
  return `${event.section}|${event.day}|${event.category}|${event.action}|${Date.parse(event.at)}`;
}

function sortEventsChronologically(events: readonly BackupEventRow[]): BackupEventRow[] {
  return events
    .map((event, index) => ({ event, index, ms: Date.parse(event.at) }))
    .sort((a, b) => (a.ms !== b.ms ? a.ms - b.ms : a.index - b.index))
    .map((item) => item.event);
}

async function loadPresenceMap(db: SqlDb): Promise<Map<string, CategoryPresence>> {
  const rows = await db.getAllAsync<{
    section: number;
    day: number;
    bible_raw: string;
    sop_raw: string;
  }>('SELECT section, day, bible_raw, sop_raw FROM plan_day');
  const map = new Map<string, CategoryPresence>();
  for (const row of rows) {
    map.set(`${row.section}:${row.day}`, presenceFromDay(row));
  }
  return map;
}

async function computeMissingSources(db: SqlDb, backup: BackupPayload): Promise<string[]> {
  const missing: string[] = [];
  const bibleShas = new Set<string>();
  if (backup.settings.activeBibleSha256 !== null) {
    bibleShas.add(backup.settings.activeBibleSha256);
  }
  if (backup.sources.bible !== null) bibleShas.add(backup.sources.bible.sha256);
  for (const sha of bibleShas) {
    const row = await db.getFirstAsync<{ id: number }>(
      'SELECT id FROM imported_bible WHERE sha256 = ?',
      sha,
    );
    if (!row) {
      const source = backup.sources.bible;
      const label =
        source !== null && source.sha256 === sha
          ? `${source.fileName} (${source.translation ?? 'Bible module'})`
          : `Bible module sha256 ${sha.slice(0, 12)}…`;
      missing.push(`Bible: ${label}`);
    }
  }
  for (const sop of backup.sources.sop) {
    const row = await db.getFirstAsync<{ id: number }>(
      'SELECT id FROM sop_book WHERE code = ? AND sha256 = ?',
      sop.code,
      sop.sha256,
    );
    if (!row) {
      missing.push(`SOP ${sop.code}: ${sop.title} (${sop.fileName})`);
    }
  }
  return missing;
}

function sanitizeRowForPresence(
  row: BackupProgressRow,
  presence: CategoryPresence,
  warnings: string[],
): { bibled: string | null; sopd: string | null } {
  let bibled = row.bible_done_at;
  let sopd = row.sop_done_at;
  if (!presence.hasBible && bibled !== null) {
    warnings.push(
      `Section ${row.section} day ${row.day}: Bible timestamp ignored (no Bible reading that day).`,
    );
    bibled = null;
  }
  if (!presence.hasSop && sopd !== null) {
    warnings.push(
      `Section ${row.section} day ${row.day}: SOP timestamp ignored (no SOP reading that day).`,
    );
    sopd = null;
  }
  return { bibled, sopd };
}

async function postChangeCounts(db: SqlDb): Promise<{ days: number; events: number }> {
  const row = await db.getFirstAsync<{ days: number; events: number }>(
    `SELECT (SELECT COUNT(*) FROM progress) AS days,
            (SELECT COUNT(*) FROM progress_event) AS events`,
  );
  return { days: Number(row?.days ?? 0), events: Number(row?.events ?? 0) };
}

/**
 * Apply a validated backup to the DB. Validation is the caller's job
 * (`validateBackupText`); this function still checks plan-day existence and
 * the replace preconditions before any write.
 */
export async function importBackupIntoDb(
  db: SqlDb,
  plan: PlanData,
  backup: BackupPayload,
  options: BackupImportOptions,
): Promise<BackupImportResult> {
  const mode = options.mode;
  const now = options.now ?? new Date();
  const warnings: string[] = [];

  if (mode === 'replace') {
    if (!options.baseDir || !options.fileAdapter) {
      return failResult('backup_import_failed', 'replace mode requires a base directory and file adapter');
    }
  }

  // Pre-condition checks before any DB change.
  const presenceMap = await loadPresenceMap(db);
  for (const row of backup.progress) {
    if (!presenceMap.has(`${row.section}:${row.day}`)) {
      return failResult(
        'backup_import_failed',
        `Section ${row.section} day ${row.day} is not in this plan`,
      );
    }
  }
  for (const event of backup.events) {
    if (!presenceMap.has(`${event.section}:${event.day}`)) {
      return failResult(
        'backup_import_failed',
        `Section ${event.section} day ${event.day} is not in this plan`,
      );
    }
  }

  const planFingerprintMatches =
    backup.planFingerprint.toLowerCase() === plan.planFingerprint.toLowerCase();
  if (!planFingerprintMatches) {
    warnings.push(
      'This backup was made with a different plan version. Progress was applied by section and day.',
    );
  }

  // Safety copy BEFORE any destructive change (replace mode only).
  let safetyCopyPath: string | null = null;
  if (mode === 'replace') {
    try {
      safetyCopyPath = await writeSafetyCopy(
        db,
        plan,
        options.baseDir as string,
        options.fileAdapter as BackupFileAdapter,
        {
          now,
          ...(options.deviceId !== undefined ? { deviceId: options.deviceId } : {}),
          ...(options.safetyRetention !== undefined ? { retention: options.safetyRetention } : {}),
        },
      );
    } catch (err) {
      return failResult('backup_safety_copy_failed', errorMessage(err));
    }
  }

  try {
    const before = await postChangeCounts(db);

    // Build merged rows for merge mode (read current progress before writes).
    let rowsToWrite: BackupProgressRow[];
    if (mode === 'merge') {
      const currentRows = await db.getAllAsync<CurrentProgressRow>(
        `SELECT section, day, bible_done_at, sop_done_at, day_completed_at, updated_at
         FROM progress`,
      );
      const currentByKey = new Map<string, CurrentProgressRow>();
      for (const row of currentRows) currentByKey.set(`${row.section}:${row.day}`, row);

      rowsToWrite = backup.progress.map((row) => {
        const presence = presenceMap.get(`${row.section}:${row.day}`) as CategoryPresence;
        const sanitized = sanitizeRowForPresence(row, presence, warnings);
        const impState = { bible_done_at: sanitized.bibled, sop_done_at: sanitized.sopd };
        const current = currentByKey.get(`${row.section}:${row.day}`);
        if (!current) {
          return {
            section: row.section,
            day: row.day,
            bible_done_at: impState.bible_done_at,
            sop_done_at: impState.sop_done_at,
            day_completed_at: computeDayCompletedAt(presence, impState),
            updated_at: row.updated_at,
          };
        }
        const curState = { bible_done_at: current.bible_done_at, sop_done_at: current.sop_done_at };
        const mergedState = {
          bible_done_at: laterTimestamp(curState.bible_done_at, impState.bible_done_at),
          sop_done_at: laterTimestamp(curState.sop_done_at, impState.sop_done_at),
        };
        return {
          section: row.section,
          day: row.day,
          bible_done_at: mergedState.bible_done_at,
          sop_done_at: mergedState.sop_done_at,
          day_completed_at: computeDayCompletedAt(presence, mergedState),
          updated_at: laterTimestamp(current.updated_at, row.updated_at) ?? current.updated_at,
        };
      });
    } else {
      rowsToWrite = backup.progress.map((row) => {
        const presence = presenceMap.get(`${row.section}:${row.day}`) as CategoryPresence;
        const sanitized = sanitizeRowForPresence(row, presence, warnings);
        const state = { bible_done_at: sanitized.bibled, sop_done_at: sanitized.sopd };
        return {
          section: row.section,
          day: row.day,
          bible_done_at: state.bible_done_at,
          sop_done_at: state.sop_done_at,
          day_completed_at: computeDayCompletedAt(presence, state),
          updated_at: row.updated_at,
        };
      });
    }

    // Events: dedupe imported events against existing (merge) / within file (replace).
    const existingKeys = new Set<string>();
    if (mode === 'merge') {
      const existing = await db.getAllAsync<BackupEventRow>(
        'SELECT section, day, category, action, at FROM progress_event',
      );
      for (const event of existing) existingKeys.add(eventDedupeKey(event));
    }
    const sortedEvents = sortEventsChronologically(backup.events);
    const eventsToInsert: BackupEventRow[] = [];
    let eventsSkipped = 0;
    for (const event of sortedEvents) {
      const key = eventDedupeKey(event);
      if (existingKeys.has(key)) {
        eventsSkipped += 1;
        continue;
      }
      existingKeys.add(key);
      eventsToInsert.push(event);
    }

    const missingSources = await computeMissingSources(db, backup);
    const activeSectionApplied = backup.settings.activeSection;

    await db.withTransactionAsync(async () => {
      if (mode === 'replace') {
        await db.runAsync('DELETE FROM progress');
        await db.runAsync('DELETE FROM progress_event');
      }
      for (const row of rowsToWrite) {
        await db.runAsync(
          `INSERT INTO progress
             (section, day, bible_done_at, sop_done_at, day_completed_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(section, day) DO UPDATE SET
             bible_done_at = excluded.bible_done_at,
             sop_done_at = excluded.sop_done_at,
             day_completed_at = excluded.day_completed_at,
             updated_at = excluded.updated_at`,
          row.section,
          row.day,
          row.bible_done_at,
          row.sop_done_at,
          row.day_completed_at,
          row.updated_at,
        );
      }
      for (const event of eventsToInsert) {
        await db.runAsync(
          `INSERT INTO progress_event (section, day, category, action, at)
           VALUES (?, ?, ?, ?, ?)`,
          event.section,
          event.day,
          event.category,
          event.action,
          event.at,
        );
      }
      await setMeta(db, 'active_section', String(activeSectionApplied));
    });

    const after = await postChangeCounts(db);
    return {
      ok: true,
      summary: {
        mode,
        daysInBackup: backup.progress.length,
        daysBefore: before.days,
        daysAfter: after.days,
        eventsInFile: backup.events.length,
        eventsInserted: eventsToInsert.length,
        eventsSkipped,
        eventsAfter: after.events,
        activeSectionApplied,
        safetyCopyPath,
        missingSources,
        planFingerprintMatches,
        warnings,
      },
    };
  } catch (err) {
    return failResult('backup_import_failed', errorMessage(err));
  }
}
