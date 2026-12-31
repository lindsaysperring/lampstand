// Opens the app SQLite DB, runs migrations + plan seeding, and exposes the
// ready DB + bundled plan to the screen tree. Shows a loading state while
// initialising and a visible retryable error state on failure.
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { initAppDatabase } from '../db/client';
import type { SqlDb } from '../db/sql';
import type { PlanData } from '../domain/types';
import { getMeta } from '../repositories/metaRepository';
import { useAppStore, type SectionNumber } from './appStore';
import { colors, radius, spacing } from '../theme';

interface DbContextValue {
  db: SqlDb;
  plan: PlanData;
}

const DbContext = createContext<DbContextValue | null>(null);

export function useDb(): DbContextValue {
  const value = useContext(DbContext);
  if (!value) throw new Error('useDb must be used within DbProvider');
  return value;
}

type InitState =
  | { status: 'loading' }
  | { status: 'ready'; value: DbContextValue }
  | { status: 'error'; message: string };

function parseSection(value: string | null): SectionNumber | null {
  if (value === '1') return 1;
  if (value === '2') return 2;
  if (value === '3') return 3;
  return null;
}

export function DbProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<InitState>({ status: 'loading' });
  const setActiveSection = useAppStore((s) => s.setActiveSection);

  const initialise = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const result = await initAppDatabase();
      const savedSection = parseSection(await getMeta(result.db, 'active_section'));
      if (savedSection !== null) setActiveSection(savedSection);
      setState({ status: 'ready', value: { db: result.db, plan: result.plan } });
    } catch (err) {
      setState({
        status: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }, [setActiveSection]);

  useEffect(() => {
    void initialise();
  }, [initialise]);

  if (state.status === 'loading') {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.accent} />
        <Text style={styles.loadingTitle}>Preparing Lampstand…</Text>
        <Text style={styles.loadingSubtitle}>Setting up the reading plan</Text>
      </View>
    );
  }

  if (state.status === 'error') {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorTitle}>Could not start Lampstand</Text>
        <Text style={styles.errorMessage}>{state.message}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void initialise()}
          style={styles.retryButton}
        >
          <Text style={styles.retryLabel}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  return <DbContext.Provider value={state.value}>{children}</DbContext.Provider>;
}

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    backgroundColor: colors.background,
  },
  loadingTitle: {
    marginTop: spacing.lg,
    fontSize: 18,
    fontWeight: '600',
    color: colors.text,
  },
  loadingSubtitle: {
    marginTop: spacing.xs,
    fontSize: 13,
    color: colors.muted,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.danger,
    textAlign: 'center',
  },
  errorMessage: {
    marginTop: spacing.sm,
    fontSize: 13,
    color: colors.text,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: spacing.lg,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
  },
  retryLabel: {
    color: colors.onAccent,
    fontWeight: '600',
    fontSize: 15,
  },
});
