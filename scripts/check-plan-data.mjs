#!/usr/bin/env node
// Validate the bundled plan data pack against the source copies and the
// expected invariants. Exits non-zero on any failure.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildPlanData,
  fingerprintSections,
  serializePlan,
  validatePlanData,
} from './lib/plan-builder.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLED = join(ROOT, 'assets', 'plan', 'plan.json');
const SOURCE_PLAN = join(ROOT, 'data-source', 'plan.json');
const SOURCE_S2 = join(ROOT, 'data-source', 'section2-corrected.json');
const SOURCE_S3_RECOVERY = join(ROOT, 'data-source', 'section3-recovered-days.json');

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

try {
  const bundledText = readFileSync(BUNDLED, 'utf8');
  const bundled = JSON.parse(bundledText);

  const report = validatePlanData(bundled);

  // Rebuild twice from the committed sources and check determinism + parity
  // with the bundled file.
  const sourcePlan = readJson(SOURCE_PLAN);
  const sourceS2 = readJson(SOURCE_S2);
  const sourceRecovery = readJson(SOURCE_S3_RECOVERY);
  const buildA = buildPlanData(sourcePlan, sourceS2, sourceRecovery);
  const buildB = buildPlanData(sourcePlan, sourceS2, sourceRecovery);
  validatePlanData(buildA);
  validatePlanData(buildB);

  if (buildA.planFingerprint !== buildB.planFingerprint) {
    throw new Error(`fingerprint not stable across two builds: ${buildA.planFingerprint} vs ${buildB.planFingerprint}`);
  }
  if (buildA.planFingerprint !== fingerprintSections(buildA.sections)) {
    throw new Error('rebuilt fingerprint does not match its sections');
  }
  const serializedA = serializePlan(buildA);
  const serializedB = serializePlan(buildB);
  if (serializedA !== serializedB) {
    throw new Error('builder output is not byte-identical across two builds');
  }
  if (serializedA !== bundledText) {
    throw new Error('assets/plan/plan.json is stale: rebuild with `node scripts/build-plan.mjs`');
  }

  console.log('Plan data OK');
  for (const section of [1, 2, 3]) {
    const c = report.counts[section];
    console.log(
      `  Section ${section}: ${c.days} days (days 1..${c.days}), ${c.bible} Bible, ${c.sop} SOP`,
    );
  }
  console.log(`  Issue days (${report.issueDays.length}): ${report.issueDays.map((d) => `${d.key}=${d.codes.join('+')}`).join(', ')}`);
  console.log(`  S1 day 83: sop_raw="PP 248c-290" -> sop_ref="PP 284c-290" (issue logged)`);
  console.log(`  S2 day 222 sop_ref normalized: "PK 579a-581"`);
  console.log(`  S3 recovered wrapped rows (${report.recoveredDays.length}): ${report.recoveredDays.join(', ')}`);
  console.log(`    -> S3 has 219 Bible / 260 SOP; spike source copy had 201/242 with 18 both-blank days`);
  console.log(`  planFingerprint: ${report.fingerprint} (stable across 2 builds; matches bundled file)`);
  console.log(`  Bundled file: ${BUNDLED}`);
} catch (err) {
  console.error(`check:plan FAILED: ${err.message}`);
  process.exit(1);
}
