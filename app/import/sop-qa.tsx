import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import {
  buildSopQaReport,
  listSopQaAllDays,
  type SopDayQa,
  type SopQaReport,
} from '../../src/import/sopQa';
import { useAppStore } from '../../src/state/appStore';
import { useDb } from '../../src/state/dbProvider';
import { colors, radius, spacing } from '../../src/theme';

type Phase = 'loading' | 'ready' | 'error';
type Filter = 'all' | 'issues';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function statusLabel(day: SopDayQa): string {
  if (day.ok) return 'OK';
  if (!day.resolved) return 'Unresolved';
  return 'Adjusted';
}

export default function SopQaScreen() {
  const { db, plan } = useDb();
  const router = useRouter();
  const sopRevision = useAppStore((s) => s.sopRevision);

  const [phase, setPhase] = useState<Phase>('loading');
  const [report, setReport] = useState<SopQaReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');

  const load = useCallback(async () => {
    setPhase('loading');
    setError(null);
    try {
      const next = await buildSopQaReport(db, plan);
      setReport(next);
      setPhase('ready');
    } catch (err) {
      setError(errorMessage(err));
      setPhase('error');
    }
  }, [db, plan]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load, sopRevision]),
  );

  if (phase === 'loading') {
    return (
      <View style={styles.centered}>
        <Stack.Screen options={{ title: 'SOP QA' }} />
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.centeredText}>Checking SOP readings against imported editions…</Text>
      </View>
    );
  }

  if (phase === 'error' || !report) {
    return (
      <View style={styles.centered}>
        <Stack.Screen options={{ title: 'SOP QA' }} />
        <Text style={styles.centeredTitle}>Could not build the SOP QA report</Text>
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

  const allDays = listSopQaAllDays(report);
  const entries = filter === 'issues' ? allDays.filter((day) => !day.ok) : allDays;
  const awaiting = allDays.filter((day) => !day.hasStoredRanges).length;
  const activeBookList = report.books;

  const header = (
    <View>
      <View style={styles.summaryCard}>
        <Text style={styles.kicker}>SOP QA summary</Text>
        <Text style={styles.countLine}>SOP days in plan: {report.totalDays}</Text>
        <Text style={styles.countLine}>OK: {report.okDays}</Text>
        <Text style={styles.countLine}>
          Unresolved: {report.unresolvedDays}
          {awaiting > 0 ? ` (${awaiting} awaiting an imported book)` : ''}
        </Text>
        <Text style={styles.countLine}>Issue days: {report.issueDays}</Text>
        <Text style={styles.countLine}>
          Spans: {report.resolvedSpans} / {report.totalSpans} resolved
        </Text>
        {report.books.length === 0 ? (
          <Text style={styles.noteText}>
            No SOP EPUBs imported yet — every day shows as awaiting its book.
          </Text>
        ) : (
          <View style={styles.coverageBlock}>
            <Text style={styles.subKicker}>Active editions &amp; coverage</Text>
            {activeBookList.map((book) => (
              <Text key={book.code} style={styles.coverageLine}>
                {book.title} ({book.code}): {book.coveredParagraphs} / {book.totalParagraphs}
                {'  ·  '}pp. {book.pageRange}
              </Text>
            ))}
          </View>
        )}
        <Text style={styles.smallNote}>
          Issues mean a reading could not be resolved; anchor-adjusted readings still resolve
          but were clamped to the nearest paragraph.
        </Text>
      </View>

      <View style={styles.filterRow}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setFilter('all')}
          style={[styles.filterPill, filter === 'all' && styles.filterPillActive]}
        >
          <Text
            style={[styles.filterText, filter === 'all' && styles.filterTextActive]}
          >
            All days ({allDays.length})
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => setFilter('issues')}
          style={[styles.filterPill, filter === 'issues' && styles.filterPillActive]}
        >
          <Text
            style={[styles.filterText, filter === 'issues' && styles.filterTextActive]}
          >
            Issues only ({allDays.filter((day) => !day.ok).length})
          </Text>
        </Pressable>
      </View>
      {entries.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No issue days.</Text>
          <Text style={styles.emptyText}>Every SOP reading is resolved with no issues.</Text>
        </View>
      ) : null}
    </View>
  );

  const footer = (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push('/import/sop')}
      style={({ pressed }) => [styles.footerLink, pressed && styles.pressed]}
    >
      <Text style={styles.footerLinkText}>Manage SOP EPUBs</Text>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: 'SOP QA' }} />
      <FlatList
        data={entries}
        keyExtractor={(item) => `${item.section}-${item.day}`}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        contentContainerStyle={styles.content}
        renderItem={({ item }) => {
          const label = statusLabel(item);
          const ok = item.ok;
          return (
            <View style={styles.rowCard}>
              <View style={styles.rowHeader}>
                <View style={styles.rowHeaderText}>
                  <Text style={styles.rowTitle}>
                    Section {item.section} · Day {item.day}
                  </Text>
                  <Text style={styles.rowRef}>{item.ref}</Text>
                </View>
                <View
                  style={[
                    styles.pill,
                    ok ? styles.pillOk : item.resolved ? styles.pillAdjusted : styles.pillIssues,
                  ]}
                >
                  <Text
                    style={[
                      styles.pillText,
                      ok
                        ? styles.pillTextOk
                        : item.resolved
                          ? styles.pillTextAdjusted
                          : styles.pillTextIssues,
                    ]}
                  >
                    {label}
                  </Text>
                </View>
              </View>
              {item.issues.map((issue, index) => (
                <Text key={`issue-${index}`} style={styles.issueText}>
                  {issue}
                </Text>
              ))}
              {item.notes.map((note, index) => (
                <Text key={`note-${index}`} style={styles.noteLine}>
                  Note: {note}
                </Text>
              ))}
              <Text style={styles.rowCounts}>
                {item.resolvedSpans} / {item.spanCount} spans resolved
                {item.hasStoredRanges ? '' : ' · no imported edition for this reading yet'}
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
  subKicker: {
    marginTop: spacing.md,
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
  },
  countLine: {
    marginTop: spacing.xs,
    fontSize: 14,
    lineHeight: 20,
    color: colors.text,
  },
  coverageBlock: {
    marginTop: spacing.sm,
  },
  coverageLine: {
    marginTop: spacing.xs,
    fontSize: 13,
    lineHeight: 19,
    color: colors.text,
  },
  smallNote: {
    marginTop: spacing.md,
    fontSize: 12,
    lineHeight: 18,
    color: colors.muted,
  },
  noteText: {
    marginTop: spacing.sm,
    fontSize: 13,
    lineHeight: 19,
    color: colors.partial,
  },
  filterRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  filterPill: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  filterPillActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  filterText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
  },
  filterTextActive: {
    color: colors.onAccent,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  emptyText: {
    marginTop: spacing.xs,
    fontSize: 13,
    lineHeight: 19,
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
    lineHeight: 19,
    color: colors.muted,
  },
  pill: {
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  pillOk: {
    backgroundColor: colors.completeSoft,
  },
  pillAdjusted: {
    backgroundColor: colors.partialSoft,
  },
  pillIssues: {
    backgroundColor: colors.dangerSoft,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  pillTextOk: {
    color: colors.complete,
  },
  pillTextAdjusted: {
    color: colors.partial,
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
  noteLine: {
    marginTop: spacing.xs,
    fontSize: 12,
    lineHeight: 18,
    color: colors.muted,
  },
  rowCounts: {
    marginTop: spacing.sm,
    fontSize: 12,
    color: colors.muted,
  },
  footerLink: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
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
