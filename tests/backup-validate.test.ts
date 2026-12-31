import { describe, expect, it } from 'vitest';
import {
  BACKUP_REJECT_MESSAGES,
  isValidBackupTimestamp,
  utf8ByteLength,
  validateBackupText,
  type BackupRejectReason,
} from '../src/backup/validateBackup';
import {
  BACKUP_MAX_EVENTS,
  BACKUP_MAX_FILE_BYTES,
  BACKUP_MAX_PROGRESS_ROWS,
  BACKUP_MAX_SOP_SOURCES,
} from '../src/backup/types';

const FP = 'f'.repeat(64);
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

interface AnyRecord {
  [key: string]: unknown;
}

function validObject(): AnyRecord {
  return {
    schemaVersion: 1,
    exportedAt: '2026-12-31T10:00:00.000Z',
    app: { name: 'lampstand', version: '0.1.0' },
    deviceId: 'device-123',
    planFingerprint: FP,
    progress: [
      {
        section: 1,
        day: 5,
        bible_done_at: '2026-12-31T05:00:00.000Z',
        sop_done_at: '2026-12-31T06:00:00.000Z',
        day_completed_at: '2026-12-31T06:00:00.000Z',
        updated_at: '2026-12-31T06:00:00.000Z',
      },
    ],
    events: [
      {
        section: 1,
        day: 5,
        category: 'bible',
        action: 'check',
        at: '2026-12-31T05:00:00.000Z',
      },
      {
        section: 1,
        day: 5,
        category: 'sop',
        action: 'check',
        at: '2026-12-31T06:00:00.000Z',
      },
    ],
    settings: { activeSection: 1, activeBibleSha256: SHA_A },
    sources: {
      bible: { fileName: 'NIV_11_1_.SQLite3', sha256: SHA_A, translation: 'NIV' },
      sop: [
        {
          code: 'PP',
          title: 'Patriarchs and Prophets',
          sha256: SHA_B,
          fileName: 'en_PP.epub',
          importedAt: '2026-12-30T01:00:00.000Z',
        },
      ],
    },
  };
}

function text(obj: unknown): string {
  return JSON.stringify(obj);
}

function rejectOf(raw: string, byteSize?: number) {
  const res = validateBackupText(raw, byteSize !== undefined ? { byteSize } : {});
  expect(res.ok).toBe(false);
  return res as Extract<typeof res, { ok: false }>;
}

function expectReason(raw: string, reason: BackupRejectReason, detailPart?: string) {
  const res = rejectOf(raw);
  expect(res.reason).toBe(reason);
  expect(res.message).toBeTruthy();
  expect(Object.keys(BACKUP_REJECT_MESSAGES)).toContain(reason);
  if (detailPart !== undefined) {
    expect(res.detail ?? '').toContain(detailPart);
  }
  return res;
}

function withOwnKey<T extends object>(target: T, key: string, value: unknown): T {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
  return target;
}

