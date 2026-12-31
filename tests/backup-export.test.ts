import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildBackupPayload,
  countBackupTotals,
  DEVICE_ID_META_KEY,
  DEVICE_ID_RE,
  ensureDeviceId,
  serializeBackup,
} from '../src/backup/exportBackup';
import { getMeta, setMeta } from '../src/repositories/metaRepository';
import { setActiveBible } from '../src/repositories/bibleRepository';
import { setCategory } from '../src/repositories/progressRepository';
import { freshBackupDb, bundledPlan } from './helpers/backupFixtures';
import type { NodeSqlDb } from './helpers/nodeDb';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);
const SHA_D = 'd'.repeat(64);
const NOW = new Date('2026-12-31T10:00:00.000Z');

function sectionDays(sectionNumber: number) {
  const section = bundledPlan.sections.find((s) => s.section === sectionNumber);
  if (!section) throw new Error('missing section');
  return section.days;
}

function bothCategoryDay(sectionNumber: number): number {
  const day = sectionDays(sectionNumber).find(
    (d) => d.bible_raw.trim() !== '' && d.sop_raw.trim() !== '',
  );
  if (!day) throw new Error('no both-category day');
  return day.day;
}

function sopOnlyDay(sectionNumber: number): number {
  const day = sectionDays(sectionNumber).find(
    (d) => d.bible_raw.trim() === '' && d.sop_raw.trim() !== '',
  );
  if (!day) throw new Error('no SOP-only day');
  return day.day;
}

async function insertBible(db: NodeSqlDb, sha: string, fileName: string, translation: string) {
  const res = await db.runAsync(
    `INSERT INTO imported_bible
       (file_name, sha256, stored_path, translation, language, verse_count, book_count,
        versification, schema_info_json, imported_at)
     VALUES (?, ?, ?, ?, 'en', 31102, 66, 'KJV', ?, ?)`,
    fileName,
    sha,
    `file:///private/bibles/${fileName}`,
    translation,
    JSON.stringify({ version: 1, description: translation }),
    '2026-12-30T00:00:00.000Z',
  );
  return res.lastInsertRowId;
}

async function insertSop(
  db: NodeSqlDb,
  code: string,
  title: string,
  fileName: string,
  sha: string,
  isActive: number,
  importedAt: string,
) {
  const res = await db.runAsync(
    `INSERT INTO sop_book
       (code, title, file_name, sha256, epub_title, imported_at, paragraph_count,
        page_min, page_max, intro_pages_json, is_active)
     VALUES (?, ?, ?, ?, ?, ?, 10, 1, 100, '[]', ?)`,
    code,
    title,
    fileName,
    sha,
    title,
    importedAt,
    isActive,
  );
  return res.lastInsertRowId;
}

let db: NodeSqlDb;

beforeEach(async () => {
  db = await freshBackupDb();
});

afterEach(() => {
  db.close();
});

describe('ensureDeviceId', () => {
  it('generates and persists a device id once, then reuses it', async () => {
    expect(await getMeta(db, DEVICE_ID_META_KEY)).toBeNull();
    const first = await ensureDeviceId(db, () => 'device-abc_123');
    expect(first).toBe('device-abc_123');
    expect(await getMeta(db, DEVICE_ID_META_KEY)).toBe('device-abc_123');
    const second = await ensureDeviceId(db, () => 'should-not-be-used');
    expect(second).toBe('device-abc_123');
  });

  it('replaces an invalid stored device id', async () => {
    await setMeta(db, DEVICE_ID_META_KEY, 'bad id with spaces!');
    const id = await ensureDeviceId(db, () => 'good-id-1');
    expect(id).toBe('good-id-1');
    expect(await getMeta(db, DEVICE_ID_META_KEY)).toBe('good-id-1');
  });

  it('default generator produces a valid UUID-ish id', async () => {
    const id = await ensureDeviceId(db);
    expect(id).toMatch(DEVICE_ID_RE);
    expect(await getMeta(db, DEVICE_ID_META_KEY)).toBe(id);
  });

  it('rejects an invalid generated id', async () => {
    await expect(ensureDeviceId(db, () => 'not valid!')).rejects.toThrow(/invalid/i);
    expect(await getMeta(db, DEVICE_ID_META_KEY)).toBeNull();
  });
});

