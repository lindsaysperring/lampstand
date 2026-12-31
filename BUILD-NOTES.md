# Lampstand — T1 Build Notes (M0 data pack + M1 shell / plan / progress)

Date: 2026-12-31 · Profile: `coding` · Task: `t_cf400e2c` (board `sop-bible-app`)
Repo: `/home/ubuntu/workspace/lampstand` (Expo SDK 58, TypeScript strict, expo-router)

---

## ⚠️ Important data finding: Section 3 was incompletely parsed in the spike (counts differ from the T1 brief)

The brief asked for S3 counts **201 Bible / 242 SOP** and **"no day has both categories blank"**.
Those two requirements are mutually exclusive with the spike source copy:
`data-source/plan.json`'s Section 3 has **18 days where both cells are empty** —
days **51, 53, 116, 118, 136, 137, 141, 142, 154, 155, 178, 201, 202, 206, 207, 219, 220, 243**.
Those are exactly the wrapped / multi-line rows in the source table; `sop-plan-spike/src/parse-plan.mjs`
dropped them, so its counts (201/242) are an artifact of 18 missing days.

**Resolution in T1:** the 18 rows were restored from the authoritative plan sources and committed as
`data-source/section3-recovered-days.json`; `scripts/build-plan.mjs` merges only those 18 rows into
Section 3. The resulting bundled counts are:

| Section | Days | Bible | SOP |
|---|---:|---:|---:|
| 1 (PP) | 260 | 247 | 208 |
| 2 (PK) | 260 | 245 | 201 |
| 3 (SC/DA/MB/COL) | 260 | **219** | **260** |

Every S3 day now has an SOP reading (260/260) and 219 have a Bible reading (41 SOP-only days), and
**no day is blank in both categories** (S1 and S2 were already complete and are bundled unchanged).

Evidence and method:
- The source PDF `/home/ubuntu/.hermes/cache/scratch/plan_all.pdf` (pages 5–6, Section 3) was parsed by
  table-cell geometry with PyMuPDF: shaded row bands give exact row boundaries, and column x-positions
  separate Day / Bible / SOP cells. That reconstruction reproduces the spike's S3 values on the other
  242 days **exactly**, and yields non-empty Bible + SOP values for all 18 dropped days.
- The user's Section 3 screenshots (`screenshot-1798673240692.png`,
  `screenshot-1798673246261.png`) also contain those rows (OCR spot-check: e.g. Luke 10:25-32 /
  COL 376-379c / DA 497-503a, Mark 10:17-22 / COL 390-393a, Matt 27:32-33 / DA 741-744a).
- Reading continuity confirms the cell assignments (e.g. COL 376-379c → 379d-382c → 382d-389 on days
  154–156; DA 497-503a → 503b-505 on days 154–155; DA 593c-594d → 594e-596a on days 201–202).
- Two recovered SOP cells are multi-span (`COL 376-379c; DA 497-503a`, `DA 518-523; COL 390-393a`,
  `COL 272-275b; DA 593c-594d`, etc.) in the PDF's own cell text order.

`data-source/plan.json` is an untouched copy of the spike file; the recovery is isolated in one
committed, reviewable file and validated by `npm run check:plan`. If the orchestrator prefers to ship
S3 with the spike holes, delete the recovery merge in `scripts/lib/plan-builder.mjs` and change
`EXPECTED_COUNTS[3]` back to `{bible: 201, sop: 242}` — but then 18 days render with no readings and the
"no day has both categories blank" check fails.

Source quirk preserved verbatim in the recovery: S3 day 178 Bible raw reads
`Matt 19:16-22; Mark 10:17-22: Luke 18:18-23` (the source uses `:` after `10:17-22`); it was not silently
"fixed". T2's Bible reference parser will need to handle or flag it.

---

## Environment used

- Node v26.8.1, npm 12.0.2 (registry reachable).
- Expo SDK **58** (latest on npm at scaffold time): `expo@58.1.5`, `expo-router@58.1.2`,
  `expo-sqlite@58.0.20`, `react-native@0.88.2`, `react@19.3.0`, `react-dom@19.3.0`,
  `zustand@5.1.1`, `typescript@6.0.3`, `vitest@5.1.2`. `create-expo-app@latest --template blank-typescript`
  (which resolved to `blank-typescript@sdk-58`) was used, then dependencies added with `npx expo install`.
