import { initSentry } from '../observability/sentry';
import { tr } from '../i18n';
import { sweepOcrTemps } from '../data/ocrImage';
// Two top-level screens, Home and Group, in one stack (spec 2.2). No tabs;
// supporting actions are sheets inside those screens. `join/[token]` is
// only the invite deep link.
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Body, Heading } from '../components/ui';
import { AppLockGate } from '../security/AppLockGate';
import { AppDataProvider } from '../features/app/AppData';
import { SignInGate } from '../features/app/SignInGate';
import { DeletionPendingGate } from '../features/app/DeletionPendingGate';
import { ErasePendingGate } from '../features/app/ErasePendingGate';
import { ShareInboxGate } from '../features/sharing/ShareInboxGate';
import { ShareOwnerBinding } from '../features/sharing/ShareOwnerBinding';
import { ShareSnapshotSync } from '../features/sharing/ShareSnapshotSync';
import { BrandMark } from '../components/BrandMark';
import { GUTTER, ThemeProvider, useTheme, space } from '../theme';

initSentry(); // no-op unless EXPO_PUBLIC_SENTRY_DSN is set
sweepOcrTemps(); // OCR copies a killed or crashed scan left in cache; no scan can be running yet

function Boot({ error }: { error: Error | null }) {
  const t = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center', padding: GUTTER, gap: space.md }}>
      {error ? (
        <>
          <Heading level={2}>{tr('MoniSplit couldn’t open its data')}</Heading>
          <Body muted>{tr('Nothing was deleted. Close the app and open it again.')}</Body>
        </>
      ) : (
        <>
          <BrandMark size={72} />
          <ActivityIndicator color={t.accent} accessibilityLabel={tr('Opening MoniSplit')} />
        </>
      )}
    </View>
  );
}

// Shown when /v1/config names a minimum app version above this build. Local data is untouched.
function UpdateRequired() {
  const t = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center', padding: GUTTER, gap: space.md }}>
      <Heading level={2}>{tr('Please update MoniSplit')}</Heading>
      <Body muted>{tr('This version is no longer supported. Update from the app store to keep syncing. Nothing on your phone was deleted.')}</Body>
    </View>
  );
}

function Navigator() {
  const t = useTheme();
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.bg } }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="group/[id]" />
      <Stack.Screen name="join/[token]" />
      <Stack.Screen name="share" />
      <Stack.Screen name="inbox/index" />
      <Stack.Screen name="inbox/[id]" />
      <Stack.Screen name="paste" />
      <Stack.Screen name="turnstile" options={{ animation: 'none' }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <StatusBar style="auto" />
        <AppDataProvider fallback={(error) => <Boot error={error} />} updateRequired={<UpdateRequired />}>
          <AppLockGate>
            <ErasePendingGate><DeletionPendingGate><SignInGate>
              <Navigator />
              <ShareOwnerBinding />
              <ShareSnapshotSync />
              <ShareInboxGate />
            </SignInGate></DeletionPendingGate></ErasePendingGate>
          </AppLockGate>
        </AppDataProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
