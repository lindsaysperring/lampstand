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
import { openBibleModuleDb, type OpenedBibleModule } from '../../../../src/db/moduleDb';
import {
  formatBibleRangeHeading,
  parseBibleRef,
  type BibleRange,
  type BibleRefIssue,
} from '../../../../src/parsers/bibleRefParser';
import {
  loadVerseIndex,
  validateRangeAgainstIndex,
  type RangeCheckIssue,
} from '../../../../src/parsers/bibleValidate';
import { stripMyBibleText } from '../../../../src/parsers/myBibleText';
import { countWords, formatReadingTime } from '../../../../src/domain/readingTime';
import {
  getActiveBible,
  getVersesForRange,
  type ImportedBible,
  type VerseRow,
} from '../../../../src/repositories/bibleRepository';
import { useDb } from '../../../../src/state/dbProvider';
import { useAppStore } from '../../../../src/state/appStore';
import { colors, radius, spacing } from '../../../../src/theme';

interface ResolvedRange {
  range: BibleRange;
  heading: string;
  verses: VerseRow[];
  notes: string[];
}

interface UnresolvedRange {
  range: BibleRange;
  rawRef: string;
  issues: RangeCheckIssue[];
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatParserIssue(issue: BibleRefIssue): string {
  const extra = issue.detail ?? issue.part ?? issue.segment;
  return extra ? `${issue.kind} — ${extra}` : issue.kind;
}

function formatRangeIssue(issue: RangeCheckIssue): string {
  return issue.detail ? `${issue.kind} — ${issue.detail}` : issue.kind;
}

export default function BibleReaderScreen() {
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
  const bibleRevision = useAppStore((s) => s.bibleRevision);
  const requestIdRef = useRef(0);

  const [active, setActive] = useState<ImportedBible | null>(null);
  const [resolved, setResolved] = useState<ResolvedRange[]>([]);
  const [unresolved, setUnresolved] = useState<UnresolvedRange[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const dayPlan = valid
    ? plan.sections.find((s) => s.section === section)?.days.find((d) => d.day === day)
    : undefined;
  const bibleRef = dayPlan?.bible_ref.trim() ?? '';
  const parsed = parseBibleRef(bibleRef);

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    if (!valid) {
      setLoading(false);
      return;
    }
    setError(null);
    setResolved([]);
    setUnresolved([]);
    if (bibleRef === '') {
      setActive(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    let handle: OpenedBibleModule | null = null;
    try {
      const activeBible = await getActiveBible(db);
      if (requestId !== requestIdRef.current) return;
      setActive(activeBible);
      if (!activeBible) return;

      const parsedRef = parseBibleRef(bibleRef);
      handle = await openBibleModuleDb(activeBible.stored_path);
      const index = await loadVerseIndex(handle.db);
      const nextResolved: ResolvedRange[] = [];
      const nextUnresolved: UnresolvedRange[] = [];

      for (const range of parsedRef.ranges) {
        const check = validateRangeAgainstIndex(index, range);
        if (!check.ok) {
          nextUnresolved.push({
            range,
            rawRef: range.rawPart || bibleRef,
            issues: check.issues,
          });
          continue;
        }
        const verses = await getVersesForRange(handle.db, range);
        if (verses.length === 0) {
          nextUnresolved.push({
            range,
            rawRef: range.rawPart || bibleRef,
            issues: [{ kind: 'no_verses' }],
          });
          continue;
        }
        const notes: string[] = [];
        if (range.flags.includes('source_separator_typo')) {
          notes.push("Source separator typo: ':' treated as ';' before this reading");
        }
        if (range.flags.includes('verse_suffix_normalized') && range.versePartNote) {
          notes.push(range.versePartNote);
        }
        nextResolved.push({
          range,
          heading: formatBibleRangeHeading(range),
          verses,
          notes,
        });
      }

      if (requestId !== requestIdRef.current) return;
      setResolved(nextResolved);
      setUnresolved(nextUnresolved);
    } catch (err) {
      if (requestId === requestIdRef.current) setError(errorMessage(err));
    } finally {
      if (handle) await handle.close().catch(() => {});
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [bibleRef, db, valid]);

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        requestIdRef.current += 1;
      };
    }, [load, bibleRevision]),
  );

  if (!valid) {
    return (
      <View style={styles.centered}>
        <Stack.Screen options={{ title: 'Bible reading' }} />
        <Text style={styles.errorTitle}>Unknown day</Text>
        <Text style={styles.errorText}>
          “{String(sectionParam)} / {String(dayParam)}” is not a valid section and day.
        </Text>
      </View>
    );
  }

