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
import {
  loadSopReaderDay,
  type SopReaderDay,
  type SopReaderSpan,
} from '../../../../src/import/sopReader';
import { useAppStore } from '../../../../src/state/appStore';
import { useDb } from '../../../../src/state/dbProvider';
import { countWords, formatReadingTime } from '../../../../src/domain/readingTime';
import { colors, radius, spacing } from '../../../../src/theme';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export default function SopReaderScreen() {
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
  const sopRevision = useAppStore((s) => s.sopRevision);
  const requestIdRef = useRef(0);

  const [dayData, setDayData] = useState<SopReaderDay | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    if (!valid) {
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const next = await loadSopReaderDay(db, plan, section, day);
      if (requestId !== requestIdRef.current) return;
      if (next === null) {
        setError(`Day ${day} was not found in section ${section}.`);
        setDayData(null);
      } else {
        setDayData(next);
      }
    } catch (err) {
      if (requestId === requestIdRef.current) setError(errorMessage(err));
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [day, db, plan, section, valid]);

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        requestIdRef.current += 1;
      };
    }, [load, sopRevision]),
  );

  if (!valid) {
    return (
      <View style={styles.centered}>
        <Stack.Screen options={{ title: 'SOP reading' }} />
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
        <Stack.Screen options={{ title: `SOP · Day ${day}` }} />
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  const totalWords = (dayData?.spans ?? []).reduce(
    (sum, span) =>
      sum +
      (span.status === 'ok'
        ? span.paragraphs.reduce((inner, paragraph) => inner + countWords(paragraph.text), 0)
        : 0),
    0,
  );
  const readingTime = formatReadingTime(totalWords);

  const header = (
    <View style={styles.header}>
      <Stack.Screen options={{ title: `SOP · Day ${day}` }} />
      <Text style={styles.kicker}>
        Section {section} · Day {day}
      </Text>
      {dayData && dayData.ref !== '' && <Text style={styles.rawRef}>{dayData.ref}</Text>}
      {dayData && dayData.raw.trim() !== '' && dayData.raw.trim() !== dayData.ref && (
        <Text style={styles.rawRef}>Plan text: {dayData.raw}</Text>
      )}
      {readingTime !== null && <Text style={styles.readingTime}>{readingTime}</Text>}
    </View>
  );

  if (error !== null) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        {header}
        <View style={styles.dangerCard}>
          <Text style={styles.dangerTitle}>Could not load this reading</Text>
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

  if (!dayData || dayData.ref === '') {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        {header}
        <View style={styles.card}>
          <Text style={styles.bodyText}>No Spirit of Prophecy reading is scheduled for this day.</Text>
        </View>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {header}

      {dayData.spans.map((span) => (
        <SpanView key={`${span.ord}-${span.rawSpan}`} span={span} onImport={() => router.push('/import/sop')} />
      ))}

      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/import/sop')}
        style={({ pressed }) => [styles.secondaryLink, pressed && styles.pressed]}
      >
        <Text style={styles.secondaryLinkText}>Manage SOP EPUBs</Text>
        <Text style={styles.chevron}>›</Text>
      </Pressable>
    </ScrollView>
  );
}

function SpanView({ span, onImport }: { span: SopReaderSpan; onImport: () => void }) {
  const spanTitle = daySpanTitle(span);
  const spanWords =
    span.status === 'ok'
      ? span.paragraphs.reduce((sum, paragraph) => sum + countWords(paragraph.text), 0)
      : 0;
  const spanReadingTime = formatReadingTime(spanWords);

  if (span.status === 'missing_book') {
    return (
      <View style={styles.card}>
        <Text style={styles.spanKicker}>{spanTitle}</Text>
        <Text style={styles.rawSpan}>{span.rawSpan}</Text>
        <Text style={styles.bodyText}>
          {span.book === ''
            ? 'Import the SOP EPUB for this reading to read it.'
            : `Import the ${span.book} EPUB to read this.`}
        </Text>
        {span.book !== '' && (
          <Text style={styles.mutedText}>{span.bookTitle}</Text>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={onImport}
          style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
        >
          <Text style={styles.primaryButtonText}>Import SOP EPUBs</Text>
        </Pressable>
      </View>
    );
  }

  if (span.status === 'unresolved') {
    return (
      <View style={styles.dangerCard}>
        <Text style={styles.spanKicker}>{spanTitle}</Text>
        <Text style={styles.dangerTitle}>Couldn&apos;t resolve this reading</Text>
        <Text style={styles.rawSpanDanger}>{span.rawSpan}</Text>
        {span.issueMessages.map((line, index) => (
          <Text key={`issue-${index}`} style={styles.dangerText}>
            {line}
          </Text>
        ))}
        {span.issueMessages.length === 0 && (
          <Text style={styles.dangerText}>This reference could not be matched to the stored edition.</Text>
        )}
      </View>
    );
  }

  let currentChapter: string | null = null;
  const blocks: Array<
    | { kind: 'chapter'; key: string; title: string }
    | { kind: 'paragraph'; key: string; page: string; text: string }
  > = [];
  for (const paragraph of span.paragraphs) {
    if (paragraph.chapter !== null && paragraph.chapter !== '' && paragraph.chapter !== currentChapter) {
      currentChapter = paragraph.chapter;
      blocks.push({ kind: 'chapter', key: `c-${paragraph.seq}`, title: paragraph.chapter });
    }
    const page =
      paragraph.page_label !== null
        ? `p. ${paragraph.page_label}${paragraph.letter ?? ''}`
        : '';
    blocks.push({ kind: 'paragraph', key: `p-${paragraph.seq}`, page, text: paragraph.text });
  }

  return (
    <View style={styles.card}>
      <Text style={styles.spanKicker}>{spanTitle}</Text>
      <Text style={styles.rawSpan}>{span.rawSpan}</Text>
      {span.startPage !== null && span.endPage !== null && (
        <Text style={styles.pageMeta}>
          Pages {span.startPage}
          {span.endPage !== span.startPage ? `–${span.endPage}` : ''}
          {span.paragraphs.length > 0
            ? ` · ${span.paragraphs.length} paragraph${span.paragraphs.length === 1 ? '' : 's'}`
            : ''}
          {spanReadingTime !== null ? ` · ${spanReadingTime}` : ''}
        </Text>
      )}

      {span.anchorAdjusted && (
        <View style={styles.adjustedNote}>
          <Text style={styles.adjustedTitle}>Anchor adjusted</Text>
          {span.issueMessages.map((line, index) => (
            <Text key={`clamp-${index}`} style={styles.adjustedText}>
              {line}
            </Text>
          ))}
        </View>
      )}

      {span.paragraphs.length === 0 && (
        <Text style={styles.bodyText}>No paragraphs were found for this reading.</Text>
      )}

      {blocks.map((block) =>
        block.kind === 'chapter' ? (
          <Text key={block.key} style={styles.chapterHeading}>
            {block.title}
          </Text>
        ) : (
          <View key={block.key} style={styles.paragraphRow}>
            {block.page !== '' && <Text style={styles.pageLabel}>{block.page}</Text>}
            <Text style={styles.paragraphText}>{block.text}</Text>
          </View>
        ),
      )}
    </View>
  );
}

function daySpanTitle(span: SopReaderSpan): string {
  if (span.book === '') return span.bookTitle;
  return `${span.bookTitle} (${span.book})`;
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
    fontSize: 14,
    lineHeight: 20,
    color: colors.text,
    fontWeight: '600',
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
  spanKicker: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.accent,
  },
  rawSpan: {
    marginTop: 2,
    fontSize: 14,
    lineHeight: 20,
    color: colors.text,
  },
  rawSpanDanger: {
    marginTop: spacing.xs,
    fontSize: 14,
    lineHeight: 20,
    color: colors.danger,
    fontWeight: '600',
  },
  pageMeta: {
    marginTop: spacing.xs,
    fontSize: 12,
    color: colors.muted,
  },
  adjustedNote: {
    marginTop: spacing.md,
    backgroundColor: colors.partialSoft,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  adjustedTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.partial,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  adjustedText: {
    marginTop: spacing.xs,
    fontSize: 12,
    lineHeight: 18,
    color: colors.partial,
  },
  chapterHeading: {
    marginTop: spacing.lg,
    marginBottom: spacing.xs,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.text,
  },
  paragraphRow: {
    marginTop: spacing.md,
  },
  pageLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
    marginBottom: 2,
  },
  paragraphText: {
    fontSize: 17,
    lineHeight: 27,
    color: colors.text,
  },
  bodyText: {
    marginTop: spacing.sm,
    fontSize: 15,
    lineHeight: 22,
    color: colors.text,
  },
  mutedText: {
    marginTop: spacing.xs,
    fontSize: 13,
    color: colors.muted,
  },
  dangerTitle: {
    marginTop: spacing.xs,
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
