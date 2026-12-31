// Strict validation of backup JSON before any DB change.
//
// Hand-rolled validator (no runtime schema dependency). Design choices:
// - Strict envelope: unknown keys anywhere in the known objects are rejected
//   (`backup_unknown_field`). A future format must bump schemaVersion.
// - schemaVersion other than 1 is rejected: future versions (> 1) get the
//   "newer version of Lampstand (schemaVersion N)" message.
// - Prototype pollution: every object key at every depth is scanned; any
//   `__proto__`, `constructor` or `prototype` key is rejected. Validated
//   output is rebuilt field-by-field into fresh objects (parsed JSON is never
//   spread or passed through to the DB layer).
// - Caps: file <= 5 MB, progress <= 780 rows, events <= 20000, sop sources <= 64.
// - Timestamps: strings only, strict ISO-8601 shape, valid calendar date/time,
//   UTC year 2000..2100.
// - No checksum field is written or accepted (the optional P1 sha256 field is
//   not implemented; validation is structural).

import {
  BACKUP_APP_NAME,
  BACKUP_MAX_EVENTS,
  BACKUP_MAX_FILE_BYTES,
  BACKUP_MAX_PROGRESS_ROWS,
  BACKUP_MAX_SOP_SOURCES,
  BACKUP_SCHEMA_VERSION,
  type BackupAction,
  type BackupBibleSource,
  type BackupCategory,
  type BackupEventRow,
  type BackupPayload,
  type BackupProgressRow,
  type BackupSettings,
  type BackupSopSource,
  type BackupSources,
} from './types';

export type BackupRejectReason =
  | 'backup_too_large'
  | 'backup_invalid_json'
  | 'backup_not_object'
  | 'backup_proto_pollution'
  | 'backup_unknown_field'
  | 'backup_missing_field'
  | 'backup_wrong_type'
  | 'backup_future_schema'
  | 'backup_unsupported_schema'
  | 'backup_bad_app'
  | 'backup_bad_id'
  | 'backup_bad_fingerprint'
  | 'backup_bad_hash'
  | 'backup_bad_timestamp'
  | 'backup_too_many_progress'
  | 'backup_too_many_events'
  | 'backup_too_many_sources'
  | 'backup_bad_section'
  | 'backup_bad_day'
  | 'backup_bad_category'
  | 'backup_bad_action'
  | 'backup_duplicate_progress'
  | 'backup_field_too_long'
  | 'backup_safety_copy_failed'
  | 'backup_import_failed';

export const BACKUP_REJECT_MESSAGES: Record<BackupRejectReason, string> = {
  backup_too_large: 'This backup file is too large (the limit is 5 MB).',
  backup_invalid_json: 'This file is not valid JSON.',
  backup_not_object: 'This file is not a Lampstand backup (expected a JSON object).',
  backup_proto_pollution:
    'This backup contains a forbidden key (__proto__, constructor or prototype).',
  backup_unknown_field: 'This backup contains an unexpected field.',
  backup_missing_field: 'This backup is missing a required field.',
  backup_wrong_type: 'This backup has a field of the wrong type.',
  backup_future_schema: 'This backup was made by a newer version of Lampstand.',
  backup_unsupported_schema: 'This backup uses an unsupported schemaVersion.',
  backup_bad_app: 'This file is not a Lampstand backup (unexpected app name).',
  backup_bad_id: 'This backup has an invalid deviceId.',
  backup_bad_fingerprint: 'This backup has an invalid planFingerprint.',
  backup_bad_hash: 'This backup has an invalid SHA-256 hash.',
  backup_bad_timestamp: 'This backup contains an invalid timestamp.',
  backup_too_many_progress: 'This backup has too many progress rows (the limit is 780).',
  backup_too_many_events: 'This backup has too many events (the limit is 20,000).',
  backup_too_many_sources: 'This backup has too many source entries (the limit is 64).',
  backup_bad_section: 'This backup has a section outside 1–3.',
  backup_bad_day: 'This backup has a day outside 1–260.',
  backup_bad_category: 'This backup has an unknown category.',
  backup_bad_action: 'This backup has an unknown action.',
  backup_duplicate_progress: 'This backup lists the same section and day more than once.',
  backup_field_too_long: 'This backup has a field that is too long.',
  backup_safety_copy_failed:
    'Could not write the safety copy of your current progress. Nothing was changed.',
  backup_import_failed: 'The backup could not be imported. Your progress was not changed.',
};

