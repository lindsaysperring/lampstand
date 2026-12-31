// Deterministic builder + validator for the bundled plan data pack.
// Pure ESM, no dependencies: used by scripts/build-plan.mjs,
// scripts/check-plan-data.mjs and the unit tests.
import { createHash } from 'node:crypto';

export const SCHEMA_VERSION = 1;
export const DAYS_PER_SECTION = 260;

// Section 3 source caveat: sop-plan-spike's plan.json dropped 18 wrapped
// multi-line rows (days 51, 53, 116, 118, 136, 137, 141, 142, 154, 155, 178,
// 201, 202, 206, 207, 219, 220, 243 — both cells empty). Those rows exist in
// the plan PDF and the user's screenshots and are restored from
// data-source/section3-recovered-days.json, giving S3 219 Bible / 260 SOP
// (every S3 day has an SOP reading; 41 days have SOP only). The old spike
// counts (201/242) were a parse artifact.
export const EXPECTED_COUNTS = {
  1: { bible: 247, sop: 208 },
  2: { bible: 245, sop: 201 },
  3: { bible: 219, sop: 260 },
};

export const S3_SOURCE_BLANK_DAYS = [
  51, 53, 116, 118, 136, 137, 141, 142, 154, 155, 178, 201, 202, 206, 207, 219, 220, 243,
];

export const SECTION_META = {
  1: {
    title: 'Section 1',
    books: [{ code: 'PP', name: 'Patriarchs and Prophets' }],
  },
  2: {
    title: 'Section 2',
    books: [{ code: 'PK', name: 'Prophets and Kings' }],
  },
  3: {
    title: 'Section 3',
    books: [
      { code: 'SC', name: 'Steps to Christ' },
      { code: 'DA', name: 'The Desire of Ages' },
      { code: 'MB', name: 'Thoughts from the Mount of Blessing' },
      { code: 'COL', name: "Christ's Object Lessons" },
    ],
  },
};

export const SOP_BOOK_CODES = ['PP', 'PK', 'SC', 'DA', 'MB', 'COL'];

// Expected issue days, keyed `${section}:${day}` -> array of issue codes.
export const EXPECTED_ISSUE_CODES = {
  '1:83': ['source_typo_corrected'],
  '2:55': ['duplicate_reading'],
  '2:56': ['duplicate_reading'],
  '2:143': ['page_present_rule'],
  '2:172': ['end_letter_clamped'],
  '3:170': ['end_letter_clamped'],
};

const DAY_83_RAW = 'PP 248c-290';
const DAY_83_REF = 'PP 284c-290';

// Normalize a ref for display/use in the app: trim, collapse internal
// whitespace, and uppercase known SOP book codes at the start of the ref and
// after a `;` (multi-span refs).
export function normalizeRef(raw) {
  const collapsed = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  const codeAlternation = SOP_BOOK_CODES.join('|');
  const codeRe = new RegExp(`(^|;\\s*)(${codeAlternation})(?=\\s)`, 'gi');
  return collapsed.replace(codeRe, (_m, prefix, code) => `${prefix}${code.toUpperCase()}`);
}