describe('buildBackupPayload', () => {
  it('exports the envelope with progress, events, settings and active source metadata', async () => {
    await setMeta(db, 'active_section', '2');
    const bibleId = await insertBible(db, SHA_A, 'NIV_11_1_.SQLite3', 'NIV');
    await setActiveBible(db, bibleId);

    const activeSopId = await insertSop(
      db,
      'PP',
      'Patriarchs and Prophets',
      'en_PP.epub',
      SHA_B,
      1,
      '2026-12-30T01:00:00.000Z',
    );
    // Older inactive edition of PP must not be exported.
    await insertSop(
      db,
      'PP',
      'Patriarchs and Prophets (old)',
      'en_PP_old.epub',
      SHA_C,
      0,
      '2026-12-01T01:00:00.000Z',
    );
    await insertSop(
      db,
      'PK',
      'Prophets and Kings',
      'en_PK.epub',
      SHA_D,
      1,
      '2026-12-30T02:00:00.000Z',
    );
    expect(activeSopId).toBeGreaterThan(0);

    const dual = bothCategoryDay(1);
    const sopOnly = sopOnlyDay(1);
    const s2Day = sectionDays(2).find((d) => d.sop_raw.trim() !== '')?.day;
    if (s2Day === undefined) throw new Error('no SOP day in section 2');
    await setCategory(db, 1, dual, 'bible', true, new Date('2026-12-31T05:00:00.000Z'));
    await setCategory(db, 1, dual, 'sop', true, new Date('2026-12-31T06:00:00.000Z'));
    await setCategory(db, 1, sopOnly, 'sop', true, new Date('2026-12-31T07:00:00.000Z'));
    await setCategory(db, 1, dual, 'bible', false, new Date('2026-12-31T08:00:00.000Z'));
    await setCategory(db, 2, s2Day, 'sop', false, new Date('2026-12-30T09:00:00.000Z'));

    // Stored SOP paragraph text must never leak into the backup.
    await db.runAsync(
      `INSERT INTO sop_paragraph (book_id, seq, page_label, para_index_on_page, letter, chapter, text)
       VALUES (?, 1, '1', 1, 'a', 'Chapter 1', 'UNIQUE-SOP-PARAGRAPH-TEXT-XYZ')`,
      activeSopId,
    );

    const payload = await buildBackupPayload(db, bundledPlan, { now: NOW });

    expect(Object.keys(payload)).toEqual([
      'schemaVersion',
      'exportedAt',
      'app',
      'deviceId',
      'planFingerprint',
      'progress',
      'events',
      'settings',
      'sources',
    ]);
    expect(payload.schemaVersion).toBe(1);
    expect(payload.exportedAt).toBe('2026-12-31T10:00:00.000Z');
    expect(payload.app).toEqual({ name: 'lampstand', version: '0.1.0' });
    expect(payload.planFingerprint).toBe(bundledPlan.planFingerprint);
    expect(payload.deviceId).toMatch(DEVICE_ID_RE);
    expect(await getMeta(db, DEVICE_ID_META_KEY)).toBe(payload.deviceId);

    // Progress rows: 3 rows (dual, sopOnly, section 2 day s2Day), sorted by section, day.
    expect(payload.progress.map((r) => `${r.section}:${r.day}`)).toEqual(
      [`1:${Math.min(dual, sopOnly)}`, `1:${Math.max(dual, sopOnly)}`, `2:${s2Day}`],
    );
    for (const row of payload.progress) {
      expect(Object.keys(row)).toEqual([
        'section',
        'day',
        'bible_done_at',
        'sop_done_at',
        'day_completed_at',
        'updated_at',
      ]);
    }
    const dualRow = payload.progress.find((r) => r.section === 1 && r.day === dual);
    // Bible was unchecked after SOP completed -> day incomplete, bible null.
    expect(dualRow?.bible_done_at).toBeNull();
    expect(dualRow?.sop_done_at).toBe('2026-12-31T06:00:00.000Z');
    expect(dualRow?.day_completed_at).toBeNull();
    expect(dualRow?.updated_at).toBe('2026-12-31T08:00:00.000Z');

    const sopOnlyRow = payload.progress.find((r) => r.section === 1 && r.day === sopOnly);
    expect(sopOnlyRow?.sop_done_at).toBe('2026-12-31T07:00:00.000Z');
    expect(sopOnlyRow?.day_completed_at).toBe('2026-12-31T07:00:00.000Z');
    expect(sopOnlyRow?.bible_done_at).toBeNull();

    // Events: ascending by at (chronological export).
    expect(payload.events).toEqual([
      {
        section: 2,
        day: s2Day,
        category: 'sop',
        action: 'uncheck',
        at: '2026-12-30T09:00:00.000Z',
      },
      { section: 1, day: dual, category: 'bible', action: 'check', at: '2026-12-31T05:00:00.000Z' },
      { section: 1, day: dual, category: 'sop', action: 'check', at: '2026-12-31T06:00:00.000Z' },
      { section: 1, day: sopOnly, category: 'sop', action: 'check', at: '2026-12-31T07:00:00.000Z' },
      { section: 1, day: dual, category: 'bible', action: 'uncheck', at: '2026-12-31T08:00:00.000Z' },
    ]);

    expect(payload.settings).toEqual({ activeSection: 2, activeBibleSha256: SHA_A });

    expect(payload.sources.bible).toEqual({
      fileName: 'NIV_11_1_.SQLite3',
      sha256: SHA_A,
      translation: 'NIV',
    });
    // Active editions only (PP active = SHA_B, PK = SHA_D); old PP edition excluded.
    expect(payload.sources.sop).toEqual([
      {
        code: 'PK',
        title: 'Prophets and Kings',
        sha256: SHA_D,
        fileName: 'en_PK.epub',
        importedAt: '2026-12-30T02:00:00.000Z',
      },
      {
        code: 'PP',
        title: 'Patriarchs and Prophets',
        sha256: SHA_B,
        fileName: 'en_PP.epub',
        importedAt: '2026-12-30T01:00:00.000Z',
      },
    ]);
  });

  it('exports an empty DB cleanly (no sources, null active bible)', async () => {
    const payload = await buildBackupPayload(db, bundledPlan, {
      now: NOW,
      deviceId: 'fixed-device-id',
    });
    expect(payload.progress).toEqual([]);
    expect(payload.events).toEqual([]);
    expect(payload.settings).toEqual({ activeSection: 1, activeBibleSha256: null });
    expect(payload.sources).toEqual({ bible: null, sop: [] });
    expect(payload.deviceId).toBe('fixed-device-id');
  });

  it('slowly defaults activeSection to 1 when meta is missing or invalid', async () => {
    await setMeta(db, 'active_section', 'nonsense');
    const payload = await buildBackupPayload(db, bundledPlan, {
      now: NOW,
      deviceId: 'fixed-device-id',
    });
    expect(payload.settings.activeSection).toBe(1);
  });

  it('reuses the persisted device id across exports', async () => {
    const first = await buildBackupPayload(db, bundledPlan, { now: NOW });
    const second = await buildBackupPayload(db, bundledPlan, {
      now: new Date('2027-01-01T00:00:00.000Z'),
    });
    expect(first.deviceId).toBe(second.deviceId);
    expect(second.deviceId).toMatch(DEVICE_ID_RE);
  });
});