describe('validateBackupText — valid input', () => {
  it('accepts a complete backup and returns a freshly built payload', () => {
    const raw = validObject();
    const res = validateBackupText(text(raw));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.backup).toEqual(raw);
    expect(res.backup).not.toBe(raw);
    expect(res.backup.progress[0]).not.toBe((raw.progress as AnyRecord[])[0]);
    expect(res.backup.events[0]).not.toBe((raw.events as AnyRecord[])[0]);
    expect(res.backup.settings).toEqual({ activeSection: 1, activeBibleSha256: SHA_A });
    expect(res.backup.schemaVersion).toBe(1);
  });

  it('normalizes hashes to lowercase', () => {
    const raw = validObject();
    raw.planFingerprint = 'ABCDEF'.repeat(10) + 'abcd';
    raw.settings = { activeSection: 2, activeBibleSha256: 'A'.repeat(64) };
    raw.sources = {
      bible: { fileName: 'x.SQLite3', sha256: 'B'.repeat(64), translation: null },
      sop: [
        {
          code: 'PP',
          title: 'PP',
          sha256: 'C'.repeat(64),
          fileName: 'en_PP.epub',
          importedAt: '2026-12-30T01:00:00.000Z',
        },
      ],
    };
    const res = validateBackupText(text(raw));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.backup.planFingerprint).toBe(('ABCDEF'.repeat(10) + 'abcd').toLowerCase());
    expect(res.backup.settings.activeBibleSha256).toBe('a'.repeat(64));
    expect(res.backup.sources.bible?.sha256).toBe('b'.repeat(64));
    expect(res.backup.sources.sop[0]?.sha256).toBe('c'.repeat(64));
  });

  it('accepts empty arrays, null bible source, null timestamps and ISO offsets', () => {
    const raw = validObject();
    raw.progress = [
      {
        section: 3,
        day: 260,
        bible_done_at: null,
        sop_done_at: null,
        day_completed_at: null,
        updated_at: '2026-12-31T10:00:00+10:30',
      },
    ];
    raw.events = [];
    raw.settings = { activeSection: 3, activeBibleSha256: null };
    raw.sources = { bible: null, sop: [] };
    const res = validateBackupText(text(raw));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.backup.progress[0]?.bible_done_at).toBeNull();
    expect(res.backup.events).toEqual([]);
    expect(res.backup.sources).toEqual({ bible: null, sop: [] });
  });

  it('accepts exactly the caps (780 progress rows, 64 sop sources)', () => {
    const raw = validObject();
    raw.progress = [];
    for (let section = 1; section <= 3; section += 1) {
      for (let day = 1; day <= 260; day += 1) {
        (raw.progress as AnyRecord[]).push({
          section,
          day,
          bible_done_at: null,
          sop_done_at: null,
          day_completed_at: null,
          updated_at: '2026-12-31T00:00:00.000Z',
        });
      }
    }
    expect((raw.progress as AnyRecord[]).length).toBe(BACKUP_MAX_PROGRESS_ROWS);
    raw.sources = {
      bible: null,
      sop: Array.from({ length: BACKUP_MAX_SOP_SOURCES }, (_, i) => ({
        code: i % 2 === 0 ? 'PP' : 'PK',
        title: `Book ${i}`,
        sha256: SHA_B,
        fileName: `book-${i}.epub`,
        importedAt: '2026-12-30T01:00:00.000Z',
      })),
    };
    const res = validateBackupText(text(raw));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.backup.progress).toHaveLength(780);
      expect(res.backup.sources.sop).toHaveLength(64);
    }
  });
});

