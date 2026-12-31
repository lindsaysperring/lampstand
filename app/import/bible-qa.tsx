import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { openBibleModuleDb } from '../../src/db/moduleDb';
import { buildBibleQaReport, type BibleDayQa, type BibleQaReport } from '../../src/import/bibleQa';
import { loadVerseIndex } from '../../src/parsers/bibleValidate';
import { getActiveBible, type ImportedBible } from '../../src/repositories/bibleRepository';
import { useDb } from '../../src/state/dbProvider';
import { useAppStore } from '../../src/state/appStore';
import { colors, radius, spacing } from '../../src/theme';

type Phase = 'loading' | 'no-active' | 'ready' | 'error';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export default function BibleQaScreen() {
  const { db, plan } = useDb();
  const router = useRouter();
  const bibleRevision = useAppStore((s) => s.bibleRevision);
  const requestIdRef = useRef(0);

  const [phase, setPhase] = useState<Phase>('loading');
  const [active, setActive] = useState<ImportedBible | null>(null);
  const [report, setReport] = useState<BibleQaReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setPhase('loading');
    setError(null);
    try {
      const activeBible = await getActiveBible(db);
      if (requestId !== requestIdRef.current) return;
      if (!activeBible) {
        setActive(null);
        setReport(null);
        setPhase('no-active');
        return;
      }
      const handle = await openBibleModuleDb(activeBible.stored_path);
      try {
        const index = await loadVerseIndex(handle.db);
        const rep = buildBibleQaReport(plan, index);
        if (requestId !== requestIdRef.current) return;
        setActive(activeBible);
        setReport(rep);
        setPhase('ready');
      } finally {
        await handle.close().catch(() => {});
      }
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setError(errorMessage(err));
      setPhase('error');
    }
  }, [db, plan]);

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        requestIdRef.current += 1;
      };
    }, [bibleRevision, load]),
  );

  if (phase === 'loading') {
    return (
      <View style={styles.centered}>
        <Stack.Screen options={{ title: 'Bible QA' }} />
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.centeredText}>Checking readings against the active Bible…</Text>
      </View>
    );
  }

  if (phase === 'no-active') {
    return (
      <View style={styles.centered}>
        <Stack.Screen options={{ title: 'Bible QA' }} />
        <Text style={styles.centeredTitle}>No Bible module imported yet.</Text>
        <Text style={styles.centeredText}>
          Import a MyBible .SQLite3 module, then return here to check every day's readings.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/import/bible')}
          style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
        >
          <Text style={styles.primaryButtonText}>Import a Bible module</Text>
        </Pressable>
      </View>
    );
  }

  if (phase === 'error') {
    return (
      <View style={styles.centered}>
        <Stack.Screen options={{ title: 'Bible QA' }} />
        <Text style={styles.centeredTitle}>Could not check the active Bible</Text>
        <Text style={styles.errorText}>{error ?? 'An unknown error occurred.'}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void load()}
          style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
        >
          <Text style={styles.primaryButtonText}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  if (!report) return null;

  const entries: BibleDayQa[] = report.sections.flatMap((section) =>
    section.days.map((day) => ({ ...day, section: section.section })),
  );
  const notesCount = entries.reduce((count, entry) => count + entry.notes.length, 0);

  const header = (
    <View>
      <View style={styles.summaryCard}>
        <Text style={styles.kicker}>Active module</Text>
        <Text style={styles.moduleName}>
          {active?.translation ?? active?.file_name ?? 'Unknown module'}
        </Text>
        {active && <Text style={styles.fileName}>{active.file_name}</Text>}
        <Text style={styles.countLine}>Days with a Bible reading: {report.totalDays}</Text>
        <Text style={styles.countLine}>OK: {report.okDays}</Text>
        <Text style={styles.countLine}>With issues: {report.issueDays}</Text>
        <Text style={styles.countLine}>Ranges: {report.totalRanges}</Text>
        <Text style={styles.countLine}>Verses: {report.totalVerses}</Text>
        {report.issueDays === 0 ? (
          <Text style={styles.allOkNote}>All readings resolve against this module.</Text>
        ) : null}
        {notesCount > 0 ? (
          <Text style={styles.notesCount}>
            {notesCount} normalization {notesCount === 1 ? 'note' : 'notes'} — these readings
            still resolve.
          </Text>
        ) : null}
      </View>
      <Text style={styles.sectionNote}>
        Readings are checked against the active module. Issues mean a reading could not be
        resolved; notes mark source corrections that still resolve.
      </Text>
    </View>
  );

  const footer = (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push('/import/bible')}
      style={({ pressed }) => [styles.footerLink, pressed && styles.pressed]}
    >
      <Text style={styles.footerLinkText}>Manage Bible modules</Text>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: 'Bible QA' }} />
      <FlatList
        data={entries}
        keyExtractor={(item) => `${item.section}-${item.day}`}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        contentContainerStyle={styles.content}
        renderItem={({ item }) => {
          const ok = item.status === 'ok';
          return (
            <View style={styles.rowCard}>
              <View style={styles.rowHeader}>
                <View style={styles.rowHeaderText}>
                  <Text style={styles.rowTitle}>
                    Section {item.section} · Day {item.day}
                  </Text>
                  <Text style={styles.rowRef}>{item.ref}</Text>
                </View>
                <View style={[styles.pill, ok ? styles.pillOk : styles.pillIssues]}>
                  <Text style={[styles.pillText, ok ? styles.pillTextOk : styles.pillTextIssues]}>
                    {ok ? 'OK' : 'Issues'}
                  </Text>
                </View>
              </View>
              {item.issues.map((issue, index) => (
                <Text key={`issue-${index}`} style={styles.issueText}>
                  {issue}
                </Text>
              ))}
              {item.notes.map((note, index) => (
                <Text key={`note-${index}`} style={styles.noteText}>
                  Note: {note}
                </Text>
              ))}
              <Text style={styles.rowCounts}>
                {item.verseCount} verses · {item.rangeCount} ranges
              </Text>
            </View>
          );
        }}
      />
    </View>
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
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    backgroundColor: colors.background,
  },
  centeredTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
  },
  centeredText: {
    marginTop: spacing.sm,
    fontSize: 14,
    lineHeight: 21,
    color: colors.muted,
    textAlign: 'center',
  },
  errorText: {
    marginTop: spacing.sm,
    fontSize: 14,
    color: colors.danger,
    textAlign: 'center',
  },
  primaryButton: {
    marginTop: spacing.lg,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
  },
  primaryButtonText: {
    color: colors.onAccent,
    fontWeight: '600',
    fontSize: 15,
  },
  pressed: {
    opacity: 0.75,
  },
  summaryCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  kicker: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: colors.muted,
    textTransform: 'uppercase',
  },
  moduleName: {
    marginTop: spacing.xs,
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
  },
  fileName: {
    marginTop: 2,
    fontSize: 13,
    color: colors.muted,
  },
  countLine: {
    marginTop: spacing.xs,
    fontSize: 14,
    color: colors.text,
  },
  allOkNote: {
    marginTop: spacing.md,
    fontSize: 13,
    fontWeight: '600',
    color: colors.complete,
  },
  notesCount: {
    marginTop: spacing.xs,
    fontSize: 12,
    color: colors.partial,
  },
  sectionNote: {
    marginTop: spacing.md,
    marginBottom: spacing.md,
    fontSize: 12,
    lineHeight: 18,
    color: colors.muted,
  },
  rowCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  rowHeaderText: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  rowRef: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 18,
    color: colors.muted,
  },
  pill: {
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  pillOk: {
    backgroundColor: colors.completeSoft,
  },
  pillIssues: {
    backgroundColor: colors.dangerSoft,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  pillTextOk: {
    color: colors.complete,
  },
  pillTextIssues: {
    color: colors.danger,
  },
  issueText: {
    marginTop: spacing.sm,
    fontSize: 13,
    lineHeight: 19,
    color: colors.danger,
  },
  noteText: {
    marginTop: spacing.xs,
    fontSize: 12,
    lineHeight: 18,
    color: colors.partial,
  },
  rowCounts: {
    marginTop: spacing.sm,
    fontSize: 12,
    color: colors.muted,
  },
  footerLink: {
    marginTop: spacing.sm,
    paddingVertical: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footerLinkText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.accent,
  },
  chevron: {
    fontSize: 20,
    color: colors.accent,
  },
});
