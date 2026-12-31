import React, { useCallback, useEffect, useState } from 'react';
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
import { StatusDot, statusLabel } from '../../src/components/StatusBadge';
import { useDb } from '../../src/state/dbProvider';
import { useAppStore, type SectionNumber } from '../../src/state/appStore';
import { listDaysWithStatus } from '../../src/repositories/planRepository';
import { setMeta } from '../../src/repositories/metaRepository';
import type { DayWithStatus } from '../../src/domain/types';
import { colors, radius, spacing } from '../../src/theme';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export default function PlanScreen() {
  const { db } = useDb();
  const router = useRouter();
  const section = useAppStore((s) => s.activeSection);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const progressRevision = useAppStore((s) => s.progressRevision);

  const [days, setDays] = useState<DayWithStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const rows = await listDaysWithStatus(db, section);
      setDays(rows);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [db, section]);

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

  const completeCount = days ? days.filter((d) => d.status === 'complete').length : 0;

  const renderItem = ({ item }: { item: DayWithStatus }) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Day ${item.day}, ${statusLabel(item.status)}`}
      onPress={() => router.push(`/day/${section}/${item.day}`)}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <View style={styles.rowLeft}>
        <StatusDot status={item.status} size={18} />
      </View>
      <View style={styles.rowBody}>
        <Text style={styles.dayLabel}>Day {item.day}</Text>
        {item.bible_raw.trim() !== '' && (
          <Text style={styles.refLine} numberOfLines={1}>
            <Text style={styles.refTag}>Bible · </Text>
            {item.bible_raw}
          </Text>
        )}
        {item.sop_raw.trim() !== '' && (
          <Text style={styles.refLine} numberOfLines={1}>
            <Text style={styles.refTag}>SOP · </Text>
            {item.sop_raw}
          </Text>
        )}
      </View>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );

  const header = (
    <View>
      <SectionSelector value={section} onChange={handleSectionChange} />
      <View style={styles.summaryRow}>
        <Text style={styles.summaryText}>
          {days ? `${completeCount} / ${days.length} complete` : 'Loading days…'}
        </Text>
        <View style={styles.legendRow}>
          <StatusDot status="none" size={13} />
          <StatusDot status="partial" size={13} />
          <StatusDot status="complete" size={13} />
        </View>
      </View>
      {error !== null && <Text style={styles.error}>{error}</Text>}
    </View>
  );

  if (days === null && error === null) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={days ?? []}
      keyExtractor={(item) => String(item.day)}
      renderItem={renderItem}
      ListHeaderComponent={header}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      initialNumToRender={20}
      windowSize={11}
      testID="plan-list"
    />
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl * 2,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  summaryRow: {
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  summaryText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.muted,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  error: {
    marginBottom: spacing.sm,
    color: colors.danger,
    backgroundColor: colors.dangerSoft,
    padding: spacing.md,
    borderRadius: radius.sm,
    fontSize: 13,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  rowPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  rowLeft: {
    width: 20,
    alignItems: 'center',
  },
  rowBody: {
    flex: 1,
  },
  dayLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  refLine: {
    marginTop: 2,
    fontSize: 13,
    color: colors.muted,
  },
  refTag: {
    fontWeight: '700',
    color: colors.accent,
  },
  chevron: {
    fontSize: 22,
    color: colors.none,
    paddingLeft: spacing.xs,
  },
  separator: {
    height: spacing.sm,
  },
});