export interface BackupReject {
  ok: false;
  reason: BackupRejectReason;
  message: string;
  detail?: string;
}

export interface BackupValid {
  ok: true;
  backup: BackupPayload;
}

export type BackupValidationResult = BackupValid | BackupReject;

class RejectError extends Error {
  readonly reason: BackupRejectReason;
  readonly detail: string | undefined;

  constructor(reason: BackupRejectReason, detail?: string) {
    super(BACKUP_REJECT_MESSAGES[reason]);
    this.reason = reason;
    this.detail = detail;
  }
}

function fail(reason: BackupRejectReason, detail?: string): never {
  throw new RejectError(reason, detail);
}

function reject(reason: BackupRejectReason, detail?: string, message?: string): BackupReject {
  const out: BackupReject = {
    ok: false,
    reason,
    message: message ?? BACKUP_REJECT_MESSAGES[reason],
  };
  if (detail !== undefined) out.detail = detail;
  return out;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** UTF-8 byte length without relying on TextEncoder. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else bytes += 3;
  }
  return bytes;
}

type RawRecord = Record<string, unknown>;

function isRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Iteratively reject any object containing a forbidden own key at any depth. */
function assertNoForbiddenKeys(root: unknown): void {
  const stack: Array<{ value: unknown; path: string }> = [{ value: root, path: '$' }];
  let visited = 0;
  while (stack.length > 0) {
    const item = stack.pop();
    if (!item) break;
    visited += 1;
    if (visited > 500000) fail('backup_too_large', 'too many JSON values');
    const value = item.value;
    if (value === null || typeof value !== 'object') continue;
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i -= 1) {
        stack.push({ value: value[i], path: `${item.path}[${i}]` });
      }
      continue;
    }
    const keys = Object.getOwnPropertyNames(value as object);
    for (const key of keys) {
      if (FORBIDDEN_KEYS.has(key)) {
        fail('backup_proto_pollution', `forbidden key "${key}" at ${item.path}`);
      }
    }
    for (let i = keys.length - 1; i >= 0; i -= 1) {
      const key = keys[i];
      stack.push({
        value: (value as RawRecord)[key],
        path: `${item.path}.${key}`,
      });
    }
  }
}

function ownKeys(obj: RawRecord): string[] {
  return Object.keys(obj);
}

function hasOwn(obj: RawRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function expectExactKeys(
  obj: RawRecord,
  allowed: readonly string[],
  required: readonly string[],
  path: string,
): void {
  const allowedSet = new Set(allowed);
  for (const key of ownKeys(obj)) {
    if (!allowedSet.has(key)) {
      fail('backup_unknown_field', `${path}.${key}`);
    }
  }
  for (const key of required) {
    if (!hasOwn(obj, key)) {
      fail('backup_missing_field', `${path}.${key}`);
    }
  }
}

function readField(obj: RawRecord, key: string, path: string): unknown {
  if (!hasOwn(obj, key)) fail('backup_missing_field', `${path}.${key}`);
  return obj[key];
}

function readObject(value: unknown, path: string): RawRecord {
  if (!isRecord(value)) fail('backup_wrong_type', `${path} must be an object`);
  return value;
}

function readArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail('backup_wrong_type', `${path} must be an array`);
  return value;
}

function readString(value: unknown, path: string, opts: { max: number; min?: number }): string {
  if (typeof value !== 'string') fail('backup_wrong_type', `${path} must be a string`);
  if (value.length < (opts.min ?? 0)) fail('backup_wrong_type', `${path} must not be empty`);
  if (value.length > opts.max) fail('backup_field_too_long', `${path} exceeds ${opts.max} characters`);
  return value;
}

function readInt(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail('backup_wrong_type', `${path} must be a number`);
  }
  if (!Number.isInteger(value)) fail('backup_wrong_type', `${path} must be an integer`);
  if (value < min || value > max) {
    fail('backup_wrong_type', `${path} must be between ${min} and ${max}`);
  }
  return value;
}

function readSection(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    fail('backup_wrong_type', `${path} must be an integer`);
  }
  if (value < 1 || value > 3) fail('backup_bad_section', `${path} = ${String(value)}`);
  return value;
}

