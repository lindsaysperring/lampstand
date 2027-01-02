# Lampstand

Lampstand is an offline Android app for working through the three-section **Spirit of Prophecy & Bible reading plan**:

| Section | Track | Days |
|---|---|---:|
| Section 1 | Patriarchs and Prophets (PP) + Bible | 260 |
| Section 2 | Prophets and Kings (PK) + Bible | 260 |
| Section 3 | Steps to Christ, The Desire of Ages, Thoughts from the Mount of Blessing, Christ's Object Lessons (SC/DA/MB/COL) + Bible | 260 |

Each section is an independent, free-paced 260-day track (no start date, no account, no sync). Tick off the Bible reading and the Spirit of Prophecy reading for each day; the day completes when every reading present that day is checked. A local timestamped calendar and event log record your progress. You supply your own Bible module (MyBible `.SQLite3`) and your own EGW EPUBs — none of that text is bundled with the app.

## Release artifact

| | |
|---|---|
| APK | `dist/lampstand-v0.2.1-release.apk` (31,669,890 bytes / 30.20 MiB) — also attached to the GitHub Release `v0.2.1` |
| SHA-256 | `c1b7902922a958f6806898609e900f4da25e0b879ea08df7886e5ac525bb429a` |
| Checksum file | `dist/SHA256SUMS.txt` (`sha256sum -c SHA256SUMS.txt` from `dist/`; lists 0.2.1 and the retained 0.2.0 / 0.1.2 / 0.1.1 / 0.1.0 APKs) |
| Package | `com.lindsaysperring.lampstand` |
| Version | `0.2.1` (versionCode 5) |
| Previous releases | `dist/lampstand-v0.2.0-release.apk` (31,668,430 bytes; SHA-256 `92fdb265b1a0c900ea6efe70c5d4657aaf15767bd21d2a16963d4f730b74eec5`); `dist/lampstand-v0.1.2-release.apk` (31,660,018 bytes; SHA-256 `538db1fef9ac55348fa1580f8e1102b757df5f7516768761231fec0b0727d0b6`); `dist/lampstand-v0.1.1-release.apk` (31,659,998 bytes; SHA-256 `626daf5d7a52042b070beeb0c305a0d1308b088b126d28796ec8bf0756ca90ad`); `dist/lampstand-v0.1.0-release.apk` (31,658,646 bytes; SHA-256 `8e8c474d81aa0793c058ed3f9c35a3efc7c4b27cb980d4ed2e80af435260cf69`) |

> **New app identity on Android (v0.1.2):** the application ID changed from `com.lampstand.app` to
> `com.lindsaysperring.lampstand`, so this release installs as a **separate app**, not as an update over
> the old `com.lampstand.app` install (the old app and its progress stay until you uninstall it).
> To move your progress: in the **old** app open **Settings → Backup & restore → Export** and save the
> JSON; in the **new** app open **Settings → Backup & restore → Import** and choose Merge or Replace.
> The backup carries progress only — Bible/SOP source hashes will flag your Bible module and EPUBs for
> re-import in the new app. Data is not migrated automatically.
| Minimum Android | 7.0 (API 24); targetSdk 36, compileSdk 37 |
| ABI | `arm64-v8a` **only** (64-bit ARM device required — most phones from ~2017 onward) |

`dist/` is git-ignored: the APK is a build output, not a source file. The SHA-256 above is the provenance check for this sideloaded build — verify it after copying the file to your device/computer:

```bash
sha256sum lampstand-v0.2.1-release.apk
# c1b7902922a958f6806898609e900f4da25e0b879ea08df7886e5ac525bb429a  lampstand-v0.2.1-release.apk
```

## Install

### Option A — copy the APK to the phone

1. Transfer `lampstand-v0.2.1-release.apk` to the phone (USB/MTP, cloud drive, etc.) and verify its SHA-256 if you can.
2. Open it with the phone's Files app. Android will ask to allow installs from this source ("Allow from this source" / "Unknown sources") — enable it for the Files app and continue.
3. Tap **Install**, then **Open**.

### Option B — adb (USB debugging enabled)

```bash
adb install -r dist/lampstand-v0.2.1-release.apk
adb shell monkey -p com.lindsaysperring.lampstand -c android.intent.category.LAUNCHER 1
```

