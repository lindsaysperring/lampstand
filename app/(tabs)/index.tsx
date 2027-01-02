import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SectionSelector } from '../../src/components/SectionSelector';
import { ProgressBar, StatusBadge, StatusDot } from '../../src/components/StatusBadge';
import { useDb } from '../../src/state/dbProvider';
import { useAppStore, type SectionNumber } from '../../src/state/appStore';
import {
  getCompletionCounts,
  getNextIncompleteDay,
} from '../../src/repositories/planRepository';
import { setMeta } from '../../src/repositories/metaRepository';
import type { DayWithStatus, SectionCounts } from '../../src/domain/types';
import { formatReadingTime } from '../../src/domain/readingTime';
import {
  countDayReadingWords,
  type DayReadingWords,
} from '../../src/import/dayReadingTime';
import { colors, radius, spacing } from '../../src/theme';

interface TodayData {
  counts: SectionCounts;
  next: DayWithStatus | null;
  readingTimes: DayReadingWords;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export default function TodayScreen() {
  const { db, plan } = useDb();
  const router = useRouter();
  const section = useAppStore((s) => s.activeSection);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const progressRevision = useAppStore((s) => s.progressRevision);

  const [data, setData] = useState<TodayData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sectionInfo = plan.sections.find((s) => s.section === section);
  const bookCodes = sectionInfo ? sectionInfo.books.map((b) => b.code).join(' · ') : '';

  const load = useCallback(async () => {
    try {
      const [counts, next] = await Promise.all([
        getCompletionCounts(db, section),
        getNextIncompleteDay(db, section),
      ]);
      const readingTimes: DayReadingWords = next
        ? await countDayReadingWords(db, plan, section, next.day)
        : { bible: null, sop: null };
      setData({ counts, next, readingTimes });
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [db, plan, section]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    void load();
  }, [load, progressRevision]);

  const handleSectionChange = useCallback(
    (next: SectionNumber) => {
      setActiveSection(next);
      void setMeta(db, 'active_section', String(next)).catch(() => {
        // Non-fatal: selection still works for this session.
      });
    },
    [db, setActiveSection],
  );

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      testID="today-screen"
    >
      <SectionSelector value={section} onChange={handleSectionChange} />

      {error !== null && <Text style={styles.error}>{error}</Text>}

      {data === null ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : (
        <>
          <View style={styles.card}>
            <Text style={styles.kicker}>
              {sectionInfo?.title ?? `Section ${section}`} · {bookCodes}
            </Text>
            <Text style={styles.progressNumber}>
              {data.counts.complete} / {data.counts.total} complete
            </Text>
            <ProgressBar value={data.counts.complete} max={data.counts.total} />
            <Text style={styles.progressDetail}>
              {data.counts.partial} in progress · {data.counts.notStarted} not started
            </Text>
          </View>

          <View style={styles.card}>
            {data.next === null ? (
              <>
                <Text style={styles.kicker}>Section complete</Text>
                <Text style={styles.nextTitle}>All {data.counts.total} days complete.</Text>
                <Text style={styles.bodyText}>
                  Every reading in this section is checked off. Choose another section above to
                  continue.
                </Text>
              </>
            ) : (
              <>
                <View style={styles.nextHeader}>
                  <View style={styles.nextHeaderLeft}>
                    <StatusDot status={data.next.status} size={18} />
                    <Text style={styles.kicker}>Next up</Text>
                  </View>
                  <StatusBadge status={data.next.status} />
                </View>
                <Text style={styles.nextTitle}>Day {data.next.day}</Text>

                {data.next.bible_raw.trim() !== '' && (
                  <View style={styles.readingRow}>
                    <Text style={styles.readingLabel}>Bible</Text>
                    <View style={styles.readingValueWrap}>
                      <Text style={styles.readingValue}>{data.next.bible_raw}</Text>
                      {data.readingTimes.bible !== null && (
                        <Text style={styles.readingTime}>
                          {formatReadingTime(data.readingTimes.bible)}
                        </Text>
                      )}
                    </View>
                  </View>
                )}
                {data.next.sop_raw.trim() !== '' && (
                  <View style={styles.readingRow}>
                    <Text style={styles.readingLabel}>SOP</Text>
                    <View style={styles.readingValueWrap}>
                      <Text style={styles.readingValue}>{data.next.sop_raw}</Text>
                      {data.readingTimes.sop !== null && (
                        <Text style={styles.readingTime}>
                          {formatReadingTime(data.readingTimes.sop)}
                        </Text>
                      )}
                    </View>
                  </View>
                )}

                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push(`/day/${section}/${data.next?.day ?? 1}`)}
                  style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
                >
                  <Text style={styles.buttonLabel}>Open Day {data.next.day}</Text>
                </Pressable>
              </>
            )}
          </View>

          <Text style={styles.footnote}>
            Each section is an independent 260-day track. Tick off the Bible and SOP readings on a
            day screen; a day is complete when every reading shown for it is ticked.
          </Text>
        </>
      )}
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
  loadingBox: {
    paddingVertical: spacing.xl * 2,
    alignItems: 'center',
  },
  error: {
    marginTop: spacing.md,
    color: colors.danger,
    backgroundColor: colors.dangerSoft,
    padding: spacing.md,
    borderRadius: radius.sm,
    fontSize: 13,
  },
  card: {
    marginTop: spacing.lg,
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
  progressNumber: {
    marginTop: spacing.sm,
    fontSize: 26,
    fontWeight: '700',
    color: colors.text,
  },
  progressDetail: {
    marginTop: spacing.sm,
    fontSize: 12,
    color: colors.muted,
  },
  nextHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  nextHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  nextTitle: {
    marginTop: spacing.xs,
    fontSize: 28,
    fontWeight: '700',
    color: colors.text,
  },
  bodyText: {
    marginTop: spacing.sm,
    fontSize: 14,
    lineHeight: 20,
    color: colors.muted,
  },
  readingRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  readingLabel: {
    width: 48,
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
    paddingTop: 2,
    textTransform: 'uppercase',
  },
  readingValue: {
    fontSize: 16,
    lineHeight: 22,
    color: colors.text,
  },
  readingValueWrap: {
    flex: 1,
  },
  readingTime: {
    marginTop: 2,
    fontSize: 12,
    fontWeight: '600',
    color: colors.muted,
  },
  button: {
    marginTop: spacing.lg,
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  buttonPressed: {
    opacity: 0.85,
  },
  buttonLabel: {
    color: colors.onAccent,
    fontSize: 15,
    fontWeight: '700',
  },
  footnote: {
    marginTop: spacing.lg,
    fontSize: 12,
    lineHeight: 18,
    color: colors.muted,
  },
});