- **No Android SDK / emulator / gradle on this host** — no APK was built (T5). Verification is
  `tsc --noEmit`, headless unit/integration tests, and `npx expo export --platform android`.
- Min Android API 24: this is the SDK 58 default (`node_modules/expo-modules-core/android/ExpoModulesCorePlugin.gradle`:
  `minSdkVersion project.ext.safeExtGet("minSdkVersion", 24)`); no `expo-build-properties` override was needed.
  No native `android/` folder is generated yet (prebuild happens at T5).

---

## Deliverable A — M0 plan data pack

Files:
- `data-source/plan.json` — verbatim copy of `sop-plan-spike/data/plan.json`
  (sha256 `736e4f81…21b73523`). Only sections 1 and 3 are read; its broken Section 2 is ignored.
- `data-source/section2-corrected.json` — verbatim copy of `sop-plan-spike/data/section2-corrected.json`
  (sha256 `f1a3040b…422e0de1a`). Used for Section 2.
- `data-source/section3-recovered-days.json` — the 18 S3 rows dropped by the spike parser
  (sha256 `a76adea4…ebc66b446`; provenance + method + rows). See the ⚠️ note above.
- `assets/plan/plan.json` — generated bundle (sha256
  `f4dfc0323b115ad5720e46112e8af414f813311f3545768787b5fa9f74472a3b`).
- `scripts/lib/plan-builder.mjs` (+ `plan-builder.d.mts`) — pure builder, canonical JSON, fingerprint,
  validator. `scripts/build-plan.mjs` writes the bundle; `scripts/check-plan-data.mjs` validates it.
- `npm run build:plan` = `node scripts/build-plan.mjs`; `npm run check:plan` = `node scripts/check-plan-data.mjs`.

Schema exactly as specified:
`{ schemaVersion: 1, planFingerprint, sections: [{ section, title, books, days: [{ day, bible_raw, sop_raw, bible_ref, sop_ref, issues }] }] }`.

Rules implemented:
- 3 sections × 260 days, day numbers 1..260 in order, titles `Section 1|2|3`, books arrays exactly as specified.
- `bible_raw` / `sop_raw` verbatim from source (empty string = no reading). `bible_ref` / `sop_ref`
  normalized: trim, collapse internal whitespace, uppercase SOP book code at the start of the ref and
  after `;` (e.g. `Pk 579a-581` → `PK 579a-581`).
- Day-83 correction: `sop_raw` stays `PP 248c-290`, `sop_ref` = `PP 284c-290`, issue
  `{code: "source_typo_corrected", detail: "PP 248c-290 -> PP 284c-290 (user-confirmed)"}`.
- Issues (exact set, 6 days):
  - `1:83` `source_typo_corrected`
  - `2:55` / `2:56` `duplicate_reading` (source repeats `1 Ki 18:1-18 / PK 137c-142`)
  - `2:143` `page_present_rule` (`PK 405c-406` resolves to the single paragraph spanning pp. 405–406)
  - `2:172` `end_letter_clamped` (`PK 463c-e`; page 463 has a–d)
  - `3:170` `end_letter_clamped` (`COL 160-165d`; page 165 has a–c)
  - Nothing else is flagged (validator fails on any extra/missing issue day).
- `planFingerprint` = `sha256(canonicalJson(sections))`, where canonical JSON sorts object keys
  recursively, arrays in order, `JSON.stringify` for scalars. Deterministic:
  **`2e0acfc2d377e152d72fe7a7b881c2aa67ad911e129ff7e86b189dcafda14953`**.
- Validator (`scripts/lib` + `check-plan-data.mjs`) asserts: schema version; 3×260 ordered days; no
  duplicate/missing days; no both-blank day; exact counts; normalized refs; day 83 raw/ref/issue;
  S2 day 222 = `PK 579a-581`; all non-empty `sop_ref` start with `PP|PK|SC|DA|MB|COL`; exact issue-day
  set; fingerprint recomputed; two fresh builds are byte-identical and equal the bundled file;
  S3 source blank days are exactly the recovery days.