The APK is signed with the Lampstand release key (APK Signature Scheme v2), so future releases built with the same keystore and package ID install over it as updates — but v0.1.2's new ID `com.lindsaysperring.lampstand` means it does **not** install over the older `com.lampstand.app` build (0.1.0/0.1.1); see the migration note above.

## First run

1. **Today** opens on Section 1. The three section tabs (Section 1 / 2 / 3) are independent; switch any time — your choice is remembered.
2. **Import your Bible module** (optional for checking off, needed to read verses): **Settings → Bible → Import Bible modules**, pick your MyBible-format `.SQLite3` file (e.g. `NIV_11_1_.SQLite3`). The file is copied into app-private storage, validated (integrity check, schema allowlist, read-only open), hashed, and registered. Import several translations if you like and pick the active one with the radio button. **Bible QA** shows every day's references resolved against the active module.
3. **Import your SOP EPUBs**: **Settings → Spirit of Prophecy → Import SOP EPUBs**, and import your EPUBs for **PP, PK, SC, DA, MB, COL** (the app infers the book code from the file name/title and asks you to pick it if it cannot). Archive structure, size limits, encryption, entities and paths are validated before anything is extracted; paragraphs and page labels are stored in the local database. **SOP QA** shows every day's spans, clamp notes and unresolved refs (if you only imported some books, days from the others show as awaiting that book).
4. **Read and check off**: open **Plan** for a section's 260-day list — the section tabs and summary stay pinned at the top, and the list opens at your next incomplete day (it re-centres on that day when you change section); tap a day, tap the Bible card or the SOP card to open the reader (verses / paragraphs for the day's reference), and tick the checkboxes on the day screen. Readers are plain RN text — no WebView, no HTML. The day screen cards, the Today next-up card and both reader headers show an estimated reading time (`≈ N min read`, 200 words/min) measured from the text your imported Bible module / SOP edition actually displays — no estimate appears until that file is imported.
5. **Calendar** shows a Monday-first month view with completed days shaded (1 / 2 / 3+ days completed per local date); tap a date for the completed days and every check/uncheck event on that date. **History** (Settings or Calendar) lists the full event log newest-first.
6. **Backup & restore** (**Settings → Backup & history → Backup & restore**): *Export* writes a progress-only JSON file and opens the Android share sheet; *Import* validates a backup strictly and offers **Merge** (newer timestamp wins per reading) or **Replace** (asks for confirmation and first writes a safety copy of current progress to app-private storage, keeping the last 3). Backups contain progress, the check/uncheck event log, settings and source metadata (file names and hashes) — never Bible verses, SOP paragraphs or file paths.

## Privacy & offline

- **No INTERNET permission.** The release APK declares no `android.permission.INTERNET` (nor any storage permission) — the OS itself prevents the app from opening network connections. The only normal permission in the manifest is `VIBRATE` (bundled by the React Native/Expo library manifests); there is also the app's own `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`.
- **`android:allowBackup="false"`** — no automatic Android cloud backup of app data. The explicit backup export/import above is the only data-export channel.
- **Release build**: `debuggable=false`, Hermes bytecode, R8/ProGuard minify. No analytics, crash reporting, ads or update service; Expo Updates is disabled.
- **Offline data**: the reading plan is bundled as JSON; the SQLite database, imported Bible modules and SOP EPUBs live only in app-private storage on your device. Nothing is uploaded anywhere.
- **Backup files are plain JSON**: treat an exported backup as personal data; it contains your progress and reading history only.

## Known limitations (v1)

- No full-text search, notes/bookmarks, audio, reminders/notifications, sync, or iOS build.
- Android only; arm64-v8a APK only (no x86/x86_64 or 32-bit ARM build).
- No in-app download or store distribution: install by sideloading; updates are manual (install the new APK over the old one).
- The plan's text content (Bible verses / SOP paragraphs) comes entirely from files you import; the app ships no Bible text and no EGW text.
- One active Bible module and one active SOP edition per book code are used for reading; extra editions are kept and can be switched in Settings.
- Calendar/history are derived from completion timestamps stored in UTC and rendered in the device's local timezone.

## Credits & rights

- Reading plan adapted from **Correlated Bible Readings** by Arl V. Voorheis.
- Spirit of Prophecy quotations are © **Ellen G. White Estate**; the Bible translation is supplied by the module you import.
- This app is not affiliated with or endorsed by the White Estate.

