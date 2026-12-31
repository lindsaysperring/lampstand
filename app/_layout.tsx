import React from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { DbProvider } from '../src/state/dbProvider';
import { colors } from '../src/theme';

export default function RootLayout() {
  return (
    <DbProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.text,
          headerTitleStyle: { fontWeight: '600' },
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="day/[section]/[day]" options={{ title: 'Day' }} />
        <Stack.Screen
          name="reading/bible/[section]/[day]"
          options={{ title: 'Bible reading' }}
        />
        <Stack.Screen
          name="reading/sop/[section]/[day]"
          options={{ title: 'SOP reading' }}
        />
        <Stack.Screen name="import/bible" options={{ title: 'Import Bible' }} />
        <Stack.Screen name="import/bible-qa" options={{ title: 'Bible QA' }} />
        <Stack.Screen name="import/sop" options={{ title: 'Import SOP' }} />
        <Stack.Screen name="import/sop-qa" options={{ title: 'SOP QA' }} />
        <Stack.Screen name="backup" options={{ title: 'Backup & restore' }} />
        <Stack.Screen name="history" options={{ title: 'History' }} />
      </Stack>
    </DbProvider>
  );
}
