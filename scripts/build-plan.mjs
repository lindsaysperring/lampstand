#!/usr/bin/env node
// Build the bundled plan data pack:
//   data-source/plan.json (S1 + S3) + data-source/section2-corrected.json (S2)
//   -> assets/plan/plan.json
// Deterministic: same inputs always produce byte-identical output.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildPlanData,
  serializePlan,
  validatePlanData,
} from './lib/plan-builder.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_PLAN = join(ROOT, 'data-source', 'plan.json');
const SOURCE_S2 = join(ROOT, 'data-source', 'section2-corrected.json');
const SOURCE_S3_RECOVERY = join(ROOT, 'data-source', 'section3-recovered-days.json');
const OUTPUT = join(ROOT, 'assets', 'plan', 'plan.json');

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

try {
  const plan = buildPlanData(readJson(SOURCE_PLAN), readJson(SOURCE_S2), readJson(SOURCE_S3_RECOVERY));
  const report = validatePlanData(plan);

  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, serializePlan(plan), 'utf8');

  console.log('Built assets/plan/plan.json');
  for (const section of [1, 2, 3]) {
    const c = report.counts[section];
    console.log(
      `  Section ${section}: ${c.days} days, ${c.bible} with Bible, ${c.sop} with SOP`,
    );
  }
  console.log(`  Issue days: ${report.issueDays.map((d) => `${d.key}(${d.codes.join('+')})`).join(', ')}`);
  console.log(`  S3 wrapped rows recovered from PDF/screenshots: ${report.recoveredDays.join(', ')}`);
  console.log(`  planFingerprint: ${report.fingerprint}`);
} catch (err) {
  console.error(`build-plan failed: ${err.message}`);
  process.exit(1);
}