## Manual install / QA checklist (no emulator was available on the build host)

The release APK was built and statically verified on the build host (see `BUILD-NOTES.md`), but it could not be smoke-tested on an emulator (the APK is arm64-v8a only; no ARM emulator image/emulator package was feasible on the constrained host). Please run this on a real arm64 Android 7.0+ device:

1. `adb install -r dist/lampstand-v0.2.1-release.apk` (or copy + install) → app icon labelled **Lampstand**, warm paper background with lamp/flame glyph.
2. **Airplane mode on** (and Wi-Fi off): launch the app → **Today** shows Section 1 with "0 / 260 complete" and the next incomplete day with its Bible/SOP refs; no network prompt, no spinner hang.
3. Open a day → tick Bible (if present) and SOP → status shows complete, timestamps appear, **Calendar** shades today's date, **History** lists both events.
4. **Settings → Import Bible modules** → pick a MyBible `.SQLite3` → import succeeds; open a day's Bible reader → verses render; **Bible QA** → 0 unresolved.
5. **Settings → Import SOP EPUBs** → import PP/PK/SC/DA/MB/COL → open a day's SOP reader → paragraphs render with page letters; **SOP QA** shows only the two known clamp notes (2:172, 3:170).
6. **Settings → Backup & restore** → Export → share sheet opens and a JSON file is produced; Import it back (Merge) → 0 events added; Delete/replace path asks for confirmation and writes a safety copy.
7. Rotate/background the app, kill and relaunch → state persists; progress survives.
8. Settings → verify no network activity in Android's data usage for Lampstand (expected: 0 B).

## Rebuild from source

Requirements on the build machine: Node.js + npm, **JDK 17** (Gradle 9.4.1 / AGP 9.2.1 / Kotlin 2.2.0), Android SDK command-line tools with:

- `platform-tools`
- `platforms;android-37.0` (compileSdk 37)
- `build-tools;36.0.0`
- `ndk;27.1.12297006`
- `cmake;3.22.1`

Set `ANDROID_HOME` / `ANDROID_SDK_ROOT` and put `$ANDROID_HOME/platform-tools`, `$ANDROID_HOME/build-tools/36.0.0` and `$JAVA_HOME/bin` on `PATH`.

```bash
# 1. Install JS dependencies exactly as locked
npm ci

# 2. Generate the native Android project (CNG — android/ is git-ignored, never committed)
npx expo prebuild --platform android --no-install

# 3. Provide the release signing material via environment variables
#    (keystore lives OUTSIDE the repo; passwords are never committed)
cat > ~/.hermes/secrets/lampstand-keystore.env <<'EOF'
LAMPSTAND_KEYSTORE_PATH=/home/ubuntu/keystores/lampstand-release.jks
LAMPSTAND_KEYSTORE_PASSWORD=...
LAMPSTAND_KEY_ALIAS=lampstand
LAMPSTAND_KEY_PASSWORD=...
EOF
chmod 600 ~/.hermes/secrets/lampstand-keystore.env
set -a; . ~/.hermes/secrets/lampstand-keystore.env; set +a

# 4. Build the signed release APK (arm64-v8a only)
cd android
./gradlew :app:assembleRelease --no-daemon

# 5. Collect the artifact + checksum (keep previous release APKs; list all in SHA256SUMS.txt)
cd ..
cp android/app/build/outputs/apk/release/app-release.apk dist/lampstand-v0.2.1-release.apk
cd dist && sha256sum lampstand-v0.2.1-release.apk lampstand-v0.2.0-release.apk lampstand-v0.1.2-release.apk lampstand-v0.1.1-release.apk lampstand-v0.1.0-release.apk > SHA256SUMS.txt && sha256sum -c SHA256SUMS.txt
```

To create a **new** keystore (only if you do not already have the release keystore — losing it means future builds cannot update an installed app):

```bash
mkdir -p /path/outside/repo/keystores
keytool -genkeypair -v -storetype PKCS12 \
  -keystore /path/outside/repo/keystores/lampstand-release.jks \
  -alias lampstand -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=Lampstand, OU=Personal, O=Lampstand, L=Adelaide, ST=SA, C=AU"
```

What is reproducible from the repo (no manual edits to `android/`):

