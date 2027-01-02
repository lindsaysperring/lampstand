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

---

# Lampstand — T2 Build Notes (M2 Bible import + reader)

Date: 2026-12-31 · Profile: `coding` · Task: `t_1c3bb145` (board `sop-bible-app`)
Scope: Bible reference parser, MyBible text stripper, module validator, import pipeline, multiple-module registry, reader/import/QA UI, Android INTERNET removal, golden/test suites.

## Dependencies added

`npx expo install expo-document-picker expo-file-system expo-crypto` → `expo-document-picker ~58.0.5`,
`expo-file-system ~58.0.18`, `expo-crypto ~58.0.9` (lockfile updated). Only the new expo-file-system
`File`/`Directory`/`Paths` object API is used — no legacy API anywhere. `expo-crypto` is installed per
the brief but SHA-256 is computed with the new File API's native streaming
`File.digest('SHA-256')` (recorded in `src/import/importBible.ts`), so a 200 MB module is never read
into JS memory.

## What was added

### Parsers (pure, Node-testable — no React Native/expo imports)
- `src/parsers/bibleRefParser.ts` — ports the spike grammar + extends it: chapter/chapter-range,
  verse/cross-chapter, semicolon book/chapter inheritance, comma verse vs chapter lists, numbered
  books with/without space, `Jud`=Judges vs `Jude`, `Solomon`=Song of Solomon, `Psalms`, standalone
  single-chapter books (`Obadiah`, `Philemon`, `2 John`, `3 John`, `Jude`) as whole-book chapter-1
  ranges, partial-verse letter suffixes (`Luke 6:21a`, `6:21b`, `Luke 6:21a/b` → verse 21 with
  `verse_suffix_normalized` flag + `versePartNote`), S3 day-178 colon-before-book separator
  (`Matt 19:16-22; Mark 10:17-22: Luke 18:18-23` → 3 ranges, `source_separator_typo` range flag).
  Malformed inputs produce issues (`no_book_for_segment`, `segment_not_numeric`,
  `unparseable_reference_part`, `missing_chapter`, `invalid_chapter`, `start_after_end`), never silent
  drops. Exports `BOOKS`, `lookupBook`, `parseBibleRef`, `formatBibleRangeHeading` (same-chapter
  hyphen, cross-chapter en dash).
- `src/parsers/myBibleText.ts` — `stripMyBibleText`: removes `<f>…</f>` footnote markers entirely
  (labels dropped); `<pb/>` → blank line (`\n\n`); `<br/>` → `\n`; strips `<J>/<e>/<i>/<t>/<n>/<S>/<m>/<h>`
  tags keeping inner text; strips residual tags; decodes `&amp; &lt; &gt; &quot; &apos; &nbsp;` and
  numeric decimal/hex entities after tag stripping; tidies breaks. Plain text only (no HTML).
- `src/parsers/bibleValidate.ts` — module validator over `SqlDb` + `VerseIndex`/range checks:
  - Size cap (default 200 MB, overrideable for tests) → `bible_too_large`.
  - Read-only discipline: sets `PRAGMA trusted_schema = OFF` + `PRAGMA query_only = ON`, reads both
    back and requires 0/1 → else `bible_not_readonly`.
  - `PRAGMA integrity_check` must be exactly `ok` → else `bible_integrity_failed`.
  - Schema allowlist from `sqlite_master`: triggers → `bible_trigger_present`, views →
    `bible_view_present`, extra user tables → `bible_unexpected_table`; indexes on allowed tables /
    `sqlite_autoindex_*` allowed; other objects → `bible_bad_schema`.
  - Required tables `info/books/verses` → `bible_missing_table`; required columns checked via bound
    `SELECT name FROM pragma_table_info(?)` → `bible_bad_schema`; optional `books_all/stories/introductions`
    may be absent.
  - Sanity: verse count > 0 (`bible_empty`), chapter/verse ≥ 1 (`bible_bad_verse_number`), every
    verse book exists in `books` (`bible_orphan_book`), counts, and `info` parsing (translation =
    `description` fallback `translation`, language, versification, russian_numbering).
  - All value queries use bound `?` parameters; no `loadExtensionAsync`; no expo imports.
- `src/db/moduleDb.ts` — device read-only opener (`openBibleModuleDb`) for app-private module paths
  (handles `file://` URIs); sets/verifies `trusted_schema=OFF`, `query_only=ON`; dynamic
  `import('expo-sqlite')` only inside the function.
- `src/repositories/bibleRepository.ts` — registry (`listImportedBibles`, `getImportedBible`,
  `getImportedBibleBySha`, `registerImportedBible`, `getActiveBibleId`, `getActiveBible`,
  `setActiveBible` via `meta.active_bible_id`) and module queries (`getModuleBooks`,
  `getVersesForRange`, `countVersesForRange`; bound params, ordered).
- `src/import/importBible.ts` — core `importBibleFromPath` (adapter-injected, Node-testable) + device
  helpers:
  - extension allowlist `.SQLite3/.sqlite/.db`, broad picker MIME (`*/*`, `.SQLite3` often reports
    `application/octet-stream`), `copyToCacheDirectory: true`; filename sanitization (no traversal);
  - pre-copy size check, copy to app-private `Paths.document/bibles/<safe-name>` via temp
    `.importing`, post-copy size re-check, native SHA-256, `UNIQUE(sha256)` dedupe (re-import =
    duplicate, no second row, temp removed), validation of the copied module, only then move to
    final name (collision gets `-<sha8>` suffix) and register inside a transaction; first import sets
    `meta.active_bible_id` (also recovered if active meta points to a missing record);
  - every rejection deletes the copy/temp and leaves no row; named reasons + messages surfaced to UI.
- `src/import/bibleQa.ts` — pure `buildBibleQaReport(plan, index)`: per-day/per-section QA with
  OK/issues, range/verse counts, normalization notes; totals.
- `src/state/appStore.ts` — added `bibleRevision` / `bumpBibleRevision()` so import/QA/settings/reader
  refresh when the module or active selection changes.

### UI
- `app/reading/bible/[section]/[day].tsx` — day Bible reader: ref from bundled `bible_ref`, parsed
  ranges resolved against the active module; verses grouped under headings (`formatBibleRangeHeading`)
  with stripped text; states for invalid day, no reading, no active module (import link), loading,
  module/query error with retry, parser issues (raw ref shown), unresolved ranges (visible error with
  raw ref/part and issue details), normalization notes (colon typo / suffix). RN `<Text>` only.
- `app/day/[section]/[day].tsx` — Bible card ref/hint area is now a Pressable with "Open reader ›"
  navigating to the reader (only when a Bible reading exists); checkbox still independent; SOP card
  stays non-navigating.
- `app/import/bible.tsx` — pick + import with busy/stage progress, named rejection reason +
  message + detail banner, imported modules list with radio active selection and metadata
  (translation, language, verse/book counts, file name, imported local date, versification, SHA
  prefix).
- `app/import/bible-qa.tsx` — per-day QA list against the active module: counts (total days with a
  Bible reading, OK, with issues, ranges, verses) + FlatList rows (section/day, ref, OK/Issues pill,
  issues, notes, counts); recomputes on focus and when `bibleRevision` changes; no-active/error states.
- `app/(tabs)/settings.tsx` — Settings list with active Bible display, Import Bible link, Bible QA
  link, kept About + Credits/rights attribution, updated later-milestones list.
- `app/_layout.tsx` — explicit Stack entries for the three new routes.

### Android config
- `app.json` `expo.android.blockedPermissions: ["android.permission.INTERNET"]` added;
  `allowBackup: false` kept.

### Tests added (all in `tests/`)
- `tests/bible-ref-parser.test.ts` (25) — ported spike Bible cases + Obadiah/Jude/Philemon/2 John/
  3 John, suffix cases, S3 day-178 colon separator, malformed cases (empty, `Gen 1:abc`, `Gen 1:1-`,
  unknown book, start>end, chapter 0, missing chapter), heading formatting.
- `tests/mybible-text.test.ts` (12) — every tag, nesting, entities, real NIV sample strings, no
  residual tags, paragraph/line break tidying.
- `tests/bible-validate.test.ts` (19) — valid 6-table fixture + optional-absent accepted, all
  rejection reasons (trigger, view, extra table, missing table, wrong columns books/verses,
  corrupt/truncated, over-size default + custom cap, empty verses, orphan book, bad verse number),
  PRAGMA readback, every reject message present, verse index + range validation incl. mid-range gap.
- `tests/bible-repository.test.ts` (15) — registry CRUD, sha lookup, unique constraint, active
  selection + missing active record, module books/verse queries (chapter, cross-chapter, whole
  Obadiah, missing chapter, bound params), `buildBibleQaReport` small-plan behavior.
- `tests/bible-import.test.ts` (22) — Node fs adapter + temp files: valid import, duplicate
  re-import, second module/active switching, filename collision suffix, active-missing recovery,
  optional tables absent, every rejection leaves no row/files (trigger/view/extra table/missing
  table/wrong columns/orphan/bad verse/empty/corrupt/over-size/unsupported extension/missing source),
  exact-cap acceptance, filename sanitize/extension checks.
- `tests/bible-golden.test.ts` (10) — real NIV module via `node:sqlite` read-only; throws a clear
  error if the attachment is missing (never skips); asserts 31,102 indexed verses and golden counts.
- `tests/helpers/bibleFixture.ts` — synthetic MyBible-format DB builder (6 tables, optional absent,
  invalid variants, truncated copy) so validate/import tests are self-contained; `tests/helpers/nodeDb.ts`
  gained an optional `{ readOnly?: boolean }` constructor arg.
- `vitest.config.mts` — `testTimeout: 30000`, `hookTimeout: 30000` (node:sqlite fixture/integrity
  checks are slow on this host; one 5s default timeout flaked).

## Golden Bible counts (real `/home/ubuntu/.hermes/webui/attachments/bc631f0ae413/NIV_11_1_.SQLite3`)

- Indexed verses: **31,102** (66 books).
- **S1: 247/247 days OK, 347 ranges, 11,871 verse instances**, 0 issue days, 0 parser issues.
- **S2: 245/245 days OK**, 0 issue days (incl. day 186 `Ezek 33-34; Obadiah` → 2 ranges).
- **S3: 219/219 days OK**, 0 issue days (incl. days 72–73 suffix normalization notes, day 178
  `Matt 19:16-22; Mark 10:17-22: Luke 18:18-23` → 3 ranges with `source_separator_typo` note).
- Overall **711/711 days OK, 0 issue days, 0 unresolved**.

## Rejection reasons implemented (`BibleRejectReason`, user-visible messages in `BIBLE_REJECT_MESSAGES`)

Validation: `bible_too_large`, `bible_integrity_failed`, `bible_trigger_present`, `bible_view_present`,
`bible_unexpected_table`, `bible_missing_table`, `bible_bad_schema`, `bible_empty`,
`bible_orphan_book`, `bible_bad_verse_number`, `bible_not_readonly`.
Import-only: `bible_unsupported_file`, `bible_file_unreadable`, `bible_write_failed`,
`bible_import_failed`.

## Commands run and results (from `/home/ubuntu/workspace/lampstand`)

| Command | Result |
|---|---|
| `npm run typecheck` (`tsc --noEmit`) | exit 0, no diagnostics |
| `npm test` (`vitest run`) | exit 0; 10 files, **160 passed (160)** = 57 existing + 103 new |
| `npm run check:plan` | exit 0; S1 247/208, S2 245/201, S3 219/260; fingerprint unchanged `2e0acfc2…4953` |
| `npx expo config --type public --json` | `android.allowBackup: false`; `android.blockedPermissions: ["android.permission.INTERNET"]`; package `com.lampstand.app`; sdk 58.0.0 |
| `npx expo prebuild --platform android --no-install` (throwaway, `android/` deleted afterwards) | generated manifest contains `<uses-permission android:name="android.permission.INTERNET" tools:node="remove"/>` (line 2) and `<application … android:allowBackup="false" …>` (line 14). Prebuild's package.json script rewrite (`android`/`ios` → `expo run:*`) was reverted; no `android/` left in repo |
| `npx expo export --platform android --output-dir dist-verify` | exit 0; Android bundle `_expo/static/js/android/entry-a5b0ec48c009bcdb2f1d6346a12e4485.hbc` (2.9 MB, 1220 modules); `dist-verify` removed |
| `find assets -iname '*.sqlite*' -o -iname '*.db'` | no matches (no Bible text bundled; NIV sample referenced only by tests) |
| `grep -rn "WebView\|innerHTML\|dangerouslySetInnerHTML" app src` | no matches |

## Deviations / notes

1. **SHA-256 method:** native `File.digest('SHA-256')` via the new expo-file-system object API
   (streaming, no full-file JS buffer). `expo-crypto` is installed per the brief but not called.
2. **S3 day-178 typo** is recorded as a range flag `source_separator_typo` (and QA/reader note), not a
   fatal parser issue, so the day resolves cleanly with 0 issues; the reader shows a note.
3. **Standalone single-chapter books** are modelled as chapter-1 whole-chapter ranges
   (`startChapter: 1, endChapter: 1, verses null`) with flag `whole_book` — matches MyBible's
   single-chapter book numbering (Obadiah 380 etc.).
4. **QA validation semantics:** range validation checks start/end endpoints, start ≤ end, chapter
   presence, and contiguous verse coverage (missing verse mid-range); with the NIV sample all 711
   days validate. Footnotes/markup `<pb/>` don't affect counts because counts are row-based.
5. **No Android SDK/emulator/device on host** — UI/device paths (picker, File API, expo-sqlite open,
   prebuild manifest) verified by strict typecheck, 160 Node/vitest tests, `expo config`, throwaway
   prebuild, and Android Metro export only. Device QA is T5.
