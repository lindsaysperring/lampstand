import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useDb } from '../../src/state/dbProvider';
import { colors, radius, spacing } from '../../src/theme';

const LATER_ITEMS = [
  'Bible import — load your own MyBible .SQLite3 module and read the verses for each day',
  'SOP import — load your own EGW EPUBs and read the paragraphs for each day',
  'Calendar — a month grid of completion dates',
  'Backup — export and restore progress as a file (progress only, no book text)',
];

export default function SettingsScreen() {
  const { plan } = useDb();
  const fingerprintShort = plan.planFingerprint.slice(0, 16);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.kicker}>About</Text>
        <Text style={styles.title}>Lampstand</Text>
        <Text style={styles.version}>Spirit of Prophecy &amp; Bible reading plan · v0.1.0</Text>
        <Text style={styles.body}>
          Three independent 260-day tracks: Section 1 (Patriarchs and Prophets), Section 2
          (Prophets and Kings) and Section 3 (Steps to Christ, The Desire of Ages, Thoughts from
          the Mount of Blessing, Christ’s Object Lessons). Free-paced — begin any day and tick
          off each reading as you go.
        </Text>
        <Text style={styles.small}>
          Plan data fingerprint: {fingerprintShort}… ({plan.sections.length} sections,{' '}
          {plan.sections.reduce((n, s) => n + s.days.length, 0)} days)
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.kicker}>In later milestones</Text>
        {LATER_ITEMS.map((item) => (
          <View key={item} style={styles.bulletRow}>
            <Text style={styles.bullet}>•</Text>
            <Text style={styles.bulletText}>{item}</Text>
          </View>
        ))}
        <Text style={styles.small}>
          Bible and SOP text are not bundled. Nothing in this app uses the network; book files
          you import stay on this device.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.kicker}>Credits &amp; rights</Text>
        <Text style={styles.body}>
          Reading plan adapted from Correlated Bible Readings by Arl V. Voorheis, used by
          permission from Adventist Heritage Ministry. Personal use only; please contact AHM
          before sharing the plan.
        </Text>
        <Text style={styles.body}>
          Spirit of Prophecy quotations are © Ellen G. White Estate; the Bible translation is
          supplied by the module you import.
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
  title: {
    marginTop: spacing.xs,
    fontSize: 22,
    fontWeight: '700',
    color: colors.text,
  },
  version: {
    marginTop: 2,
    fontSize: 13,
    color: colors.accent,
    fontWeight: '600',
  },
  body: {
    marginTop: spacing.md,
    fontSize: 14,
    lineHeight: 21,
    color: colors.text,
  },
  small: {
    marginTop: spacing.md,
    fontSize: 12,
    lineHeight: 18,
    color: colors.muted,
  },
  bulletRow: {
    flexDirection: 'row',
    marginTop: spacing.sm,
    gap: spacing.sm,
  },
  bullet: {
    fontSize: 14,
    color: colors.accent,
    lineHeight: 20,
  },
  bulletText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    color: colors.text,
  },
});