describe('validateBackupText — size, JSON and envelope', () => {
  it('rejects a file over 5 MB (simulated byteSize) with a named reason', () => {
    const over = rejectOf('{}', BACKUP_MAX_FILE_BYTES + 1);
    expect(over.reason).toBe('backup_too_large');
    expect(over.detail).toContain(String(BACKUP_MAX_FILE_BYTES + 1));
    expect(over.message).toContain('5 MB');
  });

  it('rejects >5 MB text by computed byte size too', () => {
    const big = '{"a":"' + 'x'.repeat(BACKUP_MAX_FILE_BYTES) + '"}';
    const res = rejectOf(big);
    expect(res.reason).toBe('backup_too_large');
  });

  it('rejects invalid JSON', () => {
    expectReason('{not json', 'backup_invalid_json');
    expectReason('', 'backup_invalid_json');
  });

  it('rejects non-object roots', () => {
    expectReason('[]', 'backup_not_object');
    expectReason('"hello"', 'backup_not_object');
    expectReason('null', 'backup_not_object');
    expectReason('42', 'backup_not_object');
  });

  it('rejects future schema versions with a clear message', () => {
    for (const version of [2, 3, 99]) {
      const raw = validObject();
      raw.schemaVersion = version;
      const res = rejectOf(text(raw));
      expect(res.reason).toBe('backup_future_schema');
      expect(res.message).toContain(`newer version of Lampstand (schemaVersion ${version})`);
    }
  });

  it('rejects schemaVersion 0 / non-integer / wrong type / missing', () => {
    const zero = validObject();
    zero.schemaVersion = 0;
    expectReason(text(zero), 'backup_unsupported_schema');
    const negative = validObject();
    negative.schemaVersion = -1;
    expectReason(text(negative), 'backup_unsupported_schema');
    const str = validObject();
    str.schemaVersion = '1';
    expectReason(text(str), 'backup_wrong_type');
    const float = validObject();
    float.schemaVersion = 1.5;
    expectReason(text(float), 'backup_wrong_type');
    const missing = validObject();
    delete missing.schemaVersion;
    expectReason(text(missing), 'backup_missing_field');
  });

  it('rejects missing top-level fields', () => {
    for (const key of [
      'exportedAt',
      'app',
      'deviceId',
      'planFingerprint',
      'progress',
      'events',
      'settings',
      'sources',
    ]) {
      const raw = validObject();
      delete raw[key];
      const res = expectReason(text(raw), 'backup_missing_field', key);
      expect(res.detail).toContain(key);
    }
  });

  it('rejects unknown extra top-level fields (strict envelope)', () => {
    const raw = validObject();
    raw.sha256 = SHA_A;
    expectReason(text(raw), 'backup_unknown_field', 'sha256');
    const raw2 = validObject();
    raw2.extra = true;
    expectReason(text(raw2), 'backup_unknown_field', 'extra');
  });

  it('rejects unknown fields in nested objects', () => {
    const raw = validObject();
    const app = raw.app as AnyRecord;
    app.extra = 1;
    expectReason(text(raw), 'backup_unknown_field', 'app.extra');

    const raw2 = validObject();
    (raw2.settings as AnyRecord).other = true;
    expectReason(text(raw2), 'backup_unknown_field', 'settings.other');

    const raw3 = validObject();
    ((raw3.progress as AnyRecord[])[0] as AnyRecord).text = 'verse text';
    expectReason(text(raw3), 'backup_unknown_field', 'progress[0].text');

    const raw4 = validObject();
    (((raw4.sources as AnyRecord).sop as AnyRecord[])[0] as AnyRecord).extra = 'x';
    expectReason(text(raw4), 'backup_unknown_field', 'sources.sop[0].extra');
  });

  it('rejects wrong app metadata', () => {
    const raw = validObject();
    (raw.app as AnyRecord).name = 'other-app';
    expectReason(text(raw), 'backup_bad_app');
    const raw2 = validObject();
    delete (raw2.app as AnyRecord).version;
    expectReason(text(raw2), 'backup_missing_field', 'app.version');
    const raw3 = validObject();
    (raw3.app as AnyRecord).version = 1;
    expectReason(text(raw3), 'backup_wrong_type');
    const raw4 = validObject();
    raw4.app = 'lampstand';
    expectReason(text(raw4), 'backup_wrong_type');
  });

  it('rejects bad deviceId and planFingerprint', () => {
    for (const bad of ['', 'has space', 'bad!', 'x'.repeat(65), 'a/b']) {
      const raw = validObject();
      raw.deviceId = bad;
      expectReason(text(raw), 'backup_bad_id');
    }
    const numId = validObject();
    numId.deviceId = 123;
    expectReason(text(numId), 'backup_wrong_type');

    for (const bad of ['', 'abc', 'z'.repeat(64), 'f'.repeat(63), 'f'.repeat(65)]) {
      const raw = validObject();
      raw.planFingerprint = bad;
      expectReason(text(raw), 'backup_bad_fingerprint');
    }
    const numFp = validObject();
    numFp.planFingerprint = 1;
    expectReason(text(numFp), 'backup_wrong_type');
  });
});

