import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeSqlDb } from './helpers/nodeDb';
import { migrate, getSchemaVersion } from '../src/db/migrate';
import { seedPlan } from '../src/db/seed';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../src/db/migrations.generated';
import {
  countsBySection,
  getProgress,
  listCompletedDays,
  listEvents,
  setCategory,
} from '../src/repositories/progressRepository';
import {
  getCompletionCounts,
  getDay,
  getNextIncompleteDay,
  getSections,
  listDays,
  listDaysWithStatus,
} from '../src/repositories/planRepository';
import { getMeta, setMeta } from '../src/repositories/metaRepository';
import type { PlanData } from '../src/domain/types';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const plan = JSON.parse(readFileSync(join(ROOT, 'assets', 'plan', 'plan.json'), 'utf8')) as PlanData;

const T1 = new Date('2026-12-31T00:00:01.000Z');
const T2 = new Date('2026-12-31T00:00:02.000Z');
const T3 = new Date('2026-12-31T00:00:03.000Z');
const T4 = new Date('2026-12-31T00:00:04.000Z');

async function freshDb(): Promise<NodeSqlDb> {
  const db = new NodeSqlDb();
  await migrate(db);
  await seedPlan(db, plan);
  return db;
}

let db: NodeSqlDb;

beforeEach(async () => {
  db = await freshDb();
});

afterEach(() => {
  db.close();
});

describe('migrations', () => {
  it('applies the v1 schema and sets PRAGMA user_version', async () => {
    expect(LATEST_SCHEMA_VERSION).toBe(1);
    expect(await getSchemaVersion(db)).toBe(1);
    const tables = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    );
    expect(tables.map((t) => t.name)).toEqual([
      'bible_range',
      'imported_bible',
      'meta',
      'plan_day',
      'plan_section',
      'progress',
      'progress_event',
      'sop_book',
      'sop_paragraph',
      'sop_range',
    ]);
    const indexes = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'ix_%' ORDER BY name",
    );
    expect(indexes.map((i) => i.name)).toEqual([
      'ix_bible_range_day',
      'ix_progress_completed',
      'ix_progress_event_day',
      'ix_sop_para_page',
    ]);
    const meta = await getMeta(db, 'schema_version');
    expect(meta).toBe('1');
  });

  it('is idempotent (running migrate again is a no-op)', async () => {
    await migrate(db);
    await migrate(db);
    expect(await getSchemaVersion(db)).toBe(1);
    const counts = await db.getFirstAsync<{ sections: number; days: number }>(
      'SELECT (SELECT COUNT(*) FROM plan_section) AS sections, (SELECT COUNT(*) FROM plan_day) AS days',
    );
    expect(counts).toEqual({ sections: 3, days: 780 });
  });

  it('generated migrations match the .sql source files', () => {
    const dir = join(ROOT, 'src', 'db', 'migrations');
    const sqlFiles = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    expect(sqlFiles).toEqual(['001_init.sql']);
    const sql = readFileSync(join(dir, '001_init.sql'), 'utf8');
    expect(MIGRATIONS).toHaveLength(1);
    expect(MIGRATIONS[0]).toMatchObject({ version: 1, name: '001_init' });
    expect(MIGRATIONS[0].sql).toBe(sql);
  });

  it('enforces foreign keys (plan_day -> plan_section, sop_paragraph -> sop_book cascade)', async () => {
    await expect(
      db.runAsync('INSERT INTO plan_day (section, day, bible_raw, sop_raw) VALUES (?, ?, ?, ?)', 99, 1, '', ''),
    ).rejects.toThrow();

    await db.runAsync(
      "INSERT INTO sop_book (code, title, file_name, sha256, imported_at, paragraph_count) VALUES ('PP', 'Patriarchs and Prophets', 'en_PP.epub', 'abc', '2026-12-31T00:00:00.000Z', 1)",
    );
    const book = await db.getFirstAsync<{ id: number }>("SELECT id FROM sop_book WHERE sha256 = 'abc'");
    await db.runAsync(
      "INSERT INTO sop_paragraph (book_id, seq, page_label, text) VALUES (?, 0, '18', 'para')",
      book!.id,
    );
    await db.runAsync('DELETE FROM sop_book WHERE id = ?', book!.id);
    const left = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM sop_paragraph');
    expect(left?.n).toBe(0);
  });
});