Command output (`npm run check:plan`, exit 0):

```
Plan data OK
  Section 1: 260 days (days 1..260), 247 Bible, 208 SOP
  Section 2: 260 days (days 1..260), 245 Bible, 201 SOP
  Section 3: 260 days (days 1..260), 219 Bible, 260 SOP
  Issue days (6): 1:83=source_typo_corrected, 2:55=duplicate_reading, 2:56=duplicate_reading, 2:143=page_present_rule, 2:172=end_letter_clamped, 3:170=end_letter_clamped
  S1 day 83: sop_raw="PP 248c-290" -> sop_ref="PP 284c-290" (issue logged)
  S2 day 222 sop_ref normalized: "PK 579a-581"
  S3 recovered wrapped rows (18): 51, 53, 116, 118, 136, 137, 141, 142, 154, 155, 178, 201, 202, 206, 207, 219, 220, 243
    -> S3 has 219 Bible / 260 SOP; spike source copy had 201/242 with 18 both-blank days
  planFingerprint: 2e0acfc2d377e152d72fe7a7b881c2aa67ad911e129ff7e86b189dcafda14953 (stable across 2 builds; matches bundled file)
```

Rebuild determinism: `node scripts/build-plan.mjs` twice → `sha256sum assets/plan/plan.json` identical
(`f4dfc0323b115ad5720e46112e8af414f813311f3545768787b5fa9f74472a3b` both times).

---

## Deliverable B — Expo project scaffold

- App config in `app.json`: name **Lampstand**, slug `lampstand`, scheme `lampstand`, version `0.1.0`,
  Android package `com.lampstand.app`, versionCode 1, `android.allowBackup: false`, orientation portrait,
  plugins `expo-router` + `expo-sqlite`, iOS bundle id `com.lampstand.app`. INTERNET permission left
  untouched for T5 as instructed.
- `package.json`: version `0.1.0`, `main: "expo-router/entry"`; scripts `start`, `android`, `ios`, `web`,
  `typecheck` (`tsc --noEmit`), `test` (`vitest run`), `check:plan`, `build:plan`, `gen:migrations`.
  Lockfile `package-lock.json` is present and in sync (root version 0.1.0).
- Dependencies kept minimal: `expo`, `expo-router`, `expo-sqlite`, `expo-linking`, `expo-constants`,
  `expo-status-bar`, `react`, `react-dom`, `react-native`, `react-native-safe-area-context`,
  `react-native-screens`, `zustand`. Dev: `typescript`, `@types/react`, `@types/node`, `vitest`.
  **Not installed** (not needed in T1): `expo-file-system`, `fflate`, `fast-xml-parser`,
  `react-native-svg`, `@expo/vector-icons` (removed after `expo-doctor` flagged its missing `expo-font`
  peer; tab icons are plain `<Text>` glyphs).
- `npx expo-doctor` → **20/20 checks passed**.
- Layout: `app/` routes, `src/db/`, `src/repositories/`, `src/domain/`, `src/components/`, `src/state/`,
  `assets/`, `assets/plan/`, `data-source/`, `scripts/`, `tests/`. No empty placeholder folders for
  later milestones (`src/parsers`, `src/import`, `src/backup` intentionally not created).
- Template artifacts removed: `App.tsx`, `index.ts`, Expo template `LICENSE`.
  `create-expo-app` initialised a `.git` repo (no commits); all project files are committed there
  (node_modules / dist / dist-verify ignored).

---

## Deliverable C — SQLite schema, migrations, seeding

- `src/db/migrations/001_init.sql`: full v1 schema from plan §4.2 — `meta`, `plan_section`, `plan_day`,
  `sop_range` (with `ord` + `UNIQUE (section, day, ord, raw_span)`), `sop_book`, `sop_paragraph`
  (FK `ON DELETE CASCADE`), `bible_range`, `progress` (keyed `(section, day)`; `bible_done_at`,
  `sop_done_at`, `day_completed_at`, `updated_at`), `progress_event` (category/action CHECKs),
  `imported_bible` (UNIQUE sha256), plus indexes `ix_sop_para_page`, `ix_bible_range_day`,
  `ix_progress_event_day`, `ix_progress_completed`; seeds `meta('schema_version','1')`.