describe('validateBackupText — prototype pollution', () => {
  it('rejects __proto__ at the root and does not pollute Object.prototype', () => {
    const raw = withOwnKey(validObject(), '__proto__', { polluted: true });
    const rawText = text(raw);
    expect(rawText).toContain('"__proto__"');
    const res = expectReason(rawText, 'backup_proto_pollution', '__proto__');
    expect(res.detail).toContain('$');
    expect(({} as AnyRecord).polluted).toBeUndefined();
    expect((Object.prototype as unknown as AnyRecord).polluted).toBeUndefined();
  });

  it('rejects __proto__, constructor and prototype keys nested in arrays/objects', () => {
    const raw = validObject();
    withOwnKey(((raw.progress as AnyRecord[])[0] as AnyRecord), '__proto__', { x: 1 });
    expectReason(text(raw), 'backup_proto_pollution', '$.progress[0]');

    const raw2 = validObject();
    withOwnKey(((raw2.events as AnyRecord[])[0] as AnyRecord), 'constructor', { x: 1 });
    expectReason(text(raw2), 'backup_proto_pollution', 'constructor');

    const raw3 = validObject();
    withOwnKey(((raw3.sources as AnyRecord).bible as AnyRecord), 'prototype', { x: 1 });
    expectReason(text(raw3), 'backup_proto_pollution', 'prototype');

    const raw4 = validObject();
    ((raw4.sources as AnyRecord).sop as AnyRecord[]).push(
      withOwnKey({} as AnyRecord, '__proto__', { a: 1 }),
    );
    expectReason(text(raw4), 'backup_proto_pollution');
  });

  it('rejects a raw JSON document with __proto__ even when schemaVersion is wrong', () => {
    const rawText = '{"__proto__":{"polluted":true},"schemaVersion":99}';
    expectReason(rawText, 'backup_proto_pollution');
    expect(({} as AnyRecord).polluted).toBeUndefined();
  });
});

describe('validateBackupText — progress rows', () => {
  it('rejects wrong types in progress', () => {
    const cases: Array<[string, (row: AnyRecord) => void, BackupRejectReason]> = [
      ['section string', (row) => { row.section = '1'; }, 'backup_wrong_type'],
      ['section float', (row) => { row.section = 1.5; }, 'backup_wrong_type'],
      ['section 0', (row) => { row.section = 0; }, 'backup_bad_section'],
      ['section 4', (row) => { row.section = 4; }, 'backup_bad_section'],
      ['day string', (row) => { row.day = '5'; }, 'backup_wrong_type'],
      ['day 0', (row) => { row.day = 0; }, 'backup_bad_day'],
      ['day 261', (row) => { row.day = 261; }, 'backup_bad_day'],
      ['day float', (row) => { row.day = 2.5; }, 'backup_wrong_type'],
      ['bible_done_at number', (row) => { row.bible_done_at = 12345; }, 'backup_wrong_type'],
      ['sop_done_at object', (row) => { row.sop_done_at = {}; }, 'backup_wrong_type'],
      ['day_completed_at array', (row) => { row.day_completed_at = []; }, 'backup_wrong_type'],
      ['updated_at null', (row) => { row.updated_at = null; }, 'backup_wrong_type'],
      ['updated_at missing', (row) => { delete row.updated_at; }, 'backup_missing_field'],
      ['bible_done_at missing', (row) => { delete row.bible_done_at; }, 'backup_missing_field'],
    ];
    for (const [, mutate, reason] of cases) {
      const raw = validObject();
      const row = (raw.progress as AnyRecord[])[0] as AnyRecord;
      mutate(row);
      const res = validateBackupText(text(raw));
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe(reason);
    }
    const raw = validObject();
    raw.progress = { length: 0 };
    expectReason(text(raw), 'backup_wrong_type', '$.progress');
  });

  it('rejects duplicate (section, day) rows', () => {
    const raw = validObject();
    const first = (raw.progress as AnyRecord[])[0] as AnyRecord;
    (raw.progress as AnyRecord[]).push({ ...first });
    expectReason(text(raw), 'backup_duplicate_progress', '$.progress[1]');
  });

  it('rejects more than 780 progress rows with a named reason', () => {
    const raw = validObject();
    const row = (raw.progress as AnyRecord[])[0] as AnyRecord;
    raw.progress = Array.from({ length: BACKUP_MAX_PROGRESS_ROWS + 1 }, (_, i) => ({
      ...row,
      day: (i % 260) + 1,
    }));
    const res = expectReason(text(raw), 'backup_too_many_progress');
    expect(res.message).toContain('780');
    expect(res.detail).toContain(String(BACKUP_MAX_PROGRESS_ROWS + 1));
  });

  it('rejects bad timestamps in progress fields', () => {
    for (const bad of ['NaN', 'not-a-date', '2026-13-01T00:00:00.000Z', '2026-02-30T00:00:00.000Z', '1999-12-31T23:59:59.000Z', '2101-01-01T00:00:00.000Z', '2026-12-31']) {
      const raw = validObject();
      ((raw.progress as AnyRecord[])[0] as AnyRecord).updated_at = bad;
      const res = rejectOf(text(raw));
      expect(res.reason).toBe('backup_bad_timestamp');
      expect(res.detail).toContain('updated_at');
    }
    for (const bad of ['NaN', '2026-02-30T00:00:00.000Z', '2101-01-01T00:00:00.000Z']) {
      const raw = validObject();
      ((raw.progress as AnyRecord[])[0] as AnyRecord).day_completed_at = bad;
      expectReason(text(raw), 'backup_bad_timestamp', 'day_completed_at');
    }
  });
});