- `app.json` — package/version/minSdk defaults, `android.allowBackup: false`, `blockedPermissions` (INTERNET, storage, SYSTEM_ALERT_WINDOW), adaptive icon/splash, plugins (`expo-router`, `expo-sqlite`, `expo-sharing`, `expo-splash-screen`, `./plugins/withReleaseSigning`).
- `plugins/withReleaseSigning.js` — an Expo config plugin that, on every `expo prebuild`, (a) adds a `release` signingConfig to `android/app/build.gradle` reading `LAMPSTAND_KEYSTORE_PATH`, `LAMPSTAND_KEYSTORE_PASSWORD`, `LAMPSTAND_KEY_ALIAS`, `LAMPSTAND_KEY_PASSWORD` from the environment and wiring it to the `release` buildType, with a task-graph guard that fails a release build early if any variable is missing; (b) forces `reactNativeArchitectures=arm64-v8a`, `hermesEnabled=true`, `android.enableMinifyInReleaseBuilds=true` (R8/ProGuard shrink+obfuscate), `org.gradle.jvmargs=-Xmx1600m …`, `org.gradle.workers.max=1`, `kotlin.compiler.execution.strategy=in-process` in `android/gradle.properties`.
- `assets/icon.png`, `assets/android-icon-*.png`, `assets/splash-icon.png`, `assets/favicon.png` — generated by `python3 scripts/gen-brand-assets.py` (PIL; lamp/flame glyph on the warm paper palette from `src/theme.ts`); `app.json` points at them.

Dependency versions: `react-native-reanimated@4.7.1` and `react-native-worklets@0.13.3` are pinned to the Expo SDK 58 bundled versions (their native C++ must match `expo-modules-core`); `fflate@0.8.4` and `fast-xml-parser@5.12.2` are exact pins. The remaining Expo packages keep the `~` ranges that `npx expo install` writes and are locked by `package-lock.json` (`expo-doctor` 20/20).

## Branching model (GitHub Flow)

`main` is the only long-lived branch and is always releasable. Work happens on short-lived branches that PR into `main`; releases are tags on `main` (the long-lived `develop` branch was retired).

- Branch names: `feat/<name>`, `fix/<name>`, `chore/<name>`, `docs/<name>`; keep them short-lived and delete them after merge.
- `main` is protected by a repository ruleset: PR required (0 approvals, thread resolution), `Typecheck, plan data, tests` must pass on an up-to-date branch, linear history (**squash merges only**), no force pushes/deletions, no bypass — direct pushes to `main` are rejected.
- Every PR is **squash-merged**, so `main` history is one commit per PR.
- **Release** = push a `vX.Y.Z` tag on `main`: `.github/workflows/release.yml` builds the signed APK and creates the GitHub Release. Bump `expo.version` + `expo.android.versionCode` in `app.json` (and `"version"` in `package.json`) in a PR first.
- **Patching a shipped release** (rare): cut a branch from the release tag, fix it, and bring the fix to `main` with a PR (squash); tag the patch release on `main`.

```bash
# everyday change
git switch main && git pull
git switch -c feat/<short-name>
# ... commit, push ...
gh pr create --fill                        # base: main
gh pr merge --squash --delete-branch       # once the CI check is green

# release: version-bump PR merged first, then tag main
git switch main && git pull
git tag vX.Y.Z && git push origin vX.Y.Z   # release workflow builds + publishes

# patch an older release (rare)
git switch -c release/X.Y.Z vX.Y.Z
```

## GitHub Actions — build + release

- `.github/workflows/ci.yml` runs on **pull requests** and pushes to `main`: `npm ci`, typecheck, `check:plan`, unit tests and an `expo prebuild` sanity check. The golden-fixture suites (all 328 tests) run when the repo secret `LAMPSTAND_FIXTURES_AGE_KEY` is present: CI decrypts `tests/fixtures/lampstand-fixtures.tar.gz.age` — an **age**-encrypted tar.gz of the NIV MyBible module + the six EGW EPUBs, with the public key `age1vxv43u0fjwxf5uf4hgn8chhuhswwnd2cecqlhyvj0pd2wujddvxse850tp` — into `$RUNNER_TEMP/fixtures` and sets `LAMPSTAND_FIXTURES_DIR`. Fork PRs have no secrets, so they run the 18 fixture-independent suites (287 tests) only. Locally the tests read the fixtures from `LAMPSTAND_FIXTURES_DIR` or the build-host default path.