- `scripts/gen-migrations.mjs` embeds the `.sql` files into `src/db/migrations.generated.ts`
  (Metro cannot import raw `.sql`); `npm run gen:migrations` regenerates it and `tests/db.test.ts`
  asserts the generated copy matches `001_init.sql`.
- `src/db/migrate.ts`: `PRAGMA user_version` runner — each pending migration + version bump in one
  transaction; idempotent.
- `src/db/client.ts`: opens `lampstand.db` via `openDatabaseAsync`, sets `PRAGMA journal_mode = WAL`
  and `PRAGMA foreign_keys = ON`, runs migrations, seeds, returns `{db, plan, schemaVersion, seeded}`.
  No readonly/query-only flags on the app DB.
- `src/db/seed.ts`: seeds `plan_section` (number/title/books_json) and `plan_day`
  (section/day/bible_raw/sop_raw) in a single transaction. Idempotent: skips when
  `meta.plan_fingerprint` matches the bundled fingerprint and row counts are 3 / 780. A changed
  fingerprint replaces sections/days without touching `progress` / `progress_event`.
- `src/db/sql.ts`: `SqlDb` interface (the subset of expo-sqlite used). expo-sqlite's
  `SQLiteDatabase` is passed in at runtime; `tests/helpers/nodeDb.ts` implements the same interface
  over `node:sqlite`, so migrations/seeding/repositories are tested for real in Node.
- `src/repositories/planRepository.ts`: `getSections`, `getDay`, `listDays`,
  `listDaysWithStatus`, `getNextIncompleteDay`, `getCompletionCounts`.
- `src/repositories/progressRepository.ts`: `getProgress`, `listProgressForSection`,
  `setCategory` (single transaction: upsert `progress` + append `progress_event`), `listEvents`
  (`ORDER BY at DESC, id DESC`), `listCompletedDays` (for T4 calendar), `countsBySection`.
  Every query uses bound `?` parameters.
- `src/repositories/metaRepository.ts`: `getMeta` / `setMeta` (used for `active_section`).
- Pure semantics in `src/domain/progress.ts`: `presenceFromDay`, `requiredCategories`, `dayStatus`,
  `laterTimestamp`, `computeDayCompletedAt`, `applyCategoryToggle`, `appendEvent`,
  `sortEventsNewestFirst`. A day is complete iff every category present is checked; `day_completed_at`
  is the later checked timestamp; unchecking clears `day_completed_at` (both timestamps NULL when
  nothing is checked); toggling a category absent from the day throws; event history is append-only
  (`setCategory` never deletes `progress_event`). `setCategory` always appends an event for the
  requested action; the UI only calls it on an actual state change.

---

## Deliverable D — M1 UI (expo-router tabs)

Routes:
- `app/_layout.tsx` — `DbProvider` (loading spinner while opening/migrating/seeding; visible error
  panel with message + "Try again" retry), `StatusBar`, Stack with `(tabs)` and
  `day/[section]/[day]`.
- `app/(tabs)/_layout.tsx` — tabs Today / Plan / Calendar / Settings with plain text glyph icons
  (☀ ☰ ▦ ⚙), warm paper/ink theme (`src/theme.ts`).
- Today (`app/(tabs)/index.tsx`) — section selector for the three independent tracks (selection is
  persisted in `meta.active_section` via zustand + metaRepository); progress card
  "`N / 260 complete`" with bar and in-progress/not-started counts; next incomplete day card with
  status badge, Bible/SOP readings, and "Open Day N" jump to day detail. All-complete state handled.
- Plan (`app/(tabs)/plan.tsx`) — section selector + "N / 260 complete" + FlatList of 260 days with
  status glyph (○ none / ◐ partial / ● complete), day number and short refs; tap → day detail.
