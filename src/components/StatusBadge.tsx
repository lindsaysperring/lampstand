import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { DayStatus } from '../domain/types';
import { colors, radius, spacing } from '../theme';

export const STATUS_GLYPH: Record<DayStatus, string> = {
  none: '○',
  partial: '◐',
  complete: '●',
};

export function statusColor(status: DayStatus): string {
  if (status === 'complete') return colors.complete;
  if (status === 'partial') return colors.partial;
  return colors.none;
}

export function statusLabel(status: DayStatus): string {
  if (status === 'complete') return 'Complete';
  if (status === 'partial') return 'In progress';
  return 'Not started';
}

export function StatusDot({ status, size = 16 }: { status: DayStatus; size?: number }) {
  return (
    <Text
      accessibilityLabel={statusLabel(status)}
      style={[styles.dot, { color: statusColor(status), fontSize: size }]}
    >
      {STATUS_GLYPH[status]}
    </Text>
  );
}

/** Small pill used for "Day complete" / "In progress" badges. */
export function StatusBadge({ status }: { status: DayStatus }) {
  const complete = status === 'complete';
  const partial = status === 'partial';
  return (
    <View
      style={[
        styles.badge,
        complete && styles.badgeComplete,
        partial && styles.badgePartial,
      ]}
    >
      <Text
        style={[
          styles.badgeText,
          complete && styles.badgeTextComplete,
          partial && styles.badgeTextPartial,
        ]}
      >
        {statusLabel(status)}
      </Text>
    </View>
  );
}

export function ProgressBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${pct * 100}%` }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  dot: {
    fontWeight: '700',
    lineHeight: 20,
  },
  badge: {
    alignSelf: 'flex-start',
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    backgroundColor: colors.surfaceMuted,
  },
  badgeComplete: {
    backgroundColor: colors.completeSoft,
  },
  badgePartial: {
    backgroundColor: colors.partialSoft,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
  },
  badgeTextComplete: {
    color: colors.complete,
  },
  badgeTextPartial: {
    color: colors.partial,
  },
  track: {
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.surfaceMuted,
    overflow: 'hidden',
  },
  fill: {
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.complete,
  },
});
