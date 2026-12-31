import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { formatLocalDateTime } from '../src/domain/dates';
import {
  buildBackupPayload,
  countBackupTotals,
  serializeBackup,
  type BackupTotals,
} from '../src/backup/exportBackup';
import {
  BACKUP_MAX_FILE_BYTES,
  BACKUP_MAX_PROGRESS_ROWS,
  type BackupPayload,
} from '../src/backup/types';
import {
  validateBackupText,
  type BackupRejectReason,
} from '../src/backup/validateBackup';
import {
  importBackupIntoDb,
  type BackupImportMode,
  type BackupImportSummary,
} from '../src/backup/importBackup';
import { exportBackupFileName } from '../src/backup/backupFiles';
import {
  createDeviceBackupFileAdapter,
  deviceDocumentBaseDir,
  pickBackupFile,
  readPickedBackupFile,
  shareBackupFile,
  writeBackupToCache,
} from '../src/backup/deviceBackupFiles';
import { useAppStore, type SectionNumber } from '../src/state/appStore';
import { useDb } from '../src/state/dbProvider';
import { colors, radius, spacing } from '../src/theme';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

type ExportState =
  | { status: 'idle' }
  | { status: 'busy' }
  | { status: 'done'; shared: boolean; fileName: string; filePath: string; message: string }
  | { status: 'error'; message: string };

interface PendingImport {
  fileName: string;
  backup: BackupPayload;
}

interface ImportRejection {
  fileName?: string;
  reason: BackupRejectReason;
  message: string;
  detail?: string;
}

interface ImportDone {
  fileName: string;
  summary: BackupImportSummary;
}