function readDay(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    fail('backup_wrong_type', `${path} must be an integer`);
  }
  if (value < 1 || value > 260) fail('backup_bad_day', `${path} = ${String(value)}`);
  return value;
}

const TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

function daysInMonthUtc(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Strict ISO-8601 timestamp: valid calendar date/time, UTC year 2000..2100. */
export function isValidBackupTimestamp(value: string): boolean {
  const match = TIMESTAMP_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (year < 2000 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > daysInMonthUtc(year, month)) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  const offset = match[8];
  if (offset !== 'Z') {
    const offHour = Number(offset.slice(1, 3));
    const offMin = Number(offset.slice(4, 6));
    if (offHour > 23 || offMin > 59) return false;
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return false;
  const utcYear = new Date(ms).getUTCFullYear();
  return utcYear >= 2000 && utcYear <= 2100;
}

function readTimestamp(value: unknown, path: string): string {
  if (typeof value !== 'string') fail('backup_wrong_type', `${path} must be an ISO timestamp string`);
  if (!isValidBackupTimestamp(value)) fail('backup_bad_timestamp', `${path} = ${JSON.stringify(value)}`);
  return value;
}

function readNullableTimestamp(value: unknown, path: string): string | null {
  if (value === null) return null;
  return readTimestamp(value, path);
}

const HEX64_RE = /^[0-9a-fA-F]{64}$/;
const DEVICE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SOP_CODE_RE = /^[A-Z]{2,4}$/;

function readSha256(value: unknown, path: string): string {
  if (typeof value !== 'string') fail('backup_wrong_type', `${path} must be a string`);
  if (!HEX64_RE.test(value)) fail('backup_bad_hash', `${path}`);
  return value.toLowerCase();
}

function readNullableSha256(value: unknown, path: string): string | null {
  if (value === null) return null;
  return readSha256(value, path);
}

const TOP_KEYS = [
  'schemaVersion',
  'exportedAt',
  'app',
  'deviceId',
  'planFingerprint',
  'progress',
  'events',
  'settings',
  'sources',
] as const;
const APP_KEYS = ['name', 'version'] as const;
const PROGRESS_KEYS = [
  'section',
  'day',
  'bible_done_at',
  'sop_done_at',
  'day_completed_at',
  'updated_at',
] as const;
const EVENT_KEYS = ['section', 'day', 'category', 'action', 'at'] as const;
const SETTINGS_KEYS = ['activeSection', 'activeBibleSha256'] as const;
const SOURCES_KEYS = ['bible', 'sop'] as const;
const BIBLE_SOURCE_KEYS = ['fileName', 'sha256', 'translation'] as const;
const SOP_SOURCE_KEYS = ['code', 'title', 'sha256', 'fileName', 'importedAt'] as const;

/**
 * Validate a backup JSON text. Never throws; returns either a freshly built
 * `BackupPayload` (own plain objects, lowercased hashes) or a named rejection.
 */
export function validateBackupText(
  text: string,
  options: { byteSize?: number } = {},
): BackupValidationResult {
  try {
    if (typeof text !== 'string') return reject('backup_wrong_type', 'file content');
    const byteSize = options.byteSize ?? utf8ByteLength(text);
    if (byteSize > BACKUP_MAX_FILE_BYTES) {
      return reject(
        'backup_too_large',
        `${byteSize} bytes exceeds ${BACKUP_MAX_FILE_BYTES} bytes`,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch (err) {
      return reject('backup_invalid_json', errorMessage(err));
    }

    // Reject prototype-pollution keys anywhere before reading any field.
    assertNoForbiddenKeys(parsed);

    if (!isRecord(parsed)) fail('backup_not_object');

    const root = parsed;
    if (!hasOwn(root, 'schemaVersion')) fail('backup_missing_field', '$.schemaVersion');
    const version = root.schemaVersion;
    if (typeof version !== 'number' || !Number.isInteger(version)) {
      fail('backup_wrong_type', '$.schemaVersion must be an integer');
    }
    if (version > BACKUP_SCHEMA_VERSION) {
      fail('backup_future_schema', `schemaVersion ${version}`);
    }
    if (version !== BACKUP_SCHEMA_VERSION) {
      fail('backup_unsupported_schema', `schemaVersion ${String(version)}`);
    }

    expectExactKeys(root, TOP_KEYS, TOP_KEYS, '$');

    const exportedAt = readTimestamp(readField(root, 'exportedAt', '$'), '$.exportedAt');

    const appRaw = readObject(readField(root, 'app', '$'), '$.app');
    expectExactKeys(appRaw, APP_KEYS, APP_KEYS, '$.app');
    const appName = readString(readField(appRaw, 'name', '$.app'), '$.app.name', {
      max: 64,
      min: 1,
    });
    if (appName !== BACKUP_APP_NAME) fail('backup_bad_app', `app.name = ${JSON.stringify(appName)}`);
    const appVersion = readString(readField(appRaw, 'version', '$.app'), '$.app.version', {
      max: 32,
      min: 1,
    });

    const deviceIdRaw = readString(readField(root, 'deviceId', '$'), '$.deviceId', { max: 256, min: 0 });
    if (!DEVICE_ID_RE.test(deviceIdRaw)) fail('backup_bad_id', '$.deviceId');

    const fingerprintRaw = readString(
      readField(root, 'planFingerprint', '$'),
      '$.planFingerprint',
      { max: 256, min: 0 },
    );
    if (!HEX64_RE.test(fingerprintRaw)) fail('backup_bad_fingerprint', '$.planFingerprint');

    const progressRaw = readArray(readField(root, 'progress', '$'), '$.progress');
    if (progressRaw.length > BACKUP_MAX_PROGRESS_ROWS) {
      fail(
        'backup_too_many_progress',
        `progress.length = ${progressRaw.length} exceeds ${BACKUP_MAX_PROGRESS_ROWS}`,
      );
    }
    const progress: BackupProgressRow[] = [];
    const seenProgress = new Set<string>();
    for (let i = 0; i < progressRaw.length; i += 1) {
      const path = `$.progress[${i}]`;
      const row = readObject(progressRaw[i], path);
      expectExactKeys(row, PROGRESS_KEYS, PROGRESS_KEYS, path);
      const section = readSection(readField(row, 'section', path), `${path}.section`);
      const day = readDay(readField(row, 'day', path), `${path}.day`);
      const key = `${section}:${day}`;
      if (seenProgress.has(key)) fail('backup_duplicate_progress', path);
      seenProgress.add(key);
      progress.push({
        section,
        day,
        bible_done_at: readNullableTimestamp(
          readField(row, 'bible_done_at', path),
          `${path}.bible_done_at`,
        ),
        sop_done_at: readNullableTimestamp(
          readField(row, 'sop_done_at', path),
          `${path}.sop_done_at`,
        ),
        day_completed_at: readNullableTimestamp(
          readField(row, 'day_completed_at', path),
          `${path}.day_completed_at`,
        ),
        updated_at: readTimestamp(readField(row, 'updated_at', path), `${path}.updated_at`),
      });
    }

    const eventsRaw = readArray(readField(root, 'events', '$'), '$.events');
    if (eventsRaw.length > BACKUP_MAX_EVENTS) {
      fail('backup_too_many_events', `events.length = ${eventsRaw.length} exceeds ${BACKUP_MAX_EVENTS}`);
    }
    const events: BackupEventRow[] = [];
    for (let i = 0; i < eventsRaw.length; i += 1) {
      const path = `$.events[${i}]`;
      const row = readObject(eventsRaw[i], path);
      expectExactKeys(row, EVENT_KEYS, EVENT_KEYS, path);
      const section = readSection(readField(row, 'section', path), `${path}.section`);
      const day = readDay(readField(row, 'day', path), `${path}.day`);
      const categoryRaw = readString(readField(row, 'category', path), `${path}.category`, {
        max: 16,
        min: 1,
      });
      if (categoryRaw !== 'bible' && categoryRaw !== 'sop') {
        fail('backup_bad_category', `${path}.category = ${JSON.stringify(categoryRaw)}`);
      }
      const actionRaw = readString(readField(row, 'action', path), `${path}.action`, {
        max: 16,
        min: 1,
      });
      if (actionRaw !== 'check' && actionRaw !== 'uncheck') {
        fail('backup_bad_action', `${path}.action = ${JSON.stringify(actionRaw)}`);
      }
      events.push({
        section,
        day,
        category: categoryRaw as BackupCategory,
        action: actionRaw as BackupAction,
        at: readTimestamp(readField(row, 'at', path), `${path}.at`),
      });
    }

    const settingsRaw = readObject(readField(root, 'settings', '$'), '$.settings');
    expectExactKeys(settingsRaw, SETTINGS_KEYS, SETTINGS_KEYS, '$.settings');
    const settingsActiveRaw = readField(settingsRaw, 'activeSection', '$.settings');
    if (typeof settingsActiveRaw !== 'number' || !Number.isInteger(settingsActiveRaw)) {
      fail('backup_wrong_type', '$.settings.activeSection must be an integer');
    }
    if (settingsActiveRaw < 1 || settingsActiveRaw > 3) {
      fail('backup_bad_section', '$.settings.activeSection');
    }
    const settings: BackupSettings = {
      activeSection: settingsActiveRaw,
      activeBibleSha256: readNullableSha256(
        readField(settingsRaw, 'activeBibleSha256', '$.settings'),
        '$.settings.activeBibleSha256',
      ),
    };

    const sourcesRaw = readObject(readField(root, 'sources', '$'), '$.sources');
    expectExactKeys(sourcesRaw, SOURCES_KEYS, SOURCES_KEYS, '$.sources');

    const bibleRaw = readField(sourcesRaw, 'bible', '$.sources');
    let bibleSource: BackupBibleSource | null = null;
    if (bibleRaw !== null) {
      const path = '$.sources.bible';
      const obj = readObject(bibleRaw, path);
      expectExactKeys(obj, BIBLE_SOURCE_KEYS, BIBLE_SOURCE_KEYS, path);
      const fileName = readString(readField(obj, 'fileName', path), `${path}.fileName`, {
        max: 512,
        min: 1,
      });
      const sha256 = readSha256(readField(obj, 'sha256', path), `${path}.sha256`);
      const translationRaw = readField(obj, 'translation', path);
      let translation: string | null;
      if (translationRaw === null) translation = null;
      else translation = readString(translationRaw, `${path}.translation`, { max: 256 });
      bibleSource = { fileName, sha256, translation };
    }

    const sopRaw = readArray(readField(sourcesRaw, 'sop', '$.sources'), '$.sources.sop');
    if (sopRaw.length > BACKUP_MAX_SOP_SOURCES) {
      fail(
        'backup_too_many_sources',
        `sources.sop.length = ${sopRaw.length} exceeds ${BACKUP_MAX_SOP_SOURCES}`,
      );
    }
    const sop: BackupSopSource[] = [];
    for (let i = 0; i < sopRaw.length; i += 1) {
      const path = `$.sources.sop[${i}]`;
      const obj = readObject(sopRaw[i], path);
      expectExactKeys(obj, SOP_SOURCE_KEYS, SOP_SOURCE_KEYS, path);
      const code = readString(readField(obj, 'code', path), `${path}.code`, { max: 4, min: 2 });
      if (!SOP_CODE_RE.test(code)) fail('backup_wrong_type', `${path}.code`);
      sop.push({
        code,
        title: readString(readField(obj, 'title', path), `${path}.title`, { max: 512, min: 1 }),
        sha256: readSha256(readField(obj, 'sha256', path), `${path}.sha256`),
        fileName: readString(readField(obj, 'fileName', path), `${path}.fileName`, {
          max: 512,
          min: 1,
        }),
        importedAt: readTimestamp(readField(obj, 'importedAt', path), `${path}.importedAt`),
      });
    }

    const sources: BackupSources = { bible: bibleSource, sop };

    // Freshly built object graph (no references to parsed JSON).
    const backup: BackupPayload = {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt,
      app: { name: appName, version: appVersion },
      deviceId: deviceIdRaw,
      planFingerprint: fingerprintRaw.toLowerCase(),
      progress,
      events,
      settings,
      sources,
    };
    return { ok: true, backup };
  } catch (err) {
    if (err instanceof RejectError) {
      const message =
        err.reason === 'backup_future_schema' && err.detail !== undefined
          ? `This backup was made by a newer version of Lampstand (${err.detail}). Update the app to import it.`
          : undefined;
      return reject(err.reason, err.detail, message);
    }
    return reject('backup_invalid_json', errorMessage(err));
  }
}