`.github/workflows/release.yml` builds the signed release APK on GitHub's runners:

- **Push a version tag** → builds, then creates the GitHub Release named after the tag with `lampstand-vX.Y.Z-release.apk` + `lampstand-vX.Y.Z-release.apk.sha256` attached.
- **Run workflow** (manual dispatch) → builds and uploads the APK as a workflow artifact only.

```bash
# cut a release
# 1. bump expo.version + expo.android.versionCode in app.json (and "version" in package.json)
git commit -am "Lampstand vX.Y.Z"
git tag vX.Y.Z && git push origin vX.Y.Z
```

Repository secrets required (Settings → Secrets and variables → Actions):

| Secret | Value |
|---|---|
| `LAMPSTAND_KEYSTORE_BASE64` | `base64 -w0 lampstand-release.jks` |
| `LAMPSTAND_KEYSTORE_PASSWORD` | keystore password |
| `LAMPSTAND_KEY_ALIAS` | key alias |
| `LAMPSTAND_KEY_PASSWORD` | key password |

The workflow installs `platforms;android-37.0`, `build-tools;37.0.0`, `ndk;27.1.12297006` and `cmake;3.22.1`, runs `npm ci`, typecheck + `check:plan` (the fixture-dependent vitest suites need the NIV module + EPUBs, which are not in the repo), `expo prebuild`, Gradle `assembleRelease`, then asserts the APK has no INTERNET permission and `allowBackup=false` and verifies the signature before uploading/publishing.

## Verification commands (for the built APK)

```bash
$ANDROID_HOME/build-tools/36.0.0/aapt2 dump badging dist/lampstand-v0.2.1-release.apk | grep -E "package:|minSdkVersion|targetSdkVersion|native-code"
$ANDROID_HOME/build-tools/36.0.0/aapt2 dump permissions dist/lampstand-v0.2.1-release.apk
$ANDROID_HOME/build-tools/36.0.0/aapt2 dump xmltree dist/lampstand-v0.2.1-release.apk --file AndroidManifest.xml | grep -E "allowBackup|debuggable"
$ANDROID_HOME/build-tools/36.0.0/apksigner verify --verbose --print-certs dist/lampstand-v0.2.1-release.apk
```

Expected: `package: name='com.lindsaysperring.lampstand' versionCode='5' versionName='0.2.1'`, `minSdkVersion:'24'`, `targetSdkVersion:'36'`, `native-code: 'arm64-v8a'`; permissions list has no `android.permission.INTERNET`; manifest has `android:allowBackup=false` and no `debuggable`; `apksigner` reports **Verifies** (APK Signature Scheme v2), signer `CN=Lampstand, OU=Personal, O=Lampstand, L=Adelaide, ST=SA, C=AU`, certificate SHA-256 `1e5563757fd49185433944d083dcb4faf3d6ad986417582453629b3e4110f325` (same release key as prior builds). Note: the application ID changed in 0.1.2 to `com.lindsaysperring.lampstand`; builds from 0.1.2 onward are a separate app from `com.lampstand.app` (0.1.0/0.1.1) and do not install over it.

## Project layout

```
app/            Expo Router screens (tabs: Today, Plan, Calendar, Settings; readers, import, backup, history)
src/            db, repositories, domain logic, import pipelines, parsers, backup, state, theme
assets/         icons/splash + bundled plan.json
data-source/    verbatim plan sources used to build assets/plan/plan.json
scripts/        plan builder/validator, migration generator, brand-asset generator
plugins/        Expo config plugin (release signing + gradle settings)
tests/          vitest suites (plan data, parsers, golden imports, backup, calendar, DB)
android/        generated by `expo prebuild` — git-ignored, not committed
dist/           built APK + SHA256SUMS.txt — git-ignored
BUILD-NOTES.md  milestone build notes and verification evidence (T1–T9)
```

## License

Lampstand is free software: you can redistribute it and/or modify it under the terms of the **GNU Affero General Public License, version 3** (AGPL-3.0-or-later), as published by the Free Software Foundation. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.

See [`LICENSE`](LICENSE) for the full license text.

Copyright (C) 2026 sperringlindsay-hermes.
