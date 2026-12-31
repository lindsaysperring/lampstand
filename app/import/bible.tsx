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
import { importPickedBibleFile, pickBibleFile } from '../../src/import/importBible';
import {
  getActiveBible,
  listImportedBibles,
  setActiveBible,
  type ImportedBible,
} from '../../src/repositories/bibleRepository';
import { useDb } from '../../src/state/dbProvider';
import { useAppStore } from '../../src/state/appStore';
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

export default function ImportBibleScreen() {
  const { db } = useDb();
  const router = useRouter();
  const bibleRevision = useAppStore((s) => s.bibleRevision);
  const bumpBibleRevision = useAppStore((s) => s.bumpBibleRevision);

  const [bibles, setBibles] = useState<ImportedBible[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selectingId, setSelectingId] = useState<number | null>(null);
  const [stageMessage, setStageMessage] = useState<string | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, active] = await Promise.all([listImportedBibles(db), getActiveBible(db)]);
      setBibles(list);
      setActiveId(active?.id ?? null);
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
    }, [load, bibleRevision]),
  );

  const handleChoose = useCallback(async () => {
    if (busy) return;
    let picked;
    try {
      picked = await pickBibleFile();
    } catch (err) {
      setBanner({ kind: 'error', title: 'Could not open file picker', detail: errorMessage(err) });
      return;
    }
    if (!picked) return;
    setBusy(true);
    setBanner(null);
    setStageMessage('Checking file…');
    try {
      const outcome = await importPickedBibleFile(db, picked, (p) => setStageMessage(p.message));
      if (outcome.ok) {
        bumpBibleRevision();
        if (outcome.status === 'imported') {
          const label = outcome.bible.translation ?? outcome.bible.file_name;
          setBanner({
            kind: 'success',
            title: 'Bible module imported',
            detail: `${label} — ${outcome.bible.verse_count ?? 0} verses${outcome.active ? ' (active)' : ''}`,
          });
        } else {
          setBanner({
            kind: 'info',
            title: 'Already imported',
            detail: `${outcome.bible.file_name} is already in your library — no duplicate was added. ${
              outcome.active ? 'It is the active module.' : 'It is not the active module.'
            }`,
          });
        }
      } else {
        setBanner({
          kind: 'error',
          title: outcome.message,
          detail: `${outcome.reason}${outcome.detail ? ' — ' + outcome.detail : ''}`,
        });
      }
    } catch (err) {
      setBanner({ kind: 'error', title: 'Bible import failed', detail: errorMessage(err) });
    } finally {
      setBusy(false);
      setStageMessage(null);
      await load();
    }
  }, [bumpBibleRevision, busy, db, load]);

  const handleSelect = useCallback(
    async (item: ImportedBible) => {
      if (busy || selectingId !== null || item.id === activeId) return;
      setSelectingId(item.id);
      try {
        await setActiveBible(db, item.id);
        bumpBibleRevision();
        await load();
      } catch (err) {
        setBanner({
          kind: 'error',
          title: 'Could not change the active Bible module',
          detail: errorMessage(err),
        });
      } finally {
        setSelectingId(null);
      }
    },
    [activeId, bibleRevision, bumpBibleRevision, busy, db, load, selectingId],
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

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: 'Import Bible' }} />

      <Text style={styles.screenTitle}>Bible modules</Text>
      <Text style={styles.intro}>
        Import your own MyBible .SQLite3 module. The file is copied into this app and opened
        read-only; it stays on this device.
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
        <Text style={styles.primaryButtonText}>Choose Bible module…</Text>
      </Pressable>

      {busy && (
        <View style={styles.stageRow}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.stageText}>{stageMessage ?? 'Working…'}</Text>
        </View>
      )}

      {banner !== null && (
        <View style={[styles.banner, bannerStyle]}>
          <Text style={[styles.bannerTitle, bannerTitleStyle]}>{banner.title}</Text>
          {banner.detail ? <Text style={styles.bannerDetail}>{banner.detail}</Text> : null}
        </View>
      )}

      <View style={styles.listHeader}>
        <Text style={styles.kicker}>Installed modules</Text>
      </View>

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : (
        <>
          {error !== null && (
            <View style={styles.errorCard}>
              <Text style={styles.errorTitle}>Could not load Bible modules</Text>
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

          {error === null && bibles.length === 0 && (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No Bible modules imported yet.</Text>
              <Text style={styles.emptyText}>
                The file stays on this device and is opened read-only.
              </Text>
            </View>
          )}

          {bibles.map((item) => {
            const isActive = item.id === activeId;
            const rowDisabled = busy || selectingId !== null;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: isActive, disabled: rowDisabled }}
                accessibilityLabel={`${item.translation ?? item.file_name}${isActive ? ', active' : ''}`}
                disabled={rowDisabled}
                onPress={() => void handleSelect(item)}
                style={({ pressed }) => [
                  styles.moduleCard,
                  isActive && styles.moduleCardActive,
                  pressed && styles.pressed,
                  rowDisabled && !isActive && styles.moduleDisabled,
                ]}
              >
                <View style={styles.moduleHeader}>
                  <Text style={[styles.radio, isActive && styles.radioActive]}>
                    {isActive ? '◉' : '○'}
                  </Text>
                  <View style={styles.moduleTitleWrap}>
                    <Text style={styles.moduleTitle}>
                      {item.translation ?? item.file_name}
                    </Text>
                    {isActive && (
                      <View style={styles.activeBadge}>
                        <Text style={styles.activeBadgeText}>Active</Text>
                      </View>
                    )}
                  </View>
                  {selectingId === item.id && (
                    <ActivityIndicator color={colors.accent} size="small" />
                  )}
                </View>

                <Text style={styles.moduleMeta}>
                  {item.language ? `${item.language} · ` : ''}
                  {item.verse_count ?? 0} verses · {item.book_count ?? 0} books
                </Text>
                <Text style={styles.moduleMeta}>File: {item.file_name}</Text>
                <Text style={styles.moduleMeta}>
                  Imported: {formatImportedAt(item.imported_at)}
                </Text>
                {item.versification ? (
                  <Text style={styles.moduleMeta}>Versification: {item.versification}</Text>
                ) : null}
                <Text style={styles.moduleMeta}>SHA-256: {item.sha256.slice(0, 12)}</Text>
              </Pressable>
            );
          })}
        </>
      )}

      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/import/bible-qa')}
        style={({ pressed }) => [styles.qaLink, pressed && styles.pressed]}
      >
        <Text style={styles.qaLinkText}>Bible QA →</Text>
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
  moduleCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  moduleCardActive: {
    borderColor: colors.accent,
  },
  moduleDisabled: {
    opacity: 0.6,
  },
  moduleHeader: {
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
  moduleTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  moduleTitle: {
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
  moduleMeta: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 19,
    color: colors.muted,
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
