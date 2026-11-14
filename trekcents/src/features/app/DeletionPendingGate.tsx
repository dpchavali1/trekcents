// Account deletion asked of the server with no answer yet (hardening step 4): the app was killed during the call, or the
// connection dropped. The server may already have deleted the account, so nothing private renders until the deletion is
// finished (then this phone is erased) or the person keeps the account. Asked again once on open, then on request.
import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Body, Button, Heading, Notice } from '../../components/ui';
import { requestDeletion } from '../../data/accountDeletion';
import { deletionRefusedMessage } from '../settings/deletionRefused';
import { dropDeletion, pendingDeletion } from '../../data/wipe';
import { tr, useLanguage } from '../../i18n/index';
import { GUTTER, useTheme, space } from '../../theme';
import { useAppData, type AppData } from './AppData';
import { resetPhoneIdentity } from './switchDeps';

// After the server deleted the account: erase this phone and never run as it again. A failed erase leaves the 'reset'
// journal in place and shows ErasePendingGate; the journal also retries at the next launch.
export async function eraseDeletedAccount(app: AppData): Promise<void> {
  let erased = true;
  try {
    await app.withSyncPaused(() => resetPhoneIdentity(app.db, app.deps.now, app.uid));
  } catch {
    erased = false;
  }
  app.dropUid();
  app.setEraseFailed(!erased);
  app.setDeletionPending(false);
  app.changed();
}

export function DeletionPendingGate({ children }: { children: ReactNode }) {
  useLanguage();
  const app = useAppData();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [notDeleted, setNotDeleted] = useState<string | null>(null);
  const asked = useRef(false);

  async function finish() {
    setBusy(true); setUnreachable(false);
    try {
      // Never replayed as another account (the journal survives a switch): pendingDeletion drops a mismatched one.
      const pending = await pendingDeletion(app.db, app.uid);
      if (!pending || !app.uid) { app.setDeletionPending(false); return; }
      const step = await requestDeletion(app.db, app.uid, app.actions.deleteAccount, pending.ownerlessGroupIds);
      if (step.kind === 'deleted') await eraseDeletedAccount(app);
      else if (step.kind === 'unsure') setUnreachable(true);
      else setNotDeleted(step.kind === 'refused' ? deletionRefusedMessage(step)
        : tr("You're the last owner of groups other people are in. Delete your account again from Settings to choose what happens to them."));
    } catch {
      setUnreachable(true);
    } finally { setBusy(false); }
  }

  async function keep() {
    await dropDeletion(app.db);
    setNotDeleted(null);
    app.setDeletionPending(false);
  }

  const pending = app.deletionPending;
  useEffect(() => {
    if (pending && !asked.current) { asked.current = true; void finish(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per pending deletion
  }, [pending]);

  if (!pending) return <>{children}</>;
  return (
    <ScrollView
      testID="deletion-pending-gate"
      style={{ flex: 1, backgroundColor: t.bg }}
      contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: GUTTER, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32, gap: space.md }}
    >
      {notDeleted !== null ? (
        <>
          <Heading level={1}>{tr("Your account wasn't deleted")}</Heading>
          <Notice tone="warn">{notDeleted}</Notice>
          <Button title={tr("Continue")} onPress={keep} testID="deletion-pending-continue" />
        </>
      ) : (
        <>
          <Heading level={1}>{tr("Finishing account deletion")}</Heading>
          <Body>{tr("Deleting your account didn't finish: the app closed or lost its connection. Nothing else opens until it's finished, or you keep your account.")}</Body>
          {unreachable ? <Notice tone="warn">{tr("Couldn't reach MoniSplit. Check your connection and try again.")}</Notice> : null}
          <Button title={tr("Try again")} onPress={finish} busy={busy} testID="deletion-pending-retry" />
          <Button title={tr("Keep my account")} tone="secondary" onPress={keep} disabled={busy} testID="deletion-pending-keep" />
        </>
      )}
    </ScrollView>
  );
}
