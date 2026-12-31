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
import { formatLocalDateTime } from '../src/domain/dates';
import type { ProgressEvent } from '../src/domain/types';
import { listAllEvents } from '../src/repositories/progressRepository';
import { useAppStore } from '../src/state/appStore';
import { useDb } from '../src/state/dbProvider';
import { colors, radius, spacing } from '../src/theme';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

type Filter = 'all' | 1 | 2 | 3;
const FILTERS: Filter[] = ['all', 1, 2, 3];

export default function HistoryScreen() {
  const { db } = useDb();
  const router = useRouter();
  const progressRevision = useAppStore((s) => s.progressRevision);
  const [events, setEvents] = useState<ProgressEvent[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const rows = await listAllEvents(db);
      setEvents(rows);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [db]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    void load();
  }, [load, progressRevision]);

  const filtered = useMemo(
    () => (filter === 'all' ? events : events.filter((event) => event.section === filter)),
    [events, filter],
  );

  const header = (
    <View>
      <View style={styles.filterRow} accessibilityRole="tablist">
        {FILTERS.map((value) => {
          const active = filter === value;
          const label = value === 'all' ? 'All' : `Section ${value}`;
          return (
            <Pressable
              key={String(value)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setFilter(value)}
              style={({ pressed }) => [
                styles.filterPill,
                active && styles.filterPillActive,
                pressed && !active && styles.filterPillPressed,
              ]}
            >
              <Text style={[styles.filterText, active && styles.filterTextActive]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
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
      <Text style={styles.countText}>
        {filtered.length} check/uncheck event{filtered.length === 1 ? '' : 's'}
        {filter === 'all' ? '' : ` in Section ${filter}`} · newest first
      </Text>
    </View>
  );

  const renderItem = ({ item }: { item: ProgressEvent }) => {
    const checked = item.action === 'check';
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open section ${item.section} day ${item.day}`}
        onPress={() => router.push(`/day/${item.section}/${item.day}`)}
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      >
        <View
          style={[styles.dot, { backgroundColor: checked ? colors.complete : colors.none }]}
        />
        <View style={styles.rowBody}>
          <Text style={styles.rowTitle}>
            Section {item.section} · Day {item.day}
          </Text>
          <Text style={styles.rowAction}>
            {item.category === 'bible' ? 'Bible' : 'SOP'} {checked ? 'checked' : 'unchecked'}
          </Text>
          <Text style={styles.rowAt}>{formatLocalDateTime(item.at)}</Text>
        </View>
        <Text style={styles.chevron}>›</Text>
      </Pressable>
    );
  };

  const emptyComponent = loading ? (
    <View style={styles.emptyBox}>
      <ActivityIndicator color={colors.accent} />
      <Text style={styles.emptyText}>Loading history…</Text>
    </View>
  ) : error !== null ? (
    <View style={styles.emptyBox}>
      <Text style={styles.emptyText}>History could not be loaded. Try again above.</Text>
    </View>
  ) : (
    <View style={styles.emptyBox}>
      <Text style={styles.emptyTitle}>
        {events.length === 0 ? 'No check-ins yet' : 'No events for this section'}
      </Text>
      <Text style={styles.emptyText}>
        {events.length === 0
          ? 'Every check and uncheck you record on a day appears here, newest first.'
          : 'Try the All filter to see events from every section.'}
      </Text>
    </View>
  );

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={filtered}
      keyExtractor={(item) => `event-${item.id}`}
      renderItem={renderItem}
      ListHeaderComponent={header}
      ListEmptyComponent={emptyComponent}
      refreshing={loading && events.length > 0}
      onRefresh={() => {
        setLoading(true);
        void load();
      }}
      initialNumToRender={20}
      testID="history-screen"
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
  filterRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  filterPill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  filterPillActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  filterPillPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  filterText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
  },
  filterTextActive: {
    color: colors.onAccent,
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
  countText: {
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    fontSize: 12,
    color: colors.muted,
  },
  row: {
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
  rowPressed: {
    opacity: 0.7,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  rowBody: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.3,
    color: colors.muted,
    textTransform: 'uppercase',
  },
  rowAction: {
    marginTop: 2,
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  rowAt: {
    marginTop: 2,
    fontSize: 12,
    color: colors.muted,
  },
  chevron: {
    fontSize: 20,
    color: colors.accent,
  },
  emptyBox: {
    marginTop: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    alignItems: 'center',
    gap: spacing.sm,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  emptyText: {
    fontSize: 13,
    lineHeight: 19,
    color: colors.muted,
    textAlign: 'center',
  },
});