describe('validateBackupText — events', () => {
  it('rejects wrong event fields', () => {
    const badCategory = validObject();
    ((badCategory.events as AnyRecord[])[0] as AnyRecord).category = 'other';
    expectReason(text(badCategory), 'backup_bad_category');

    const badAction = validObject();
    ((badAction.events as AnyRecord[])[0] as AnyRecord).action = 'toggle';
    expectReason(text(badAction), 'backup_bad_action');

    const badSection = validObject();
    ((badSection.events as AnyRecord[])[0] as AnyRecord).section = 9;
    expectReason(text(badSection), 'backup_bad_section');

    const badDay = validObject();
    ((badDay.events as AnyRecord[])[0] as AnyRecord).day = 300;
    expectReason(text(badDay), 'backup_bad_day');

    const missing = validObject();
    delete ((missing.events as AnyRecord[])[0] as AnyRecord).at;
    expectReason(text(missing), 'backup_missing_field', 'at');

    const wrongType = validObject();
    ((wrongType.events as AnyRecord[])[0] as AnyRecord).at = 12345;
    expectReason(text(wrongType), 'backup_wrong_type');

    const eventsNotArray = validObject();
    eventsNotArray.events = 'nope';
    expectReason(text(eventsNotArray), 'backup_wrong_type', '$.events');
  });

  it('rejects an event timestamp of "NaN" and out-of-range years', () => {
    for (const bad of ['NaN', '2026-12-31T25:00:00.000Z', '2026-12-31T10:00:00', '1500-01-01T00:00:00Z', '2200-01-01T00:00:00Z']) {
      const raw = validObject();
      ((raw.events as AnyRecord[])[0] as AnyRecord).at = bad;
      expectReason(text(raw), 'backup_bad_timestamp', 'events[0].at');
    }
  });

  it('rejects more than 20000 events with a named reason', () => {
    const raw = validObject();
    const base = (raw.events as AnyRecord[])[0] as AnyRecord;
    raw.events = Array.from({ length: BACKUP_MAX_EVENTS + 1 }, () => ({ ...base }));
    const res = expectReason(text(raw), 'backup_too_many_events');
    expect(res.message).toContain('20,000');
    expect(res.detail).toContain(String(BACKUP_MAX_EVENTS + 1));
  });
});

