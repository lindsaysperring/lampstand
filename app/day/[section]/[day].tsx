import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBadge } from '../../../src/components/StatusBadge';
import { formatLocalDateTime } from '../../../src/domain/dates';
import {
  dayStatus,
  EMPTY_PROGRESS_STATE,
  planCategoryToggle,
  presenceFromDay,
} from '../../../src/domain/progress';
import type {
  Category,
  PlanDayRow,
  ProgressEvent,
  ProgressRow,
} from '../../../src/domain/types';
import { useDb } from '../../../src/state/dbProvider';
import { useAppStore } from '../../../src/state/appStore';
import { getDay } from '../../../src/repositories/planRepository';
import {
  getProgress,
  listEvents,
  setCategory,
} from '../../../src/repositories/progressRepository';
import { formatReadingTime } from '../../../src/domain/readingTime';
import {
  countDayReadingWords,
  type DayReadingWords,
} from '../../../src/import/dayReadingTime';
import { colors, radius, spacing } from '../../../src/theme';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface CategoryCardProps {
  title: string;
  shortName: string;
  refText: string;
  readingTime: string | null;
  hint: string;
  checked: boolean;
  doneAt: string | null;
  busy: boolean;
  onToggle: () => void;
  onOpen?: () => void;
}

function CategoryCard({
  title,
  shortName,
  refText,
  readingTime,
  hint,
  checked,
  doneAt,
  busy,
  onToggle,
  onOpen,
}: CategoryCardProps) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.kicker}>{title}</Text>
        {checked && doneAt !== null && (
          <Text style={styles.completedAt}>Completed {formatLocalDateTime(doneAt)}</Text>
        )}
      </View>
      {onOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Read ${title}`}
          onPress={onOpen}
          style={({ pressed }) => [styles.readerLink, pressed && styles.readerLinkPressed]}
        >
          <Text style={styles.refText}>{refText}</Text>
          {readingTime !== null && <Text style={styles.readingTime}>{readingTime}</Text>}
          <Text style={styles.readerHint}>{hint}</Text>
          <Text style={styles.openReader}>Open reader ›</Text>
        </Pressable>
      ) : (
        <>
          <Text style={styles.refText}>{refText}</Text>
          {readingTime !== null && <Text style={styles.readingTime}>{readingTime}</Text>}
          <Text style={styles.readerHint}>{hint}</Text>
        </>
      )}
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked, disabled: busy }}
        accessibilityLabel={title}
        disabled={busy}
        onPress={onToggle}
        style={({ pressed }) => [
          styles.checkRow,
          checked && styles.checkRowChecked,
          pressed && styles.checkRowPressed,
        ]}
      >
        <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
          {checked && <Text style={styles.checkboxTick}>✓</Text>}
        </View>
        <Text style={styles.checkLabel}>
          {checked ? `${shortName} reading done` : `Mark ${shortName} reading as read`}
        </Text>
      </Pressable>
    </View>
  );
}

export default function DayDetailScreen() {
  const params = useLocalSearchParams<{ section?: string | string[]; day?: string | string[] }>();
  const sectionParam = Array.isArray(params.section) ? params.section[0] : params.section;
  const dayParam = Array.isArray(params.day) ? params.day[0] : params.day;
  const section = Number(sectionParam);
  const day = Number(dayParam);
  const valid =
    Number.isInteger(section) &&
    section >= 1 &&
    section <= 3 &&
    Number.isInteger(day) &&
    day >= 1 &&
    day <= 260;

  const { db, plan } = useDb();
  const router = useRouter();
  const bumpProgressRevision = useAppStore((s) => s.bumpProgressRevision);

  const [dayRow, setDayRow] = useState<PlanDayRow | null>(null);
  const [progressRow, setProgressRow] = useState<ProgressRow | null>(null);
  const [events, setEvents] = useState<ProgressEvent[]>([]);
  const [readingWords, setReadingWords] = useState<DayReadingWords>({
    bible: null,
    sop: null,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Category | null>(null);
  // Latest progress row for the toggle handler (state can lag a fast tap), and
  // a synchronous lock so a double tap cannot start a second write.
  const progressRef = useRef<ProgressRow | null>(null);
  const writeRef = useRef(false);

  const loadDay = useCallback(async () => {
    if (!valid) {
      setLoading(false);
      return;
    }
    try {
      const [planDay, progress, history] = await Promise.all([
        getDay(db, section, day),
        getProgress(db, section, day),
        listEvents(db, section, day),
      ]);
      setDayRow(planDay);
      progressRef.current = progress;
      setProgressRow(progress);
      setEvents(history);
      setError(planDay ? null : `Day ${day} was not found in section ${section}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [db, section, day, valid]);

  // Reading-time estimates depend on the imported module/EPUB, not on progress;
  // load them separately so opening the day (and every check-off) stays snappy.
  const loadReadingWords = useCallback(async () => {
    if (!valid) return;
    try {
      setReadingWords(await countDayReadingWords(db, plan, section, day));
    } catch {
      // Estimates are best-effort; leave the previous values in place.
    }
  }, [db, plan, section, day, valid]);

  useFocusEffect(
    useCallback(() => {
      void loadDay();
      void loadReadingWords();
    }, [loadDay, loadReadingWords]),
  );

  const toggle = useCallback(
    async (category: Category) => {
      if (!valid || writeRef.current || dayRow === null) return;

      // Decide the target from the latest state, then flip the checkbox
      // immediately (optimistic) so the tap has instant visible feedback.
      const previousRow = progressRef.current;
      const atIso = new Date().toISOString();
      const { checked: nextChecked, row: optimisticRow } = planCategoryToggle(
        section,
        day,
        presenceFromDay(dayRow),
        previousRow,
        category,
        atIso,
      );

      progressRef.current = optimisticRow;
      setProgressRow(optimisticRow);
      setBusy(category);
      writeRef.current = true;

      let savedRow: ProgressRow | null = null;
      try {
        savedRow = await setCategory(db, section, day, category, nextChecked, new Date(atIso));
        progressRef.current = savedRow;
        setProgressRow(savedRow);
        bumpProgressRevision();
        setError(null);
        setEvents(await listEvents(db, section, day));
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        if (savedRow === null) {
          // The write never landed: roll the optimistic flip back.
          progressRef.current = previousRow;
          setProgressRow(previousRow);
        }
        writeRef.current = false;
        setBusy(null);
      }
    },
    [bumpProgressRevision, day, dayRow, db, section, valid],
  );

  if (!valid) {
    return (
      <View style={styles.centered}>
        <Stack.Screen options={{ title: 'Day' }} />
        <Text style={styles.errorTitle}>Unknown day</Text>
        <Text style={styles.errorText}>
          “{String(sectionParam)} / {String(dayParam)}” is not a valid section and day.
        </Text>
      </View>
    );
  }

  if (loading && dayRow === null && error === null) {
    return (
      <View style={styles.centered}>
        <Stack.Screen options={{ title: `Day ${day}` }} />
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  if (dayRow === null) {
    return (
      <View style={styles.centered}>
        <Stack.Screen options={{ title: `Day ${day}` }} />
        <Text style={styles.errorTitle}>Day unavailable</Text>
        <Text style={styles.errorText}>{error ?? 'This day could not be loaded.'}</Text>
      </View>
    );
  }

  const present = presenceFromDay(dayRow);
  const state = progressRow
    ? { bible_done_at: progressRow.bible_done_at, sop_done_at: progressRow.sop_done_at }
    : EMPTY_PROGRESS_STATE;
  const status = dayStatus(present, state);
  const bibleChecked = state.bible_done_at !== null;
  const sopChecked = state.sop_done_at !== null;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      testID="day-detail-screen"
    >
      <Stack.Screen options={{ title: `Section ${section} · Day ${day}` }} />

      <View style={styles.headerRow}>
        <View>
          <Text style={styles.kicker}>Section {section}</Text>
          <Text style={styles.dayTitle}>Day {day}</Text>
        </View>
        {status === 'complete' ? (
          <View style={styles.completeBadge}>
            <Text style={styles.completeBadgeText}>✓ Day complete</Text>
          </View>
        ) : (
          <StatusBadge status={status} />
        )}
      </View>

      {error !== null && <Text style={styles.errorBanner}>{error}</Text>}

      {dayRow.bible_raw.trim() !== '' && (
        <CategoryCard
          title="Bible reading"
          shortName="Bible"
          refText={dayRow.bible_raw}
          readingTime={readingWords.bible !== null ? formatReadingTime(readingWords.bible) : null}
          hint="Tap to read the verses in your imported Bible."
          checked={bibleChecked}
          doneAt={state.bible_done_at}
          busy={busy !== null}
          onToggle={() => void toggle('bible')}
          onOpen={() => router.push(`/reading/bible/${section}/${day}`)}
        />
      )}

      {dayRow.sop_raw.trim() !== '' && (
        <CategoryCard
          title="Spirit of Prophecy reading"
          shortName="SOP"
          refText={dayRow.sop_raw}
          readingTime={readingWords.sop !== null ? formatReadingTime(readingWords.sop) : null}
          hint="Tap to read the paragraphs in your imported EPUB."
          checked={sopChecked}
          doneAt={state.sop_done_at}
          busy={busy !== null}
          onToggle={() => void toggle('sop')}
          onOpen={() => router.push(`/reading/sop/${section}/${day}`)}
        />
      )}

      <View style={styles.historySection}>
        <Text style={styles.historyTitle}>History</Text>
        {events.length === 0 ? (
          <Text style={styles.historyEmpty}>No check-ins yet for this day.</Text>
        ) : (
          <View style={styles.historyCard}>
            {events.map((event, index) => (
              <View
                key={event.id}
                style={[styles.historyRow, index > 0 && styles.historyRowBorder]}
              >
                <View
                  style={[
                    styles.historyDot,
                    {
                      backgroundColor:
                        event.action === 'check' ? colors.complete : colors.none,
                    },
                  ]}
                />
                <View style={styles.historyBody}>
                  <Text style={styles.historyAction}>
                    {event.category === 'bible' ? 'Bible' : 'SOP'}{' '}
                    {event.action === 'check' ? 'checked' : 'unchecked'}
                  </Text>
                  <Text style={styles.historyAt}>{formatLocalDateTime(event.at)}</Text>
                </View>
              </View>
            ))}
          </View>
        )}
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
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    backgroundColor: colors.background,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.danger,
    textAlign: 'center',
  },
  errorText: {
    marginTop: spacing.sm,
    fontSize: 14,
    color: colors.muted,
    textAlign: 'center',
  },
  errorBanner: {
    marginBottom: spacing.md,
    color: colors.danger,
    backgroundColor: colors.dangerSoft,
    padding: spacing.md,
    borderRadius: radius.sm,
    fontSize: 13,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginBottom: spacing.lg,
  },
  kicker: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: colors.muted,
    textTransform: 'uppercase',
    flexShrink: 1,
  },
  dayTitle: {
    marginTop: 2,
    fontSize: 30,
    fontWeight: '700',
    color: colors.text,
  },
  completeBadge: {
    backgroundColor: colors.completeSoft,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
  },
  completeBadgeText: {
    color: colors.complete,
    fontWeight: '700',
    fontSize: 13,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  completedAt: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.complete,
    flexShrink: 0,
  },
  refText: {
    marginTop: spacing.sm,
    fontSize: 18,
    lineHeight: 25,
    color: colors.text,
    fontWeight: '500',
  },
  readerHint: {
    marginTop: spacing.sm,
    fontSize: 12,
    lineHeight: 17,
    color: colors.muted,
  },
  readingTime: {
    marginTop: spacing.xs,
    fontSize: 13,
    fontWeight: '600',
    color: colors.muted,
  },
  readerLink: {
    borderRadius: radius.sm,
  },
  readerLinkPressed: {
    opacity: 0.65,
  },
  openReader: {
    marginTop: spacing.sm,
    fontSize: 13,
    fontWeight: '600',
    color: colors.accent,
  },
  checkRow: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
  },
  checkRowChecked: {
    borderColor: colors.complete,
    backgroundColor: colors.completeSoft,
  },
  checkRowPressed: {
    opacity: 0.85,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.none,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  checkboxChecked: {
    borderColor: colors.complete,
    backgroundColor: colors.complete,
  },
  checkboxTick: {
    color: colors.onAccent,
    fontSize: 15,
    fontWeight: '800',
    lineHeight: 18,
  },
  checkLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  historySection: {
    marginTop: spacing.lg,
  },
  historyTitle: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: colors.muted,
    textTransform: 'uppercase',
    marginBottom: spacing.sm,
  },
  historyEmpty: {
    fontSize: 13,
    color: colors.muted,
  },
  historyCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  historyRowBorder: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  historyDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  historyBody: {
    flex: 1,
  },
  historyAction: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  historyAt: {
    marginTop: 1,
    fontSize: 12,
    color: colors.muted,
  },
});