describe('seedPlan', () => {
  it('seeds 3 sections and 780 days on first run, then is idempotent', async () => {
    expect(await listDays(db, 1)).toHaveLength(260);
    expect(await listDays(db, 2)).toHaveLength(260);
    expect(await listDays(db, 3)).toHaveLength(260);
    const sections = await getSections(db);
    expect(sections.map((s) => s.number)).toEqual([1, 2, 3]);
    expect(sections[0].books).toEqual([{ code: 'PP', name: 'Patriarchs and Prophets' }]);
    expect(sections[2].books.map((b) => b.code)).toEqual(['SC', 'DA', 'MB', 'COL']);

    const again = await seedPlan(db, plan);
    expect(again.seeded).toBe(false);
    const counts = await db.getFirstAsync<{ sections: number; days: number }>(
      'SELECT (SELECT COUNT(*) FROM plan_section) AS sections, (SELECT COUNT(*) FROM plan_day) AS days',
    );
    expect(counts).toEqual({ sections: 3, days: 780 });
    expect(await getMeta(db, 'plan_fingerprint')).toBe(plan.planFingerprint);
  });

  it('re-seeds when the plan fingerprint changes without touching progress', async () => {
    await setCategory(db, 1, 5, 'bible', true, T1);
    const changed: PlanData = { ...plan, planFingerprint: 'f'.repeat(64) };
    const result = await seedPlan(db, changed);
    expect(result.seeded).toBe(true);
    expect(await getMeta(db, 'plan_fingerprint')).toBe('f'.repeat(64));
    const progress = await getProgress(db, 1, 5);
    expect(progress?.bible_done_at).toBe(T1.toISOString());
    expect(await listDays(db, 1)).toHaveLength(260);
  });
});

describe('planRepository', () => {
  it('returns sections, days and plan day rows', async () => {
    expect(await getDay(db, 1, 1)).toEqual({
      section: 1,
      day: 1,
      bible_raw: '',
      sop_raw: 'PP Introduction xiii-xvii,b',
    });
    expect(await getDay(db, 1, 999)).toBeNull();
    expect(await listDays(db, 2)).toHaveLength(260);
  });

  it('lists days with status and finds the next incomplete day', async () => {
    let days = await listDaysWithStatus(db, 1);
    expect(days).toHaveLength(260);
    expect(days.every((d) => d.status === 'none')).toBe(true);
    expect((await getNextIncompleteDay(db, 1))?.day).toBe(1);
    expect((await getCompletionCounts(db, 1)).complete).toBe(0);

    // Day 1 is SOP-only in Section 1: one check completes it.
    await setCategory(db, 1, 1, 'sop', true, T1);
    days = await listDaysWithStatus(db, 1);
    expect(days[0].status).toBe('complete');
    expect(days[1].status).toBe('none');
    expect((await getNextIncompleteDay(db, 1))?.day).toBe(2);
    expect(await getCompletionCounts(db, 1)).toEqual({
      section: 1,
      total: 260,
      complete: 1,
      partial: 0,
      notStarted: 259,
    });
  });
});