6. `bible_range` table remains unused (reader parses bundled `bible_ref` and queries the module
   directly); not required by the T2 brief.
7. Test suite wall time is ~30 s on this host due to `node:sqlite` fixture creation/integrity checks;
   per-test timeout raised to 30 s in `vitest.config.mts`.
8. Temporary/prebuild dirs removed; `android/` and `dist-verify/` are not in the repo. No files
   outside `/home/ubuntu/workspace/lampstand/` were modified (scratch probes were in the Hermes
   scratch cache only).

---

# Lampstand — T3 Build Notes (M3 SOP EPUB import + reader)

Date: 2026-12-31 · Profile: `coding` · Task: `t_3e5e6436` (board `sop-bible-app`)
Scope: EPUB zip/package validation, pure XHTML paragraph parser, SOP ref parser + resolver
(page-present letter rule + edge rules), import pipeline + persistence/multi-edition rebuild,
QA report, SOP reader + import/QA/Settings UI.

Note: the `opencode` CLI is not installed on this host (`opencode: command not found`), so the
work was implemented directly with Hermes file tools rather than delegated.

## Dependencies added

`npm install --save-exact fflate@0.8.4 fast-xml-parser@5.12.2` (exact pins in `package.json` +
lockfile; no `jszip`, no DOM/WebView libs). `fast-xml-parser` v5 removed the v4 `ignoreDTD`
option; the equivalent safe setting used everywhere is `processEntities: false` (never resolves
DTD/external entities), plus `XMLValidator.validate` before parsing and an explicit
`/<!ENTITY\b/i` rejection (`epub_unsafe_xml`). `app.json` untouched:
`android.allowBackup: false`, `android.blockedPermissions: ["android.permission.INTERNET"]`.

## Files added