describe('serializeBackup', () => {
  it('is deterministic pretty JSON with a trailing newline and round-trips', async () => {
    const payload = await buildBackupPayload(db, bundledPlan, {
      now: NOW,
      deviceId: 'device-1',
    });
    const text = serializeBackup(payload);
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).toBe(JSON.stringify(payload, null, 2) + '\n');
    expect(JSON.parse(text)).toEqual(payload);
    expect(serializeBackup(payload)).toBe(text);
  });
});

describe('export contains no book text', () => {
  it('omits stored SOP paragraph text, module paths and any text/verse fields', async () => {
    const bibleId = await insertBible(db, SHA_A, 'NIV_11_1_.SQLite3', 'NIV');
    await setActiveBible(db, bibleId);
    const sopId = await insertSop(
      db,
      'PP',
      'Patriarchs and Prophets',
      'en_PP.epub',
      SHA_B,
      1,
      '2026-12-30T01:00:00.000Z',
    );
    await db.runAsync(
      `INSERT INTO sop_paragraph (book_id, seq, page_label, para_index_on_page, letter, chapter, text)
       VALUES (?, 1, '39', 1, 'a', 'Chapter 4', 'SECRET-PARAGRAPH-TEXT-DO-NOT-EXPORT'),
              (?, 2, '40', 1, 'a', 'Chapter 4', 'ANOTHER-PARAGRAPH-SECRET')`,
      sopId,
      sopId,
    );
    await setCategory(db, 1, bothCategoryDay(1), 'bible', true, new Date('2026-12-31T05:00:00.000Z'));

    const payload = await buildBackupPayload(db, bundledPlan, { now: NOW, deviceId: 'device-1' });
    const text = serializeBackup(payload);

    expect(text).not.toContain('SECRET-PARAGRAPH-TEXT-DO-NOT-EXPORT');
    expect(text).not.toContain('ANOTHER-PARAGRAPH-SECRET');
    expect(text).not.toContain('file:///private/bibles');
    expect(text).not.toContain('sop_paragraph');
    expect(text).not.toContain('schema_info_json');

    // No key anywhere is named text / verse(s) / paragraph(s) / content / stored_path.
    const forbiddenKeys = new Set([
      'text',
      'verse',
      'verses',
      'paragraph',
      'paragraphs',
      'content',
      'stored_path',
      'schema_info_json',
    ]);
    const stack: unknown[] = [payload];
    const seenKeys: string[] = [];
    while (stack.length > 0) {
      const value = stack.pop();
      if (value === null || typeof value !== 'object') continue;
      if (Array.isArray(value)) {
        for (const item of value) stack.push(item);
        continue;
      }
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        seenKeys.push(key);
        expect(forbiddenKeys.has(key)).toBe(false);
        stack.push(child);
      }
    }
    expect(seenKeys).not.toHaveLength(0);
  });
});

describe('countBackupTotals', () => {
  it('reports current progress and event counts', async () => {
    const dual = bothCategoryDay(1);
    await setCategory(db, 1, dual, 'bible', true, new Date('2026-12-31T05:00:00.000Z'));
    await setCategory(db, 1, dual, 'sop', true, new Date('2026-12-31T06:00:00.000Z'));
    expect(await countBackupTotals(db)).toEqual({ progressRows: 1, events: 2 });
  });
});
