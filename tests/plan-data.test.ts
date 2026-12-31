import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXPECTED_COUNTS,
  EXPECTED_ISSUE_CODES,
  S3_SOURCE_BLANK_DAYS,
  buildPlanData,
  fingerprintSections,
  normalizeRef,
  serializePlan,
  validatePlanData,
  type PlanData,
} from '../scripts/lib/plan-builder.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLED_PATH = join(ROOT, 'assets', 'plan', 'plan.json');
const bundledText = readFileSync(BUNDLED_PATH, 'utf8');
const plan = JSON.parse(bundledText) as PlanData;

const sourcePlan = JSON.parse(readFileSync(join(ROOT, 'data-source', 'plan.json'), 'utf8'));
const sourceS2 = JSON.parse(readFileSync(join(ROOT, 'data-source', 'section2-corrected.json'), 'utf8'));
const sourceS3Recovery = JSON.parse(
  readFileSync(join(ROOT, 'data-source', 'section3-recovered-days.json'), 'utf8'),
);

function section(number: number) {
  const found = plan.sections.find((s) => s.section === number);
  if (!found) throw new Error(`section ${number} missing`);
  return found;
}

describe('bundled plan data pack', () => {
  it('has schemaVersion 1 and a 64-char hex fingerprint', () => {
    expect(plan.schemaVersion).toBe(1);
    expect(plan.planFingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('has 3 sections x 260 days with day numbers 1..260 in order, no duplicates', () => {
    expect(plan.sections).toHaveLength(3);
    expect(plan.sections.map((s) => s.section)).toEqual([1, 2, 3]);
    for (const s of plan.sections) {
      expect(s.title).toBe(`Section ${s.section}`);
      expect(s.days).toHaveLength(260);
      const numbers = s.days.map((d) => d.day);
      expect(numbers).toEqual(Array.from({ length: 260 }, (_, i) => i + 1));
      expect(new Set(numbers).size).toBe(260);
    }
  });

  it('has the expected books per section', () => {
    expect(section(1).books).toEqual([{ code: 'PP', name: 'Patriarchs and Prophets' }]);
    expect(section(2).books).toEqual([{ code: 'PK', name: 'Prophets and Kings' }]);
    expect(section(3).books).toEqual([
      { code: 'SC', name: 'Steps to Christ' },
      { code: 'DA', name: 'The Desire of Ages' },
      { code: 'MB', name: 'Thoughts from the Mount of Blessing' },
      { code: 'COL', name: "Christ's Object Lessons" },
    ]);
  });

  it('has exact non-blank counts: S1 247/208, S2 245/201, S3 219/260', () => {
    expect(EXPECTED_COUNTS).toEqual({
      1: { bible: 247, sop: 208 },
      2: { bible: 245, sop: 201 },
      3: { bible: 219, sop: 260 },
    });
    const actual: Record<number, { bible: number; sop: number }> = {};
    for (const s of plan.sections) {
      actual[s.section] = {
        bible: s.days.filter((d) => d.bible_raw.trim() !== '' && d.bible_ref !== '').length,
        sop: s.days.filter((d) => d.sop_raw.trim() !== '' && d.sop_ref !== '').length,
      };
    }
    expect(actual).toEqual({
      1: { bible: 247, sop: 208 },
      2: { bible: 245, sop: 201 },
      3: { bible: 219, sop: 260 },
    });
  });

  it('has no day with both categories blank', () => {
    for (const s of plan.sections) {
      for (const d of s.days) {
        expect(
          d.bible_raw.trim() !== '' || d.sop_raw.trim() !== '',
          `S${s.section} day ${d.day} is blank in both categories`,
        ).toBe(true);
      }
    }
  });

  it('applies the day-83 correction: raw verbatim, ref fixed, issue flagged', () => {
    const d83 = section(1).days[82];
    expect(d83.day).toBe(83);
    expect(d83.sop_raw).toBe('PP 248c-290');
    expect(d83.sop_ref).toBe('PP 284c-290');
    expect(d83.issues).toEqual([
      { code: 'source_typo_corrected', detail: 'PP 248c-290 -> PP 284c-290 (user-confirmed)' },
    ]);
  });

  it('normalizes refs: trims, collapses whitespace and uppercases book codes', () => {
    expect(normalizeRef('  Pk  579a-581  ')).toBe('PK 579a-581');
    expect(normalizeRef('pp 248c-290')).toBe('PP 248c-290');
    expect(normalizeRef('da 299d-300b; mb 6-9b')).toBe('DA 299d-300b; MB 6-9b');
    expect(normalizeRef('DA  302c,   d;  MB 21d-27b')).toBe('DA 302c, d; MB 21d-27b');
    expect(normalizeRef('PP Introduction xiii-xvii,b')).toBe('PP Introduction xiii-xvii,b');
    expect(normalizeRef('   ')).toBe('');
  });

  it('normalizes S2 day 222 to PK', () => {
    const d222 = section(2).days[221];
    expect(d222.day).toBe(222);
    expect(d222.sop_ref).toBe('PK 579a-581');
    expect(d222.sop_ref.startsWith('PK ')).toBe(true);
    // Normalization is idempotent on the bundled value.
    expect(normalizeRef(d222.sop_raw)).toBe(d222.sop_ref);
  });

  it('has all non-empty sop_ref starting with a known SOP book code', () => {
    for (const s of plan.sections) {
      for (const d of s.days) {
        if (d.sop_ref !== '') {
          expect(d.sop_ref, `S${s.section} day ${d.day}`).toMatch(/^(PP|PK|SC|DA|MB|COL)(\s|$)/);
        } else {
          expect(d.sop_raw.trim(), `S${s.section} day ${d.day}`).toBe('');
        }
      }
    }
  });

  it('flags exactly the known issue days and nothing else', () => {
    const flagged: Record<string, string[]> = {};
    for (const s of plan.sections) {
      for (const d of s.days) {
        if (d.issues.length > 0) {
          flagged[`${s.section}:${d.day}`] = d.issues.map((i) => i.code);
        }
      }
    }
    expect(flagged).toEqual(EXPECTED_ISSUE_CODES);
    expect(Object.keys(flagged).sort()).toEqual(['1:83', '2:143', '2:172', '2:55', '2:56', '3:170']);
  });

  it('restores the 18 S3 wrapped rows dropped by the spike parse', () => {
    const s3 = section(3);
    expect(S3_SOURCE_BLANK_DAYS).toHaveLength(18);
    for (const day of S3_SOURCE_BLANK_DAYS) {
      const d = s3.days[day - 1];
      expect(d.bible_raw.trim(), `S3 day ${day} bible`).not.toBe('');
      expect(d.sop_raw.trim(), `S3 day ${day} sop`).not.toBe('');
      expect(d.sop_ref, `S3 day ${day} sop_ref`).toMatch(/^(PP|PK|SC|DA|MB|COL)(\s|$)/);
    }
    // Every S3 day has an SOP reading; 219 Bible days.
    expect(s3.days.every((d) => d.sop_ref !== '')).toBe(true);
    expect(s3.days[154 - 1].sop_ref).toBe('COL 376-379c; DA 497-503a');
    expect(s3.days[51 - 1].bible_ref).toBe('John 5:17-21');
  });

  it('fingerprint matches the canonical JSON of sections and passes validation', () => {
    expect(plan.planFingerprint).toBe(fingerprintSections(plan.sections));
    const report = validatePlanData(plan);
    expect(report.fingerprint).toBe(plan.planFingerprint);
    expect(report.recoveredDays).toEqual(S3_SOURCE_BLANK_DAYS);
  });

  it('is deterministic: two builds from sources are identical and match the bundled file', () => {
    const a = buildPlanData(sourcePlan, sourceS2, sourceS3Recovery);
    const b = buildPlanData(sourcePlan, sourceS2, sourceS3Recovery);
    expect(a.planFingerprint).toBe(b.planFingerprint);
    expect(a.planFingerprint).toBe(plan.planFingerprint);
    expect(serializePlan(a)).toBe(serializePlan(b));
    expect(serializePlan(a)).toBe(bundledText);
  });

  it('rejects a plan with a tampered fingerprint or a blank day', () => {
    const tampered: PlanData = JSON.parse(bundledText);
    tampered.planFingerprint = '0'.repeat(64);
    expect(() => validatePlanData(tampered)).toThrow(/planFingerprint mismatch/);

    const blanked: PlanData = JSON.parse(bundledText);
    blanked.sections[0].days[0].bible_raw = '';
    blanked.sections[0].days[0].bible_ref = '';
    blanked.sections[0].days[0].sop_raw = '';
    blanked.sections[0].days[0].sop_ref = '';
    expect(() => validatePlanData(blanked)).toThrow(/both categories are blank/);
  });
});
