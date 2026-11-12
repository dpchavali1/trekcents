// After account deletion succeeded on the server but erasing this phone's copy failed (review 2026-11-08 #4): nothing
// private renders until the erase is finished. The deletion itself is done and is never asked for again; only the local
// erase is retried, here or by the switch journal at the next launch. Also shown when that launch-time erase fails
// (AppDataProvider): `retryErase` then re-runs the launch step instead of a reset.
import React, { useState, type ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Body, Button, Heading, Notice } from '../../components/ui';
import { tr, useLanguage } from '../../i18n/index';
import { GUTTER, useTheme, space } from '../../theme';
import { useAppData } from './AppData';

export function ErasePendingGate({ children }: { children: ReactNode }) {
  useLanguage();
  const app = useAppData();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [failedAgain, setFailedAgain] = useState(false);
  if (!app.eraseFailed) return <>{children}</>;

  async function retry() {
    setBusy(true); setFailedAgain(false);
    try {
      await app.withSyncPaused(() => app.retryErase());
      app.setEraseFailed(false);
      app.changed();
    } catch {
      setFailedAgain(true);
    } finally { setBusy(false); }
  }

  return (
    <ScrollView
      testID="erase-pending-gate"
      style={{ flex: 1, backgroundColor: t.bg }}
      contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: GUTTER, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32, gap: space.md }}
    >
      <Heading level={1}>{tr("Your account was deleted")}</Heading>
      <Body>{tr("Some of its data is still on this phone and couldn't be erased yet. Nothing else opens until it is.")}</Body>
      {failedAgain ? <Notice tone="warn">{tr("Still couldn't erase it. Try again, or close and reopen the app.")}</Notice> : null}
      <Button title={tr("Erase now")} onPress={retry} busy={busy} testID="erase-pending-retry" />
    </ScrollView>
  );
}
