import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildBackupPayload, serializeBackup } from '../src/backup/exportBackup';
import { validateBackupText } from '../src/backup/validateBackup';
import {
  eventDedupeKey,
  importBackupIntoDb,
  type BackupImportResult,
} from '../src/backup/importBackup';
import {
  listSafetyCopies,
  SAFETY_COPY_DIR,
  writeSafetyCopy,
  type BackupFileAdapter,
} from '../src/backup/backupFiles';
import type { BackupPayload } from '../src/backup/types';
import { getActiveBibleId, setActiveBible } from '../src/repositories/bibleRepository';
import { getMeta, setMeta } from '../src/repositories/metaRepository';
import {
  listAllEvents,
  setCategory,
} from '../src/repositories/progressRepository';
import {
  freshBackupDb,
  bundledPlan,
  makeTempDir,
  NodeBackupFileAdapter,
  removeTempDir,
} from './helpers/backupFixtures';
import type { NodeSqlDb } from './helpers/nodeDb';

const SHA_BIBLE = 'a'.repeat(64);
const SHA_BIBLE_OTHER = 'e'.repeat(64);
const SHA_PP = 'b'.repeat(64);
const SHA_PK = 'c'.repeat(64);
const EXPORT_NOW = new Date('2026-12-31T10:00:00.000Z');

function days() {
  const all = bundledPlan.sections.flatMap((s) => s.days.map((d) => ({ ...d, section: s.section })));
  const dual = all.find(
    (d) => d.bible_raw.trim() !== '' && d.sop_raw.trim() !== '',
  );
  const sopOnly = all.find((d) => d.bible_raw.trim() === '' && d.sop_raw.trim() !== '');
  const bibleOnly = all.find((d) => d.bible_raw.trim() !== '' && d.sop_raw.trim() === '');
  if (!dual || !sopOnly || !bibleOnly) throw new Error('plan lacks needed day shapes');
  return {
    dual: { section: dual.section, day: dual.day },
    sopOnly: { section: sopOnly.section, day: sopOnly.day },
    bibleOnly: { section: bibleOnly.section, day: bibleOnly.day },
  };
}

const DAYS = days();

async function insertBible(db: NodeSqlDb, sha: string, fileName: string, translation: string) {
  const res = await db.runAsync(
    `INSERT INTO imported_bible
       (file_name, sha256, stored_path, translation, language, verse_count, book_count,
        versification, schema_info_json, imported_at)
     VALUES (?, ?, ?, ?, 'en', 31102, 66, 'KJV', '{}', '2026-12-30T00:00:00.000Z')`,
    fileName,
    sha,
    `file:///private/bibles/${fileName}`,
    translation,
  );
  return res.lastInsertRowId;
}

async function insertSop(db: NodeSqlDb, code: string, title: string, fileName: string, sha: string) {
  await db.runAsync(
    `INSERT INTO sop_book
       (code, title, file_name, sha256, epub_title, imported_at, paragraph_count,
        page_min, page_max, intro_pages_json, is_active)
     VALUES (?, ?, ?, ?, ?, '2026-12-30T01:00:00.000Z', 10, 1, 100, '[]', 1)`,
    code,
    title,
    fileName,
    sha,
    title,
  );
}

async function exportValidated(db: NodeSqlDb): Promise<BackupPayload> {
  const payload = await buildBackupPayload(db, bundledPlan, {
    now: EXPORT_NOW,
    deviceId: 'device-test',
  });
  const validated = validateBackupText(serializeBackup(payload));
  if (!validated.ok) {
    throw new Error(`export failed validation: ${validated.reason} ${validated.detail ?? ''}`);
  }
  return validated.backup;
}

async function snapshot(db: NodeSqlDb) {
  const progress = await db.getAllAsync(
    `SELECT section, day, bible_done_at, sop_done_at, day_completed_at, updated_at
     FROM progress ORDER BY section, day`,
  );
  const events = await db.getAllAsync(
    `SELECT section, day, category, action, at FROM progress_event ORDER BY id`,
  );
  return {
    progress,
    events,
    activeSection: await getMeta(db, 'active_section'),
  };
}

function expectOk(result: BackupImportResult) {
  if (!result.ok) throw new Error(`import failed: ${result.reason} ${result.detail ?? ''}`);
  return result.summary;
}

let db: NodeSqlDb;
let tempDir: string;
let adapter: NodeBackupFileAdapter;

beforeEach(async () => {
  db = await freshBackupDb();
  tempDir = await makeTempDir();
  adapter = new NodeBackupFileAdapter();
});