### Core modules (pure / Node-testable unless noted)
- `src/import/epubZip.ts` — zip central-directory validation **before any inflation**
  (EOCD/central-directory parser; limits: file ≤ 200 MB, ≤ 5,000 entries, per-entry ≤ 60 MB,
  total ≤ 400 MB, ratio ≤ 150:1; first entry `mimetype` stored and exactly
  `application/epub+zip`; traversal names `/`, `\`, drive letters, `..`; encryption flag bits
  `0x0001`/`0x0040` and `META-INF/encryption.xml`; ZIP64/multi-disk rejected as corrupt).
  `loadEpubPackage` parses `container.xml` → OPF metadata/manifest/spine (hrefs resolved
  relative to the OPF dir, escaping/absolute/remote hrefs rejected, spine idrefs must exist in
  the manifest), `page-map.xml` labels in document order, inflates only `container.xml` + OPF +
  spine XHTML + page-map (never unreferenced entries, never a bomb, nothing to disk), rejects
  XML entity declarations and documents without page markers (`epub_no_pagebreaks`).
- `src/parsers/epubParser.ts` — `parseEpubPackage(pkg)` → `EpubIndex`
  `{paragraphs, chapters, pageLabels, introPages, introPagesValidated, skippedDocs}`; skips
  cover/titlepage/toc/aboutbook; tokenizes `<p>`, `h1`–`h4` (chapter tracked for h1–h3) and
  `epub:type="pagebreak"` spans in document order via fast-xml-parser `preserveOrder`;
  strips marker text, handles `<br/>` → newline, entity decode once, skips script/style
  subtrees, skips empty/marker-only paragraphs, tracks page at first/last text (mid-paragraph
  page breaks), builds the page-present lookup for `para_index_on_page`/`letter`, derives
  `introPages` from paragraphs under the `Introduction` heading (PP 19–28), page-map order
  authoritative with inline marker fallback (never numeric-sorted: MB `vi…ix, 1…`). Exports
  `buildPagePresentLists`, `SKIP_DOC_BASENAMES`, `EpubParseError`.
- `src/parsers/xmlText.ts` — single-pass entity decoder (predefined/numeric only; custom
  entities never expanded), page-label normalization, paragraph text normalizer, letter
  index/format helpers, roman numeral parser.
- `src/parsers/sopRefParser.ts` — all ref forms: `33-39a`, `39b-43`, `347b`, `660a, b`,
  `713b, c`, `302c, d`, `DA 313c-e`, `Introduction xiii-xvii,b`, `Introduction xvii, c-xxii`,
  page-list `MB vii, viii, 1-5` (start `vii` → end `5`), multi-span `;`; each span carries
  `book`, `intro`, start/end page specs (numeric/roman + letter), `flags`
  (`letter_list` / `same_page_letter_range` / `page_list` / `intro`) and named errors
  (`missing_book`, `unknown_book`, `unparseable_range`).
- `src/parsers/sopResolver.ts` — `buildSopBookLookup` + `buildSopLookup` (per-book / combined
  lookup: page-map label order, page-present `byPage`, `introPages`), `resolveSopRef(raw, lookup)`
  → `{resolved, spans:[{book, rawSpan, intro, resolved, startSeq, endSeq, startPage, endPage, issues}]}`.
  Implements defaults (no start letter → first present; no end letter → last present), clamps
  (`end_letter_missing_clamped_page_last`, `start_letter_missing_clamped_next_page`), empty-page
  walks (`no_paragraph_on_page`, `unresolved_no_paragraph_after_start` /
  `unresolved_no_paragraph_before_end`), `out_of_range_page`, `start_after_end` → unresolved,
  `intro_page_out_of_range`, `book_not_available`, unknown/unparseable refs. Intro roman pages
  map through `roman − 13` → `introPages` index (only when `intro` is set); MB roman labels are
  literal. Issues carry `severity: 'issue' | 'note'` (notes: `letter_list`,
  `same_page_letter_range`, `page_list`, `intro_alias`); `spanHasIssue`, `spanHasClamp`,
  `parseSopIssuesJson`, `formatSopIssue`.
- `src/repositories/sopRepository.ts` — `sop_book` CRUD/active selection (`is_active` per code),
  chunked paragraph inserts, stored range read/delete/insert, lookup metadata in `meta`
  (`sop_lookup_v1:<book_id>` = page-map label order + per-paragraph end pages),
  `loadSopBookIndex` / `loadActiveSopLookup` (rebuilds the resolver lookup from the DB).
- `src/import/importEpub.ts` — Node-testable `importSopFromPath` (extension check → size → copy
  to temp `.importing` → hash → validate → parse → infer code (explicit pick → file-name token
  → OPF title) → duplicate check `(code, sha256)` → move to final name → one transaction:
  deactivate other editions of the code, insert `sop_book` (`is_active=1`), `sop_paragraph`
  rows, lookup meta, rebuild `sop_range` for every affected day) and `rebuildSopRanges`,
  `setActiveSopEdition` (flag switch + rebuild in one transaction), `SOP_REJECT_MESSAGES`,
  `inferSopCodeFromFileName/Title`, `sanitizeSopFileName`, device helpers `pickSopFile`,
  `createDeviceEpubAdapter` (new `File/Directory/Paths` API: `bytes()`, `digest('SHA-256')`),
  `importPickedSopFile`. Every rejection deletes its copy/temp and registers nothing.
- `src/import/sopQa.ts` — `buildSopQaReport(db, plan)`: per-day QA from stored `sop_range`
  rows (or plan fallback when no edition yet), resolved/unresolved/issue counts, anchor
  adjustments with clamp messages, notes, per-book coverage (union of resolved seq intervals)
  and page range (from stored page labels, e.g. MB `vi–152`), `listSopQaIssueDays`,
  `listSopQaAllDays`.
- `src/import/sopReader.ts` — `loadSopReaderDay(db, plan, section, day)`: reader data access;
  per-span status `ok` / `unresolved` / `missing_book`, paragraphs from `sop_paragraph` for
  `start_seq..end_seq`, issues/notes, `anchorAdjusted`, active edition info.
- `src/state/appStore.ts` — added `sopRevision` / `bumpSopRevision`.

### UI
- `app/import/sop.tsx` — choose EPUB, named rejection banner (reason + message + detail),
  book-code picker when inference fails (PP/PK/SC/DA/MB/COL), imported editions with active
  radio + metadata, import QA summary (days resolved/unresolved/issue, spans, coverage per book,
  per-day issue list with clamp notes), link to full QA.
- `app/import/sop-qa.tsx` — full per-day QA list (FlatList, All days / Issues only filters,
  OK / Adjusted / Unresolved pills, issue + note lines, span counts), link to manage EPUBs.
- `app/reading/sop/[section]/[day].tsx` — SOP reader: per-span card (book title, raw span,
  pages, chapter headings, page label + paragraph text, RN `<Text>` only), "Anchor adjusted"
  note with clamp detail, unresolved error card with raw ref + issues, missing-book card
  ("Import the PP EPUB to read this" + import button), empty/no-reading states, retry.
- `app/day/[section]/[day].tsx` — SOP card is now a Pressable navigating to the SOP reader.
- `app/(tabs)/settings.tsx` — Spirit of Prophecy card (active editions, Import SOP EPUBs, SOP QA
  links); "later milestones" list now only Calendar + Backup.
- `app/_layout.tsx` — Stack entries for `reading/sop/[section]/[day]`, `import/sop`,
  `import/sop-qa`.

### Tests (new; all in `tests/`)
- `tests/helpers/epubFixture.ts` — in-test EPUB archive builder (fflate `zipSync`) + flag-bit
  patcher + small paragraph-book builder.
- `tests/epub-zip.test.ts` (18) — valid synthetic + real `en_PP.epub` control; every limit
  (`epub_too_large`, too many entries with a real 5,001-entry archive, per-entry, total,
  ratio bomb), traversal names, encrypted flag bits + `encryption.xml`, bad mimetype
  (content/compressed/not-first), billion-laughs (rejected `epub_unsafe_xml`, <2 s, custom
  entity never expanded), no pagebreaks, href escapes/remote/spine idref, missing container,
  non-zip, truncated; script-tag/onload/onerror fixture parsed as plain text only; all named
  rejection messages present.
- `tests/epub-parser.test.ts` (12) — mid-paragraph page breaks, marker-only paragraph skipped
  while page advances, h1–h3 chapter tracking + h4 ignored, `<br/>` + single-pass entity
  decode, skip docs, MB page-map order, intro pages + validation, inline fallback without
  page-map, marker label from title/id/visible text, `epub_no_pagebreaks`, invalid XHTML →
  `EpubParseError('epub_invalid_xml')`.
- `tests/sop-ref-parser.test.ts` (7) — every ref form (basic, letter lists, same-page letter
  ranges, intro, MB page-list, multi-span, lowercase book, unknown/malformed, roman parser).
- `tests/sop-resolver.test.ts` (16) — page-present lookup, defaults, both clamp paths, empty
  page walks both directions, no-paragraph-before/after unresolved, out-of-range, start>end,
  unknown/missing book, MB literal roman + page-list, intro alias + out-of-range + literal roman
  without `Introduction`, multi-span combined lookup, notes (`letter_list`,
  `same_page_letter_range`, `page_list`, `intro_alias`), single-book lookup arg.
- `tests/sop-golden.test.ts` (4) — real six EPUBs + bundled `assets/plan/plan.json`: parse
  counts, S1/S2/S3 golden resolution, day 70, day 143 PK, intro days 1–2.
- `tests/sop-import.test.ts` (8) — filename helpers/code inference; synthetic PP import
  persistence (book, paragraphs, lookup meta, ranges, clamp/unresolved issues, progress
  untouched); second edition + active switch + rebuild + duplicate + progress preserved;
  unknown-code picker flow (reject → pick code → import); mixed-book day `DA …; MB …` pending
  then resolved; every rejection path leaves zero rows and zero files; real `en_PP.epub` against
  the bundled plan (208 ranges, intro days 1–2, S1 QA 208/208 ok, coverage 2,330/2,368).
- `tests/sop-reader.test.ts` (1) — reader data access before import (missing_book), after
  import (paragraphs/page labels/letters, clamp note, unresolved, missing other book, no-reading
  day), after second edition + switch back.
- `tests/sop-db-golden.test.ts` (1) — imports all six real EPUBs into SQLite and re-checks the
  full golden through persistence + QA (8,934 paragraphs, 693 range rows, issue days 2:172 and
  3:170, coverage/page ranges per book).

## Golden resolution results (verified by tests, real EPUBs + bundled plan)

| Section | SOP days | Resolved | Issue days | Spans | Coverage (distinct paragraphs) |
|---|---:|---:|---:|---:|---|
| S1 (PP) | 208 | 208/208 | 0 | 208 | PP 2,330 / 2,368 (seq 6–2335) |
| S2 (PK) | 201 | 201/201 | 1 (day 172 `PK 463c-e`, end clamp, page 463 has a–d) | 201 | PK 2,001 / 2,025 |
| S3 (SC/DA/MB/COL) | 260 | 260/260 | 1 (day 170 `COL 160-165d`, end clamp, page 165 has a–c) | 284 | SC 276/282 · DA 2,693/2,701 · MB 415/421 · COL 1,111/1,137 |

- S1 intro days 1–2: day 1 → seq 6–16 (pages 19–23), day 2 → seq 17–31 (page 23c–28) via the
  `xiii–xxii` ↔ 19–28 alias (flag `intro_alias` note).
- S2 day 143 `PK 405c-406` → one paragraph (seq 1120; pages 405–406, "For more than a decade…").
- S3 day 70 `DA 298-299c; MB vii, viii, 1-5` → 2 spans: DA 298→299; MB start page `vii` → end
  page `5` (page-list note, literal roman labels).
- S3 spans = 284; SOP days total 669; with all six imported: QA OK 667, issue days 2, unresolved 0.
- EPUB parse counts: PP 2,368 paras / 747 labels (18–764) / 76 chapters / intro 19–28;
  PK 2,025 / 724; SC 282 / 121; DA 2,701 / 818; MB 421 / 156 (labels start `vi, vii, viii, ix, 1…`);
  COL 1,137 / 414.

## Rejection reasons (named, user-visible)

Required: `epub_too_large`, `epub_too_many_entries`, `epub_entry_too_large`,
`epub_total_too_large`, `epub_ratio_exceeded`, `epub_bad_mimetype`, `epub_encrypted`,
`epub_traversal_path`. Also: `epub_no_pagebreaks`, `epub_not_zip`, `epub_corrupt`,
`epub_no_container`, `epub_bad_opf`, `epub_bad_href`, `epub_unsafe_xml`, `epub_invalid_xml`
(zip/package/parse) and `sop_unsupported_file`, `sop_file_unreadable`, `sop_write_failed`,
`sop_unknown_book_code`, `sop_invalid_book_code`, `sop_import_failed` (import). Messages in
`EPUB_REJECT_MESSAGES` / `SOP_REJECT_MESSAGES`; the import screen shows message + reason + detail.

Security fixtures proven in `tests/epub-zip.test.ts` and `tests/sop-import.test.ts`:
`epub-bomb` (2 MB zeros deflate → ratio > 150 → `epub_ratio_exceeded`),
`epub-5001-files` (real 5,001-entry archive → `epub_too_many_entries`),
`epub-traversal-path` (`../../../sdcard/x.xhtml`, `/etc/passwd`, `OEBPS\..\..\evil.xhtml` →
`epub_traversal_path`), `epub-encrypted` (GP flag 0x0001 and 0x0040 on an entry + separate
`META-INF/encryption.xml` → `epub_encrypted`), `epub-bad-mimetype` (content, compressed,
not-first), `epub-billion-laughs` (DTD `<!ENTITY>` chain → `epub_unsafe_xml`, <2 s, no
expansion), `epub-script-tags` (`<script>`, `onload=`, `<img onerror=>` never appear in the
index; paragraphs are plain text). Valid control: real `en_PP.epub` and the six goldens.

## Commands run and results (from `/home/ubuntu/workspace/lampstand`)

| Command | Result |
|---|---|
| `npm install --save-exact fflate@0.8.4 fast-xml-parser@5.12.2` | exit 0; exact pins in `package.json` + lockfile |
| `npm run typecheck` / `./node_modules/.bin/tsc --noEmit` | exit 0, no diagnostics |
| `npm test` (`vitest run`) | exit 0; **18 files, 227 tests passed (227)** = 160 existing + 67 new |
| `npm run check:plan` | exit 0; S1 247 Bible / 208 SOP; S2 245 / 201; S3 219 / 260; fingerprint unchanged `2e0acfc2…4953` |
| `npx expo export --platform android --output-dir dist-verify` | exit 0; `Android Bundled 6636ms node_modules/expo-router/entry.js (1273 modules)`, `_expo/static/js/android/entry-a7cf8bbde8bda107c42d641dcd9ace8d.hbc` (3.3 MB), 26 assets; `dist-verify` removed afterwards |
| `grep -rn "console\.\(log\|debug\|info\|warn\|error\)" src app` | no matches |
| `grep -rn "WebView\|innerHTML\|dangerouslySetInnerHTML" app src` | no matches |
| `grep -n "allowBackup\|blockedPermissions\|INTERNET" app.json` | `allowBackup: false`; `blockedPermissions: ["android.permission.INTERNET"]` intact |
| `grep -n "fflate\|fast-xml-parser\|jszip" package.json package-lock.json` | only fflate 0.8.4 + fast-xml-parser 5.12.2; no jszip |

New-test counts per file: epub-zip 18, epub-parser 12, sop-ref-parser 7, sop-resolver 16,
sop-golden 4, sop-import 8, sop-db-golden 1, sop-reader 1 (67 new).

## Deviations / notes

1. **`fast-xml-parser` v5 has no `ignoreDTD`** — replaced with `processEntities: false` +
   `XMLValidator.validate` + explicit rejection of any XML containing `<!ENTITY`
   (`epub_unsafe_xml`). Custom entities are never expanded; numeric/predefined entities are
   decoded once by our own helper.
2. **Schema unchanged** (`001_init.sql` untouched; `tests/db.test.ts` still asserts the v1
   tables/indexes/one migration). The v1 `sop_paragraph` table stores only the start page
   (`page_label`), but the page-present lookup needs the page-map label order (including empty
   pages) and each paragraph's end page to rebuild `sop_range` from the DB (active-edition
   switch, mixed-book days). That derived data is stored in `meta` as
   `sop_lookup_v1:<book_id>` JSON in the same transaction as the paragraphs; it is rebuilt from
   the EPUB on import. Fallback reconstruction from paragraph labels is used if the meta row is
   missing.
3. **New import becomes the active edition** for its code (previous edition of that code is set
   inactive; both editions' paragraphs/files are kept). Switching the active radio calls
   `setActiveSopEdition`, which flips flags and rebuilds all days referencing that code in one
   transaction. Re-importing the same file (same code + sha256) is a duplicate: nothing is
   written, the current active edition is unchanged.
4. **`sop_book.file_name`** stores the app-private stored file name (sanitized from the original,
   with a `-<sha8>` suffix on a name collision); `title` is the OPF title (fallback to the book
   title), `epub_title` is the OPF `dc:title`. `page_min`/`page_max` are numeric label bounds
   (MB 1–152); the QA page range uses the first/last stored page labels (MB `vi–152`).
5. **Unreferenced zip entries** are validated by header (names/sizes/ratio/encryption) but
   never decompressed; the archive is not rejected merely for containing extra metadata
   entries. ZIP64/multi-disk archives are rejected as `epub_corrupt` (limit 200 MB).
6. **`startPage`/`endPage` in resolver results are effective anchor pages** (after intro alias,
   empty-page walk and start-letter clamp); the requested page/letter and clamp target are in
   the issue details.
7. **QA issue days** count only `severity: 'issue'` entries; `letter_list`,
   `same_page_letter_range`, `page_list`, `intro_alias` are notes and do not make a day an
   issue day. A day without a stored range (no edition imported for its spans) is reported
   unresolved with `book_not_available` (the QA screens label these as awaiting an imported
   book).
8. **No device/emulator on host** — verification is strict typecheck, 227 headless tests
   (including real-EPUB golden + SQLite persistence/rebuild), `check:plan`, and the Android
   Metro export. Picker/File API paths on device are T5 QA.
9. `data-source/`, `assets/plan/plan.json` and all files outside `/home/ubuntu/workspace/lampstand/`
   were not modified; no EGW text is bundled (only the plan in `assets/`); test fixtures are
   generated in memory or read from the attachments directory at test time.

## File inventory (T3 additions)

```
app/import/sop.tsx
app/import/sop-qa.tsx
app/reading/sop/[section]/[day].tsx
src/import/epubZip.ts
src/import/importEpub.ts
src/import/sopQa.ts
src/import/sopReader.ts
src/parsers/epubParser.ts
src/parsers/sopRefParser.ts
src/parsers/sopResolver.ts
src/parsers/xmlText.ts
src/repositories/sopRepository.ts
tests/epub-zip.test.ts
tests/epub-parser.test.ts
tests/sop-ref-parser.test.ts
tests/sop-resolver.test.ts
tests/sop-golden.test.ts
tests/sop-import.test.ts
tests/sop-db-golden.test.ts
tests/sop-reader.test.ts
tests/helpers/epubFixture.ts
```

Modified: `app/(tabs)/settings.tsx`, `app/_layout.tsx`, `app/day/[section]/[day].tsx`,
`src/state/appStore.ts`, `package.json`, `package-lock.json`, `BUILD-NOTES.md`.

---

# Lampstand — T4 Build Notes (M4 Calendar + M5 Backup)

Date: 2026-12-31 · Profile: `coding` · Task: `t_3549ae26` (board `sop-bible-app`)
Scope: calendar month grid + date detail + history log; progress-only backup export/import with
strict validation, merge/replace modes and safety copies; Settings/route wiring.

Note: the `opencode` CLI is not installed on this host (`opencode: command not found`), so the
work was implemented directly with Hermes file tools rather than delegated.

## Dependencies added

`npx expo install expo-sharing` → `expo-sharing ~58.0.25` (lockfile updated; `app.json` plugins
now `["expo-router", "expo-sqlite", "expo-sharing"]`; `allowBackup: false` and
`blockedPermissions: ["android.permission.INTERNET"]` unchanged). No `react-native-calendars`,
no `zod` — the month grid and the validator are hand-rolled.

## Files added (T4)

```
app/backup.tsx                 (export + import UI: pick, preview, merge/replace confirm, result)
app/history.tsx                (full check/uncheck event log, newest first, FlatList + section filter)
src/domain/calendar.ts         (pure helpers: buildCompletionBuckets, groupEventsByLocalDate, monthGrid, ...)
src/backup/types.ts            (backup format types + caps/constants)
src/backup/validateBackup.ts   (strict hand-rolled validator, named rejection reasons, proto-pollution scan)
src/backup/exportBackup.ts     (buildBackupPayload, serializeBackup, deviceId, counts)
src/backup/backupFiles.ts      (BackupFileAdapter, safety-copy writer + pruning to last 3, filenames)
src/backup/importBackup.ts     (merge / replace import, dedupe, source hash comparison)
src/backup/deviceBackupFiles.ts (expo-file-system / document-picker / sharing device helpers)
tests/calendar.test.ts         (20 tests)
tests/backup-export.test.ts    (11 tests)
tests/backup-validate.test.ts  (31 tests)
tests/backup-import.test.ts    (26 tests)
tests/helpers/backupFixtures.ts (Node SQLite setup + NodeBackupFileAdapter over temp dirs)
```

Modified: `app/(tabs)/calendar.tsx` (placeholder replaced), `app/(tabs)/settings.tsx` (Backup &
History links; About/Credits/Bible/SOP links untouched), `app/_layout.tsx` (backup + history
screens), `src/repositories/progressRepository.ts` (`listEventsForSection`, `listAllEvents`),
`package.json`, `package-lock.json`, `app.json`, `BUILD-NOTES.md`.

## Calendar (M4)

- Custom Monday-first month grid (no calendar dependency): month header with ‹ / ›, Today button,
  weekday row Mon–Sun, 7-column week rows with local date keys; dates with completed days are
  shaded by count (1 / 2 / 3+ intensity), today outlined, selected date bordered. Prev/next month
  via `shiftMonth`; tapping a date selects it; default selected date and month = today's local
  date. Section selector reuses `SectionSelector` and the persisted app-wide `activeSection`
  (`meta.active_section`), so each section's calendar is independent.
- Local dates are derived at render time from `progress.day_completed_at` with
  `toLocalDateKey` (device `Intl` timezone); nothing local is stored. `buildCompletionBuckets`
  and `groupEventsByLocalDate` accept an explicit IANA timezone for tests.
- Date detail panel: completed plan day(s) on that local date with local timestamps + every
  check/uncheck event recorded that date (section events grouped by local date of `at`), each row
  opening `app/day/[section]/[day].tsx`; multiple events, uncheck events and empty dates handled.
- History (`app/history.tsx`, linked from calendar header and Settings): full event log across all
  sections newest-first (`ORDER BY at DESC, id DESC`) with Section/Day, Bible/SOP, check/uncheck
  and local timestamp; All / Section 1–3 filter; FlatList; empty state; loading/error + retry.
- Loading/error states visible on the calendar; FlatList pull-to-refresh; reloads on focus and on
  `progressRevision` bumps. Calendar state survives tab switches (tab screens stay mounted;
  section is in the zustand store).
- Timezone tests cover UTC vs Australia/Adelaide ACDT (summer) and ACST (winter), DST spring
  forward / fall back, 23:30 UTC landing on the next Adelaide local date, midnight boundaries,
  Feb leap/4-week/6-week month grids, labels and invalid inputs.

## Backup format + export (M5)

- Payload exactly as briefed: `schemaVersion: 1`, `exportedAt`, `app {name:"lampstand", version:"0.1.0"}`,
  `deviceId`, `planFingerprint`, `progress[] {section, day, bible_done_at, sop_done_at,
  day_completed_at, updated_at}`, `events[] {section, day, category, action, at}`, `settings
  {activeSection, activeBibleSha256}`, `sources {bible: {fileName, sha256, translation} | null,
  sop: [{code, title, sha256, fileName, importedAt}]}`. (The brief's progress row includes
  `day_completed_at`; the plan §4.6 example omitted it — the brief is followed.)
- Progress ordered `(section, day)`; events chronological (`at ASC, id ASC`) for deterministic
  output; pretty JSON with trailing newline.
- `deviceId` generated once and stored in `meta.device_id` (global `crypto.randomUUID` → expo-crypto
  `randomUUID` → Math.random UUID fallback); reused while it matches `^[A-Za-z0-9_-]{1,64}$`,
  regenerated if missing/invalid.
- `sources.bible` = active Bible module (or null); `sources.sop` = **active edition per imported
  code** (`listActiveSopBooks`), not older inactive editions.
- No book text: only progress/events/settings/source metadata. Export never touches
  `sop_paragraph.text`, `stored_path`, `schema_info_json`; tests insert a distinctive SOP paragraph
  and assert the serialised backup excludes it and no key named text/verse(s)/paragraph(s)/
  content/stored_path exists anywhere.
- Device export: build → `Paths.cache/lampstand-backup-<stamp>.json` → `expo-sharing.shareAsync`
  (`application/json`, UTI `public.json`). When `isAvailableAsync()` is false the UI shows
  "Sharing is not available on this device. Backup saved at: <path>"; the path is always displayed
  in the result box. Errors surface in the export card.
- Optional P1 trailing `sha256` checksum: **not implemented** (documented choice). Validation is
  structural; no checksum key is written and an extra top-level `sha256` is rejected as an unknown
  field.

## Backup import (M5)

- Pick via `expo-document-picker` (`*/*`, `copyToCacheDirectory: true`); size checked before read
  (and passed to validation); cap **5 MB** (`5242880` bytes). Validator never throws; returns
  `{ok:false, reason, message, detail?}`.
- Strict validation (hand-rolled, no zod):
  - key scan for `__proto__` / `constructor` / `prototype` at every depth before reading fields;
    validated payload is rebuilt field-by-field into fresh objects (parsed JSON never spread);
  - `schemaVersion` must be integer 1; `> 1` → `backup_future_schema` with message
    "This backup was made by a newer version of Lampstand (schemaVersion N). Update the app to
    import it."; `< 1` → `backup_unsupported_schema`;
  - exact key sets at every known object level: unknown keys rejected (`backup_unknown_field`),
    missing keys `backup_missing_field` — strict on nested objects too;
  - caps: progress ≤ 780, events ≤ 20000, SOP sources ≤ 64 (named reasons + lengths in detail);
  - fields: section int 1–3, day int 1–260, category bible|sop, action check|uncheck; strings
    capped; `deviceId` `^[A-Za-z0-9_-]{1,64}$`; `planFingerprint`/sha256 64 hex (hashes normalised
    lowercase); `app.name` must be `lampstand`; timestamps must be ISO-8601 strings with valid
    calendar date/time (no `"NaN"`, no invalid dates, no missing zone) and UTC year 2000–2100;
    progress nullable ISO fields accept `null` only; `updated_at` required; duplicate
    `(section, day)` progress rows rejected; `translation` may be null.
  - Named reasons (25): `backup_too_large`, `backup_invalid_json`, `backup_not_object`,
    `backup_proto_pollution`, `backup_unknown_field`, `backup_missing_field`, `backup_wrong_type`,
    `backup_future_schema`, `backup_unsupported_schema`, `backup_bad_app`, `backup_bad_id`,
    `backup_bad_fingerprint`, `backup_bad_hash`, `backup_bad_timestamp`,
    `backup_too_many_progress`, `backup_too_many_events`, `backup_too_many_sources`,
    `backup_bad_section`, `backup_bad_day`, `backup_bad_category`, `backup_bad_action`,
    `backup_duplicate_progress`, `backup_field_too_long`, `backup_safety_copy_failed`,
    `backup_import_failed` (messages in `BACKUP_REJECT_MESSAGES`; UI shows message + reason code +
    detail + "Your progress was not changed.").
- **Merge** (default): per `(section, day)` in the file, current and imported are combined
  category-wise with `laterTimestamp` (latest non-null wins; null never clears a timestamp);
  `updated_at` = later of the two; `day_completed_at` recomputed via `computeDayCompletedAt`;
  timestamps for categories absent from `plan_day` are dropped with a warning. Imported-only days
  are inserted; current-only days untouched. Events inserted only when
  `(section, day, category, action, at)` is not already present (timestamp compared at ms
  precision), so re-importing the same backup adds 0 events.
- **Replace**: requires `Alert` confirmation ("Replace N days of your progress with M days from
  this file? This cannot be undone. A safety copy of your current progress will be saved first
  (the last 3 are kept)."); only on confirm writes the safety copy first — same export JSON
  format to `<Paths.document>/safety-copies/backup-<ISO stamp>.json` — prunes to the **last 3**
  (name-sorted, oldest deleted), then deletes `progress` + `progress_event` and inserts the
  imported rows in one transaction (`day_completed_at` recomputed, events deduped and inserted
  chronologically). Safety copy failure aborts with `backup_safety_copy_failed` and no DB change.
- Settings after import: `active_section` set to the file's valid `activeSection`;
  `activeBibleSha256` only **compared** — never changes `active_bible_id`. Source hash checks:
  missing Bible sha in `imported_bible` or missing `(code, sha256)` in `sop_book` are listed as
  "Re-import these files to read: …"; restore still succeeds. Plan fingerprint mismatch adds a
  warning but still applies rows by section/day.
- Summary shown: days in backup (before → after), events inserted/skipped/total, active section
  applied, safety copy path (replace), re-import list, warnings. After success the UI bumps
  `progressRevision` and updates the store's active section.
- UI: `app/backup.tsx` linked from Settings ("Backup & restore — export / import progress");
  `app/history.tsx` linked from Settings and the calendar detail header.

## Tests (new, all in `tests/`)

- `tests/calendar.test.ts` (20) — buckets with UTC/Adelaide ACDT/ACST/DST boundaries, 23:30 UTC
  next-local-day, multiple completions per date, event grouping order, monthGrid Dec 2026 /
  leap Feb 2024 / 4-week Feb 2027 / 6-week Aug 2026 / every month 2025–2027 alignment contiguous,
  invalid inputs, shiftMonth, daysInMonth, labels, parseDateKey, todayLocalDateKey, intensity.
- `tests/backup-export.test.ts` (11) — envelope shape, deviceId generation/persist/regen,
  progress+events ordering/derivation, active source metadata (inactive SOP edition excluded),
  empty DB, deterministic serialisation, no-book-text assertions (paragraph text + forbidden
  keys + no stored path), countBackupTotals.
- `tests/backup-validate.test.ts` (31) — valid payload fresh-object rebuild, hash lowercase,
  caps at exact limit (780 rows, 64 SOP), 5 MB simulated and computed, JSON/non-object, future
  schema 2/3/99 message, schema 0/string/float/missing, every missing top-level field, unknown
  top-level and nested fields, app metadata, deviceId/fingerprint, prototype pollution at root
  and nested (`__proto__`, `constructor`, `prototype`) with no `Object.prototype` pollution,
  progress wrong types/bounds/duplicates/bad timestamps, events wrong fields/limits/timestamps,
  settings/sources checks, timestamp helper, utf8ByteLength, message table.
- `tests/backup-import.test.ts` (26) — export→wipe→replace import round-trip identical
  progress/events + activeSection; merge newer-wins per category; older/null import does not
  overwrite; imported-only day + absent-category timestamp dropped + day_completed_at recomputed;
  merge twice no duplicate events; unrelated days untouched; safety copy written before replace
  and validates as current progress; retention of last 3 (and pruning); safety-copy failure aborts
  with no change; replace requires adapter/baseDir; replace recomputes day_completed_at; missing
  source list + restore succeeds; existing hashes + active Bible not changed; fingerprint warning;
  fixtures `backup-proto-pollution`, `backup-huge-arrays` (events + progress), `backup-future-schema`
  (2/99), `backup-bad-timestamps` (`NaN`, invalid, out-of-range), missing fields, wrong types,
  >5 MB, invalid JSON — all rejected with named reason and unchanged DB snapshot.

## Commands run and results (from `/home/ubuntu/workspace/lampstand`)

| Command | Result |
|---|---|
| `npx expo install expo-sharing` | exit 0; `expo-sharing ~58.0.25` added; plugin appended to `app.json` |
| `npm run typecheck` (`tsc --noEmit`) | exit 0, no diagnostics |
| `npm test` (`vitest run`) | exit 0; **22 files, 315 tests passed (315)** = 227 existing + 88 new |
| `npm run check:plan` | exit 0; S1 247/208, S2 245/201, S3 219/260; fingerprint unchanged `2e0acfc2…4953` |
| `npx expo export --platform android --output-dir dist-verify` | exit 0; `Android Bundled 7976ms node_modules/expo-router/entry.js (1293 modules)`, `_expo/static/js/android/entry-0018d3b3cbb2049a245f8eb8608a08a0.hbc` (3.4 MB), 26 assets; `dist-verify` moved out of the repo afterwards |
| `grep -rn "console\.\(log\|debug\|info\|warn\|error\)" src app` | no matches |
| `grep -rn "WebView\|innerHTML\|dangerouslySetInnerHTML" app src` | no matches |
| `grep -n "allowBackup\|blockedPermissions\|INTERNET" app.json` | `allowBackup: false`, `blockedPermissions: ["android.permission.INTERNET"]` intact |

## Deviations / notes

1. **No `opencode` CLI on host** — implemented directly with Hermes file tools (same as T3).
2. **Optional P1 backup checksum not implemented** — no trailing `sha256` field; strict structural
   validation instead. Extra top-level fields are rejected.
3. **Validation is strict at every object level** (top-level, app, progress/event rows, settings,
   sources, sop entries): unknown keys are rejected, not ignored. Future formats must bump
   `schemaVersion` (and will get the newer-version message).
4. **`day_completed_at` included in export progress rows** per task brief (plan §4.6 example
   omitted it). Import recomputes it from category timestamps and plan-day presence, so a stale
   value in a hand-edited file is corrected.
5. **`sources.sop` exports active editions per code only**; inactive older editions are not
   listed (documented choice in the brief).
6. **Replace safety copies live at `Paths.document/safety-copies/backup-<ISO>.json`** and keep the
   last 3 by filename sort (fixed-width UTC stamp). Existing copy names get `-2`, `-3` suffix.
7. **Source hash check is membership-only**: active Bible sha must exist in `imported_bible`;
   each SOP `(code, sha256)` must exist in `sop_book`. It does not switch the active Bible/SOP
   edition; missing entries surface in "Re-import these files to read".
8. **Calendar is custom** (no `react-native-calendars`); Monday-first weeks; grid padding cells
   are blank. Calendar month/selected-date state is local component state (kept across tab
   switches because tab screens stay mounted); section uses the shared store.
9. **No device/emulator on host** — verification is strict typecheck, 315 headless tests (incl.
   Node SQLite integration + temp-dir safety copies), `check:plan`, and Android Metro export.
   Picker/share-sheet/Alert flows are device QA in T5.
10. No files outside `/home/ubuntu/workspace/lampstand/` were modified; no network calls, no
    WebView, no content logging; `dist-verify` is not in the repo.

---

# Lampstand — T5 Build Notes (M6 release APK)

Date: 2026-12-31 · Profile: `coding` · Task: `t_1345e8f3` (board `sop-bible-app`, attempt 3 / run 10)
Scope: release build configuration, signing, icons/splash, signed release APK, manifest/aapt/signature
verification, README + install notes. No app behaviour or plan data changed.

## Result

| | |
|---|---|
| APK | `/home/ubuntu/workspace/lampstand/dist/lampstand-v0.1.0-release.apk` |
| Size | **31,658,646 bytes** (30.20 MiB) |
| SHA-256 | **`8e8c474d81aa0793c058ed3f9c35a3efc7c4b27cb980d4ed2e80af435260cf69`** |
| Checksums | `dist/SHA256SUMS.txt` (`sha256sum -c` → `lampstand-v0.1.0-release.apk: OK`) |
| Package / version | `com.lampstand.app` · versionName `0.1.0` · versionCode `1` |
| SDK | minSdk 24, targetSdk 36, compileSdk 37 |
| ABI | `arm64-v8a` only |
| Signing | APK Signature Scheme v2, key `lampstand` (RSA 2048), cert SHA-256 `1e5563757fd49185433944d083dcb4faf3d6ad986417582453629b3e4110f325` |
| Build | `BUILD SUCCESSFUL in 9m 38s`, 496 actionable tasks (log: `android/build-release-3.log`) |

`dist/` is git-ignored (`git check-ignore` → `.gitignore:8:dist/`). `android/` is generated and
git-ignored (`/android`); `README.md` documents the reproduce-from-source steps.

## Toolchain / SDK installed on this host

- **JDK used for the build:** OpenJDK **17.0.21.1** (`/usr/lib/jvm/java-17-openjdk-amd64`), set via
  `JAVA_HOME` for the gradle invocation. (JDK 21/25 are also installed on the host but were not used —
  the brief asks for JDK 17, and AGP 9.2.1 / Gradle 9.4.1 / Kotlin 2.2.0 support it.)
- **Gradle** 9.4.1 (wrapper), **AGP** 9.2.1, **Kotlin** 2.2.0.
- **Android SDK** at `/home/ubuntu/android-sdk` (bootstrapped in attempts 1–2, `ANDROID_HOME` and
  `ANDROID_SDK_ROOT` exported for the build):
  - command-line tools `commandlinetools-linux-11076708` (cmdline-tools 12.0)
  - `platform-tools` 37.0.3
  - `platforms;android-37.0` (Android 17 / API 37.0 — resolved as compileSdk 37)
  - `build-tools;36.0.0` (used: `aapt2`, `apksigner`) and `build-tools;37.0.0`
  - `ndk;27.1.12297006`, `cmake;3.22.1`
- **Node** v26.x / npm (expo CLI from the local `node_modules`).
- **Not installed:** `emulator`, any `system-images;*` package, `osv-scanner`.

## Problems fixed in this attempt (attempt 1 & 2 context)

1. **Native dependency skew (real compile error in attempt-2's retry).** `npm` had auto-installed
   `react-native-reanimated@4.9.0` + `react-native-worklets@0.15.0` from `expo-router`'s wildcard
   optional peers (`"*"`), which are newer than the Expo SDK 58 bundled versions. The first build this
   attempt failed in `:expo-modules-core:buildCMakeRelWithDebInfo[arm64-v8a]`:
   `node_modules/react-native-worklets/Common/cpp/worklets/Compat/StableApi.h:14:2: error: "Define WORKLETS_STABLE_API_TARGET as a SemVer string in your native build settings to use the Worklets C++ API."`
   (`android/build-release-2.log`). **Fix:** `npx expo install react-native-reanimated react-native-worklets`
   → pinned to the SDK 58 bundled versions **`react-native-reanimated@4.7.1`** and
   **`react-native-worklets@0.13.3`** (now explicit deps in `package.json`, lockfile updated;
   `npx expo-doctor` → 20/20 checks passed).
2. **Host memory (OOM).** Attempt 2's gradle JVM (1.5 GB RSS) was OOM-killed during native compile
   (`android/build-release.log`: "Gradle build daemon disappeared unexpectedly"). The orchestrator
   added `/swapfile2` (total swap 8 GB). In addition, AGP invokes `ninja` directly and ignores
   `CMAKE_BUILD_PARALLEL_LEVEL=1`: a retry with 10 parallel `clang++` ran at ~4.6 GB RSS + 4 GB swap.
   **Mitigation:** a host-local wrapper at `/home/ubuntu/android-sdk/cmake/3.22.1/bin/ninja` (original
   kept as `ninja.real`; restore by copying back) that adds `-j 4` to compile invocations; combined
   with `org.gradle.jvmargs=-Xmx1600m -XX:MaxMetaspaceSize=384m -XX:+UseSerialGC`,
   `org.gradle.workers.max=1`, `kotlin.compiler.execution.strategy=in-process` (all written by the
   config plugin) and arm64-v8a only. The successful build peaked ~1.2 GB for the gradle JVM and 4
   clang processes (~350 MB each); no further OOM (`dmesg` shows no new oom-kill after 12:43).
3. **3.1 GB free disk** was tight: the build grew ~2 GB (final free 1.8 GB). No disk errors.

## Deliverable A — release build configuration

- **Prebuild (CNG):** `npx expo prebuild --platform android --no-install` generated `android/`
  (git-ignored, never committed). All native customisation lives in `plugins/withReleaseSigning.js`
  (registered in `app.json`), so a prebuild reproduces it.
- **`plugins/withReleaseSigning.js`:**
  - inserts a `release` `signingConfig` into `android/app/build.gradle` reading
    `LAMPSTAND_KEYSTORE_PATH`, `LAMPSTAND_KEYSTORE_PASSWORD`, `LAMPSTAND_KEY_ALIAS`,
    `LAMPSTAND_KEY_PASSWORD` from the environment (never from the repo) and switches the release
    `buildType` to `signingConfig signingConfigs.release`; a `gradle.taskGraph.whenReady` guard
    fails a release build early if any variable is missing (debug unaffected);
  - forces gradle properties: `reactNativeArchitectures=arm64-v8a`, `hermesEnabled=true`,
    `android.enableMinifyInReleaseBuilds=true`, `org.gradle.jvmargs`, `org.gradle.parallel=false`,
    `org.gradle.workers.max=1`, `kotlin.compiler.execution.strategy=in-process`.
- **Generated evidence** (`android/gradle.properties`): `android.enableMinifyInReleaseBuilds=true`
  (l.32), `reactNativeArchitectures=arm64-v8a` (l.37), `hermesEnabled=true` (l.48),
  `org.gradle.workers.max=1`, `kotlin.compiler.execution.strategy=in-process`.
  (`android/app/build.gradle`): `signingConfig signingConfigs.release` (l.129),
  `minifyEnabled enableMinifyInReleaseBuilds` (l.132), `applicationId 'com.lampstand.app'` (l.92),
  `versionCode 1` / `versionName "0.1.0"` (l.95–96), `minSdkVersion rootProject.ext.minSdkVersion`
  (l.93; Expo SDK 58 default 24), `targetSdkVersion rootProject.ext.targetSdkVersion` (l.94; 36).
  Build log tasks: `:app:createBundleReleaseJsAndAssets` (l.507), `:app:minifyReleaseWithR8`
  (l.651), `:app:packageRelease` (l.847), `:app:assembleRelease` (l.849).
- **Signing keystore (outside the repo):** `/home/ubuntu/keystores/lampstand-release.jks`
  (PKCS12, alias `lampstand`, RSA 2048, SHA256withRSA, validity 10000 days: 2026-12-31 →
  2054-05-18, DN `CN=Lampstand, OU=Personal, O=Lampstand, L=Adelaide, ST=SA, C=AU`). Credentials in
  `/home/ubuntu/.hermes/secrets/lampstand-keystore.env` (`chmod 600`); passwords are not recorded
  here. `git log --all --name-only | grep -Ei 'jks|keystore|\.p12'` → empty; no `.jks`/`.keystore`/
  `.p12` anywhere in the repo tree (`find` → none; the generated debug keystore under gitignored
  `android/app/` was removed after the release build).
- **Icons / splash:** `scripts/gen-brand-assets.py` (PIL, deterministic) generated the on-brand
  Lampstand assets (lamp + flame glyph on `#F8F5EF` paper, accent `#8A5A2B` / flame `#D9822B`–`#F2C14E`
  from `src/theme.ts`): `assets/icon.png` 1024×1024, `assets/android-icon-foreground.png` (RGBA),
  `assets/android-icon-background.png`, `assets/android-icon-monochrome.png` (white glyph, alpha),
  `assets/splash-icon.png` (transparent 1024×1024), `assets/favicon.png` 48×48. `app.json` points at
  them (`icon`, `android.adaptiveIcon`, `expo-splash-screen` plugin: backgroundColor `#F8F5EF`,
  imageWidth 220, contain); prebuild produced the `mipmap-*`/`drawable-*` WebP resources in
  gitignored `android/`.
- **`app.json` release settings:** `android.allowBackup: false`, `android.blockedPermissions` =
  INTERNET, READ_EXTERNAL_STORAGE, WRITE_EXTERNAL_STORAGE, SYSTEM_ALERT_WINDOW;
  `version: 0.1.0`, `android.package: com.lampstand.app`, `android.versionCode: 1`.

## Deliverable B — build command

Run detached with output to `android/build-release-3.log` (env loaded from the gitignored secrets
file; `JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64`,
`ANDROID_HOME=ANDROID_SDK_ROOT=/home/ubuntu/android-sdk`, `PATH` including JDK/platform-tools/
build-tools 36.0.0/cmdline-tools, `NODE_OPTIONS=--max-old-space-size=1536`):

```bash
cd /home/ubuntu/workspace/lampstand/android
./gradlew :app:assembleRelease --no-daemon --max-workers=1 -PreactNativeArchitectures=arm64-v8a
# ...
# BUILD SUCCESSFUL in 9m 38s
# 496 actionable tasks: 447 executed, 49 up-to-date
```

APK produced at `android/app/build/outputs/apk/release/app-release.apk`, copied to
`dist/lampstand-v0.1.0-release.apk`; `sha256sum` → `SHA256SUMS.txt`.

## Deliverable C — verification evidence (run on the final APK)

**1. Badging** (`aapt2 dump badging dist/lampstand-v0.1.0-release.apk`):

```
package: name='com.lampstand.app' versionCode='1' versionName='0.1.0' platformBuildVersionName='17' platformBuildVersionCode='37' compileSdkVersion='37' compileSdkVersionCodename='17'
minSdkVersion:'24'
targetSdkVersion:'36'
native-code: 'arm64-v8a'
application-label:'Lampstand'
launchable-activity: name='com.lampstand.app.MainActivity'
```

**2. Permissions** (`aapt2 dump permissions`):

```
package: com.lampstand.app
uses-permission: name='android.permission.VIBRATE'
permission: com.lampstand.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION
uses-permission: name='com.lampstand.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'
```

No `android.permission.INTERNET`, no `READ_/WRITE_EXTERNAL_STORAGE`, no `SYSTEM_ALERT_WINDOW`.
(`VIBRATE` is contributed by a bundled RN/Expo library manifest; the self-defined
`DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` is androidx's internal signature permission for
non-exported dynamic receivers. Neither grants network or storage access.)

**3. Manifest xmltree** (`aapt2 dump xmltree … --file AndroidManifest.xml`):

- `android:allowBackup=false` on `<application>`; **no `android:debuggable` attribute**
  (`grep -ci debuggable` → 0); no `usesCleartextTraffic` / `networkSecurityConfig`.
- `expo.modules.updates.ENABLED` = `false` (no update service).
- Exported components:
  - `com.lampstand.app.MainActivity` — `exported=true` (required LAUNCHER activity; intent-filters:
    MAIN/LAUNCHER and VIEW/DEFAULT/BROWSABLE for the `lampstand://` deep-link scheme).
  - `expo.modules.filesystem.FileSystemFileProvider` — `exported=false`, `grantUriPermissions=true`.
  - `expo.modules.sharing.SharingFileProvider` — `exported=false`, `grantUriPermissions=true`.
  - `androidx.startup.InitializationProvider` — `exported=false`.
  - `androidx.profileinstaller.ProfileInstallReceiver` — `exported=true` but guarded by
    `android:permission="android.permission.DUMP"` (privileged/system-only; standard androidx
    profile installer, no app attack surface).
- `uses-permission` elements in the merged manifest: VIBRATE + the app's own dynamic-receiver
  permission only (INTERNET/storage entries are removed via `tools:node="remove"` from
  `blockedPermissions`).

**4. Signature** (`apksigner verify --verbose --print-certs`):

```
Verifies
Verified using v1 scheme (JAR signing): false
Verified using v2 scheme (APK Signature Scheme v2): true
Verified using v3 scheme (APK Signature Scheme v3): false
Number of signers: 1
Signer #1 certificate DN: CN=Lampstand, OU=Personal, O=Lampstand, L=Adelaide, ST=SA, C=AU
Signer #1 certificate SHA-256 digest: 1e5563757fd49185433944d083dcb4faf3d6ad986417582453629b3e4110f325
Signer #1 certificate SHA-1 digest: 8bcb7ca8e18fc7d6383f205f19368b36e21b6c08
Signer #1 key algorithm: RSA, key size (bits): 2048
```

(v1=false and v3=false are the AGP defaults for minSdk 24; the APK verifies with the v2 scheme.)

**5. APK contents** (`unzip -l` + bundle magic):

- `assets/index.android.bundle` — 2,789,196 bytes; first bytes `c6 1f bc 03 c1 03 19 1f …` =
  **Hermes bytecode** (HBC magic `0xc61fbc03`), no `.map`/source-map file in the APK.
- `lib/arm64-v8a/`: `libreactnative.so`, `libhermesvm.so`, `libhermes-tooling.so`, `libexpo-modules-core.so`,
  `libexpo-sqlite.so`, `libexpo-modules-{jsi,v2,worklets}.so`, `libappmodules.so`, `libreanimated.so`,
  `libworklets.so`, `libgesturehandler.so`, `librnscreens.so`, `libreact_codegen_rnscreens.so`,
  `libreact_codegen_rngesturehandler_codegen.so`, `libreact_codegen_safeareacontext.so`, etc.
  (arm64-v8a only).
- No `.SQLite3`, no `.epub`, no `.sqlite`/`.db`, no `.map` files; only `assets/app.config`,
  `assets/dexopt/baseline.prof(.m)` and the bundle. (The plan JSON is bundled inside the JS/Hermes
  bundle, not a separate asset.)
- APK entries rebuilt with stable timestamps (1981-01-01), minified/R8-processed.
- `assets/app.config` — inspected: the public Expo config only (name/slug/scheme/version/package/
  allowBackup/blockedPermissions/plugins/sdkVersion); no credentials or secrets.

**6. Checksum:** `sha256sum dist/lampstand-v0.1.0-release.apk` →
`8e8c474d81aa0793c058ed3f9c35a3efc7c4b27cb980d4ed2e80af435260cf69`; `sha256sum -c SHA256SUMS.txt` → OK.

**7. Offline smoke test — NOT run on this host (explicit reason).** No `emulator` binary or
`system-images;*` package is installed (only build-tools/cmake/ndk/platform-tools/platforms), installing
them needs ~2 GB+ of download/disk (host had 1.8 GB free after the build, 5.9 GB RAM with 4 GB swap in
use), and — decisively — the APK is **`arm64-v8a` only**, while x86_64 emulator system images cannot
install/run arm64-only native libraries. So an emulator attempt was not feasible without jeopardising
the artifact. Manual device QA steps (airplane-mode launch, import flows, check-off, backup round-trip)
are in `README.md` → "Manual install / QA checklist".

**8. Dependency/security gates:**

- `npm run typecheck` → exit 0.
- `npm test` → **22 files, 315 passed (315)**, 37.72 s.
- `npm run check:plan` → exit 0; S1 247/208, S2 245/201, S3 219/260; fingerprint `2e0acfc2…4953`.
- `npx expo export --platform android --output-dir <scratch>` → exit 0; Android bundle
  `entry-0018d3b3cbb2049a245f8eb8608a08a0.hbc` (3.4 MB), 1293 modules.
- `npx expo-doctor` → **20/20 checks passed**.
- `npx expo config --type public --json` → `version 0.1.0`, `package com.lampstand.app`,
  `versionCode 1`, `allowBackup false`, `blockedPermissions` starts with `android.permission.INTERNET`.
- `npm audit --omit=dev` → **3 moderate** advisories, all in the `minimatch` (7.0.0–11.0.7) →
  `@expo/fingerprint` → `expo` transitive tooling chain (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4);
  no high/critical. `npm audit fix --force` would downgrade `expo` to 52 (breaking) — **not applied**;
  pre-existing known advisories, no runtime exposure (not used by app code).
- `osv-scanner` not installed on host → not run.

## Dependency pins / ranges

- Exact pins: `react-native-reanimated@4.7.1`, `react-native-worklets@0.13.3` (Expo SDK 58 bundled
  native versions — required for the native C++ to match `expo-modules-core`; see Problem 1 above),
  `fflate@0.8.4`, `fast-xml-parser@5.12.2` (T3), `react@19.3.0`, `react-dom@19.3.0`,
  `react-native@0.88.2`.
- Expo-managed packages keep `~` ranges (`expo ~58.1.5`, `expo-router ~58.1.2`, `expo-sqlite ~58.0.20`,
  `expo-linking ~58.0.18`, `expo-sharing ~58.0.25`, `expo-splash-screen ~58.0.16`,
  `expo-file-system ~58.0.18`, `expo-document-picker ~58.0.5`, `expo-crypto ~58.0.9`,
  `expo-constants ~58.0.16`, `expo-status-bar ~58.0.6`, `react-native-safe-area-context ~5.11.1`,
  `react-native-screens ~4.31.0`): kept as the ranges `npx expo install` writes; `package-lock.json`
  pins the resolved versions exactly, and `expo-doctor` 20/20 passes. Hand-pinning Expo SDK core
  packages outside `expo install` is what caused the reanimated/worklets skew in this task, so the
  lockfile + canonical Expo ranges are kept deliberately.

## Deviations / notes

1. **Added two explicit direct deps** (`react-native-reanimated@4.7.1`, `react-native-worklets@0.13.3`)
   that were previously only transitive/auto-installed peers — required to make the native release
   build compile. No app source or behaviour changed.
2. **compileSdk 37 / targetSdk 36** — the installed platform is `platforms;android-37.0` and Expo
   SDK 58/RN 0.88 resolved compileSdk 37, targetSdk 36, minSdk 24 (defaults). Reported as measured
   from the APK (`minSdkVersion:'24'`, `targetSdkVersion:'36'`, `compileSdkVersion='37'`).
3. **Host-local ninja wrapper** (`/home/ubuntu/android-sdk/cmake/3.22.1/bin/ninja` → adds `-j 4`;
   original binary at `ninja.real`). Not part of the repo; a normal machine builds with the stock
   ninja. Documented in Problem 2.
4. **No emulator smoke test** — see C.7; manual QA checklist in `README.md`.
5. **No `apkanalyzer`** in the installed cmdline-tools; used `aapt2` (badging/permissions/xmltree),
   `apksigner` and `unzip` as specified as alternatives.
6. **`VIBRATE` permission remains** (added by a bundled library manifest); not blocked because it is
   harmless and not requested by the brief (the brief requires no INTERNET/storage permissions).
   If desired, adding `android.permission.VIBRATE` to `blockedPermissions` would remove it.
7. **APK size 30.20 MiB** — release build with arm64-v8a only, Hermes bytecode, R8 minify
   (`shrinkResources` remains false, the SDK 58 default).
8. **No `debug.keystore` left in the repo tree**: the prebuild-generated `android/app/debug.keystore`
   (gitignored, debug only) was deleted after the release build; release signing material lives only
   in `/home/ubuntu/keystores/lampstand-release.jks` + `/home/ubuntu/.hermes/secrets/lampstand-keystore.env`.
9. **`dist/` git-ignored**; APK and SHA256SUMS are build artifacts not committed.
10. **Disk/memory**: host had 8 GB swap (orchestrator added 6 GB) and 3.7 GB free disk at start; the
    build consumed ~1.9 GB disk. `android/build-release.log`, `build-release-2.log` and
    `build-release-3.log` are kept in gitignored `android/` as evidence (failed OOM attempt, failed
    worklets compile, successful build).

## T5 files

Added/modified in the repo:
- `README.md` (new)
- `plugins/withReleaseSigning.js` (new; Expo config plugin: release signing + gradle properties)
- `scripts/gen-brand-assets.py` (new; deterministic PIL icon/splash generator)
- `assets/icon.png`, `assets/android-icon-{foreground,background,monochrome}.png`,
  `assets/splash-icon.png`, `assets/favicon.png` (replaced Expo template assets)
- `app.json` (blockedPermissions expanded to storage + SYSTEM_ALERT_WINDOW; adaptive/splash config;
  `expo-splash-screen` + `./plugins/withReleaseSigning` plugins)
- `package.json`, `package-lock.json` (pinned reanimated 4.7.1 / worklets 0.13.3, expo-splash-screen)
- `BUILD-NOTES.md` (this section)

Generated, git-ignored: `android/` (prebuild + build outputs + logs), `dist/` (APK + SHA256SUMS).
External to repo: `/home/ubuntu/android-sdk/` (SDK + host ninja wrapper), `/home/ubuntu/keystores/lampstand-release.jks`,
`/home/ubuntu/.hermes/secrets/lampstand-keystore.env`.

---

# Lampstand — T8 Build Notes (SOP card header overflow fix, Plan pin/auto-scroll, credits wording, release 0.1.1)

Date: 2026-12-31 · Profile: `coding` · Task: `t_5e17eb60` (board `sop-bible-app`)
Repo: `/home/ubuntu/workspace/lampstand` · Base artifact: v0.1.0 APK (`dist/lampstand-v0.1.0-release.apk`)

Scope for this release (one APK, 0.1.1):
1. Device-reported Day-detail SOP card header overflow fix + same-pattern audit of all
   `justifyContent: 'space-between'` rows.
2. Operator follow-up: Plan screen pinned header + auto-scroll to the current day; Settings
   "Credits & rights" wording; README attribution wording.
3. Version bump 0.1.1 / versionCode 2 and signed arm64 release APK rebuild + verification.
4. README/SHA bookkeeping (both v0.1.0 and v0.1.1 listed; v0.1.0 APK retained untouched).

Code edits were implemented via OpenCode CLI (`/home/ubuntu/.opencode/bin/opencode` v2.7.0, `opencode run`) and
verified independently below (`git diff`, `npm run typecheck`, `npm test`, `npm run check:plan`, APK inspection).

## Deliverable A — card header overflow fix + row audit

**Root cause (confirmed in source; screenshot `Screenshot_20261231-143204.png` shows the symptom):**
`CategoryCard` in `app/day/[section]/[day].tsx` renders the title and the "Completed …" label in
`styles.cardHeader` (`flexDirection: 'row'`, `justifyContent: 'space-between'`, `gap`) with **no
`flexShrink`** on either child. React Native defaults `flexShrink` to `0` (unlike web), so the long
uppercase title "SPIRIT OF PROPHECY READING" + `Completed 31 Dec 2026, 2:28 pm` exceed the card's
content width and the timestamp runs past the card's right border/padding. The Bible card
("BIBLE READING") fits, which matches the screenshot.

**Fix (`app/day/[section]/[day].tsx` styles only, no JSX/behaviour change):**
- `cardHeader`: `+ flexWrap: 'wrap'` — if the title's minimum width plus the timestamp still cannot
  share the row, the timestamp drops to its own line inside the card instead of overflowing.
- `kicker` (the title, `textTransform: 'uppercase'`): `+ flexShrink: 1` — the title shrinks and wraps
  onto two lines when space is tight.
- `completedAt`: `+ flexShrink: 0` — the timestamp keeps its intrinsic width, never shrinks or
  clips, and always stays inside the card.
For the Bible card the row still fits on one line, so the existing design is unchanged.

**Same-pattern audit — every `justifyContent: 'space-between'` row in `app/`** (grep found 14; the
brief listed 13, all covered):

| # | File / style | Row content | Action | Why |
|---|---|---|---|---|
| 1 | `app/day/[section]/[day].tsx` `cardHeader` (~384) | long uppercase title + `Completed …` | **Changed** (`kicker flexShrink:1`, `completedAt flexShrink:0`, row `flexWrap:'wrap'`) | Reproduced bug; unbounded text vs fixed label |
| 2 | `app/day/[section]/[day].tsx` `headerRow` (~346) | "Section N" / "Day N" + `✓ Day complete`/StatusBadge | Unchanged | Left text is fixed short ("Section 1", "Day 260"); badge label fixed short ("Complete", "In progress", "✓ Day complete"); cheapest case "Day 260" (~130 dp @30 px) + "✓ Day complete" (~110 dp) < ~300 dp content width on the narrowest 320 dp phone. |
| 3 | `app/(tabs)/settings.tsx` `linkRow` | link text + `›` chevron | Unchanged | `linkText` already has `flex: 1` (= `flexShrink: 1`); chevron is a single glyph. |
| 4 | `app/(tabs)/calendar.tsx` `monthHeader` | 36 dp nav buttons + `December 2026` | Unchanged | Month label is fixed short (~110 dp) between two 36 dp buttons — always fits. |
| 5 | `app/(tabs)/calendar.tsx` `detailHeader` | date + summary + `Full history ›` | Unchanged | `detailHeaderText` already has `flex: 1`; right link is fixed short. |
| 6 | `app/(tabs)/index.tsx` `nextHeader` | `● Next up` + StatusBadge | Unchanged | Fixed short labels only ("Next up" / "Complete" / "In progress" / "Not started"). |
| 7 | `app/(tabs)/plan.tsx` `summaryRow` | `N / 260 complete` + 3 dots | Unchanged | Fixed short string (`max "260 / 260 complete"`, ~130 dp) + 3×13 dp dots. |
| 8 | `app/import/sop-qa.tsx` `rowHeader` | title/ref + status pill | Unchanged | `rowHeaderText` already has `flex: 1` and pill text is short (`OK`/`Adjusted`/`Issues`). |
| 9 | `app/import/sop-qa.tsx` `footerLink` | "Manage SOP EPUBs" + `›` | Unchanged | Fixed short label + single glyph. |
| 10 | `app/import/bible-qa.tsx` `rowHeader` | title/ref + `OK`/`Issues` pill | Unchanged | `rowHeaderText` already `flex: 1`; pill text fixed short. |
| 11 | `app/import/bible-qa.tsx` `footerLink` | "Manage Bible modules" + `›` | Unchanged | Fixed short label + single glyph. |
| 12 | `app/import/sop.tsx` `issueHeaderRow` (~782) | "Section N · Day N" + `ANCHOR ADJUSTED` badge | **Changed** (`issueTitle flexShrink:1`, `anchorBadge flexShrink:0`) | Closest same-pattern risk: two unconstrained children, badge is a fixed-width uppercase pill (~120 dp) that could push past the card edge on narrow screens/large font scale; minimal fix applied. |
| 13 | `app/reading/sop/[section]/[day].tsx` `secondaryLink` | "Manage SOP EPUBs" + `›` | Unchanged | Fixed short label + single glyph. |
| 14 | `app/reading/bible/[section]/[day].tsx` `secondaryLink` | "Manage Bible modules" + `›` | Unchanged | Fixed short label + single glyph. |

No layout unit tests exist for these (no renderer in the vitest suite — pure logic/DB/import tests);
the change is style-only so it is not exercised by tests. Device check (screenshot) still recommended.

## Deliverable A2 — additional operator requirements (included in 0.1.1 before the rebuild)

**1. Plan screen pinned header + auto-scroll (`app/(tabs)/plan.tsx`):**
- `SectionSelector`, the summary row (`N / 260 complete` + legend) and the error banner now live in a
  fixed `pinnedHeader` `View` (opaque `colors.background`, own horizontal/top padding) above the
  `FlatList`; `ListHeaderComponent` was removed, so the tabs/summary no longer scroll away. While
  loading, the pinned header stays visible and the spinner occupies the list area (no full-screen
  early return anymore).
- Auto-scroll to the current day: `listRef = useRef<FlatList<DayWithStatus>>(null)`; target day comes
  from `getNextIncompleteDay(db, section)` — the exact function the Today tab uses — so it is the next
  incomplete day, day 1 when none are done, and day 260 (`rows[rows.length - 1].day`) when all 260 are
  complete. `autoScrollPendingRef` is set **only** on `useFocusEffect` (screen focus) and in
  `handleSectionChange` (section change); `load()` consumes it once after the rows are set and stores
  `pendingScrollDay`, and a `useEffect([days, pendingScrollDay])` calls
  `scrollToIndex({ index, animated: false, viewPosition: 0.1 })` after a 60 ms layout tick. Progress
  refreshes (`useEffect([load, progressRevision])`) do **not** set the flag, so checking a day off does
  not yank the list; nothing re-scrolls while the user is scrolling.
- `onScrollToIndexFailed` fallback: `scrollToOffset({ offset: info.averageItemLength * info.index })`
  then a 120 ms retry of `scrollToIndex` (try/catch guarded). No fixed `getItemLayout` because rows
  have 1 or 2 reference lines (variable height).

**2. Credits & rights wording:**
- `app/(tabs)/settings.tsx`: first paragraph is now exactly
  `Reading plan adapted from Correlated Bible Readings by Arl V. Voorheis.` The AHM permission /
  "personal use only" sentences were removed; the second paragraph
  (`Spirit of Prophecy quotations are © Ellen G. White Estate; the Bible translation is supplied by the module you import.`)
  is unchanged. The About card's visible version string was bumped `v0.1.0` → `v0.1.1`.
- `README.md` "Credits & rights": dropped "used by permission from Adventist Heritage Ministry (AHM)"
  and "Personal use only — please contact AHM before sharing the plan."; the attribution line now
  reads "Reading plan adapted from **Correlated Bible Readings** by Arl V. Voorheis." and the
  "not affiliated with or endorsed by…" line no longer mentions AHM ("…the White Estate.").
- First-run step 4 in README now mentions the pinned section tabs / next-incomplete-day auto-scroll.

## Deliverable B — version bump, rebuild and bookkeeping

Version bump: `app.json` `expo.version` `0.1.0 → 0.1.1`, `expo.android.versionCode` `1 → 2`;
`package.json` `version` `0.1.0 → 0.1.1`; `app/(tabs)/settings.tsx` About version string `v0.1.1`.
Nothing else changed in `app.json`.

**Note on backup `app.version` (brief assumed it reads package.json):** it does **not** — it is the
hardcoded constant `BACKUP_APP_VERSION = '0.1.0'` in `src/backup/types.ts`, and 9 test assertions in
`tests/backup-export.test.ts` / `backup-import.test.ts` expect `'0.1.0'`. It was deliberately left at
`0.1.0` (backup schema/format metadata, "Keep everything else unchanged" + "315 tests all pass").

Prebuild (regenerated gitignored `android/`, picked up versionCode 2 / versionName 0.1.1 and re-applied
`./plugins/withReleaseSigning`; the prebuild's `package.json` scripts rewrite back to `expo start --android`/`--ios`
was reverted as in T5):

```bash
set -a; . /home/ubuntu/.hermes/secrets/lampstand-keystore.env; set +a
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 \
  ANDROID_HOME=/home/ubuntu/android-sdk ANDROID_SDK_ROOT=/home/ubuntu/android-sdk \
  CMAKE_BUILD_PARALLEL_LEVEL=1 NODE_OPTIONS=--max-old-space-size=1536
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/build-tools/36.0.0:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
cd /home/ubuntu/workspace/lampstand
npx expo prebuild --platform android --no-install
# ✔ Finished prebuild — android/app/build.gradle: versionCode 2, versionName "0.1.1",
# signingConfigs.release reads LAMPSTAND_KEYSTORE_* env vars; gradle.properties:
# reactNativeArchitectures=arm64-v8a, hermesEnabled=true, android.enableMinifyInReleaseBuilds=true
```

Build (detached, log in gitignored `android/build-release-011.log`):

```bash
cd android
./gradlew :app:assembleRelease --no-daemon --max-workers=1 -PreactNativeArchitectures=arm64-v8a \
  > build-release-011.log 2>&1
# ...
# BUILD SUCCESSFUL in 8m 9s
# 496 actionable tasks: 468 executed, 28 up-to-date
# GRADLE_EXIT=0
```

Artifact + checksums:

```bash
cp android/app/build/outputs/apk/release/app-release.apk dist/lampstand-v0.1.1-release.apk
cd dist && sha256sum lampstand-v0.1.1-release.apk lampstand-v0.1.0-release.apk > SHA256SUMS.txt \
  && sha256sum -c SHA256SUMS.txt
# lampstand-v0.1.1-release.apk: OK
# lampstand-v0.1.0-release.apk: OK
```

`dist/SHA256SUMS.txt` (v0.1.1 primary, v0.1.0 retained):

```
626daf5d7a52042b070beeb0c305a0d1308b088b126d28796ec8bf0756ca90ad  lampstand-v0.1.1-release.apk
8e8c474d81aa0793c058ed3f9c35a3efc7c4b27cb980d4ed2e80af435260cf69  lampstand-v0.1.0-release.apk
```

- New APK: `dist/lampstand-v0.1.1-release.apk`, **31,659,998 bytes (30.19 MiB)**, SHA-256
  `626daf5d7a52042b070beeb0c305a0d1308b088b126d28796ec8bf0756ca90ad`.
- Old APK untouched: `dist/lampstand-v0.1.0-release.apk`, 31,658,646 bytes, SHA-256 still
  `8e8c474d81aa0793c058ed3f9c35a3efc7c4b27cb980d4ed2e80af435260cf69` (matches T5 record and
  `SHA256SUMS.txt`).
- `README.md`: release table (APK path/size/SHA/version/versionCode + previous release row),
  install/adhoc paths, rebuild/collect commands (both APKs in SHA256SUMS), verification commands +
  expected versionCode 2/0.1.1, credits wording, first-run Plan note, BUILD-NOTES T1–T8.
- `android/` and `dist/` remain git-ignored; no keystore or `debug.keystore` left in the repo tree
  (`android/app/debug.keystore` removed after the build).

## Deliverable C — verification evidence (run on the final 0.1.1 artifacts)

**1. `npm run typecheck`** → `TYPECHECK_EXIT=0`.

**2. `npm test`** → `Test Files  22 passed (22)` / `Tests  315 passed (315)` / Duration 43.62 s
(exit 0). Test count unchanged from 0.1.0.

**3. `npm run check:plan`** → exit 0; unchanged:
`Section 1: 260 days (247 Bible, 208 SOP)`, `Section 2: 260 days (245 Bible, 201 SOP)`,
`Section 3: 260 days (219 Bible, 260 SOP)`, issue days (6) unchanged, fingerprint
`2e0acfc2d377e152d72fe7a7b881c2aa67ad911e129ff7e86b189dcafda14953` (matches bundled file).

**4. `aapt2 dump badging dist/lampstand-v0.1.1-release.apk`:**

```
package: name='com.lampstand.app' versionCode='2' versionName='0.1.1' platformBuildVersionName='17' platformBuildVersionCode='37' compileSdkVersion='37' compileSdkVersionCodename='17'
minSdkVersion:'24'
targetSdkVersion:'36'
application-label:'Lampstand'
launchable-activity: name='com.lampstand.app.MainActivity'  label='' icon=''
native-code: 'arm64-v8a'
```

**5. `aapt2 dump permissions`:**

```
package: com.lampstand.app
uses-permission: name='android.permission.VIBRATE'
permission: com.lampstand.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION
uses-permission: name='com.lampstand.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'
```

No `android.permission.INTERNET`, no storage permissions, no `SYSTEM_ALERT_WINDOW` (same as 0.1.0).

**6. Manifest xmltree** (`aapt2 dump xmltree ... --file AndroidManifest.xml`):
`android:allowBackup(0x01010280)=false`; `grep -ci debuggable` → `0` (no debuggable attribute).

**7. Signature (`apksigner verify --verbose --print-certs`):**

```
Verifies
Verified using v1 scheme (JAR signing): false
Verified using v2 scheme (APK Signature Scheme v2): true
Verified using v3 scheme (APK Signature Scheme v3): false
...
Number of signers: 1
Signer #1 certificate DN: CN=Lampstand, OU=Personal, O=Lampstand, L=Adelaide, ST=SA, C=AU
Signer #1 certificate SHA-256 digest: 1e5563757fd49185433944d083dcb4faf3d6ad986417582453629b3e4110f325
Signer #1 certificate SHA-1 digest: 8bcb7ca8e18fc7d6383f205f19368b36e21b6c08
```

Same certificate SHA-256 as v0.1.0 (`1e5563757f…f325`), v2 verifies — 0.1.1 installs over 0.1.0.

**8. Checksums** (`sha256sum` / `sha256sum -c`): see above — both files OK; v0.1.0 digest unchanged.

**9. Emulator smoke test:** still not possible on this host (arm64-v8a-only APK, no ARM system image);
manual device checklist remains in `README.md`. Fixes are style/layout and navigation behaviour and are
verified by typecheck + full unit/integration suite + static APK inspection only.

## T8 deviations / notes

1. **`BACKUP_APP_VERSION` left at `0.1.0`** (see Deliverable B note) — not derived from package.json;
   9 tests assert `'0.1.0'`; changing it would break the suite and backup version expectations.
2. **Shared `kicker` style** in `app/day/[section]/[day].tsx` gains `flexShrink: 1`; the same style is
   used by the short page-header kicker ("Section N") inside `headerRow`, where it has no effect
   (no width pressure) — no JSX split into a second style was needed.
3. **`cardHeader` `flexWrap: 'wrap'` + `kicker flexShrink: 1`** could in theory let the timestamp wrap
   to a second line instead of shrinking the title once the title is long; that is the intended
   "timestamp always inside the card" guarantee from the brief, and one-line layout is kept whenever
   the row fits (Bible card).
4. **T8 scope grew mid-run** per operator message: Plan pin/auto-scroll and Credits wording were added
   before the 0.1.1 rebuild so a single new APK ships everything; both are recorded above.
5. **OpenCode CLI** (`crux-alpha-free` default model) was slow/retried due to provider load; all edits
   were nevertheless reviewed against the brief and independently re-verified (typecheck/tests/plan/
   APK checks above were re-run by the agent, not taken from OpenCode's log).

## T8 files

Changed in the repo (committed to git state as source files; `android/` & `dist/` ignored):
- `app/day/[section]/[day].tsx` (header overflow fix: `kicker flexShrink:1`, `completedAt flexShrink:0`, `cardHeader flexWrap:'wrap'`)
- `app/import/sop.tsx` (same-pattern fix: `issueTitle flexShrink:1`, `anchorBadge flexShrink:0`)
- `app/(tabs)/plan.tsx` (pinned header; auto-scroll to next incomplete day on focus/section change; `onScrollToIndexFailed` fallback)
- `app/(tabs)/settings.tsx` (Credits & rights first paragraph; About version string → `v0.1.1`)
- `app.json` (`expo.version` 0.1.1, `expo.android.versionCode` 2)
- `package.json` (`version` 0.1.1)
- `README.md` (0.1.1 artifact table/SHA/version, install/rebuild/verify commands, credits wording, Plan note, T1–T8)
- `BUILD-NOTES.md` (this T8 section)

Generated, git-ignored: `android/` (prebuild + `build-release-011.log` + APK), `dist/lampstand-v0.1.1-release.apk`,
`dist/SHA256SUMS.txt` (now two lines).

---

# Lampstand — T9 Build Notes (Android application ID `com.lindsaysperring.lampstand`, release 0.1.2)

Date: 2026-12-31 · Profile: `coding` · Task: `t_1abad2da` (board `sop-bible-app`)
Repo: `/home/ubuntu/workspace/lampstand` · Base artifact: v0.1.1 APK (`dist/lampstand-v0.1.1-release.apk`)

User request: "The android package should start with com.lindsaysperring." New application ID
`com.lindsaysperring.lampstand` (all lowercase).

## Deliverable A — app ID + version bump

- `app.json`: `expo.android.package` `com.lampstand.app` → `com.lindsaysperring.lampstand`;
  `expo.ios.bundleIdentifier` → `com.lindsaysperring.lampstand` (kept in sync);
  `expo.version` `0.1.1` → `0.1.2`; `expo.android.versionCode` `2` → `3`. Name/slug/scheme (`lampstand`),
  `allowBackup: false`, `blockedPermissions`, icons/splash/plugins unchanged.
- `package.json`: `version` `0.1.1` → `0.1.2`. (Prebuild rewrote the `android`/`ios` npm scripts to
  `expo run:*`; reverted to `expo start --android` / `--ios` as in T5/T8, so only the version differs.)
- `app/(tabs)/settings.tsx`: About version string `v0.1.1` → `v0.1.2`.
- `README.md`: package row → `com.lindsaysperring.lampstand`, version → `0.1.2` (versionCode 3),
  APK/SHA/checksum rows for v0.1.2 (v0.1.1 + v0.1.0 under "Previous releases"), install/adb/monkey
  commands use the new package id and new APK name, rebuild/collect + verification commands updated
  for all three APKs, expected verifier output updated to the new id/version, project layout T1–T9.
- Live `com.lampstand.app` references in the repo: only the migration/expected notes in README
  (explaining the old app ID) and historical BUILD-NOTES sections remain. No source/config reference
  to the old ID is left; `npx expo config --type public --json` now reports
  `version 0.1.2`, `ios.bundleIdentifier`/`android.package: com.lindsaysperring.lampstand`,
  `android.versionCode: 3`, `android.allowBackup: false`.
- `BACKUP_APP_VERSION` in `src/backup/types.ts` was deliberately left at `0.1.0` as in T8 (hardcoded
  backend format metadata asserted by the backup test suite; not derived from package.json).

## New app identity on Android — migration note

Changing `applicationId` makes v0.1.2 a **separate app** on the phone. It will **not** install as an
update over `com.lampstand.app` (0.1.0 / 0.1.1); the old install and its progress stay until it is
uninstalled. Progress can be moved manually: in the old app **Settings → Backup & restore → Export**,
then in the new app **Settings → Backup & restore → Import** (Merge or Replace). The backup is
progress-only JSON; source hashes will flag the Bible module and SOP EPUBs to be re-imported in the
new app. Nothing is migrated automatically. This note is recorded in `README.md` and here.

## Deliverable B — clean prebuild + release build

Prebuild (fresh native project because the application ID changed; `plugins/withReleaseSigning.js`
re-applied — `android/app/build.gradle` `namespace`/`applicationId 'com.lindsaysperring.lampstand'`,
`signingConfigs.release` env-based, `gradle.properties` `reactNativeArchitectures=arm64-v8a`,
`hermesEnabled=true`, `android.enableMinifyInReleaseBuilds=true`, `workers.max=1`):

```bash
cd /home/ubuntu/workspace/lampstand
npx expo prebuild --platform android --clean --no-install
# ✔ Cleared android code / Created native directory / Finished prebuild (exit 0)
```

Build (detached; log in gitignored `android/build-release-012.log`):

```bash
set -a; . /home/ubuntu/.hermes/secrets/lampstand-keystore.env; set +a
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 \
  ANDROID_HOME=/home/ubuntu/android-sdk ANDROID_SDK_ROOT=/home/ubuntu/android-sdk \
  CMAKE_BUILD_PARALLEL_LEVEL=1 NODE_OPTIONS=--max-old-space-size=1536
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/build-tools/36.0.0:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
cd android
./gradlew :app:assembleRelease --no-daemon --max-workers=1 -PreactNativeArchitectures=arm64-v8a \
  > build-release-012.log 2>&1
# BUILD SUCCESSFUL in 8m 22s
# 496 actionable tasks: 468 executed, 28 up-to-date
# GRADLE_EXIT=0
```

Artifact + checksums (v0.1.0 and v0.1.1 APKs kept; `android/app/debug.keystore` removed after build):

```bash
cp android/app/build/outputs/apk/release/app-release.apk dist/lampstand-v0.1.2-release.apk
cd dist && sha256sum lampstand-v0.1.2-release.apk lampstand-v0.1.1-release.apk lampstand-v0.1.0-release.apk > SHA256SUMS.txt \
  && sha256sum -c SHA256SUMS.txt
# lampstand-v0.1.2-release.apk: OK
# lampstand-v0.1.1-release.apk: OK
# lampstand-v0.1.0-release.apk: OK
```

`dist/SHA256SUMS.txt` (v0.1.2 primary, v0.1.1 + v0.1.0 retained):

```
538db1fef9ac55348fa1580f8e1102b757df5f7516768761231fec0b0727d0b6  lampstand-v0.1.2-release.apk
626daf5d7a52042b070beeb0c305a0d1308b088b126d28796ec8bf0756ca90ad  lampstand-v0.1.1-release.apk
8e8c474d81aa0793c058ed3f9c35a3efc7c4b27cb980d4ed2e80af435260cf69  lampstand-v0.1.0-release.apk
```

- New APK: `dist/lampstand-v0.1.2-release.apk`, **31,660,018 bytes** (30.19 MiB), SHA-256
  `538db1fef9ac55348fa1580f8e1102b757df5f7516768761231fec0b0727d0b6`.
- Previous APK hashes unchanged: v0.1.1 `626daf5d…90ad` (matches T8 / SHA256SUMS.txt), v0.1.0
  `8e8c474d…cf69` (matches T5 / SHA256SUMS.txt).

## Deliverable C — verification evidence (run on the final 0.1.2 artifacts)

**1. `npm run typecheck`** → exit 0 (`TYPECHECK_EXIT=0`).

**2. `npm test`** → `Test Files 22 passed (22)` / `Tests 315 passed (315)` / Duration 41.76 s (exit 0).
Test count unchanged from 0.1.1.

**3. `npm run check:plan`** → exit 0; unchanged:
`Section 1: 260 days (247 Bible, 208 SOP)`, `Section 2: 260 days (245 Bible, 201 SOP)`,
`Section 3: 260 days (219 Bible, 260 SOP)`, issue days (6) unchanged, fingerprint
`2e0acfc2d377e152d72fe7a7b881c2aa67ad911e129ff7e86b189dcafda14953` (matches bundled file).

**4. `aapt2 dump badging dist/lampstand-v0.1.2-release.apk`:**

```
package: name='com.lindsaysperring.lampstand' versionCode='3' versionName='0.1.2' platformBuildVersionName='17' platformBuildVersionCode='37' compileSdkVersion='37' compileSdkVersionCodename='17'
minSdkVersion:'24'
targetSdkVersion:'36'
application-label:'Lampstand'
launchable-activity: name='com.lindsaysperring.lampstand.MainActivity'  label='' icon=''
native-code: 'arm64-v8a'
```

**5. `aapt2 dump permissions`:**

```
package: com.lindsaysperring.lampstand
uses-permission: name='android.permission.VIBRATE'
permission: com.lindsaysperring.lampstand.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION
uses-permission: name='com.lindsaysperring.lampstand.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'
```

No `android.permission.INTERNET`, no storage permissions, no `SYSTEM_ALERT_WINDOW` (same as 0.1.0/0.1.1).

**6. Manifest xmltree** (`aapt2 dump xmltree ... --file AndroidManifest.xml`):
`android:allowBackup(0x01010280)=false`; `grep -ci debuggable` → `0` (no debuggable attribute).

**7. Signature (`apksigner verify --verbose --print-certs`):**

```
Verifies
Verified using v1 scheme (JAR signing): false
Verified using v2 scheme (APK Signature Scheme v2): true
Verified using v3 scheme (APK Signature Scheme v3): false
...
Number of signers: 1
Signer #1 certificate DN: CN=Lampstand, OU=Personal, O=Lampstand, L=Adelaide, ST=SA, C=AU
Signer #1 certificate SHA-256 digest: 1e5563757fd49185433944d083dcb4faf3d6ad986417582453629b3e4110f325
Signer #1 certificate SHA-1 digest: 8bcb7ca8e18fc7d6383f205f19368b36e21b6c08
```

Same certificate SHA-256 as v0.1.0/v0.1.1 (`1e5563757f…f325`), v2 verifies.

**8. Old-ID scan in the built APK:** `grep -c com.lampstand.app` in the manifest xmltree → `0`;
in the packaged `AndroidManifest.xml` → `0`; in `classes*.dex` → `0`. New id everywhere; no
`com.lampstand.app` remaining in the artifact.

**9. Checksums** (`sha256sum -c`): all three OK; v0.1.0 and v0.1.1 digests unchanged (see above).

**10. Emulator smoke test:** still not possible on this host (arm64-v8a-only APK, no ARM system image);
manual device checklist remains in `README.md`. The release is verified by typecheck + full
unit/integration suite + static APK inspection only.

## T9 deviations / notes

1. **`BACKUP_APP_VERSION` left at `0.1.0`** (hardcoded in `src/backup/types.ts`; 9 test assertions
   expect `'0.1.0'`) — unchanged from T8.
2. **`package-lock.json` top-level version** remains `0.1.0` (not bumped in prior releases either);
   only `package.json` version was bumped as specified.
3. **README retains three `com.lampstand.app` mentions** — all in text explaining the old app identity
   (migration note, install caveat, expected-verifier note); historical BUILD-NOTES sections untouched.
4. **No data migration implemented** — per brief, progress moves only via manual Backup Export/Import.

## T9 files

Changed in the repo (source files; `android/` & `dist/` git-ignored):
- `app.json` (`expo.android.package` + `expo.ios.bundleIdentifier` → `com.lindsaysperring.lampstand`; `expo.version` → `0.1.2`; `expo.android.versionCode` → `3`)
- `package.json` (`version` → `0.1.2`; prebuild script rewrite reverted)
- `app/(tabs)/settings.tsx` (About version string → `v0.1.2`)
- `README.md` (package id, v0.1.2 artifact table/SHA/size, migration note, install/adb/rebuild/verify commands, T1–T9)
- `BUILD-NOTES.md` (this T9 section)

Generated, git-ignored: `android/` (clean prebuild + `build-release-012.log` + APK),
`dist/lampstand-v0.1.2-release.apk`, `dist/SHA256SUMS.txt` (now three lines).

---

# Lampstand v0.2.0 — estimated reading time on the readings

Date: 2027-01-02 · Repo: `/home/ubuntu/workspace/lampstand` · Merge: `ed41759` (PR #6) · Tag: `v0.2.0`

User request: "In lampstand add estimated reading time to the readings."

## What changed

- `src/domain/readingTime.ts` (new, pure): `countWords` (runs of letters/digits; apostrophes
  stay inside a word, punctuation/dashes separate words), `countWordsInTexts`,
  `estimateReadingMinutes` (200 words/min, rounded, min 1 minute, null for no text),
  `formatReadingTime` / `formatReadingMinutes` → `≈ N min read` (or `≈ H hr M min read`).
- `src/import/dayReadingTime.ts` (new): `countBibleReadingWords` (active module, same parsed
  ranges + `validateRangeAgainstIndex` as the reader, `stripMyBibleText` before counting),
  `countSopReadingWords` (active edition via `loadSopReaderDay`), `countDayReadingWords`
  (both in parallel). Best-effort: missing import / unresolved ref / unreadable module →
  null for that category, never an error. The Bible module opener is injectable for
  headless tests (default `openBibleModuleDb`).
- UI: Day detail cards show the per-reading estimate under the reference; Today "Next up"
  rows show it under each ref; Bible reader header shows the day total + per-range estimate
  in the range heading row; SOP reader header shows the day total + per-span estimate in the
  page-meta line. Nothing is shown when no text is measurable.
- Version bump: `app.json` `0.2.0` / versionCode 4, `package.json` `0.2.0`,
  Settings About string `v0.2.0`.
- Tests: `tests/reading-time.test.ts` (9 tests) — word counting/formatting, Bible estimates
  against a fixture module (multi-range, unresolved range, whole chapter, unreadable
  module), SOP estimates before/after EPUB import, combined day estimate.
- Docs: README v0.2.0 artifact table/SHA/install/verify rows + reading-time note in First
  run; CI fallback and full-suite counts updated to 324 tests (fallback 18 files / 283).

## Verification

- `npm run typecheck` — clean.
- `npm test` — **23 files / 324 passed** (was 22/315).
- `npm run check:plan` — exit 0; fingerprint unchanged
  `2e0acfc2d377e152d72fe7a7b881c2aa67ad911e129ff7e86b189dcafda14953`.
- `npx expo export --platform android --output-dir dist-verify` — exported Hermes bundle
  (3.4 MB); `dist-verify` deleted.
- Real-data sanity (temp DB, NIV module + six real EPUBs, not committed): S1 D1 SOP 1750
  words ≈ 9 min; S2 D1 Bible 2936 words ≈ 15 min; S3 D70 SOP 2396 words ≈ 12 min;
  days with no reading in a category return null.
- PR #6 CI run `53270668330` — pass (23 files / 324 tests with decrypted fixtures).
- Release run `53270795094` (tag `v0.2.0`, workflow `Release APK`) — success; GitHub Release
  `v0.2.0` published with `lampstand-v0.2.0-release.apk` (31,668,430 B) + `.sha256`.
- APK checks on the downloaded release asset: `package: name='com.lindsaysperring.lampstand'
  versionCode='4' versionName='0.2.0'`, minSdk 24, targetSdk 36, arm64-v8a; permissions only
  VIBRATE + DYNAMIC_RECEIVER_NOT_EXPORTED (no INTERNET); `allowBackup=false`, no debuggable;
  apksigner Verifies (v2), cert SHA-256 `1e5563757fd49185433944d083dcb4faf3d6ad986417582453629b3e4110f325`;
  bundle is Hermes HBC, no `.sqlite`/`.epub` entries.
- SHA-256 `92fdb265b1a0c900ea6efe70c5d4657aaf15767bd21d2a16963d4f730b74eec5`; copied to
  `dist/lampstand-v0.2.0-release.apk` (+ `.sha256`, `SHA256SUMS.txt` now four lines).
- Device: not installed/run on a phone this turn (static checks only); no new Android
  permissions or native changes.

---

# Lampstand v0.2.1 — instant check-offs (mark-as-read latency fix)

Date: 2027-01-02 · Repo: `/home/ubuntu/workspace/lampstand` · Merge: `222e3c3` (PR #8) · Tag: `v0.2.1`

User report (on device, v0.2.0): "There is also a bit of a delay when I click the button to
mark as read. Then I click it again because I think nothing has happened and then it is
marked read and then unmarked."

## Cause

`app/day/[section]/[day].tsx` awaited `setCategory(...)` and then a full `load()` (which in
v0.2.0 also recomputed the reading-time estimates) before updating `progressRow`, and the
handler took `nextChecked` from render state. So there was no feedback until the reload
finished, and a second tap after the UI caught up toggled the reading straight back off.

## What changed

- `src/domain/progress.ts`: new pure `planCategoryToggle(section, day, present, prevRow,
  category, atIso)` → `{ checked, row }` — target state is the inverse of the latest
  progress row, row derived with the same `applyCategoryToggle` the repository writes.
- `app/day/[section]/[day].tsx`:
  - Toggle is optimistic: the checkbox/label/day status flip immediately from
    `planCategoryToggle` using a `progressRef` (latest row, not a render snapshot);
    `writeRef` is a synchronous lock so a second tap during the write is ignored; on a
    failed write the optimistic row rolls back to the previous row.
  - A toggle no longer calls `load()`: it saves (`setCategory` with the optimistic
    timestamp), reconciles from the returned row, bumps progress revision and refreshes
    only the day's event list.
  - `load()` split into `loadDay()` (plan day, progress, events) and `loadReadingWords()`
    (estimates); focus starts both, so opening a day never waits on estimates.
- `src/import/dayReadingTime.ts`: `countBibleReadingWords` now queries only the day's
  parsed ranges via `getVersesForRange` instead of loading the full verse index and
  validating against it. Local measurement: ~36–45 ms → ~1–5 ms per estimate. (Range
  errors in a partial module now just contribute whatever verses resolve; all plan refs
  resolve in the supplied NIV.)
- Tests: `tests/progress.test.ts` gains a `planCategoryToggle` describe block (4 tests:
  check from null, uncheck from checked row + no input mutation, completing a two-category
  day keeps the first timestamp, single-category day completes on first check).
- Version bump: `app.json` `0.2.1` / versionCode 5, `package.json` `0.2.1`, Settings About
  `v0.2.1`; README/CI counts → 328 tests (fallback 18 files / 287 tests).

## Verification

- `npm run typecheck` — clean.
- `npm test` — **23 files / 328 passed** (was 324).
- `npm run check:plan` — exit 0; fingerprint unchanged
  `2e0acfc2d377e152d72fe7a7b881c2aa67ad911e129ff7e86b189dcafda14953`.
- `npx expo export --platform android --output-dir dist-verify` — exported; cleaned up.
- Perf probe (temp test, deleted): real NIV module — before: S2 D1 45.3 ms / S3 D70 36.3 ms
  (loadVerseIndex 27.4 ms); after: S2 D1 4.9 ms / S3 D70 1.0 ms.
- PR #8 CI run `53277303858` — pass (23 files / 328 tests with decrypted fixtures).
- Release run `53277399293` (tag `v0.2.1`) — success; GitHub Release `v0.2.1` published
  with `lampstand-v0.2.1-release.apk` (31,669,890 B) + `.sha256`.
- APK checks: `com.lindsaysperring.lampstand`, versionCode 5, versionName 0.2.1, minSdk 24,
  targetSdk 36, arm64-v8a; only VIBRATE + DYNAMIC_RECEIVER_NOT_EXPORTED; `allowBackup=false`;
  apksigner Verifies v2, cert SHA-256
  `1e5563757fd49185433944d083dcb4faf3d6ad986417582453629b3e4110f325`; Hermes HBC bundle
  2.8 MB; no `.sqlite`/`.epub` entries.
- SHA-256 `c1b7902922a958f6806898609e900f4da25e0b879ea08df7886e5ac525bb429a`; copied to
  `dist/lampstand-v0.2.1-release.apk` (+ `.sha256`; `SHA256SUMS.txt` now five lines).
- Device: not installed/run on a phone this turn — the fix is verified by typecheck, the
  full suite, bundle export and the APK checks; the user should confirm the tap now
  responds immediately.
