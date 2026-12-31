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
      </Stack>
    </DbProvider>
  );
}
