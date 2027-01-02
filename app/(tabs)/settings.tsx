import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { getActiveBible, type ImportedBible } from '../../src/repositories/bibleRepository';
import { listActiveSopBooks, type SopBookRow } from '../../src/repositories/sopRepository';
import { useAppStore } from '../../src/state/appStore';
import { useDb } from '../../src/state/dbProvider';
import { colors, radius, spacing } from '../../src/theme';

export default function SettingsScreen() {
  const { db, plan } = useDb();
  const router = useRouter();
  const bibleRevision = useAppStore((s) => s.bibleRevision);
  const sopRevision = useAppStore((s) => s.sopRevision);
  const [activeBible, setActiveBible] = useState<ImportedBible | null>(null);
  const [activeSop, setActiveSop] = useState<SopBookRow[]>([]);
  const fingerprintShort = plan.planFingerprint.slice(0, 16);

  const loadActiveSources = useCallback(async () => {
    try {
      const [bible, sop] = await Promise.all([getActiveBible(db), listActiveSopBooks(db)]);
      setActiveBible(bible);
      setActiveSop(sop);
    } catch {
      setActiveBible(null);
      setActiveSop([]);
    }
  }, [db]);

  useFocusEffect(
    useCallback(() => {
      void loadActiveSources();
    }, [bibleRevision, sopRevision, loadActiveSources]),
  );

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.kicker}>Bible</Text>
        {activeBible ? (
          <>
            <Text style={styles.activeTitle}>
              {activeBible.translation ?? activeBible.file_name}
            </Text>
            <Text style={styles.activeMeta}>
              {activeBible.verse_count ?? 0} verses · {activeBible.file_name}
            </Text>
          </>
        ) : (
          <Text style={styles.activeEmpty}>No Bible module imported</Text>
        )}

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/import/bible')}
          style={({ pressed }) => [
            styles.linkRow,
            styles.linkRowFirst,
            pressed && styles.linkRowPressed,
          ]}
        >
          <Text style={styles.linkText}>Import Bible modules</Text>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/import/bible-qa')}
          style={({ pressed }) => [styles.linkRow, pressed && styles.linkRowPressed]}
        >
          <Text style={styles.linkText}>Bible QA — check every day&apos;s readings</Text>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.kicker}>Spirit of Prophecy</Text>
        {activeSop.length === 0 ? (
          <Text style={styles.activeEmpty}>No SOP EPUBs imported</Text>
        ) : (
          activeSop.map((book) => (
            <View key={book.id}>
              <Text style={styles.activeTitle}>
                {book.title} · {book.code}
              </Text>
              <Text style={styles.activeMeta}>
                {book.paragraph_count} paragraphs · {book.file_name}
              </Text>
            </View>
          ))
        )}

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/import/sop')}
          style={({ pressed }) => [
            styles.linkRow,
            styles.linkRowFirst,
            pressed && styles.linkRowPressed,
          ]}
        >
          <Text style={styles.linkText}>Import SOP EPUBs</Text>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/import/sop-qa')}
          style={({ pressed }) => [styles.linkRow, pressed && styles.linkRowPressed]}
        >
          <Text style={styles.linkText}>SOP QA — check every day&apos;s readings</Text>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.kicker}>Backup &amp; history</Text>
        <Text style={styles.activeEmpty}>
          Export or restore progress as a JSON file (progress only — no Bible verses or SOP
          paragraphs), and review every check/uncheck event.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/backup')}
          style={({ pressed }) => [
            styles.linkRow,
            styles.linkRowFirst,
            pressed && styles.linkRowPressed,
          ]}
        >
          <Text style={styles.linkText}>Backup &amp; restore — export / import progress</Text>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/history')}
          style={({ pressed }) => [styles.linkRow, pressed && styles.linkRowPressed]}
        >
          <Text style={styles.linkText}>History — full check/uncheck log</Text>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.kicker}>About</Text>
        <Text style={styles.title}>Lampstand</Text>
        <Text style={styles.version}>Spirit of Prophecy &amp; Bible reading plan · v0.2.0</Text>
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
        <Text style={styles.kicker}>Data &amp; privacy</Text>
        <Text style={styles.small}>
          Calendar marks are derived at render time from UTC completion timestamps in your device
          timezone. Bible and SOP text are not bundled. Nothing in this app uses the network; book
          files you import stay on this device. Backups contain progress and source metadata only:
          no Bible verses, no SOP paragraphs, no file paths. The Android build has no INTERNET
          permission.</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.kicker}>Credits &amp; rights</Text>
        <Text style={styles.body}>
          Reading plan adapted from Correlated Bible Readings by Arl V. Voorheis.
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
  activeTitle: {
    marginTop: spacing.sm,
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  activeMeta: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 19,
    color: colors.muted,
  },
  activeEmpty: {
    marginTop: spacing.sm,
    fontSize: 14,
    color: colors.muted,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingVertical: spacing.md,
  },
  linkRowFirst: {
    marginTop: spacing.md,
  },
  linkRowPressed: {
    opacity: 0.6,
  },
  linkText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: colors.accent,
  },
  chevron: {
    fontSize: 20,
    color: colors.accent,
  },
});
