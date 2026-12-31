import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SectionSelector } from '../../src/components/SectionSelector';
import {
  buildCompletionBuckets,
  formatDateKeyLabel,
  groupEventsByLocalDate,
  intensityForCount,
  monthGrid,
  monthLabel,
  parseDateKey,
  shiftMonth,
  todayLocalDateKey,
  WEEKDAY_LABELS,
  type CompletionBucket,
  type MonthCell,
} from '../../src/domain/calendar';
import { formatLocalDateTime } from '../../src/domain/dates';
import type { CompletedDay, ProgressEvent } from '../../src/domain/types';
import { setMeta } from '../../src/repositories/metaRepository';
import {
  listCompletedDays,
  listEventsForSection,
} from '../../src/repositories/progressRepository';
import { useAppStore, type SectionNumber } from '../../src/state/appStore';
import { useDb } from '../../src/state/dbProvider';
import { colors, radius, spacing } from '../../src/theme';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

type DetailItem =
  | { kind: 'day'; key: string; day: CompletedDay }
  | { kind: 'event'; key: string; event: ProgressEvent };

export default function CalendarScreen() {
  const { db } = useDb();
  const router = useRouter();
  const section = useAppStore((s) => s.activeSection);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const progressRevision = useAppStore((s) => s.progressRevision);

  const initialTodayKey = todayLocalDateKey();
  const initialParts = parseDateKey(initialTodayKey);
  const [year, setYear] = useState(initialParts.year);
  const [month, setMonth] = useState(initialParts.month);
  const [selectedDateKey, setSelectedDateKey] = useState(initialTodayKey);
  const [buckets, setBuckets] = useState<Map<string, CompletionBucket>>(new Map());
  const [eventsByDate, setEventsByDate] = useState<Map<string, ProgressEvent[]>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const todayKey = todayLocalDateKey();

  const load = useCallback(async () => {
    try {
      const [completed, events] = await Promise.all([
        listCompletedDays(db, section),
        listEventsForSection(db, section),
      ]);
      setBuckets(buildCompletionBuckets(completed));
      setEventsByDate(groupEventsByLocalDate(events));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [db, section]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    setLoading(true);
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

  const grid = useMemo(() => monthGrid(year, month), [year, month]);

  const selectedBucket = buckets.get(selectedDateKey);
  const selectedEvents = eventsByDate.get(selectedDateKey);
  const detailItems = useMemo<DetailItem[]>(() => {
    const days = (selectedBucket?.days ?? []).map<DetailItem>((day) => ({
      kind: 'day',
      key: `day-${day.section}-${day.day}`,
      day,
    }));
    const events = (selectedEvents ?? []).map<DetailItem>((event) => ({
      kind: 'event',
      key: `event-${event.id}`,
      event,
    }));
    return [...days, ...events];
  }, [selectedBucket, selectedEvents]);

  const changeMonth = useCallback(
    (delta: number) => {
      const next = shiftMonth(year, month, delta);
      setYear(next.year);
      setMonth(next.month);
    },
    [year, month],
  );

  const goToday = useCallback(() => {
    const key = todayLocalDateKey();
    const parts = parseDateKey(key);
    setYear(parts.year);
    setMonth(parts.month);
    setSelectedDateKey(key);
  }, []);

  const renderCell = (cell: MonthCell, index: number) => {
    if (!cell.inMonth || cell.dateKey === null || cell.day === null) {
      return (
        <View key={`blank-${index}`} style={styles.cellWrap}>
          <View style={styles.dayCellBlank} />
        </View>
      );
    }
    const dateKey = cell.dateKey;
    const count = buckets.get(dateKey)?.count ?? 0;
    const level = intensityForCount(count);
    const isSelected = dateKey === selectedDateKey;
    const isToday = dateKey === todayKey;
    return (
      <View key={dateKey} style={styles.cellWrap}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${dateKey}, ${count === 0 ? 'no days completed' : `${count} day${count === 1 ? '' : 's'} completed`}`}
          accessibilityState={{ selected: isSelected }}
          onPress={() => setSelectedDateKey(dateKey)}
          style={({ pressed }) => [
            styles.dayCell,
            level === 1 && styles.dayCellLevel1,
            level === 2 && styles.dayCellLevel2,
            level === 3 && styles.dayCellLevel3,
            isToday && styles.dayCellToday,
            isSelected && styles.dayCellSelected,
            pressed && styles.dayCellPressed,
          ]}
        >
          <Text
            style={[
              styles.dayCellText,
              level === 3 && styles.dayCellTextStrong,
              isSelected && styles.dayCellTextSelected,
            ]}
          >
            {cell.day}
          </Text>
          {count > 1 && level < 3 && <Text style={styles.dayCellCount}>{count}</Text>}
          {isToday && <View style={styles.todayDot} />}
        </Pressable>
      </View>
    );
  };

  const header = (
    <View>
      <SectionSelector value={section} onChange={handleSectionChange} />

      {error !== null && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void load()}
            style={styles.retryButton}
          >
            <Text style={styles.retryLabel}>Try again</Text>
          </Pressable>
        </View>
      )}

      <View style={styles.monthCard}>
        <View style={styles.monthHeader}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Previous month"
            onPress={() => changeMonth(-1)}
            style={({ pressed }) => [styles.navButton, pressed && styles.navButtonPressed]}
          >
            <Text style={styles.navGlyph}>‹</Text>
          </Pressable>
          <Text style={styles.monthTitle}>{monthLabel(year, month)}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Next month"
            onPress={() => changeMonth(1)}
            style={({ pressed }) => [styles.navButton, pressed && styles.navButtonPressed]}
          >
            <Text style={styles.navGlyph}>›</Text>
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={goToday}
          style={({ pressed }) => [styles.todayButton, pressed && styles.navButtonPressed]}
        >
          <Text style={styles.todayButtonText}>Today</Text>
        </Pressable>

        <View style={styles.weekdayRow}>
          {WEEKDAY_LABELS.map((label) => (
            <View key={label} style={styles.cellWrap}>
              <Text style={styles.weekdayLabel}>{label}</Text>
            </View>
          ))}
        </View>

        {grid.weeks.map((week, weekIndex) => (
          <View key={`week-${weekIndex}`} style={styles.weekRow}>
            {week.map((cell, cellIndex) => renderCell(cell, cellIndex))}
          </View>
        ))}

        <View style={styles.legendRow}>
          <View style={[styles.legendSwatch, styles.dayCellLevel1]} />
          <View style={[styles.legendSwatch, styles.dayCellLevel2]} />
          <View style={[styles.legendSwatch, styles.dayCellLevel3]} />
          <Text style={styles.legendText}>Shading = days completed that date (darker = more)</Text>
        </View>
        {loading && buckets.size === 0 && error === null && (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.loadingText}>Loading completions…</Text>
          </View>
        )}
      </View>

      <View style={styles.detailHeader}>
        <View style={styles.detailHeaderText}>
          <Text style={styles.detailDate}>{formatDateKeyLabel(selectedDateKey)}</Text>
          <Text style={styles.detailSummary}>
            {(selectedBucket?.count ?? 0)} day{(selectedBucket?.count ?? 0) === 1 ? '' : 's'}{' '}
            completed · {(selectedEvents ?? []).length} event
            {(selectedEvents ?? []).length === 1 ? '' : 's'}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/history')}
          style={({ pressed }) => [styles.historyLink, pressed && styles.navButtonPressed]}
        >
          <Text style={styles.historyLinkText}>Full history ›</Text>
        </Pressable>
      </View>
    </View>
  );

  const renderDetail = ({ item }: { item: DetailItem }) => {
    if (item.kind === 'day') {
      const day = item.day;
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open day ${day.day} in section ${day.section}`}
          onPress={() => router.push(`/day/${day.section}/${day.day}`)}
          style={({ pressed }) => [styles.detailCard, pressed && styles.detailCardPressed]}
        >
          <View style={styles.detailDotComplete} />
          <View style={styles.detailBody}>
            <Text style={styles.detailTitle}>
              Day {day.day} · Section {day.section}
            </Text>
            <Text style={styles.detailMeta}>
              Completed {formatLocalDateTime(day.day_completed_at)}
            </Text>
          </View>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
      );
    }
    const event = item.event;
    const checked = event.action === 'check';
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open day ${event.day} in section ${event.section}`}
        onPress={() => router.push(`/day/${event.section}/${event.day}`)}
        style={({ pressed }) => [styles.detailCard, pressed && styles.detailCardPressed]}
      >
        <View
          style={[styles.eventDot, { backgroundColor: checked ? colors.complete : colors.none }]}
        />
        <View style={styles.detailBody}>
          <Text style={styles.detailTitle}>
            Day {event.day} · {event.category === 'bible' ? 'Bible' : 'SOP'}{' '}
            {checked ? 'checked' : 'unchecked'}
          </Text>
          <Text style={styles.detailMeta}>{formatLocalDateTime(event.at)}</Text>
        </View>
        <Text style={styles.chevron}>›</Text>
      </Pressable>
    );
  };

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={detailItems}
      keyExtractor={(item) => item.key}
      renderItem={renderDetail}
      ListHeaderComponent={header}
      ListEmptyComponent={
        <View style={styles.emptyCard}>
          <Text style={styles.emptyText}>
            Nothing completed or checked on this date in this section.
          </Text>
        </View>
      }
      refreshing={loading && buckets.size > 0}
      onRefresh={() => {
        setLoading(true);
        void load();
      }}
      testID="calendar-screen"
    />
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
  errorBox: {
    marginTop: spacing.md,
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.md,
    padding: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  errorText: {
    flex: 1,
    color: colors.danger,
    fontSize: 13,
    lineHeight: 18,
  },
  retryButton: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    backgroundColor: colors.danger,
  },
  retryLabel: {
    color: colors.onAccent,
    fontSize: 12,
    fontWeight: '700',
  },
  monthCard: {
    marginTop: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  monthHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  navButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  navButtonPressed: {
    opacity: 0.6,
  },
  navGlyph: {
    fontSize: 22,
    lineHeight: 24,
    color: colors.text,
    fontWeight: '600',
  },
  monthTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
  },
  todayButton: {
    alignSelf: 'center',
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
  },
  todayButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
  },
  weekdayRow: {
    flexDirection: 'row',
    marginTop: spacing.md,
  },
  weekdayLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  weekRow: {
    flexDirection: 'row',
  },
  cellWrap: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 3,
  },
  dayCell: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  dayCellBlank: {
    width: 36,
    height: 36,
  },
  dayCellLevel1: {
    backgroundColor: '#D7EBDD',
  },
  dayCellLevel2: {
    backgroundColor: '#9ED0B1',
  },
  dayCellLevel3: {
    backgroundColor: colors.complete,
  },
  dayCellToday: {
    borderWidth: 1,
    borderColor: colors.accent,
  },
  dayCellSelected: {
    borderWidth: 2,
    borderColor: colors.accent,
  },
  dayCellPressed: {
    opacity: 0.7,
  },
  dayCellText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  dayCellTextStrong: {
    color: colors.onAccent,
  },
  dayCellTextSelected: {
    fontWeight: '800',
  },
  dayCellCount: {
    position: 'absolute',
    bottom: 1,
    fontSize: 9,
    fontWeight: '700',
    color: colors.complete,
  },
  todayDot: {
    position: 'absolute',
    bottom: 2,
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: spacing.sm,
    flexWrap: 'wrap',
  },
  legendSwatch: {
    width: 12,
    height: 12,
    borderRadius: 3,
    borderWidth: 1,
    borderColor: colors.border,
  },
  legendText: {
    fontSize: 11,
    color: colors.muted,
    flexShrink: 1,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  loadingText: {
    fontSize: 12,
    color: colors.muted,
  },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
    gap: spacing.sm,
  },
  detailHeaderText: {
    flex: 1,
  },
  detailDate: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  detailSummary: {
    marginTop: 2,
    fontSize: 12,
    color: colors.muted,
  },
  historyLink: {
    paddingVertical: 4,
    paddingHorizontal: spacing.sm,
  },
  historyLinkText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.accent,
  },
  detailCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  detailCardPressed: {
    opacity: 0.7,
  },
  detailDotComplete: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.complete,
  },
  eventDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  detailBody: {
    flex: 1,
  },
  detailTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  detailMeta: {
    marginTop: 2,
    fontSize: 12,
    color: colors.muted,
  },
  chevron: {
    fontSize: 20,
    color: colors.accent,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  emptyText: {
    fontSize: 13,
    lineHeight: 19,
    color: colors.muted,
  },
});
