import { errorMessage, rememberMessage, tr, useLanguage } from '../../i18n/index';
import React, { useState } from 'react';
import { ConfirmSheet, Sheet } from '../../components/Sheet';
import { Body, Button, ErrorText, Heading, Notice } from '../../components/ui';
import { LanguagePicker } from '../../i18n/LanguagePicker';
import { wipeAllData } from '../../data/wipe';
import { nativeReceiptFiles } from '../../data/receiptFiles';
import { sweepReceiptFiles } from '../../data/receipts';
import { useAppLock } from '../../security/AppLockGate';
import { useAppData, useLive } from '../app/AppData';
import { plural } from '../format';

// Settings (spec 2.2): a sheet over Home. Account, security, data on this phone, language.
export function SettingsSheet({ onClose }: { onClose: () => void }) {
  useLanguage();
  const app = useAppData();
  const lock = useAppLock();
  const pending = useLive((a) => (a.uid ? a.repo.pendingOperationCount(a.uid) : Promise.resolve(0)), []);
  const [busy, setBusy] = useState(false);
  const [lockMessage, setLockMessage] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggleLock() {
    setBusy(true); setLockMessage(null);
    try {
      const r = await lock.setEnabled(!lock.enabled);
      if (r === 'unavailable') setLockMessage(tr("Set a screen lock, fingerprint or face on this phone first, then try again."));
      else if (r === 'failed') setLockMessage(tr("The lock setting wasn't changed because the phone didn't confirm it was you."));
    } finally { setBusy(false); }
  }

  async function wipe() {
    setBusy(true); setError(null);
    try {
      await wipeAllData(app.db);
      await sweepReceiptFiles(app.db, nativeReceiptFiles, app.deps.now());
      app.changed();
      setConfirmWipe(false);
      onClose();
    } catch (e) {
      setError(rememberMessage("Couldn't delete: {0}", [errorMessage((e as Error).message)]));
    } finally { setBusy(false); }
  }

  return (
    <>
      <Sheet visible={!confirmWipe} title={tr("Settings")} onClose={onClose} testID="settings-sheet">
        <Heading level={3}>{tr("Account")}</Heading>
        <Body muted>
          {!app.cloudConfigured
            ? tr("No cloud account. Your trips are stored on this phone only; uninstalling the app deletes them. Export a CSV from a trip to keep a copy.")
            : app.uid
            ? tr("This phone is signed in without an account. Uninstalling the app loses access to your groups until account recovery arrives.")
            : tr("You're not signed in yet. Creating or joining a group signs this phone in.")}
        </Body>
        {pending.value && app.cloudConfigured ? (
          <Notice tone="warn">{tr("{0} on this phone still waiting to upload.", [plural(pending.value, 'change')])}</Notice>
        ) : null}

        <Heading level={3}>{tr("Security")}</Heading>
        <Body muted>{tr("App lock asks for your fingerprint, face or phone screen lock when TrekCents opens and when you come back after 30 seconds away.")}</Body>
        <Button
          title={lock.enabled ? tr("Turn off app lock") : tr("Turn on app lock")}
          tone="secondary" busy={busy} onPress={() => void toggleLock()} testID="toggle-lock"
        />
        {lock.enabled ? <Notice tone="good">{tr("App lock is on.")}</Notice> : null}
        {lockMessage ? <Notice tone="warn">{lockMessage}</Notice> : null}

        <Heading level={3}>{tr("Language")}</Heading>
        <LanguagePicker />

        <Heading level={3}>{tr("Your data")}</Heading>
        <Body muted>{tr("Trips on this phone can be exported from each trip's share menu. Deleting here removes every trip, person and expense from this phone.")}</Body>
        <Button title={tr("Delete all data on this phone")} tone="danger" onPress={() => setConfirmWipe(true)} testID="wipe-data" />
      </Sheet>
      <ConfirmSheet
        visible={confirmWipe}
        testID="confirm-wipe"
        title={tr("Delete everything on this phone?")}
        message={pending.value
          ? tr("This permanently deletes every trip and {0} not yet uploaded. It can't be undone.", [plural(pending.value, 'change')])
          : tr("This permanently deletes every trip, person and expense stored on this phone. Groups kept in the cloud are not deleted. It can't be undone.")}
        confirmLabel={tr("Delete everything")}
        cancelLabel={tr("Keep my data")}
        busy={busy}
        onConfirm={() => void wipe()}
        onCancel={() => setConfirmWipe(false)}
      >
        {error ? <ErrorText>{error}</ErrorText> : null}
      </ConfirmSheet>
    </>
  );
}