describe('validateBackupText — settings and sources', () => {
  it('rejects bad settings', () => {
    const badSection = validObject();
    (badSection.settings as AnyRecord).activeSection = 4;
    expectReason(text(badSection), 'backup_bad_section');

    const badType = validObject();
    (badType.settings as AnyRecord).activeSection = '1';
    expectReason(text(badType), 'backup_wrong_type');

    const badHash = validObject();
    (badHash.settings as AnyRecord).activeBibleSha256 = 'abc';
    expectReason(text(badHash), 'backup_bad_hash');

    const missing = validObject();
    delete (missing.settings as AnyRecord).activeBibleSha256;
    expectReason(text(missing), 'backup_missing_field', 'activeBibleSha256');

    const notObj = validObject();
    notObj.settings = [];
    expectReason(text(notObj), 'backup_wrong_type', '$.settings');
  });

  it('rejects bad sources', () => {
    const missingBible = validObject();
    delete (missingBible.sources as AnyRecord).bible;
    expectReason(text(missingBible), 'backup_missing_field', 'bible');

    const badBible = validObject();
    ((badBible.sources as AnyRecord).bible as AnyRecord).sha256 = 'nothex';
    expectReason(text(badBible), 'backup_bad_hash');

    const badTranslation = validObject();
    ((badTranslation.sources as AnyRecord).bible as AnyRecord).translation = 42;
    expectReason(text(badTranslation), 'backup_wrong_type');

    const emptyFileName = validObject();
    ((emptyFileName.sources as AnyRecord).bible as AnyRecord).fileName = '';
    expectReason(text(emptyFileName), 'backup_wrong_type');

    const longTitle = validObject();
    (((longTitle.sources as AnyRecord).sop as AnyRecord[])[0] as AnyRecord).title = 'x'.repeat(600);
    expectReason(text(longTitle), 'backup_field_too_long');

    const badCode = validObject();
    (((badCode.sources as AnyRecord).sop as AnyRecord[])[0] as AnyRecord).code = 'pp';
    expectReason(text(badCode), 'backup_wrong_type');

    const badImportedAt = validObject();
    (((badImportedAt.sources as AnyRecord).sop as AnyRecord[])[0] as AnyRecord).importedAt = 'NaN';
    expectReason(text(badImportedAt), 'backup_bad_timestamp');

    const sopNotArray = validObject();
    (sopNotArray.sources as AnyRecord).sop = {};
    expectReason(text(sopNotArray), 'backup_wrong_type', '$.sources.sop');
  });

  it('rejects more than 64 SOP sources', () => {
    const raw = validObject();
    const base = ((raw.sources as AnyRecord).sop as AnyRecord[])[0] as AnyRecord;
    (raw.sources as AnyRecord).sop = Array.from({ length: BACKUP_MAX_SOP_SOURCES + 1 }, () => ({
      ...base,
    }));
    const res = expectReason(text(raw), 'backup_too_many_sources');
    expect(res.detail).toContain(String(BACKUP_MAX_SOP_SOURCES + 1));
  });
});

describe('timestamp and size helpers', () => {
  it('isValidBackupTimestamp accepts canonical ISO strings in 2000..2100', () => {
    expect(isValidBackupTimestamp('2026-12-31T10:00:00.000Z')).toBe(true);
    expect(isValidBackupTimestamp('2000-01-01T00:00:00Z')).toBe(true);
    expect(isValidBackupTimestamp('2100-12-31T23:59:59.999Z')).toBe(true);
    expect(isValidBackupTimestamp('2026-12-31T10:00:00+10:30')).toBe(true);
    expect(isValidBackupTimestamp('2024-02-29T00:00:00.000Z')).toBe(true);
    expect(isValidBackupTimestamp('2023-02-29T00:00:00.000Z')).toBe(false);
    expect(isValidBackupTimestamp('1999-12-31T23:59:59.999Z')).toBe(false);
    expect(isValidBackupTimestamp('2101-01-01T00:00:00.000Z')).toBe(false);
    expect(isValidBackupTimestamp('2026-12-31T24:00:00.000Z')).toBe(false);
    expect(isValidBackupTimestamp('2026-12-31T10:00:00')).toBe(false);
    expect(isValidBackupTimestamp('NaN')).toBe(false);
    expect(isValidBackupTimestamp('2026-12-31T10:00:00.000+25:00')).toBe(false);
  });

  it('utf8ByteLength counts ASCII and multi-byte characters', () => {
    expect(utf8ByteLength('abc')).toBe(3);
    expect(utf8ByteLength('é')).toBe(2);
    expect(utf8ByteLength('€')).toBe(3);
    expect(utf8ByteLength('😀')).toBe(4);
    expect(utf8ByteLength('aé€😀')).toBe(10);
  });

  it('exports a non-empty user-visible message for every rejection reason', () => {
    const reasons = Object.keys(BACKUP_REJECT_MESSAGES) as BackupRejectReason[];
    expect(reasons.length).toBeGreaterThanOrEqual(24);
    for (const reason of reasons) {
      expect(BACKUP_REJECT_MESSAGES[reason].length).toBeGreaterThan(5);
    }
  });
});