afterEach(async () => {
  db.close();
  await removeTempDir(tempDir);
});

describe('export → wipe → import round-trip', () => {
  it('restores identical progress and events in replace mode and applies activeSection', async () => {
    // Source DB with varied states.
    await setCategory(db, DAYS.dual.section, DAYS.dual.day, 'bible', true, new Date('2026-12-31T05:00:00.000Z'));
    await setCategory(db, DAYS.dual.section, DAYS.dual.day, 'sop', true, new Date('2026-12-31T06:00:00.000Z'));
    await setCategory(db, DAYS.dual.section, DAYS.dual.day, 'bible', false, new Date('2026-12-31T07:00:00.000Z'));
    await setCategory(db, DAYS.dual.section, DAYS.dual.day, 'bible', true, new Date('2026-12-31T08:00:00.000Z'));
    await setCategory(db, DAYS.sopOnly.section, DAYS.sopOnly.day, 'sop', true, new Date('2026-12-31T09:00:00.000Z'));
    await setCategory(db, DAYS.bibleOnly.section, DAYS.bibleOnly.day, 'bible', true, new Date('2026-12-31T09:30:00.000Z'));
    await setMeta(db, 'active_section', '3');
    await insertBible(db, SHA_BIBLE, 'NIV_11_1_.SQLite3', 'NIV');
    await insertSop(db, 'PP', 'Patriarchs and Prophets', 'en_PP.epub', SHA_PP);

    const exported = await exportValidated(db);
    const originalSnapshot = await snapshot(db);
    expect(exported.progress).toHaveLength(3);
    expect(exported.events).toHaveLength(6);

    // Wipe progress + events (keep plan/meta).
    await db.runAsync('DELETE FROM progress');
    await db.runAsync('DELETE FROM progress_event');
    await setMeta(db, 'active_section', '1');
    expect(await snapshot(db)).toMatchObject({ progress: [], events: [], activeSection: '1' });

    const res = await importBackupIntoDb(db, bundledPlan, exported, {
      mode: 'replace',
      baseDir: tempDir,
      fileAdapter: adapter,
      now: new Date('2026-12-31T11:00:00.000Z'),
      deviceId: 'device-test',
    });
    const summary = expectOk(res);
    expect(summary.mode).toBe('replace');
    expect(summary.daysInBackup).toBe(3);
    expect(summary.daysBefore).toBe(0);
    expect(summary.daysAfter).toBe(3);
    expect(summary.eventsInFile).toBe(6);
    expect(summary.eventsInserted).toBe(6);
    expect(summary.eventsSkipped).toBe(0);
    expect(summary.eventsAfter).toBe(6);
    expect(summary.activeSectionApplied).toBe(3);
    expect(summary.safetyCopyPath).not.toBeNull();
    expect(summary.missingSources).toEqual([]);
    expect(summary.planFingerprintMatches).toBe(true);

    // Identical progress rows and events (ignoring fresh event ids).
    const restored = await snapshot(db);
    expect(restored.progress).toEqual(originalSnapshot.progress);
    expect(restored.events).toEqual(originalSnapshot.events);
    expect(restored.activeSection).toBe('3');
    const events = await listAllEvents(db);
    expect(events).toHaveLength(6);
    // Newest first from listAllEvents.
    expect(Date.parse(events[0].at)).toBeGreaterThanOrEqual(Date.parse(events[5].at));
  });
});