export function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function fingerprintSections(sections) {
  return createHash('sha256').update(canonicalJson(sections), 'utf8').digest('hex');
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function issuesFor(section, day, raw) {
  const key = `${section}:${day}`;
  const issues = [];
  if (key === '1:83') {
    assert(raw.sop_raw === DAY_83_RAW, `S1 day 83 sop_raw expected "${DAY_83_RAW}", got "${raw.sop_raw}"`);
    issues.push({
      code: 'source_typo_corrected',
      detail: 'PP 248c-290 -> PP 284c-290 (user-confirmed)',
    });
  }
  if (key === '2:55') {
    assert(
      raw.bible_raw === '1 Ki 18:1-18' && raw.sop_raw === 'PK 137c-142',
      `S2 day 55 source changed: ${raw.bible_raw} / ${raw.sop_raw}`,
    );
    issues.push({
      code: 'duplicate_reading',
      detail: '1 Ki 18:1-18 / PK 137c-142 repeats on day 56 (source duplicates the row)',
    });
  }
  if (key === '2:56') {
    assert(
      raw.bible_raw === '1 Ki 18:1-18' && raw.sop_raw === 'PK 137c-142',
      `S2 day 56 source changed: ${raw.bible_raw} / ${raw.sop_raw}`,
    );
    issues.push({
      code: 'duplicate_reading',
      detail: '1 Ki 18:1-18 / PK 137c-142 repeats day 55 (source duplicates the row)',
    });
  }
  if (key === '2:143') {
    assert(raw.sop_raw === 'PK 405c-406', `S2 day 143 sop_raw expected "PK 405c-406", got "${raw.sop_raw}"`);
    issues.push({
      code: 'page_present_rule',
      detail: 'PK 405c-406 resolves to the single paragraph spanning pp. 405-406 under the page-present rule',
    });
  }
  if (key === '2:172') {
    assert(raw.sop_raw === 'PK 463c-e', `S2 day 172 sop_raw expected "PK 463c-e", got "${raw.sop_raw}"`);
    issues.push({
      code: 'end_letter_clamped',
      detail: "PK 463c-e: end letter e past page 463's last paragraph (a-d); resolver clamps to last on page",
    });
  }
  if (key === '3:170') {
    assert(raw.sop_raw === 'COL 160-165d', `S3 day 170 sop_raw expected "COL 160-165d", got "${raw.sop_raw}"`);
    issues.push({
      code: 'end_letter_clamped',
      detail: "COL 160-165d: end letter d past page 165's last paragraph (a-c); resolver clamps to last on page",
    });
  }
  return issues;
}

function normalizeDay(section, rawDay, index) {
  assert(rawDay && typeof rawDay === 'object', `Section ${section} day index ${index}: not an object`);
  assert(rawDay.day === index + 1, `Section ${section} day order broken at index ${index}: got day ${rawDay.day}`);
  const bibleRaw = typeof rawDay.bible_raw === 'string' ? rawDay.bible_raw : '';
  const sopRaw = typeof rawDay.sop_raw === 'string' ? rawDay.sop_raw : '';
  const issues = issuesFor(section, rawDay.day, { bible_raw: bibleRaw, sop_raw: sopRaw });

  let sopRef = normalizeRef(sopRaw);
  if (section === 1 && rawDay.day === 83) {
    sopRef = DAY_83_REF;
  }

  return {
    day: rawDay.day,
    bible_raw: bibleRaw,
    sop_raw: sopRaw,
    bible_ref: normalizeRef(bibleRaw),
    sop_ref: sopRef,
    issues,
  };
}

function buildSection(metaKey, sourceDays) {
  assert(Array.isArray(sourceDays), `Section ${metaKey}: source days missing`);
  assert(sourceDays.length === DAYS_PER_SECTION, `Section ${metaKey}: expected ${DAYS_PER_SECTION} source days, got ${sourceDays.length}`);
  const meta = SECTION_META[metaKey];
  return {
    section: metaKey,
    title: meta.title,
    books: meta.books.map((b) => ({ ...b })),
    days: sourceDays.map((d, i) => normalizeDay(metaKey, d, i)),
  };
}

/**
 * Build the bundled plan from the committed source copies.
 * - Section 1 and Section 3 come from data-source/plan.json (its Section 2 is
 *   the broken PDF parse and is never read).
 * - Section 2 comes from data-source/section2-corrected.json.
 * - Section 3's 18 dropped wrapped rows are restored from
 *   data-source/section3-recovered-days.json (see the note above).
 */
export function buildPlanData(sourcePlan, sourceSection2, sourceSection3Recovery) {
  assert(sourcePlan && Array.isArray(sourcePlan.sections), 'plan.json: sections missing');
  assert(sourceSection2 && Array.isArray(sourceSection2.days), 'section2-corrected.json: days missing');
  assert(
    sourceSection3Recovery && Array.isArray(sourceSection3Recovery.days),
    'section3-recovered-days.json: days missing',
  );
  assert(
    sourceSection3Recovery.section === 3,
    `section3-recovered-days.json: expected section 3, got ${sourceSection3Recovery.section}`,
  );

  const s1 = sourcePlan.sections.find((s) => s.number === 1);
  const s3 = sourcePlan.sections.find((s) => s.number === 3);
  assert(s1, 'plan.json: section 1 missing');
  assert(s3, 'plan.json: section 3 missing');
  assert(sourceSection2.section === 2, `section2-corrected.json: expected section 2, got ${sourceSection2.section}`);

  // Verify the recovery file covers exactly the both-blank Source 3 days.
  const sourceBlankDays = s3.days
    .filter((d) => !String(d.bible_raw ?? '').trim() && !String(d.sop_raw ?? '').trim())
    .map((d) => d.day);
  assert(
    sourceBlankDays.join(',') === S3_SOURCE_BLANK_DAYS.join(','),
    `plan.json section 3 blank days changed: expected [${S3_SOURCE_BLANK_DAYS.join(',')}], got [${sourceBlankDays.join(',')}]`,
  );

  const recoveredByDay = new Map();
  for (const rec of sourceSection3Recovery.days) {
    assert(Number.isInteger(rec.day) && rec.day >= 1 && rec.day <= DAYS_PER_SECTION, `recovery: bad day ${rec.day}`);
    assert(!recoveredByDay.has(rec.day), `recovery: duplicate day ${rec.day}`);
    assert(String(rec.bible_raw ?? '').trim() !== '', `recovery day ${rec.day}: bible_raw empty`);
    assert(String(rec.sop_raw ?? '').trim() !== '', `recovery day ${rec.day}: sop_raw empty`);
    recoveredByDay.set(rec.day, { day: rec.day, bible_raw: rec.bible_raw, sop_raw: rec.sop_raw });
  }
  for (const day of S3_SOURCE_BLANK_DAYS) {
    assert(recoveredByDay.has(day), `recovery: missing day ${day}`);
  }

  const s3Days = s3.days.map((d) => {
    const bothBlank = !String(d.bible_raw ?? '').trim() && !String(d.sop_raw ?? '').trim();
    if (!bothBlank) return d;
    const rec = recoveredByDay.get(d.day);
    assert(rec, `section 3 day ${d.day} is both-blank in the source and has no recovery row`);
    return { day: d.day, bible_raw: rec.bible_raw, sop_raw: rec.sop_raw };
  });

  const sections = [buildSection(1, s1.days), buildSection(2, sourceSection2.days), buildSection(3, s3Days)];
  return {
    schemaVersion: SCHEMA_VERSION,
    planFingerprint: fingerprintSections(sections),
    sections,
  };
}

export function serializePlan(plan) {
  return `${JSON.stringify(plan, null, 2)}\n`;
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Validate a built plan. Throws on the first failure with a descriptive
 * message. Returns a report `{ fingerprint, counts, issueDays }`.
 */
export function validatePlanData(plan) {
  assert(plan && typeof plan === 'object', 'plan: not an object');
  assert(plan.schemaVersion === SCHEMA_VERSION, `schemaVersion expected ${SCHEMA_VERSION}, got ${plan.schemaVersion}`);
  assert(Array.isArray(plan.sections), 'sections must be an array');
  assert(plan.sections.length === 3, `expected 3 sections, got ${plan.sections.length}`);

  const sortedSections = [...plan.sections].sort((a, b) => a.section - b.section);
  assert(
    sortedSections.map((s) => s.section).join(',') === '1,2,3',
    `section numbers must be 1,2,3, got ${plan.sections.map((s) => s.section).join(',')}`,
  );
  const ordered = plan.sections.every((s, i) => i === 0 || plan.sections[i - 1].section < s.section);
  assert(ordered, 'sections must be ordered 1,2,3');

  const counts = {};
  const issueDays = [];
  const seenIssueKeys = new Set();

  for (const section of plan.sections) {
    const meta = SECTION_META[section.section];
    assert(meta, `unexpected section number ${section.section}`);
    assert(section.title === meta.title, `section ${section.section} title expected "${meta.title}", got "${section.title}"`);
    assert(deepEqual(section.books, meta.books), `section ${section.section} books mismatch`);
    assert(Array.isArray(section.days), `section ${section.section} days missing`);
    assert(
      section.days.length === DAYS_PER_SECTION,
      `section ${section.section} expected ${DAYS_PER_SECTION} days, got ${section.days.length}`,
    );

    let bibleCount = 0;
    let sopCount = 0;
    const seenDays = new Set();

    for (let i = 0; i < section.days.length; i += 1) {
      const d = section.days[i];
      const where = `S${section.section} day ${i + 1}`;
      assert(d && typeof d === 'object', `${where}: missing`);
      assert(d.day === i + 1, `${where}: day number out of order (got ${d.day})`);
      assert(!seenDays.has(d.day), `${where}: duplicate day number`);
      seenDays.add(d.day);

      const keys = Object.keys(d).sort().join(',');
      assert(
        keys === 'bible_raw,bible_ref,day,issues,sop_raw,sop_ref',
        `${where}: unexpected day fields (${keys})`,
      );
      for (const field of ['bible_raw', 'bible_ref', 'sop_raw', 'sop_ref']) {
        assert(typeof d[field] === 'string', `${where}: ${field} must be a string`);
      }
      assert(Array.isArray(d.issues), `${where}: issues must be an array`);

      const bibleNonBlank = d.bible_raw.trim() !== '';
      const sopNonBlank = d.sop_raw.trim() !== '';
      assert(bibleNonBlank || sopNonBlank, `${where}: both categories are blank`);
      if (bibleNonBlank) bibleCount += 1;
      if (sopNonBlank) sopCount += 1;

      assert(d.bible_ref === normalizeRef(d.bible_raw), `${where}: bible_ref does not match normalized bible_raw`);
      if (section.section === 1 && d.day === 83) {
        assert(d.sop_raw === DAY_83_RAW, `${where}: sop_raw must stay verbatim "${DAY_83_RAW}"`);
        assert(d.sop_ref === DAY_83_REF, `${where}: sop_ref must be "${DAY_83_REF}", got "${d.sop_ref}"`);
      } else {
        assert(d.sop_ref === normalizeRef(d.sop_raw), `${where}: sop_ref does not match normalized sop_raw`);
      }

      if (d.bible_raw !== d.bible_raw.trim() || / {2,}/.test(d.bible_raw)) {
        // Raw text is preserved verbatim; this is informational only — refs are normalized.
      }
      if (bibleNonBlank) {
        assert(d.bible_ref.length > 0, `${where}: bible_ref empty for non-blank bible_raw`);
      } else {
        assert(d.bible_ref === '', `${where}: bible_ref should be empty when bible_raw is blank`);
      }
      if (sopNonBlank) {
        assert(
          new RegExp(`^(${SOP_BOOK_CODES.join('|')})(\\s|$)`).test(d.sop_ref),
          `${where}: sop_ref "${d.sop_ref}" must start with one of ${SOP_BOOK_CODES.join('|')}`,
        );
      } else {
        assert(d.sop_ref === '', `${where}: sop_ref should be empty when sop_raw is blank`);
      }

      for (const issue of d.issues) {
        assert(issue && typeof issue.code === 'string' && issue.code.length > 0, `${where}: issue.code missing`);
        assert(typeof issue.detail === 'string' && issue.detail.length > 0, `${where}: issue.detail missing`);
      }
      if (d.issues.length > 0) {
        const key = `${section.section}:${d.day}`;
        seenIssueKeys.add(key);
        issueDays.push({ key, codes: d.issues.map((x) => x.code) });
      }
    }

    const expected = EXPECTED_COUNTS[section.section];
    assert(
      bibleCount === expected.bible,
      `section ${section.section}: Bible non-blank count expected ${expected.bible}, got ${bibleCount}`,
    );
    assert(
      sopCount === expected.sop,
      `section ${section.section}: SOP non-blank count expected ${expected.sop}, got ${sopCount}`,
    );
    counts[section.section] = { bible: bibleCount, sop: sopCount, days: section.days.length };
  }

  // Issue days must be exactly the expected set (no extra/missing flags).
  const expectedKeys = Object.keys(EXPECTED_ISSUE_CODES).sort();
  const actualKeys = [...seenIssueKeys].sort();
  assert(
    actualKeys.join(',') === expectedKeys.join(','),
    `issue days mismatch: expected [${expectedKeys.join(',')}], got [${actualKeys.join(',')}]`,
  );
  for (const key of expectedKeys) {
    const found = issueDays.find((x) => x.key === key);
    assert(
      found && found.codes.join(',') === EXPECTED_ISSUE_CODES[key].join(','),
      `issue codes mismatch for day ${key}: expected [${EXPECTED_ISSUE_CODES[key].join(',')}], got [${found ? found.codes.join(',') : 'none'}]`,
    );
  }

  // S2 day 222 must normalize to PK.
  const s2d222 = plan.sections.find((s) => s.section === 2).days[221];
  assert(s2d222.sop_ref.startsWith('PK '), `S2 day 222 sop_ref must start with "PK ", got "${s2d222.sop_ref}"`);
  assert(s2d222.sop_ref === 'PK 579a-581', `S2 day 222 sop_ref expected "PK 579a-581", got "${s2d222.sop_ref}"`);

  assert(typeof plan.planFingerprint === 'string' && /^[0-9a-f]{64}$/.test(plan.planFingerprint), 'planFingerprint must be a 64-char sha256 hex string');
  const recomputed = fingerprintSections(plan.sections);
  assert(plan.planFingerprint === recomputed, `planFingerprint mismatch: stored ${plan.planFingerprint}, computed ${recomputed}`);

  const recoveredDays = plan.sections.find((s) => s.section === 3).days
    .filter((d) => S3_SOURCE_BLANK_DAYS.includes(d.day))
    .map((d) => d.day);

  return { fingerprint: plan.planFingerprint, counts, issueDays, recoveredDays };
}
