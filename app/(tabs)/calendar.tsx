import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing } from '../../src/theme';

export default function CalendarScreen() {
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.kicker}>Coming soon</Text>
        <Text style={styles.title}>Completion calendar</Text>
        <Text style={styles.body}>
          Every check-in is already timed and stored in UTC, and completed days carry their
          completion timestamp. A month grid will mark the local dates on which a day was
          completed, with a tap-through to that day’s readings and history.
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
  },
  card: {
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
  title: {
    marginTop: spacing.xs,
    fontSize: 22,
    fontWeight: '700',
    color: colors.text,
  },
  body: {
    marginTop: spacing.md,
    fontSize: 14,
    lineHeight: 21,
    color: colors.muted,
  },
});
