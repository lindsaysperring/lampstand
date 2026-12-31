// Seed the bundled plan data pack into plan_section + plan_day.
// Idempotent: a matching plan_fingerprint with the expected row counts is a
// no-op. A changed plan replaces sections/days in a single transaction and
// never touches progress / progress_event.
import type { PlanData } from '../domain/types';
import type { SqlDb } from './sql';

export const META_PLAN_FINGERPRINT = 'plan_fingerprint';
export const META_PLAN_SEEDED_AT = 'plan_seeded_at';

export interface SeedResult {
  seeded: boolean;
  fingerprint: string;
  sections: number;
  days: number;
}

export async function seedPlan(db: SqlDb, plan: PlanData): Promise<SeedResult> {
  const totalDays = plan.sections.reduce((sum, section) => sum + section.days.length, 0);
  const storedFingerprint = await db.getFirstAsync<{ value: string | null }>(
    'SELECT value FROM meta WHERE key = ?',
    META_PLAN_FINGERPRINT,
  );
  const counts = await db.getFirstAsync<{ sections: number; days: number }>(
    'SELECT (SELECT COUNT(*) FROM plan_section) AS sections, (SELECT COUNT(*) FROM plan_day) AS days',
  );

  if (
    storedFingerprint?.value === plan.planFingerprint &&
    counts?.sections === plan.sections.length &&
    counts?.days === totalDays
  ) {
    return {
      seeded: false,
      fingerprint: plan.planFingerprint,
      sections: plan.sections.length,
      days: totalDays,
    };
  }

  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM plan_day');
    await db.runAsync('DELETE FROM plan_section');
    for (const section of plan.sections) {
      await db.runAsync(
        'INSERT INTO plan_section (number, title, books_json) VALUES (?, ?, ?)',
        section.section,
        section.title,
        JSON.stringify(section.books),
      );
      for (const day of section.days) {
        await db.runAsync(
          'INSERT INTO plan_day (section, day, bible_raw, sop_raw) VALUES (?, ?, ?, ?)',
          section.section,
          day.day,
          day.bible_raw,
          day.sop_raw,
        );
      }
    }
    await db.runAsync(
      `INSERT INTO meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      META_PLAN_FINGERPRINT,
      plan.planFingerprint,
    );
    await db.runAsync(
      `INSERT INTO meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      META_PLAN_SEEDED_AT,
      new Date().toISOString(),
    );
  });

  return {
    seeded: true,
    fingerprint: plan.planFingerprint,
    sections: plan.sections.length,
    days: totalDays,
  };
}