  if (loading) {
    return (
      <View style={styles.centered}>
        <Stack.Screen options={{ title: `Bible · Day ${day}` }} />
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  const totalWords = resolved.reduce(
    (sum, item) =>
      sum + item.verses.reduce((inner, verse) => inner + countWords(stripMyBibleText(verse.text)), 0),
    0,
  );
  const readingTime = formatReadingTime(totalWords);

  const header = (
    <View style={styles.header}>
      <Stack.Screen options={{ title: `Bible · Day ${day}` }} />
      <Text style={styles.kicker}>
        Section {section} · Day {day}
      </Text>
      {bibleRef !== '' && <Text style={styles.rawRef}>{bibleRef}</Text>}
      {active && (
        <Text style={styles.readingFrom}>
          Reading from {active.translation ?? active.file_name}
        </Text>
      )}
      {readingTime !== null && <Text style={styles.readingTime}>{readingTime}</Text>}
    </View>
  );

  if (bibleRef === '') {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        {header}
        <View style={styles.card}>
          <Text style={styles.bodyText}>No Bible reading is scheduled for this day.</Text>
        </View>
      </ScrollView>
    );
  }

  const parserProblem =
    parsed.issues.length > 0 || parsed.ranges.length === 0 ? (
      <View style={styles.dangerCard}>
        <Text style={styles.dangerTitle}>Reference problem</Text>
        <Text style={styles.rawRef}>{bibleRef}</Text>
        {parsed.issues.length > 0 ? (
          parsed.issues.map((issue, index) => (
            <Text key={`parser-issue-${index}`} style={styles.dangerText}>
              {formatParserIssue(issue)}
            </Text>
          ))
        ) : (
          <Text style={styles.dangerText}>No verse ranges were found in this reference.</Text>
        )}
      </View>
    ) : null;

  if (error !== null) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        {header}
        {parserProblem}
        <View style={styles.dangerCard}>
          <Text style={styles.dangerTitle}>Could not open this Bible module</Text>
          <Text style={styles.dangerText}>{error}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void load()}
            style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
          >
            <Text style={styles.primaryButtonText}>Try again</Text>
          </Pressable>
        </View>
      </ScrollView>
    );
  }

  if (!active) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        {header}
        {parserProblem}
        <View style={styles.card}>
          <Text style={styles.bodyText}>
            No Bible module imported yet. Import a MyBible .SQLite3 module to read the verses.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/import/bible')}
            style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
          >
            <Text style={styles.primaryButtonText}>Import a Bible module</Text>
          </Pressable>
        </View>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {header}
      {parserProblem}

      {unresolved.map((item, index) => (
        <View key={`unresolved-${index}`} style={styles.dangerCard}>
          <Text style={styles.dangerTitle}>Couldn't resolve reading</Text>
          <Text style={styles.rawRef}>{item.rawRef}</Text>
          {item.issues.map((issue, issueIndex) => (
            <Text key={`range-issue-${issueIndex}`} style={styles.dangerText}>
              {formatRangeIssue(issue)}
            </Text>
          ))}
        </View>
      ))}

      {resolved.map((item, index) => {
        const singleChapter = item.range.startChapter === item.range.endChapter;
        const rangeWords = item.verses.reduce(
          (sum, verse) => sum + countWords(stripMyBibleText(verse.text)),
          0,
        );
        const rangeReadingTime = formatReadingTime(rangeWords);
        return (
          <View key={`resolved-${index}`} style={styles.card}>
            <View style={styles.rangeHeaderRow}>
              <Text style={styles.rangeHeading}>{item.heading}</Text>
              {rangeReadingTime !== null && (
                <Text style={styles.rangeReadingTime}>{rangeReadingTime}</Text>
              )}
            </View>
            {item.notes.map((note, noteIndex) => (
              <Text key={`note-${noteIndex}`} style={styles.noteText}>
                {note}
              </Text>
            ))}
            {item.verses.map((verse, verseIndex) => (
              <View key={`verse-${verseIndex}`} style={styles.verseRow}>
                <Text style={styles.verseNumber}>
                  {singleChapter ? verse.verse : `${verse.chapter}:${verse.verse}`}
                </Text>
                <Text style={styles.verseText}>{stripMyBibleText(verse.text)}</Text>
              </View>
            ))}
          </View>
        );
      })}

      {resolved.length === 0 &&
        unresolved.length === 0 &&
        parsed.ranges.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.bodyText}>No verses could be displayed for this reading.</Text>
          </View>
        )}

      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/import/bible')}
        style={({ pressed }) => [styles.secondaryLink, pressed && styles.pressed]}
      >
        <Text style={styles.secondaryLinkText}>Manage Bible modules</Text>
        <Text style={styles.chevron}>›</Text>
      </Pressable>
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
  header: {
    marginBottom: spacing.lg,
  },
  kicker: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: colors.muted,
    textTransform: 'uppercase',
  },
  rawRef: {
    marginTop: spacing.xs,
    fontSize: 13,
    lineHeight: 19,
    color: colors.muted,
  },
  readingFrom: {
    marginTop: spacing.xs,
    fontSize: 13,
    fontWeight: '600',
    color: colors.accent,
  },
  readingTime: {
    marginTop: spacing.xs,
    fontSize: 13,
    fontWeight: '600',
    color: colors.muted,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  dangerCard: {
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.danger,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  dangerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.danger,
  },
  dangerText: {
    marginTop: spacing.sm,
    fontSize: 13,
    lineHeight: 19,
    color: colors.danger,
  },
  rangeHeading: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
  },
  rangeHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: spacing.sm,
    marginBottom: spacing.sm,
  },
  rangeReadingTime: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.muted,
  },
  noteText: {
    marginBottom: spacing.sm,
    fontSize: 12,
    lineHeight: 18,
    color: colors.partial,
  },
  verseRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: spacing.sm,
    gap: spacing.sm,
  },
  verseNumber: {
    minWidth: 32,
    fontSize: 13,
    lineHeight: 26,
    fontWeight: '700',
    color: colors.accent,
  },
  verseText: {
    flex: 1,
    fontSize: 17,
    lineHeight: 26,
    color: colors.text,
  },
  bodyText: {
    fontSize: 14,
    lineHeight: 21,
    color: colors.text,
  },
  primaryButton: {
    marginTop: spacing.md,
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
  },
  primaryButtonText: {
    color: colors.onAccent,
    fontWeight: '600',
    fontSize: 15,
  },
  secondaryLink: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
  },
  secondaryLinkText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.accent,
  },
  chevron: {
    fontSize: 20,
    color: colors.accent,
  },
  pressed: {
    opacity: 0.75,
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
});