describe('progressRepository.setCategory', () => {
  // Section 1 day 5 has both categories (Gen 1 / PP 44-45).
  it('both categories: partial -> complete -> partial -> none, with full event history', async () => {
    let row = await setCategory(db, 1, 5, 'bible', true, T1);
    expect(row).toMatchObject({
      section: 1,
      day: 5,
      bible_done_at: T1.toISOString(),
      sop_done_at: null,
      day_completed_at: null,
      updated_at: T1.toISOString(),
    });
    expect((await listDaysWithStatus(db, 1)).find((d) => d.day === 5)?.status).toBe('partial');

    row = await setCategory(db, 1, 5, 'sop', true, T2);
    expect(row).toMatchObject({
      bible_done_at: T1.toISOString(),
      sop_done_at: T2.toISOString(),
      day_completed_at: T2.toISOString(),
      updated_at: T2.toISOString(),
    });
    expect((await listDaysWithStatus(db, 1)).find((d) => d.day === 5)?.status).toBe('complete');
    expect(await listCompletedDays(db, 1)).toEqual([
      { section: 1, day: 5, day_completed_at: T2.toISOString() },
    ]);

    row = await setCategory(db, 1, 5, 'sop', false, T3);
    expect(row).toMatchObject({
      bible_done_at: T1.toISOString(),
      sop_done_at: null,
      day_completed_at: null,
      updated_at: T3.toISOString(),
    });
    expect(await listCompletedDays(db, 1)).toEqual([]);

    row = await setCategory(db, 1, 5, 'bible', false, T4);
    expect(row).toMatchObject({
      bible_done_at: null,
      sop_done_at: null,
      day_completed_at: null,
      updated_at: T4.toISOString(),
    });

    const events = await listEvents(db, 1, 5);
    expect(events.map((e) => `${e.category}:${e.action}:${e.at}`)).toEqual([
      `bible:uncheck:${T4.toISOString()}`,
      `sop:uncheck:${T3.toISOString()}`,
      `sop:check:${T2.toISOString()}`,
      `bible:check:${T1.toISOString()}`,
    ]);
    expect(events.every((e) => typeof e.id === 'number' && e.section === 1 && e.day === 5)).toBe(true);
  });

  it('single-category day (SOP only, day 1) completes on that one check', async () => {
    const row = await setCategory(db, 1, 1, 'sop', true, T1);
    expect(row).toMatchObject({
      bible_done_at: null,
      sop_done_at: T1.toISOString(),
      day_completed_at: T1.toISOString(),
    });
    expect(await countsBySection(db, 1)).toMatchObject({ complete: 1 });
    expect((await getNextIncompleteDay(db, 1))?.day).toBe(2);
  });

  it('single-category day (Bible only, S1 day 65) completes on that one check', async () => {
    const day = await getDay(db, 1, 65);
    expect(day).not.toBeNull();
    expect(day!.bible_raw.trim()).not.toBe('');
    expect(day!.sop_raw.trim()).toBe('');
    const row = await setCategory(db, 1, 65, 'bible', true, T2);
    expect(row).toMatchObject({
      bible_done_at: T2.toISOString(),
      sop_done_at: null,
      day_completed_at: T2.toISOString(),
    });
  });

  it('rejects toggling a category that is not present, leaving no event or progress', async () => {
    await expect(setCategory(db, 1, 65, 'sop', true, T1)).rejects.toThrow(/not present/);
    expect(await getProgress(db, 1, 65)).toBeNull();
    expect(await listEvents(db, 1, 65)).toEqual([]);
    await expect(setCategory(db, 1, 1, 'bible', true, T1)).rejects.toThrow(/not present/);
    expect(await listEvents(db, 1, 1)).toEqual([]);
  });

  it('rolls back the progress row when the day does not exist', async () => {
    await expect(setCategory(db, 2, 999, 'bible', true, T1)).rejects.toThrow(/No plan day/);
    expect(await getProgress(db, 2, 999)).toBeNull();
    expect(await listEvents(db, 2, 999)).toEqual([]);
  });

  it('is independent per section and per day', async () => {
    await setCategory(db, 1, 5, 'bible', true, T1);
    // S2 day 55 has both categories (1 Ki 18:1-18 / PK 137c-142).
    await setCategory(db, 2, 55, 'bible', true, T2);
    expect((await getProgress(db, 1, 5))?.bible_done_at).toBe(T1.toISOString());
    expect((await getProgress(db, 2, 55))?.bible_done_at).toBe(T2.toISOString());
    expect((await countsBySection(db, 1)).partial).toBe(1);
    expect((await countsBySection(db, 2)).partial).toBe(1);
    expect((await countsBySection(db, 3)).notStarted).toBe(260);
  });

  it('orders events newest first and breaks same-timestamp ties by descending id', async () => {
    await setCategory(db, 2, 5, 'bible', true, T1);
    await setCategory(db, 2, 5, 'bible', false, T1);
    const events = await listEvents(db, 2, 5);
    expect(events.map((e) => e.action)).toEqual(['uncheck', 'check']);
    expect(events[0].id).toBeGreaterThan(events[1].id);
  });

  it('binds all parameters (no SQL injection via meta keys)', async () => {
    await setMeta(db, 'active_section', '2');
    expect(await getMeta(db, 'active_section')).toBe('2');
    expect(await getMeta(db, "' OR 1=1 --")).toBeNull();
  });
});