- Day detail (`app/day/[section]/[day].tsx`) — "Section N · Day D", "✓ Day complete" badge when
  complete (otherwise status badge); Bible card only when `bible_raw` non-empty and SOP card only when
  `sop_raw` non-empty, each showing ref text and its own checkbox; once checked shows
  `Completed <local date/time>`; toggling persists immediately through `setCategory` (UTC ISO
  timestamps) and reloads; History list shows every `progress_event` for the day (Bible/SOP,
  check/uncheck, local timestamp) newest first. Invalid params / missing day show a visible error.
  **Reader choice:** cards are non-navigating in T1 with a muted hint ("Verse reader arrives after you
  import a MyBible module." / "Paragraph reader arrives after you import the EGW EPUBs.") — no disabled
  navigation stubs.
- Calendar (`app/(tabs)/calendar.tsx`) — minimal placeholder card (T4 fills it). It states that
  check-ins are already stored and completion timestamps exist.
- Settings (`app/(tabs)/settings.tsx`) — minimal About placeholder: version 0.1.0, section overview,
  plan fingerprint prefix + 3 sections / 780 days, "in later milestones" list, and the
  Voorheis/AHM + EGW Estate attribution / personal-use note.
- `src/domain/dates.ts` — `toLocalDateKey(iso, timeZone?)`, `formatLocalDateTime(iso, timeZone?, locale?)`,
  `toLocalTimeKey(iso, timeZone?)`, `nowIso(date?)`. All accept explicit IANA time zones; store UTC,
  render local. Used by day-history display now and by T4 calendar later.
- No WebView, no HTML rendering (RN `<Text>` only), no network calls, no content logging.

Note: the app was verified by typecheck, headless tests and Metro bundling; it was not run on an
Android device/emulator (none on this host) — device QA is part of T5.

---

## Deliverable E — tests (`npm test`, vitest, headless Node)

`vitest.config.mts` + 4 test files, **57 tests, all passing**:

- `tests/plan-data.test.ts` (14) — bundled `assets/plan/plan.json`: schema/fingerprint shape; 3×260
  ordered days; books; exact counts (247/208, 245/201, 219/260); no both-blank day; day-83 raw/ref/issue;
  S2 day 222 = `PK 579a-581`; `normalizeRef` cases; SOP code prefix check; exact issue-day set; S3
  recovery rows; fingerprint = canonical sections hash; two builds byte-identical and equal bundled
  file; tampered fingerprint / blanked day rejected by validator.
- `tests/progress.test.ts` (15) — presence, both-category none→partial→complete→partial→none,
  single-category days (Bible-only and SOP-only), absent-category throws, `day_completed_at` later
  timestamp regardless of order, cross-offset timestamp comparison, uncheck clears
  `day_completed_at`, re-check recomputes, `laterTimestamp` nulls, append-only event helper (input
  not mutated; uncheck keeps history), newest-first ordering incl. id tie-break.
- `tests/dates.test.ts` (12) — UTC→local date key across midnight (Adelaide ACDT), winter offset
  (ACST), explicit negative offset (New York), UTC/fixed offset zones, invalid input throws;
  `formatLocalDateTime` explicit timezone + locale, DST spring-forward and fall-back for
  America/New_York and Australia/Adelaide, UTC formatting independent of host TZ; `toLocalTimeKey`;
  `nowIso`.
- `tests/db.test.ts` (16) — Node `node:sqlite` integration over the real migration SQL + seed +
  repositories: 10 tables + 4 indexes, `user_version`, idempotent migrate, generated migrations match
  `.sql`, FK enforcement + `sop_book` cascade delete, seed 3/780 + idempotent, re-seed on changed
  fingerprint preserves progress, plan repository reads/status/next-day/counts, setCategory
  partial→complete→partial→none with 4-event history newest-first, SOP-only (S1 d1) and Bible-only
  (S1 d65) days complete on one check, absent-category rejection leaves no event/progress, missing day
  rolls back, per-section/per-day independence (S2 d55), same-timestamp event ordering, bound
  parameters (`meta` key injection returns null).

Test files use only explicit timezones for date assertions (no host-TZ dependence). No test requires
an emulator/device.

---

## Commands run and results (final verification, from `/home/ubuntu/workspace/lampstand`)

| Command | Result |
|---|---|
| `node scripts/build-plan.mjs` (twice) | exit 0; counts S1 247/208, S2 245/201, S3 219/260; fingerprint `2e0acf…4953`; identical sha256 both runs |
| `npm run check:plan` | exit 0; output above |
| `npm run typecheck` (`tsc --noEmit`) | exit 0, no diagnostics |
| `npm test` (`vitest run`) | exit 0; 4 files, **57 passed (57)** |
| `npx expo export --platform android --output-dir dist-verify` | exit 0; Android bundle built (`_expo/static/js/android/entry-0676c3d7320fe037742cef59b60c4480.hbc`, 2.7 MB, 1187 modules); `dist-verify` moved out of the repo afterwards |
| `npx expo-doctor` | 20/20 checks passed |
| `npx expo config --type public --json` | name `Lampstand`, version `0.1.0`, `android.allowBackup: false`, `android.package: com.lampstand.app`, `sdkVersion: 58.0.0` |
| `npm audit --omit=dev` | 3 moderate advisories in transitive tooling deps (no high/critical) — left for T5 dependency-hygiene review |

---

## Deviations / known gaps

1. **S3 counts are 219/260 instead of the brief's 201/242** — because 18 wrapped source rows were
   missing from the spike parse; see the top section. `data-source/section3-recovered-days.json` holds
   the recovery; the validation output prints both numbers.
2. **No APK / native build** — no Android SDK on host; T5 owns that. No `android/` directory generated.
3. App icons / splash are the Expo template defaults (T5 replaces them).
4. Calendar and Settings are minimal T1 placeholders; readers on the day cards are non-navigating
   placeholders (as permitted) — T2/T3/T4 fill these.
5. `expo-file-system`, `fflate`, `fast-xml-parser`, `react-native-svg` are intentionally not installed
   yet (T2/T3/T4). No deprecated `expo-file-system` legacy API is used anywhere.
6. Bundled `plan.json` is imported as a JSON module (bundled into the JS by Metro), not loaded via
   `expo-asset`/filesystem; no runtime asset copy is needed in T1.
7. Source quirk kept verbatim: S3 day 178 Bible `Matt 19:16-22; Mark 10:17-22: Luke 18:18-23` (colon
   after `10:17-22`); flagged here for T2's Bible reference parser.
8. `npm audit` reports 3 moderate transitive advisories (Expo tooling chain); no HIGH/CRITICAL, not
   addressed in T1 (sec-ops/T5 owns the dependency gate).
9. The Android INTERNET permission was intentionally left in place for dev/Metro; T5 removes it.
10. App was not exercised on a device/emulator (none available here); JS-side compile + headless DB
    integration tests are the verification boundary for T1.

---

## File inventory (added)

```
app/_layout.tsx
app/(tabs)/_layout.tsx
app/(tabs)/index.tsx
app/(tabs)/plan.tsx
app/(tabs)/calendar.tsx
app/(tabs)/settings.tsx
app/day/[section]/[day].tsx
assets/plan/plan.json
data-source/plan.json
data-source/section2-corrected.json
data-source/section3-recovered-days.json
scripts/build-plan.mjs
scripts/check-plan-data.mjs
scripts/gen-migrations.mjs
scripts/lib/plan-builder.mjs
scripts/lib/plan-builder.d.mts
src/components/SectionSelector.tsx
src/components/StatusBadge.tsx
src/db/client.ts
src/db/migrate.ts
src/db/seed.ts
src/db/sql.ts
src/db/migrations/001_init.sql
src/db/migrations.generated.ts
src/domain/dates.ts
src/domain/progress.ts
src/domain/types.ts
src/repositories/metaRepository.ts
src/repositories/planRepository.ts
src/repositories/progressRepository.ts
src/state/appStore.ts
src/state/dbProvider.tsx
src/theme.ts
tests/helpers/nodeDb.ts
tests/plan-data.test.ts
tests/progress.test.ts
tests/dates.test.ts
tests/db.test.ts
vitest.config.mts
BUILD-NOTES.md
```

Modified from the template: `package.json`, `package-lock.json`, `app.json`, `tsconfig.json`,
`.gitignore`. Removed: `App.tsx`, `index.ts`, template `LICENSE`. No files outside
`/home/ubuntu/workspace/lampstand/` were modified (spike, plan and `sop-app-plan-inputs/` untouched).