describe('merge mode', () => {
  it('newer-wins per category and never overwrites a newer current timestamp', async () => {
    // Current DB: bible T3 (newer), sop T1 (older), day complete at T3.
    await setCategory(db, DAYS.dual.section, DAYS.dual.day, 'sop', true, new Date('2026-12-31T01:00:00.000Z'));
    await setCategory(db, DAYS.dual.section, DAYS.dual.day, 'bible', true, new Date('2026-12-31T03:00:00.000Z'));

    // Imported backup from another DB: bible T2 (older), sop T4 (newer).
    const other = await freshBackupDb();
    try {
      await setCategory(other, DAYS.dual.section, DAYS.dual.day, 'bible', true, new Date('2026-12-31T02:00:00.000Z'));
      await setCategory(other, DAYS.dual.section, DAYS.dual.day, 'sop', true, new Date('2026-12-31T04:00:00.000Z'));
      const imported = await exportValidated(other);

      const summary = expectOk(
        await importBackupIntoDb(db, bundledPlan, imported, {
          mode: 'merge',
          now: new Date('2026-12-31T12:00:00.000Z'),
        }),
      );
      expect(summary.mode).toBe('merge');
      expect(summary.safetyCopyPath).toBeNull();
      expect(summary.daysInBackup).toBe(1);
      expect(summary.eventsInserted).toBe(2); // T2 and T4; current had T1, T3
      expect(summary.eventsSkipped).toBe(0);

      const row = await db.getFirstAsync<{
        bible_done_at: string | null;
        sop_done_at: string | null;
        day_completed_at: string | null;
        updated_at: string;
      }>(
        'SELECT bible_done_at, sop_done_at, day_completed_at, updated_at FROM progress WHERE section = ? AND day = ?',
        DAYS.dual.section,
        DAYS.dual.day,
      );
      expect(row).toEqual({
        bible_done_at: '2026-12-31T03:00:00.000Z', // current newer beats imported T2
        sop_done_at: '2026-12-31T04:00:00.000Z', // imported newer beats current T1
        day_completed_at: '2026-12-31T04:00:00.000Z', // recomputed = later of the two
        updated_at: '2026-12-31T04:00:00.000Z',
      });
    } finally {
      other.close();
    }
  });

  it('an older import does not overwrite newer state and null never clears a timestamp', async () => {
    await setCategory(db, DAYS.dual.section, DAYS.dual.day, 'bible', true, new Date('2026-12-31T05:00:00.000Z'));
    await setCategory(db, DAYS.dual.section, DAYS.dual.day, 'sop', true, new Date('2026-12-31T06:00:00.000Z'));
    await setCategory(db, DAYS.sopOnly.section, DAYS.sopOnly.day, 'sop', true, new Date('2026-12-31T07:00:00.000Z'));

    const imported: BackupPayload = {
      schemaVersion: 1,
      exportedAt: '2026-12-30T00:00:00.000Z',
      app: { name: 'lampstand', version: '0.1.0' },
      deviceId: 'old-device',
      planFingerprint: bundledPlan.planFingerprint,
      progress: [
        {
          section: DAYS.dual.section,
          day: DAYS.dual.day,
          bible_done_at: '2026-12-30T01:00:00.000Z',
          sop_done_at: null,
          day_completed_at: null,
          updated_at: '2026-12-30T01:00:00.000Z',
        },
        {
          section: DAYS.sopOnly.section,
          day: DAYS.sopOnly.day,
          bible_done_at: null,
          sop_done_at: '2026-12-30T02:00:00.000Z',
          day_completed_at: null,
          updated_at: '2026-12-30T02:00:00.000Z',
        },
      ],
      events: [
        { section: DAYS.sopOnly.section, day: DAYS.sopOnly.day, category: 'sop', action: 'check', at: '2026-12-30T02:00:00.000Z' },
      ],
      settings: { activeSection: 1, activeBibleSha256: null },
      sources: { bible: null, sop: [] },
    };
    const validated = validateBackupText(JSON.stringify(imported));
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const summary = expectOk(
      await importBackupIntoDb(db, bundledPlan, validated.backup, { mode: 'merge' }),
    );
    expect(summary.eventsInserted).toBe(1);

    const dual = await db.getFirstAsync<{
      bible_done_at: string | null;
      sop_done_at: string | null;
      day_completed_at: string | null;
      updated_at: string;
    }>(
      'SELECT bible_done_at, sop_done_at, day_completed_at, updated_at FROM progress WHERE section = ? AND day = ?',
      DAYS.dual.section,
      DAYS.dual.day,
    );
    expect(dual).toEqual({
      bible_done_at: '2026-12-31T05:00:00.000Z',
      sop_done_at: '2026-12-31T06:00:00.000Z',
      day_completed_at: '2026-12-31T06:00:00.000Z',
      updated_at: '2026-12-31T06:00:00.000Z',
    });

    const sopOnly = await db.getFirstAsync<{
      sop_done_at: string | null;
      day_completed_at: string | null;
      updated_at: string;
    }>(
      'SELECT sop_done_at, day_completed_at, updated_at FROM progress WHERE section = ? AND day = ?',
      DAYS.sopOnly.section,
      DAYS.sopOnly.day,
    );
    expect(sopOnly).toEqual({
      sop_done_at: '2026-12-31T07:00:00.000Z',
      day_completed_at: '2026-12-31T07:00:00.000Z',
      updated_at: '2026-12-31T07:00:00.000Z',
    });
  });

  it('adds imported-only days, recomputes completion and ignores timestamps for absent categories', async () => {
    // Imported-only rows: sopOnly complete (stale day_completed_at null), dual with bogus bible timestamp? (valid day)
    const imported: BackupPayload = {
      schemaVersion: 1,
      exportedAt: '2026-12-31T00:00:00.000Z',
      app: { name: 'lampstand', version: '0.1.0' },
      deviceId: 'device-2',
      planFingerprint: bundledPlan.planFingerprint,
      progress: [
        {
          section: DAYS.sopOnly.section,
          day: DAYS.sopOnly.day,
          bible_done_at: '2026-12-31T10:00:00.000Z', // bogus: no Bible reading that day
          sop_done_at: '2026-12-31T09:00:00.000Z',
          day_completed_at: null, // stale: should be recomputed
          updated_at: '2026-12-31T10:00:00.000Z',
        },
      ],
      events: [],
      settings: { activeSection: 1, activeBibleSha256: null },
      sources: { bible: null, sop: [] },
    };
    const validated = validateBackupText(JSON.stringify(imported));
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const summary = expectOk(
      await importBackupIntoDb(db, bundledPlan, validated.backup, { mode: 'merge' }),
    );
    expect(summary.daysInBackup).toBe(1);
    expect(summary.daysAfter).toBe(1);
    expect(summary.warnings.some((w) => w.includes('Bible timestamp ignored'))).toBe(true);

    const row = await db.getFirstAsync<{
      bible_done_at: string | null;
      sop_done_at: string | null;
      day_completed_at: string | null;
    }>(
      'SELECT bible_done_at, sop_done_at, day_completed_at FROM progress WHERE section = ? AND day = ?',
      DAYS.sopOnly.section,
      DAYS.sopOnly.day,
    );
    expect(row).toEqual({
      bible_done_at: null,
      sop_done_at: '2026-12-31T09:00:00.000Z',
      day_completed_at: '2026-12-31T09:00:00.000Z',
    });
  });

  it('merge does not duplicate events when the same backup is imported twice', async () => {
    await setCategory(db, DAYS.dual.section, DAYS.dual.day, 'bible', true, new Date('2026-12-31T05:00:00.000Z'));
    await setCategory(db, DAYS.dual.section, DAYS.dual.day, 'sop', true, new Date('2026-12-31T06:00:00.000Z'));
    const exported = await exportValidated(db);

    // Import into a different DB twice.
    const target = await freshBackupDb();
    try {
      const first = expectOk(
        await importBackupIntoDb(target, bundledPlan, exported, { mode: 'merge' }),
      );
      expect(first.eventsInserted).toBe(2);
      expect(first.eventsSkipped).toBe(0);
      const second = expectOk(
        await importBackupIntoDb(target, bundledPlan, exported, { mode: 'merge' }),
      );
      expect(second.eventsInserted).toBe(0);
      expect(second.eventsSkipped).toBe(2);
      expect(second.eventsAfter).toBe(2);
      const events = await listAllEvents(target);
      expect(events).toHaveLength(2);
      const keys = events.map(eventDedupeKey);
      expect(new Set(keys).size).toBe(2);
    } finally {
      target.close();
    }
  });

  it('merges into an existing DB without touching unrelated days', async () => {
    await setCategory(db, DAYS.bibleOnly.section, DAYS.bibleOnly.day, 'bible', true, new Date('2026-12-31T01:00:00.000Z'));
    const other = await freshBackupDb();
    try {
      await setCategory(other, DAYS.sopOnly.section, DAYS.sopOnly.day, 'sop', true, new Date('2026-12-31T02:00:00.000Z'));
      const imported = await exportValidated(other);
      const summary = expectOk(
        await importBackupIntoDb(db, bundledPlan, imported, { mode: 'merge' }),
      );
      expect(summary.daysBefore).toBe(1);
      expect(summary.daysAfter).toBe(2);
      const rows = await db.getAllAsync<{ section: number; day: number }>(
        'SELECT section, day FROM progress ORDER BY section, day',
      );
      expect(rows).toEqual(
        [DAYS.bibleOnly, DAYS.sopOnly]
          .map((d) => ({ section: d.section, day: d.day }))
          .sort((a, b) => (a.section !== b.section ? a.section - b.section : a.day - b.day)),
      );
      const all = await listAllEvents(db);
      expect(all).toHaveLength(2);
    } finally {
      other.close();
    }
  });
});

