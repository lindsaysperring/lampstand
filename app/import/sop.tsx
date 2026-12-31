import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { formatLocalDateTime } from '../../src/domain/dates';
import {
  importPickedSopFile,
  pickSopFile,
  SOP_BOOK_TITLES,
  setActiveSopEdition,
  type PickedSopFile,
} from '../../src/import/importEpub';
import {
  buildSopQaReport,
  listSopQaAllDays,
  listSopQaIssueDays,
  type SopDayQa,
  type SopQaReport,
} from '../../src/import/sopQa';
import {
  SOP_BOOK_CODES,
  type SopBookCode,
} from '../../src/parsers/sopRefParser';
import {
  listActiveSopBooks,
  listSopBooks,
  type SopBookRow,
} from '../../src/repositories/sopRepository';
import { useAppStore } from '../../src/state/appStore';
import { useDb } from '../../src/state/dbProvider';
import { colors, radius, spacing } from '../../src/theme';

interface Banner {
  kind: 'error' | 'success' | 'info';
  title: string;
  detail?: string;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatImportedAt(value: string): string {
  try {
    return formatLocalDateTime(value);
  } catch {
    return value;
  }
}

export default function ImportSopScreen() {
  const { db, plan } = useDb();
  const router = useRouter();
  const sopRevision = useAppStore((s) => s.sopRevision);
  const bumpSopRevision = useAppStore((s) => s.bumpSopRevision);

  const [editions, setEditions] = useState<SopBookRow[]>([]);
  const [activeIds, setActiveIds] = useState<Set<number>>(new Set());
  const [report, setReport] = useState<SopQaReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selectingId, setSelectingId] = useState<number | null>(null);
  const [stageMessage, setStageMessage] = useState<string | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [pendingFile, setPendingFile] = useState<PickedSopFile | null>(null);
  const [pendingTitle, setPendingTitle] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, active, nextReport] = await Promise.all([
        listSopBooks(db),
        listActiveSopBooks(db),
        buildSopQaReport(db, plan),
      ]);
      setEditions(list);
      setActiveIds(new Set(active.map((book) => book.id)));
      setReport(nextReport);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [db, plan]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load, sopRevision]),
  );

  const runImport = useCallback(
    async (picked: PickedSopFile, code?: SopBookCode) => {
      if (busy) return;
      setBusy(true);
      setBanner(null);
      setStageMessage('Checking file…');
      try {
        const outcome = await importPickedSopFile(
          db,
          plan,
          picked,
          code ? { code } : {},
          (progress) => setStageMessage(progress.message),
        );
        if (outcome.ok) {
          bumpSopRevision();
          setPendingFile(null);
          setPendingTitle(null);
          if (outcome.status === 'imported') {
            const rangeText =
              outcome.book.page_min !== null && outcome.book.page_max !== null
                ? ` · pp. ${outcome.book.page_min}–${outcome.book.page_max}`
                : '';
            setBanner({
              kind: 'success',
              title: 'EPUB imported',
              detail: `${outcome.book.title} (${outcome.book.code}) — ${outcome.book.paragraph_count} paragraphs${rangeText} · set as the active ${outcome.book.code} edition`,
            });
          } else {
            setBanner({
              kind: 'info',
              title: 'Already imported',
              detail: `${outcome.book.title} (${outcome.book.code}) is already in your library — no duplicate was added. ${
                outcome.active ? 'It is the active edition.' : 'It is not the active edition.'
              }`,
            });
          }
        } else if (outcome.reason === 'sop_unknown_book_code' && outcome.needsCode) {
          setPendingFile(picked);
          setPendingTitle(outcome.detectedTitle ?? null);
          setBanner({
            kind: 'info',
            title: 'Choose the book code',
            detail: outcome.message,
          });
        } else {
          setBanner({
            kind: 'error',
            title: outcome.message,
            detail: `${outcome.reason}${outcome.detail ? ' — ' + outcome.detail : ''}`,
          });
        }
      } catch (err) {
        setBanner({ kind: 'error', title: 'EPUB import failed', detail: errorMessage(err) });
      } finally {
        setBusy(false);
        setStageMessage(null);
        await load();
      }
    },
    [bumpSopRevision, busy, db, load, plan],
  );

  const handleChoose = useCallback(async () => {
    if (busy) return;
    let picked: PickedSopFile | null;
    try {
      picked = await pickSopFile();
    } catch (err) {
      setBanner({ kind: 'error', title: 'Could not open file picker', detail: errorMessage(err) });
      return;
    }
    if (!picked) return;
    setPendingFile(null);
    setPendingTitle(null);
    await runImport(picked);
  }, [busy, runImport]);

  const handlePickCode = useCallback(
    async (code: SopBookCode) => {
      if (!pendingFile || busy) return;
      await runImport(pendingFile, code);
    },
    [busy, pendingFile, runImport],
  );

  const handleSelect = useCallback(
    async (book: SopBookRow) => {
      if (busy || selectingId !== null || activeIds.has(book.id)) return;
      setSelectingId(book.id);
      setBanner(null);
      try {
        await setActiveSopEdition(db, plan, book.code, book.id);
        bumpSopRevision();
        setBanner({
          kind: 'info',
          title: 'Active edition changed',
          detail: `${book.title} (${book.code}) is now active; readings for ${book.code} were re-checked.`,
        });
        await load();
      } catch (err) {
        setBanner({
          kind: 'error',
          title: 'Could not change the active edition',
          detail: errorMessage(err),
        });
      } finally {
        setSelectingId(null);
      }
    },
    [activeIds, bumpSopRevision, busy, db, load, plan, selectingId],
  );

  const bannerStyle =
    banner?.kind === 'error'
      ? styles.bannerError
      : banner?.kind === 'success'
        ? styles.bannerSuccess
        : styles.bannerInfo;
  const bannerTitleStyle =
    banner?.kind === 'error'
      ? styles.bannerTitleError
      : banner?.kind === 'success'
        ? styles.bannerTitleSuccess
        : styles.bannerTitleInfo;

  const allDays = report ? listSopQaAllDays(report) : [];
  const issueDays = report ? listSopQaIssueDays(report) : [];
  const storedIssueDays: SopDayQa[] = issueDays.filter((day) => day.hasStoredRanges);
  const awaitingDays = allDays.filter((day) => !day.hasStoredRanges).length;
  const resolvedDays = report ? report.totalDays - report.unresolvedDays : 0;
  const coverageFor = (book: SopBookRow): string => {
    const active = report?.books.find((coverage) => coverage.bookId === book.id);
    if (active) return active.pageRange;
    return book.page_min !== null && book.page_max !== null
      ? `${book.page_min}–${book.page_max}`
      : '—';
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: 'Import SOP' }} />

      <Text style={styles.screenTitle}>Spirit of Prophecy EPUBs</Text>
      <Text style={styles.intro}>
        Import your own EGW EPUB files. Each file is copied into this app, checked, and
        used only to resolve the plan&apos;s page and letter references; it stays on this
        device.
      </Text>

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={() => void handleChoose()}
        style={({ pressed }) => [
          styles.primaryButton,
          busy && styles.primaryButtonDisabled,
          pressed && styles.pressed,
        ]}
      >
        <Text style={styles.primaryButtonText}>Choose EPUB…</Text>
      </Pressable>

      {busy && (
        <View style={styles.stageRow}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.stageText}>{stageMessage ?? 'Working…'}</Text>
        </View>
      )}

      {pendingFile !== null && (
        <View style={styles.pickerCard}>
          <Text style={styles.pickerTitle}>Which book is this EPUB?</Text>
          <Text style={styles.pickerText}>
            {pendingTitle ? `“${pendingTitle}” — ` : ''}
            {pendingFile.name} could not be matched automatically. Pick the book code, then
            the file will be imported.
          </Text>
          {SOP_BOOK_CODES.map((code) => (
            <Pressable
              key={code}
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handlePickCode(code)}
              style={({ pressed }) => [styles.codeRow, pressed && styles.pressed]}
            >
              <Text style={styles.codeBadge}>{code}</Text>
              <Text style={styles.codeTitle}>{SOP_BOOK_TITLES[code]}</Text>
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => {
              setPendingFile(null);
              setPendingTitle(null);
            }}
            style={({ pressed }) => [styles.codeCancel, pressed && styles.pressed]}
          >
            <Text style={styles.codeCancelText}>Cancel</Text>
          </Pressable>
        </View>
      )}

      {banner !== null && (
        <View style={[styles.banner, bannerStyle]}>
          <Text style={[styles.bannerTitle, bannerTitleStyle]}>{banner.title}</Text>
          {banner.detail ? <Text style={styles.bannerDetail}>{banner.detail}</Text> : null}
        </View>
      )}

      <View style={styles.listHeader}>
        <Text style={styles.kicker}>Imported editions</Text>
      </View>

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : (
        <>
          {error !== null && (
            <View style={styles.errorCard}>
              <Text style={styles.errorTitle}>Could not load SOP editions</Text>
              <Text style={styles.errorText}>{error}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => void load()}
                style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
              >
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            </View>
          )}

          {error === null && editions.length === 0 && (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No SOP EPUBs imported yet.</Text>
              <Text style={styles.emptyText}>
                Import the EPUB for a book (PP, PK, SC, DA, MB or COL) to resolve that
                book&apos;s readings and enable its reader.
              </Text>
            </View>
          )}

          {editions.map((book) => {
            const isActive = activeIds.has(book.id);
            const rowDisabled = busy || selectingId !== null;
            return (
              <Pressable
                key={book.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: isActive, disabled: rowDisabled }}
                accessibilityLabel={`${book.title} (${book.code})${isActive ? ', active' : ''}`}
                disabled={rowDisabled}
                onPress={() => void handleSelect(book)}
                style={({ pressed }) => [
                  styles.editionCard,
                  isActive && styles.editionCardActive,
                  pressed && styles.pressed,
                  rowDisabled && !isActive && styles.editionDisabled,
                ]}
              >
                <View style={styles.editionHeader}>
                  <Text style={[styles.radio, isActive && styles.radioActive]}>
                    {isActive ? '◉' : '○'}
                  </Text>
                  <View style={styles.editionTitleWrap}>
                    <Text style={styles.editionTitle}>
                      {book.title} · {book.code}
                    </Text>
                    {isActive && (
                      <View style={styles.activeBadge}>
                        <Text style={styles.activeBadgeText}>Active</Text>
                      </View>
                    )}
                  </View>
                  {selectingId === book.id && (
                    <ActivityIndicator color={colors.accent} size="small" />
                  )}
                </View>
                <Text style={styles.editionMeta}>
                  {book.paragraph_count} paragraphs · pp. {coverageFor(book)}
                </Text>
                {book.epub_title && book.epub_title !== book.title ? (
                  <Text style={styles.editionMeta}>EPUB title: {book.epub_title}</Text>
                ) : null}
                <Text style={styles.editionMeta}>File: {book.file_name}</Text>
                <Text style={styles.editionMeta}>
                  Imported: {formatImportedAt(book.imported_at)}
                </Text>
                <Text style={styles.editionMeta}>SHA-256: {book.sha256.slice(0, 12)}</Text>
              </Pressable>
            );
          })}
        </>
      )}

      {report !== null && editions.length > 0 && (
        <>
          <View style={styles.qaCard}>
            <Text style={styles.kicker}>Import QA summary</Text>
            <Text style={styles.qaLine}>SOP days in plan: {report.totalDays}</Text>
            <Text style={styles.qaLine}>
              Resolved: {resolvedDays} / {report.totalDays}
            </Text>
            <Text style={styles.qaLine}>
              Unresolved: {report.unresolvedDays}
              {awaitingDays > 0 ? ` (${awaitingDays} awaiting an imported book)` : ''}
            </Text>
            <Text style={styles.qaLine}>
              Issue days (clamps / unresolved): {report.issueDays}
            </Text>
            <Text style={styles.qaLine}>
              Spans: {report.resolvedSpans} / {report.totalSpans} resolved
            </Text>

            <View style={styles.coverageBlock}>
              <Text style={styles.subKicker}>Coverage (distinct paragraphs)</Text>
              {report.books.map((book) => (
                <Text key={book.code} style={styles.coverageLine}>
                  {book.title} ({book.code}): {book.coveredParagraphs} / {book.totalParagraphs}
                  {'  ·  '}pp. {book.pageRange}
                </Text>
              ))}
            </View>
          </View>

          <View style={styles.issueHeader}>
            <Text style={styles.kicker}>Per-day issue list (imported editions)</Text>
          </View>
          {storedIssueDays.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No issue days for imported editions.</Text>
              <Text style={styles.emptyText}>
                Every reading for the imported editions resolved with no anchor adjustments.
              </Text>
            </View>
          ) : (
            storedIssueDays.map((day) => (
              <View key={`${day.section}-${day.day}`} style={styles.issueCard}>
                <View style={styles.issueHeaderRow}>
                  <Text style={styles.issueTitle}>
                    Section {day.section} · Day {day.day}
                  </Text>
                  {day.anchorAdjusted && (
                    <View style={styles.anchorBadge}>
                      <Text style={styles.anchorBadgeText}>Anchor adjusted</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.issueRef}>{day.ref}</Text>
                {day.issues.map((line, index) => (
                  <Text key={`issue-${index}`} style={styles.issueText}>
                    {line}
                  </Text>
                ))}
                {day.resolved && day.issues.length === 0 && !day.ok ? (
                  <Text style={styles.issueText}>Not fully resolved.</Text>
                ) : null}
              </View>
            ))
          )}
        </>
      )}

      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/import/sop-qa')}
        style={({ pressed }) => [styles.qaLink, pressed && styles.pressed]}
      >
        <Text style={styles.qaLinkText}>Per-day SOP QA list →</Text>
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
  screenTitle: {
    fontSize: 26,
    fontWeight: '700',
    color: colors.text,
  },
  intro: {
    marginTop: spacing.sm,
    fontSize: 14,
    lineHeight: 21,
    color: colors.muted,
  },
  primaryButton: {
    marginTop: spacing.lg,
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
  },
  primaryButtonDisabled: {
    opacity: 0.6,
  },
  primaryButtonText: {
    color: colors.onAccent,
    fontWeight: '600',
    fontSize: 15,
  },
  pressed: {
    opacity: 0.75,
  },
  stageRow: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  stageText: {
    fontSize: 13,
    color: colors.muted,
  },
  pickerCard: {
    marginTop: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.accent,
    padding: spacing.lg,
  },
  pickerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  pickerText: {
    marginTop: spacing.xs,
    fontSize: 13,
    lineHeight: 19,
    color: colors.muted,
  },
  codeRow: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  codeBadge: {
    minWidth: 40,
    fontSize: 13,
    fontWeight: '700',
    color: colors.accent,
  },
  codeTitle: {
    flex: 1,
    fontSize: 14,
    color: colors.text,
  },
  codeCancel: {
    marginTop: spacing.md,
    paddingVertical: spacing.sm,
  },
  codeCancelText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.muted,
  },
  banner: {
    marginTop: spacing.lg,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  bannerError: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
  },
  bannerSuccess: {
    backgroundColor: colors.completeSoft,
    borderColor: colors.complete,
  },
  bannerInfo: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  bannerTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  bannerTitleError: {
    color: colors.danger,
  },
  bannerTitleSuccess: {
    color: colors.complete,
  },
  bannerTitleInfo: {
    color: colors.accent,
  },
  bannerDetail: {
    marginTop: spacing.xs,
    fontSize: 13,
    lineHeight: 19,
    color: colors.text,
  },
  listHeader: {
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
  },
  kicker: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: colors.muted,
    textTransform: 'uppercase',
  },
  subKicker: {
    marginTop: spacing.md,
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
  },
  loadingBox: {
    paddingVertical: spacing.xl,
    alignItems: 'center',
  },
  errorCard: {
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.danger,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  errorTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.danger,
  },
  errorText: {
    marginTop: spacing.xs,
    fontSize: 13,
    lineHeight: 19,
    color: colors.danger,
  },
  retryButton: {
    marginTop: spacing.md,
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.danger,
  },
  retryText: {
    color: colors.onAccent,
    fontWeight: '600',
    fontSize: 13,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  emptyText: {
    marginTop: spacing.xs,
    fontSize: 13,
    lineHeight: 19,
    color: colors.muted,
  },
  editionCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  editionCardActive: {
    borderColor: colors.accent,
  },
  editionDisabled: {
    opacity: 0.6,
  },
  editionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  radio: {
    fontSize: 20,
    color: colors.none,
    lineHeight: 24,
  },
  radioActive: {
    color: colors.accent,
  },
  editionTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  editionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  activeBadge: {
    backgroundColor: colors.accentSoft,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  activeBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.accent,
    textTransform: 'uppercase',
  },
  editionMeta: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 19,
    color: colors.muted,
  },
  qaCard: {
    marginTop: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  qaLine: {
    marginTop: spacing.xs,
    fontSize: 14,
    lineHeight: 20,
    color: colors.text,
  },
  coverageBlock: {
    marginTop: spacing.sm,
  },
  coverageLine: {
    marginTop: spacing.xs,
    fontSize: 13,
    lineHeight: 19,
    color: colors.text,
  },
  issueHeader: {
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
  },
  issueCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  issueHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  issueTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
    flexShrink: 1,
  },
  anchorBadge: {
    backgroundColor: colors.partialSoft,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    flexShrink: 0,
  },
  anchorBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.partial,
    textTransform: 'uppercase',
  },
  issueRef: {
    marginTop: spacing.xs,
    fontSize: 13,
    color: colors.muted,
  },
  issueText: {
    marginTop: spacing.sm,
    fontSize: 13,
    lineHeight: 19,
    color: colors.partial,
  },
  qaLink: {
    marginTop: spacing.md,
    paddingVertical: spacing.md,
  },
  qaLinkText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.accent,
  },
});