export default function BackupScreen() {
  const { db, plan } = useDb();
  const progressRevision = useAppStore((s) => s.progressRevision);
  const bumpProgressRevision = useAppStore((s) => s.bumpProgressRevision);
  const setActiveSection = useAppStore((s) => s.setActiveSection);

  const [totals, setTotals] = useState<BackupTotals | null>(null);
  const [exportState, setExportState] = useState<ExportState>({ status: 'idle' });
  const [importBusy, setImportBusy] = useState<'picking' | BackupImportMode | null>(null);
  const [pending, setPending] = useState<PendingImport | null>(null);
  const [mode, setMode] = useState<BackupImportMode>('merge');
  const [rejection, setRejection] = useState<ImportRejection | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importDone, setImportDone] = useState<ImportDone | null>(null);

  const refreshTotals = useCallback(async () => {
    try {
      setTotals(await countBackupTotals(db));
    } catch {
      setTotals(null);
    }
  }, [db]);

  useFocusEffect(
    useCallback(() => {
      void refreshTotals();
    }, [refreshTotals, progressRevision]),
  );

  useEffect(() => {
    void refreshTotals();
  }, [refreshTotals, progressRevision]);

  const handleExport = useCallback(async () => {
    setExportState({ status: 'busy' });
    try {
      const now = new Date();
      const payload = await buildBackupPayload(db, plan, { now });
      const text = serializeBackup(payload);
      const fileName = exportBackupFileName(now);
      const filePath = await writeBackupToCache(text, fileName);
      const outcome = await shareBackupFile(filePath, 'Export Lampstand backup');
      if (outcome.shared) {
        setExportState({
          status: 'done',
          shared: true,
          fileName,
          filePath,
          message: `Backup ready to share: ${fileName} (${payload.progress.length} days, ${payload.events.length} events, progress only — no book text).`,
        });
      } else {
        setExportState({
          status: 'done',
          shared: false,
          fileName,
          filePath,
          message: `${outcome.reason ?? 'Sharing is not available on this device.'} Backup saved at: ${filePath}`,
        });
      }
    } catch (err) {
      setExportState({ status: 'error', message: errorMessage(err) });
    }
  }, [db, plan]);

  const handlePick = useCallback(async () => {
    setImportBusy('picking');
    setRejection(null);
    setImportDone(null);
    setPending(null);
    setImportError(null);
    try {
      const picked = await pickBackupFile();
      if (!picked) return;
      const { text, byteSize } = await readPickedBackupFile(picked.uri);
      const result = validateBackupText(text, { byteSize });
      if (!result.ok) {
        setRejection({
          fileName: picked.name,
          reason: result.reason,
          message: result.message,
          ...(result.detail !== undefined ? { detail: result.detail } : {}),
        });
        return;
      }
      setPending({ fileName: picked.name, backup: result.backup });
      setMode('merge');
    } catch (err) {
      setImportError(`Could not read the selected file: ${errorMessage(err)}`);
    } finally {
      setImportBusy(null);
    }
  }, []);

  const runImport = useCallback(
    async (selectedMode: BackupImportMode) => {
      if (!pending) return;
      setImportBusy(selectedMode);
      setImportError(null);
      setRejection(null);
      setImportDone(null);
      try {
        const baseDir = selectedMode === 'replace' ? await deviceDocumentBaseDir() : undefined;
        const fileAdapter =
          selectedMode === 'replace' ? await createDeviceBackupFileAdapter() : undefined;
        const result = await importBackupIntoDb(db, plan, pending.backup, {
          mode: selectedMode,
          ...(baseDir !== undefined ? { baseDir } : {}),
          ...(fileAdapter !== undefined ? { fileAdapter } : {}),
        });
        if (!result.ok) {
          setRejection({
            fileName: pending.fileName,
            reason: result.reason,
            message: result.message,
            ...(result.detail !== undefined ? { detail: result.detail } : {}),
          });
          setPending(null);
          return;
        }
        bumpProgressRevision();
        const applied = result.summary.activeSectionApplied;
        if (applied === 1 || applied === 2 || applied === 3) {
          setActiveSection(applied as SectionNumber);
        }
        setImportDone({ fileName: pending.fileName, summary: result.summary });
        setPending(null);
        await refreshTotals();
      } catch (err) {
        setImportError(errorMessage(err));
      } finally {
        setImportBusy(null);
      }
    },
    [pending, db, plan, bumpProgressRevision, setActiveSection, refreshTotals],
  );

  const confirmReplace = useCallback(() => {
    if (!pending) return;
    const currentDays = totals?.progressRows ?? 0;
    Alert.alert(
      'Replace all progress?',
      `Replace ${currentDays} day${currentDays === 1 ? '' : 's'} of your progress with ${pending.backup.progress.length} day${pending.backup.progress.length === 1 ? '' : 's'} from ${pending.fileName}? This cannot be undone. A safety copy of your current progress will be saved first (the last 3 are kept).`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Replace',
          style: 'destructive',
          onPress: () => {
            void runImport('replace');
          },
        },
      ],
    );
  }, [pending, totals, runImport]);

  const busy = importBusy !== null;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      testID="backup-screen"
    >
      <View style={styles.card}>
        <Text style={styles.kicker}>Progress only</Text>
        <Text style={styles.body}>
          A Lampstand backup contains your check-offs, timestamps, full check/uncheck event log,
          settings and imported source file names/hashes only. It never contains Bible verses or
          Spirit of Prophecy paragraphs. Files stay on this device unless you share them yourself.
        </Text>
        <Text style={styles.small}>
          Current: {totals ? `${totals.progressRows} day${totals.progressRows === 1 ? '' : 's'} tracked · ${totals.events} event${totals.events === 1 ? '' : 's'}` : '…'}
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.kicker}>Export</Text>
        <Text style={styles.cardTitle}>Save a backup file</Text>
        <Text style={styles.body}>
          Builds a JSON backup and opens the system share sheet so you can send or save it.
        </Text>
        <Pressable
          accessibilityRole="button"
          disabled={exportState.status === 'busy'}
          onPress={() => void handleExport()}
          style={({ pressed }) => [
            styles.primaryButton,
            (pressed || exportState.status === 'busy') && styles.buttonPressed,
          ]}
        >
          {exportState.status === 'busy' ? (
            <ActivityIndicator color={colors.onAccent} />
          ) : (
            <Text style={styles.primaryButtonText}>Export backup file</Text>
          )}
        </Pressable>

        {exportState.status === 'done' && (
          <View style={[styles.resultBox, styles.resultOk]}>
            <Text style={styles.resultOkText}>{exportState.message}</Text>
            {exportState.shared && (
              <Text style={styles.resultPath} selectable>
                {exportState.filePath}
              </Text>
            )}
          </View>
        )}
        {exportState.status === 'error' && (
          <View style={[styles.resultBox, styles.resultBad]}>
            <Text style={styles.resultBadText}>{exportState.message}</Text>
          </View>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.kicker}>Import</Text>
        <Text style={styles.cardTitle}>Restore from a backup file</Text>
        <Text style={styles.body}>
          Pick a Lampstand backup JSON (max 5 MB, up to {BACKUP_MAX_PROGRESS_ROWS} progress rows).
          The file is validated strictly before anything changes. Merge keeps the newest check per
          category; Replace writes a safety copy first, then replaces all progress and events.
        </Text>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => void handlePick()}
          style={({ pressed }) => [
            styles.secondaryButton,
            (pressed || busy) && styles.buttonPressed,
          ]}
        >
          {importBusy === 'picking' ? (
            <ActivityIndicator color={colors.accent} />
          ) : (
            <Text style={styles.secondaryButtonText}>Choose backup file…</Text>
          )}
        </Pressable>

        {importError !== null && (
          <View style={[styles.resultBox, styles.resultBad]}>
            <Text style={styles.resultBadText}>{importError}</Text>
          </View>
        )}

        {rejection !== null && (
          <View style={[styles.resultBox, styles.resultBad]}>
            <Text style={styles.resultBadTitle}>Backup not imported</Text>
            {rejection.fileName !== undefined && (
              <Text style={styles.resultDetail}>File: {rejection.fileName}</Text>
            )}
            <Text style={styles.resultBadText}>{rejection.message}</Text>
            <Text style={styles.resultDetail}>Reason: {rejection.reason}</Text>
            {rejection.detail !== undefined && (
              <Text style={styles.resultDetail}>Detail: {rejection.detail}</Text>
            )}
            <Text style={styles.resultDetail}>Your progress was not changed.</Text>
          </View>
        )}

        {pending !== null && (
          <View style={styles.previewBox}>
            <Text style={styles.previewTitle}>Ready to import</Text>
            <Text style={styles.previewLine}>File: {pending.fileName}</Text>
            <Text style={styles.previewLine}>
              Exported: {formatLocalDateTime(pending.backup.exportedAt)} · app v
              {pending.backup.app.version}
            </Text>
            <Text style={styles.previewLine}>
              Device: {pending.backup.deviceId} · section {pending.backup.settings.activeSection}
            </Text>
            <Text style={styles.previewLine}>
              Contains {pending.backup.progress.length} progress row
              {pending.backup.progress.length === 1 ? '' : 's'} and {pending.backup.events.length}{' '}
              event{pending.backup.events.length === 1 ? '' : 's'}
            </Text>
            <Text style={styles.previewLine}>
              Sources: Bible{' '}
              {pending.backup.sources.bible
                ? `${pending.backup.sources.bible.fileName} (${pending.backup.sources.bible.translation ?? 'unknown translation'})`
                : 'none'}
              {' · '}SOP{' '}
              {pending.backup.sources.sop.length === 0
                ? 'none'
                : pending.backup.sources.sop.map((s) => s.code).join(', ')}
            </Text>
            {pending.backup.planFingerprint.toLowerCase() !== plan.planFingerprint.toLowerCase() && (
              <Text style={styles.warningText}>
                This backup was made with a different plan version. Progress rows are still
                applied by section and day.
              </Text>
            )}

            <Text style={styles.modeLabel}>Import mode</Text>
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ selected: mode === 'merge' }}
              onPress={() => setMode('merge')}
              style={({ pressed }) => [
                styles.modeRow,
                mode === 'merge' && styles.modeRowActive,
                pressed && styles.buttonPressed,
              ]}
            >
              <View style={[styles.radio, mode === 'merge' && styles.radioActive]}>
                {mode === 'merge' && <View style={styles.radioDot} />}
              </View>
              <View style={styles.modeBody}>
                <Text style={styles.modeTitle}>Merge (recommended)</Text>
                <Text style={styles.modeHint}>
                  Keeps existing progress; for each day and category the newest check timestamp
                  wins. Imported events are added without duplicates.
                </Text>
              </View>
            </Pressable>
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ selected: mode === 'replace' }}
              onPress={() => setMode('replace')}
              style={({ pressed }) => [
                styles.modeRow,
                mode === 'replace' && styles.modeRowActive,
                pressed && styles.buttonPressed,
              ]}
            >
              <View style={[styles.radio, mode === 'replace' && styles.radioActive]}>
                {mode === 'replace' && <View style={styles.radioDot} />}
              </View>
              <View style={styles.modeBody}>
                <Text style={styles.modeTitle}>Replace all progress</Text>
                <Text style={styles.modeHint}>
                  Deletes current progress and events, then restores exactly what is in this file.
                  A safety copy of current progress is saved first (last 3 kept).
                </Text>
              </View>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => {
                if (mode === 'merge') void runImport('merge');
                else confirmReplace();
              }}
              style={({ pressed }) => [
                styles.primaryButton,
                mode === 'replace' && styles.dangerButton,
                (pressed || busy) && styles.buttonPressed,
              ]}
            >
              {importBusy === 'merge' || importBusy === 'replace' ? (
                <ActivityIndicator color={colors.onAccent} />
              ) : (
                <Text style={styles.primaryButtonText}>
                  {mode === 'merge' ? 'Merge into current progress' : 'Replace current progress…'}
                </Text>
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => setPending(null)}
              style={({ pressed }) => [styles.clearButton, pressed && styles.buttonPressed]}
            >
              <Text style={styles.clearButtonText}>Clear selected file</Text>
            </Pressable>
          </View>
        )}

        {importDone !== null && (
          <View style={[styles.resultBox, styles.resultOk]}>
            <Text style={styles.resultOkTitle}>
              {importDone.summary.mode === 'merge' ? 'Merged' : 'Replaced'} from{' '}
              {importDone.fileName}
            </Text>
            <Text style={styles.resultOkText}>
              Days: {importDone.summary.daysInBackup} from backup ({importDone.summary.daysBefore}{' '}
              → {importDone.summary.daysAfter} tracked)
            </Text>
            <Text style={styles.resultOkText}>
              Events: {importDone.summary.eventsInserted} added, {importDone.summary.eventsSkipped}{' '}
              already present ({importDone.summary.eventsInFile} in file,{' '}
              {importDone.summary.eventsAfter} total)
            </Text>
            <Text style={styles.resultOkText}>
              Active section set to Section {importDone.summary.activeSectionApplied}
            </Text>
            {importDone.summary.safetyCopyPath !== null && (
              <Text style={styles.resultPath} selectable>
                Safety copy: {importDone.summary.safetyCopyPath}
              </Text>
            )}
            {importDone.summary.missingSources.length > 0 && (
              <View style={styles.missingBox}>
                <Text style={styles.missingTitle}>Re-import these files to read:</Text>
                {importDone.summary.missingSources.map((item) => (
                  <Text key={item} style={styles.missingItem}>
                    • {item}
                  </Text>
                ))}
                <Text style={styles.missingHint}>
                  Your progress was restored. Readings for these sources become available after
                  you import the matching files again.
                </Text>
              </View>
            )}
            {importDone.summary.warnings.map((warning) => (
              <Text key={warning} style={styles.warningText}>
                {warning}
              </Text>
            ))}
          </View>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.kicker}>Safety copies</Text>
        <Text style={styles.small}>
          Replace imports store a timestamped copy of your current progress in app-private
          storage under safety-copies/, keeping the last 3 copies. Nothing is uploaded, and
          backups never include book text (limit {Math.round(BACKUP_MAX_FILE_BYTES / (1024 * 1024))} MB per
          backup file).
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xl * 2,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.lg,
  },
  kicker: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: colors.muted,
    textTransform: 'uppercase',
  },
  cardTitle: {
    marginTop: spacing.xs,
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
  },
  body: {
    marginTop: spacing.sm,
    fontSize: 13,
    lineHeight: 19,
    color: colors.text,
  },
  small: {
    marginTop: spacing.sm,
    fontSize: 12,
    lineHeight: 18,
    color: colors.muted,
  },
  primaryButton: {
    marginTop: spacing.md,
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  dangerButton: {
    backgroundColor: colors.danger,
  },
  primaryButtonText: {
    color: colors.onAccent,
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryButton: {
    marginTop: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.accent,
    minHeight: 44,
  },
  secondaryButtonText: {
    color: colors.accent,
    fontSize: 15,
    fontWeight: '700',
  },
  buttonPressed: {
    opacity: 0.7,
  },
  resultBox: {
    marginTop: spacing.md,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: 4,
  },
  resultOk: {
    backgroundColor: colors.completeSoft,
  },
  resultBad: {
    backgroundColor: colors.dangerSoft,
  },
  resultOkTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.complete,
  },
  resultOkText: {
    fontSize: 13,
    lineHeight: 19,
    color: colors.text,
  },
  resultBadTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.danger,
  },
  resultBadText: {
    fontSize: 13,
    lineHeight: 19,
    color: colors.danger,
  },
  resultDetail: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.text,
  },
  resultPath: {
    fontSize: 11,
    lineHeight: 16,
    color: colors.muted,
  },
  previewBox: {
    marginTop: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
    padding: spacing.md,
    gap: 3,
  },
  previewTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  previewLine: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.text,
  },
  warningText: {
    marginTop: spacing.sm,
    fontSize: 12,
    lineHeight: 17,
    color: colors.partial,
    fontWeight: '600',
  },
  modeLabel: {
    marginTop: spacing.md,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: colors.muted,
    textTransform: 'uppercase',
  },
  modeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    marginTop: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    padding: spacing.sm,
  },
  modeRowActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.none,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  radioActive: {
    borderColor: colors.accent,
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.accent,
  },
  modeBody: {
    flex: 1,
  },
  modeTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  modeHint: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 17,
    color: colors.muted,
  },
  clearButton: {
    marginTop: spacing.sm,
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  clearButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.muted,
  },
  missingBox: {
    marginTop: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.sm,
  },
  missingTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.danger,
  },
  missingItem: {
    marginTop: 3,
    fontSize: 12,
    lineHeight: 17,
    color: colors.text,
  },
  missingHint: {
    marginTop: spacing.xs,
    fontSize: 11,
    lineHeight: 16,
    color: colors.muted,
  },
});