describe('replace mode — safety copy', () => {
  it('writes a safety copy of current progress before replacing', async () => {
    await setCategory(db, DAYS.bibleOnly.section, DAYS.bibleOnly.day, 'bible', true, new Date('2026-12-31T01:00:00.000Z'));
    await setCategory(db, DAYS.sopOnly.section, DAYS.sopOnly.day, 'sop', true, new Date('2026-12-31T02:00:00.000Z'));
    const beforeSnapshot = await snapshot(db);

    const imported: BackupPayload = {
      schemaVersion: 1,
      exportedAt: '2026-12-31T05:00:00.000Z',
      app: { name: 'lampstand', version: '0.1.0' },
      deviceId: 'device-new',
      planFingerprint: bundledPlan.planFingerprint,
      progress: [
        {
          section: DAYS.dual.section,
          day: DAYS.dual.day,
          bible_done_at: '2026-12-31T04:00:00.000Z',
          sop_done_at: '2026-12-31T04:30:00.000Z',
          day_completed_at: '2026-12-31T04:30:00.000Z',
          updated_at: '2026-12-31T04:30:00.000Z',
        },
      ],
      events: [
        { section: DAYS.dual.section, day: DAYS.dual.day, category: 'bible', action: 'check', at: '2026-12-31T04:00:00.000Z' },
      ],
      settings: { activeSection: 2, activeBibleSha256: null },
      sources: { bible: null, sop: [] },
    };
    const validated = validateBackupText(JSON.stringify(imported));
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const now = new Date('2026-12-31T13:00:00.000Z');
    const summary = expectOk(
      await importBackupIntoDb(db, bundledPlan, validated.backup, {
        mode: 'replace',
        baseDir: tempDir,
        fileAdapter: adapter,
        now,
        deviceId: 'current-device',
      }),
    );

    expect(summary.safetyCopyPath).not.toBeNull();
    const safetyPath = summary.safetyCopyPath as string;
    expect(safetyPath).toContain(SAFETY_COPY_DIR);
    expect(safetyPath.endsWith('.json')).toBe(true);
    expect(await adapter.exists(safetyPath)).toBe(true);
    const safetyText = await adapter.readText(safetyPath);
    const safety = validateBackupText(safetyText);
    expect(safety.ok).toBe(true);
    if (safety.ok) {
      expect(safety.backup.progress).toEqual(
        beforeSnapshot.progress.map((row) => row as BackupPayload['progress'][number]),
      );
      expect(safety.backup.events).toEqual(
        beforeSnapshot.events as BackupPayload['events'],
      );
      expect(safety.backup.exportedAt).toBe(now.toISOString());
      expect(safety.backup.deviceId).toBe('current-device');
    }

    // DB now holds exactly the imported rows (old rows removed).
    const after = await snapshot(db);
    expect(after.progress).toEqual([
      {
        section: DAYS.dual.section,
        day: DAYS.dual.day,
        bible_done_at: '2026-12-31T04:00:00.000Z',
        sop_done_at: '2026-12-31T04:30:00.000Z',
        day_completed_at: '2026-12-31T04:30:00.000Z',
        updated_at: '2026-12-31T04:30:00.000Z',
      },
    ]);
    expect(after.events).toEqual([
      {
        section: DAYS.dual.section,
        day: DAYS.dual.day,
        category: 'bible',
        action: 'check',
        at: '2026-12-31T04:00:00.000Z',
      },
    ]);
    expect(after.activeSection).toBe('2');
  });

  it('keeps only the last 3 safety copies and prunes older ones', async () => {
    await setCategory(db, DAYS.bibleOnly.section, DAYS.bibleOnly.day, 'bible', true, new Date('2026-12-31T01:00:00.000Z'));
    const emptyImport: BackupPayload = {
      schemaVersion: 1,
      exportedAt: '2026-12-31T00:00:00.000Z',
      app: { name: 'lampstand', version: '0.1.0' },
      deviceId: 'device-x',
      planFingerprint: bundledPlan.planFingerprint,
      progress: [],
      events: [],
      settings: { activeSection: 1, activeBibleSha256: null },
      sources: { bible: null, sop: [] },
    };

    const stamps = [
      new Date('2026-12-31T01:00:00.000Z'),
      new Date('2026-12-31T02:00:00.000Z'),
      new Date('2026-12-31T03:00:00.000Z'),
      new Date('2026-12-31T04:00:00.000Z'),
    ];
    for (const stamp of stamps) {
      const summary = expectOk(
        await importBackupIntoDb(db, bundledPlan, emptyImport, {
          mode: 'replace',
          baseDir: tempDir,
          fileAdapter: adapter,
          now: stamp,
          deviceId: 'device-current',
        }),
      );
      expect(summary.safetyCopyPath).not.toBeNull();
    }

    const dir = `${tempDir.replace(/\/+$/, '')}/${SAFETY_COPY_DIR}`;
    const files = (await adapter.listFiles(dir)).filter((n) => n.endsWith('.json')).sort();
    expect(files).toHaveLength(3);
    expect(files).toEqual([
      'backup-2026-12-31T02-00-00-000Z.json',
      'backup-2026-12-31T03-00-00-000Z.json',
      'backup-2026-12-31T04-00-00-000Z.json',
    ]);
    const listed = await listSafetyCopies(tempDir, adapter);
    expect(listed).toEqual([
      'backup-2026-12-31T04-00-00-000Z.json',
      'backup-2026-12-31T03-00-00-000Z.json',
      'backup-2026-12-31T02-00-00-000Z.json',
    ]);
    // Newest safety copy is the snapshot before the 4th replace (progress empty after 1st replace).
    const newest = validateBackupText(
      await adapter.readText(`${dir}/backup-2026-12-31T04-00-00-000Z.json`),
    );
    expect(newest.ok).toBe(true);
    if (newest.ok) expect(newest.backup.progress).toEqual([]);
  });

  it('keeps 3 copies when safety copies are written directly (helper)', async () => {
    await setCategory(db, DAYS.bibleOnly.section, DAYS.bibleOnly.day, 'bible', true, new Date('2026-12-31T01:00:00.000Z'));
    const paths: string[] = [];
    for (let i = 1; i <= 5; i += 1) {
      paths.push(
        await writeSafetyCopy(db, bundledPlan, tempDir, adapter, {
          now: new Date(`2026-12-30T0${i}:00:00.000Z`),
          deviceId: 'device-1',
        }),
      );
    }
    const files = (await listSafetyCopies(tempDir, adapter)).slice().sort();
    expect(files).toHaveLength(3);
    expect(paths[paths.length - 1]).toContain('backup-2026-12-30T05-00-00-000Z.json');
    expect(paths[0]).not.toBe(paths[1]);
  });

  it('aborts replace with no DB change when the safety copy cannot be written', async () => {
    await setCategory(db, DAYS.bibleOnly.section, DAYS.bibleOnly.day, 'bible', true, new Date('2026-12-31T01:00:00.000Z'));
    await setMeta(db, 'active_section', '1');
    const before = await snapshot(db);

    const failing: BackupFileAdapter = {
      ensureDir: (dir) => adapter.ensureDir(dir),
      exists: (path) => adapter.exists(path),
      size: (path) => adapter.size(path),
      readText: (path) => adapter.readText(path),
      writeText: async () => {
        throw new Error('disk full');
      },
      listFiles: (dir) => adapter.listFiles(dir),
      remove: (path) => adapter.remove(path),
    };

    const incoming: BackupPayload = {
      schemaVersion: 1,
      exportedAt: '2026-12-31T05:00:00.000Z',
      app: { name: 'lampstand', version: '0.1.0' },
      deviceId: 'device-new',
      planFingerprint: bundledPlan.planFingerprint,
      progress: [],
      events: [],
      settings: { activeSection: 3, activeBibleSha256: null },
      sources: { bible: null, sop: [] },
    };

    const res = await importBackupIntoDb(db, bundledPlan, incoming, {
      mode: 'replace',
      baseDir: tempDir,
      fileAdapter: failing,
      now: new Date('2026-12-31T13:00:00.000Z'),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('backup_safety_copy_failed');
      expect(res.detail).toContain('disk full');
    }
    expect(await snapshot(db)).toEqual(before);
  });

  it('requires a base directory and file adapter for replace mode', async () => {
    const before = await snapshot(db);
    const res = await importBackupIntoDb(
      db,
      bundledPlan,
      {
        schemaVersion: 1,
        exportedAt: '2026-12-31T05:00:00.000Z',
        app: { name: 'lampstand', version: '0.1.0' },
        deviceId: 'device-new',
        planFingerprint: bundledPlan.planFingerprint,
        progress: [],
        events: [],
        settings: { activeSection: 1, activeBibleSha256: null },
        sources: { bible: null, sop: [] },
      },
      { mode: 'replace' },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe('backup_import_failed');
    expect(await snapshot(db)).toEqual(before);
  });

  it('replace recomputes day_completed_at instead of trusting the file', async () => {
    const incoming: BackupPayload = {
      schemaVersion: 1,
      exportedAt: '2026-12-31T05:00:00.000Z',
      app: { name: 'lampstand', version: '0.1.0' },
      deviceId: 'device-new',
      planFingerprint: bundledPlan.planFingerprint,
      progress: [
        {
          section: DAYS.dual.section,
          day: DAYS.dual.day,
          bible_done_at: '2026-12-31T04:00:00.000Z',
          sop_done_at: '2026-12-31T04:30:00.000Z',
          day_completed_at: '2000-01-01T00:00:00.000Z', // bogus; must be recomputed
          updated_at: '2026-12-31T04:30:00.000Z',
        },
        {
          section: DAYS.sopOnly.section,
          day: DAYS.sopOnly.day,
          bible_done_at: null,
          sop_done_at: null,
          day_completed_at: '2026-12-31T04:30:00.000Z', // stale; incomplete day -> null
          updated_at: '2026-12-31T04:30:00.000Z',
        },
      ],
      events: [],
      settings: { activeSection: 1, activeBibleSha256: null },
      sources: { bible: null, sop: [] },
    };
    const summary = expectOk(
      await importBackupIntoDb(db, bundledPlan, incoming, {
        mode: 'replace',
        baseDir: tempDir,
        fileAdapter: adapter,
        now: new Date('2026-12-31T13:00:00.000Z'),
      }),
    );
    expect(summary.daysAfter).toBe(2);
    const dual = await db.getFirstAsync<{ day_completed_at: string | null }>(
      'SELECT day_completed_at FROM progress WHERE section = ? AND day = ?',
      DAYS.dual.section,
      DAYS.dual.day,
    );
    expect(dual?.day_completed_at).toBe('2026-12-31T04:30:00.000Z');
    const sopOnly = await db.getFirstAsync<{ day_completed_at: string | null }>(
      'SELECT day_completed_at FROM progress WHERE section = ? AND day = ?',
      DAYS.sopOnly.section,
      DAYS.sopOnly.day,
    );
    expect(sopOnly?.day_completed_at).toBeNull();
  });
});

describe('source hash comparison', () => {
  it('lists missing Bible/SOP sources but still restores progress', async () => {
    const source = await freshBackupDb();
    let payload: BackupPayload;
    try {
      const bibleId = await insertBible(source, SHA_BIBLE, 'NIV_11_1_.SQLite3', 'NIV');
      await setActiveBible(source, bibleId);
      await insertSop(source, 'PP', 'Patriarchs and Prophets', 'en_PP.epub', SHA_PP);
      await setCategory(source, DAYS.dual.section, DAYS.dual.day, 'bible', true, new Date('2026-12-31T04:00:00.000Z'));
      payload = await exportValidated(source);
    } finally {
      source.close();
    }
    expect(payload.settings.activeBibleSha256).toBe(SHA_BIBLE);
    expect(payload.sources.sop).toHaveLength(1);

    // Target has no imported modules.
    const summary = expectOk(
      await importBackupIntoDb(db, bundledPlan, payload, { mode: 'merge' }),
    );
    expect(summary.missingSources).toHaveLength(2);
    expect(summary.missingSources[0]).toContain('Bible');
    expect(summary.missingSources[0]).toContain('NIV_11_1_.SQLite3');
    expect(summary.missingSources[1]).toContain('SOP PP');
    expect(summary.missingSources[1]).toContain('en_PP.epub');
    // Progress still imported.
    const row = await db.getFirstAsync<{ bible_done_at: string | null }>(
      'SELECT bible_done_at FROM progress WHERE section = ? AND day = ?',
      DAYS.dual.section,
      DAYS.dual.day,
    );
    expect(row?.bible_done_at).toBe('2026-12-31T04:00:00.000Z');
  });

  it('reports no missing sources when hashes exist, without changing the active Bible', async () => {
    const source = await freshBackupDb();
    let payload: BackupPayload;
    try {
      const bibleId = await insertBible(source, SHA_BIBLE, 'NIV_11_1_.SQLite3', 'NIV');
      await setActiveBible(source, bibleId);
      await insertSop(source, 'PP', 'Patriarchs and Prophets', 'en_PP.epub', SHA_PP);
      payload = await exportValidated(source);
    } finally {
      source.close();
    }

    // Local DB has the same modules but the OTHER Bible is active.
    await insertBible(db, SHA_BIBLE, 'NIV_11_1_.SQLite3', 'NIV');
    const otherId = await insertBible(db, SHA_BIBLE_OTHER, 'KJV.SQLite3', 'KJV');
    await setActiveBible(db, otherId);
    await insertSop(db, 'PP', 'Patriarchs and Prophets', 'en_PP.epub', SHA_PP);

    const summary = expectOk(
      await importBackupIntoDb(db, bundledPlan, payload, { mode: 'merge' }),
    );
    expect(summary.missingSources).toEqual([]);
    // activeBibleSha256 is only compared, never applied blindly.
    expect(await getActiveBibleId(db)).toBe(otherId);
  });

  it('warns when the plan fingerprint differs but still imports', async () => {
    const payload = await exportValidated(db);
    const modified: BackupPayload = {
      ...payload,
      planFingerprint: 'e'.repeat(64),
    };
    const summary = expectOk(
      await importBackupIntoDb(db, bundledPlan, modified, { mode: 'merge' }),
    );
    expect(summary.planFingerprintMatches).toBe(false);
    expect(summary.warnings.some((w) => w.includes('different plan version'))).toBe(true);
  });
});

describe('invalid backup fixtures rejected with no DB change', () => {
  function fixtureBase(): Record<string, unknown> {
    return {
      schemaVersion: 1,
      exportedAt: '2026-12-31T10:00:00.000Z',
      app: { name: 'lampstand', version: '0.1.0' },
      deviceId: 'device-1',
      planFingerprint: bundledPlan.planFingerprint,
      progress: [],
      events: [],
      settings: { activeSection: 1, activeBibleSha256: null },
      sources: { bible: null, sop: [] },
    };
  }

  const fixtures: Array<{ name: string; raw: string; reason: string }> = [
    {
      name: 'backup-proto-pollution',
      raw: `{"__proto__":{"polluted":true},${JSON.stringify(fixtureBase()).slice(1)}`,
      reason: 'backup_proto_pollution',
    },
    {
      name: 'backup-huge-arrays',
      raw: JSON.stringify({
        ...fixtureBase(),
        events: Array.from({ length: 20001 }, () => ({
          section: 1,
          day: 1,
          category: 'bible',
          action: 'check',
          at: '2026-12-31T00:00:00.000Z',
        })),
      }),
      reason: 'backup_too_many_events',
    },
    {
      name: 'backup-huge-progress-array',
      raw: JSON.stringify({
        ...fixtureBase(),
        progress: Array.from({ length: 781 }, () => ({
          section: 1,
          day: 1,
          bible_done_at: null,
          sop_done_at: null,
          day_completed_at: null,
          updated_at: '2026-12-31T00:00:00.000Z',
        })),
      }),
      reason: 'backup_too_many_progress',
    },
    {
      name: 'backup-future-schema',
      raw: JSON.stringify({ ...fixtureBase(), schemaVersion: 2 }),
      reason: 'backup_future_schema',
    },
    {
      name: 'backup-future-schema-99',
      raw: JSON.stringify({ ...fixtureBase(), schemaVersion: 99 }),
      reason: 'backup_future_schema',
    },
    {
      name: 'backup-bad-timestamps',
      raw: JSON.stringify({
        ...fixtureBase(),
        progress: [
          {
            section: 1,
            day: 1,
            bible_done_at: 'not-a-date',
            sop_done_at: null,
            day_completed_at: null,
            updated_at: '1999-01-01T00:00:00.000Z',
          },
        ],
      }),
      reason: 'backup_bad_timestamp',
    },
    {
      name: 'backup-bad-timestamps-nan',
      raw: JSON.stringify({ ...fixtureBase(), exportedAt: 'NaN' }),
      reason: 'backup_bad_timestamp',
    },
    {
      name: 'backup-missing-fields',
      raw: JSON.stringify((() => {
        const base = fixtureBase();
        delete base.events;
        return base;
      })()),
      reason: 'backup_missing_field',
    },
    {
      name: 'backup-wrong-types',
      raw: JSON.stringify({ ...fixtureBase(), progress: 'not-an-array' }),
      reason: 'backup_wrong_type',
    },
    {
      name: 'backup-too-large',
      raw: ' '.repeat(5 * 1024 * 1024 + 10),
      reason: 'backup_too_large',
    },
    {
      name: 'backup-invalid-json',
      raw: '{"schemaVersion": 1,',
      reason: 'backup_invalid_json',
    },
  ];

  for (const fixture of fixtures) {
    it(`rejects ${fixture.name} with ${fixture.reason} and leaves the DB untouched`, async () => {
      await setCategory(db, DAYS.bibleOnly.section, DAYS.bibleOnly.day, 'bible', true, new Date('2026-12-31T01:00:00.000Z'));
      const before = await snapshot(db);

      const result = validateBackupText(fixture.raw);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe(fixture.reason);
        expect(result.message.length).toBeGreaterThan(5);
      }
      expect(await snapshot(db)).toEqual(before);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });
  }
});
