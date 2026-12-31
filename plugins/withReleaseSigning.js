/**
 * Lampstand release build config plugin.
 *
 * Keeps the release-only native configuration in the repo (android/ is a generated,
 * git-ignored CNG folder) so `npx expo prebuild --platform android` reproduces it:
 *
 *  1. Release signingConfig on the app module, reading the keystore + passwords from
 *     environment variables (never committed):
 *       LAMPSTAND_KEYSTORE_PATH, LAMPSTAND_KEYSTORE_PASSWORD,
 *       LAMPSTAND_KEY_ALIAS, LAMPSTAND_KEY_PASSWORD
 *     A task-graph guard fails release builds early with a clear message when any of
 *     those variables is missing. Debug builds are unaffected.
 *  2. Gradle properties tuned for this project / host:
 *       reactNativeArchitectures=arm64-v8a   (sideload target ABI)
 *       hermesEnabled=true                   (Hermes bytecode, no JIT)
 *       android.enableMinifyInReleaseBuilds=true  (R8/ProGuard minify in release)
 *       org.gradle.jvmargs / org.gradle.workers.max  (bounded memory use)
 */
const { withAppBuildGradle, withGradleProperties } = require('expo/config-plugins');

const MARKER = '// lampstand:release-signing';

const SIGNING_BLOCK = `
        ${MARKER}
        release {
            // Release signing material comes from the environment; never from the repo.
            // Required: LAMPSTAND_KEYSTORE_PATH, LAMPSTAND_KEYSTORE_PASSWORD,
            //           LAMPSTAND_KEY_ALIAS, LAMPSTAND_KEY_PASSWORD
            def ksPath = System.getenv('LAMPSTAND_KEYSTORE_PATH')
            if (ksPath) {
                storeFile file(ksPath)
                storePassword System.getenv('LAMPSTAND_KEYSTORE_PASSWORD')
                keyAlias System.getenv('LAMPSTAND_KEY_ALIAS')
                keyPassword System.getenv('LAMPSTAND_KEY_PASSWORD')
            }
        }
`;

const GUARD = `
${MARKER}-guard
gradle.taskGraph.whenReady { graph ->
    def releaseTasks = graph.allTasks.findAll { t ->
        t.name == 'assembleRelease' || t.name == 'bundleRelease' || t.name == 'packageRelease' || t.name == 'validateSigningRelease'
    }
    if (!releaseTasks.isEmpty()) {
        def required = ['LAMPSTAND_KEYSTORE_PATH', 'LAMPSTAND_KEYSTORE_PASSWORD', 'LAMPSTAND_KEY_ALIAS', 'LAMPSTAND_KEY_PASSWORD']
        def missing = required.findAll { !System.getenv(it) }
        if (!missing.isEmpty()) {
            throw new GradleException("Lampstand release signing: missing environment variable(s): " + missing.join(', ') + ". Load the keystore env file and re-run (see README 'Rebuild from source').")
        }
    }
}
`;

const GRADLE_PROPERTIES = {
  reactNativeArchitectures: 'arm64-v8a',
  hermesEnabled: 'true',
  'android.enableMinifyInReleaseBuilds': 'true',
  // Host is memory-constrained (5.9 GB RAM, shared): one bounded JVM, Kotlin compilation
  // in-process (no separate 2 GB Kotlin daemon), serial GC and a single worker.
  'org.gradle.jvmargs': '-Xmx1600m -XX:MaxMetaspaceSize=384m -XX:ReservedCodeCacheSize=128m -XX:+UseSerialGC',
  'org.gradle.parallel': 'false',
  'org.gradle.workers.max': '1',
  'kotlin.compiler.execution.strategy': 'in-process',
};

/** @type {import('expo/config-plugins').ConfigPlugin} */
const withReleaseSigning = (config) => {
  config = withGradleProperties(config, (cfg) => {
    for (const [key, value] of Object.entries(GRADLE_PROPERTIES)) {
      const existing = cfg.modResults.find((item) => item.type === 'property' && item.key === key);
      if (existing) {
        existing.value = value;
      } else {
        cfg.modResults.push({ type: 'property', key, value });
      }
    }
    return cfg;
  });

  config = withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      throw new Error('[withReleaseSigning] expected a Groovy android/app/build.gradle');
    }
    let src = cfg.modResults.contents;
    if (src.includes(MARKER)) {
      return cfg; // already patched (prebuild re-run)
    }

    const signingConfigsRe = /(signingConfigs\s*\{\s*\n)/;
    if (!signingConfigsRe.test(src)) {
      throw new Error('[withReleaseSigning] could not find the signingConfigs block in android/app/build.gradle');
    }
    src = src.replace(signingConfigsRe, (match) => match + SIGNING_BLOCK);

    const releaseSigningRe = /(release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/;
    if (!releaseSigningRe.test(src)) {
      throw new Error('[withReleaseSigning] could not find `signingConfig signingConfigs.debug` in the release buildType');
    }
    // Target the release buildType inside `buildTypes { ... }` only: the signingConfigs
    // block inserted above also has a `release {` and must not swallow the match.
    const buildTypesIdx = src.search(/buildTypes\s*\{/);
    const releaseTypeIdx = buildTypesIdx < 0 ? -1 : src.slice(buildTypesIdx).search(/release\s*\{/);
    if (buildTypesIdx < 0 || releaseTypeIdx < 0) {
      throw new Error('[withReleaseSigning] could not find the release buildType in android/app/build.gradle');
    }
    const releaseStart = buildTypesIdx + releaseTypeIdx;
    const signingRe = /signingConfig signingConfigs\.debug/;
    const head = src.slice(0, releaseStart);
    const tail = src.slice(releaseStart);
    if (!signingRe.test(tail)) {
      throw new Error('[withReleaseSigning] could not find the release buildType signingConfig');
    }
    src = head + tail.replace(signingRe, 'signingConfig signingConfigs.release');

    src += GUARD;
    cfg.modResults.contents = src;
    return cfg;
  });

  return config;
};

module.exports = withReleaseSigning;
