import { errorMessage, rememberMessage, tr, useLanguage } from '../../i18n/index';
import React, { useState } from 'react';
import { ConfirmSheet, Sheet } from '../../components/Sheet';
import { Body, Button, ErrorText, Field, Heading, Notice } from '../../components/ui';
import { LanguagePicker } from '../../i18n/LanguagePicker';
import { cloudCall, recoverCloudAccount, resetCloudIdentity } from '../../data/cloud';
import { cloudErrorMessage } from '../../data/session';
import { formatLinkCode, requestWebLinkCode } from '../../data/webLink';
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
  const [confirmWipe, setConfirmWipe] = useState<'data' | 'reset' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [webCode, setWebCode] = useState<string | null>(null);
  const [webCodeError, setWebCodeError] = useState<string | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [recoverCode, setRecoverCode] = useState('');
  const [recoverError, setRecoverError] = useState<string | null>(null);

  async function showWebCode() {
    const call = cloudCall();
    if (!call) return;
    setBusy(true); setWebCode(null); setWebCodeError(null);
    try { setWebCode((await requestWebLinkCode(call)).code); }
    catch { setWebCodeError(tr("Couldn't get a code. Check your connection and try again.")); }
    finally { setBusy(false); }
  }

  // Account recovery: sign in as the web-linked account, then replace what this phone holds with that account's trips.
  async function recoverTrips() {
    const digits = recoverCode.replace(/\D/g, '');
    if (digits.length !== 8) { setRecoverError(tr("Enter the 8-digit code.")); return; }
    setBusy(true); setRecoverError(null);
    let recovered: string | null = null;
    try {
      await app.withSyncPaused(async () => {
        const signingIn = recoverCloudAccount(digits);
        if (!signingIn) return;
        recovered = await signingIn;
        await wipeAllData(app.db);
        await sweepReceiptFiles(app.db, nativeReceiptFiles, app.deps.now());
      });
    } catch (e) {
      const code = (e as { details?: { code?: unknown } } | null)?.details?.code;
      setRecoverError(code === 'RECOVERY_CODE_INVALID' || code === 'RATE_LIMITED' ? cloudErrorMessage(code) : tr("Couldn't recover. Check your connection and try again."));
    }
    setBusy(false);
    if (recovered) {
      app.adoptUid(recovered);
      app.changed();
      onClose();
    }
  }

  async function toggleLock() {
    setBusy(true); setLockMessage(null);
    try {
      const r = await lock.setEnabled(!lock.enabled);
      if (r === 'unavailable') setLockMessage(tr("Set a screen lock, fingerprint or face on this phone first, then try again."));
      else if (r === 'failed') setLockMessage(tr("The lock setting wasn't changed because the phone didn't confirm it was you."));
    } finally { setBusy(false); }
  }

  // 'data' keeps the cloud identity, so groups can sync back down. 'reset' also deletes the identity.
  async function wipe(mode: 'data' | 'reset') {
    setBusy(true); setError(null);
    try {
      await app.withSyncPaused(async () => {
        await wipeAllData(app.db);
        await sweepReceiptFiles(app.db, nativeReceiptFiles, app.deps.now());
        if (mode === 'reset') {
          await resetCloudIdentity();
          app.dropUid();
        }
      });
      app.changed();
      setConfirmWipe(null);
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
            ? tr("This phone is signed in without an account. To get your groups back after uninstalling or changing phones, link a web account first with “Use MoniSplit on the web”.")
            : tr("You're not signed in yet. Creating or joining a group signs this phone in.")}
        </Body>
        {pending.value && app.cloudConfigured ? (
          <Notice tone="warn">{tr("{0} on this phone still waiting to upload.", [plural(pending.value, 'change')])}</Notice>
        ) : null}

        {app.cloudConfigured ? (
          <>
            <Button title={tr("Recover my trips")} tone="secondary" onPress={() => { setRecovering((r) => !r); setRecoverError(null); }} testID="recover-open" />
            {recovering ? (
              <>
                <Body muted>{tr("On the web, sign in and open monisplit.com/recover to get a code. Recovering replaces the trips now on this phone with your account's trips.")}</Body>
                {pending.value ? <Notice tone="warn">{tr("Changes still waiting to upload will be lost.")}</Notice> : null}
                <Field
                  label={tr("8-digit recovery code")} testID="recover-code" value={recoverCode} keyboardType="number-pad"
                  maxLength={9} autoComplete="one-time-code" error={recoverError}
                  onChangeText={(v) => setRecoverCode(v.replace(/[^\d ]/g, ''))}
                />
                <Button title={tr("Recover")} busy={busy} onPress={() => void recoverTrips()} testID="recover-submit" />
              </>
            ) : null}
          </>
        ) : null}

        {app.cloudConfigured && app.uid ? (
          <>
            <Button title={tr("Use MoniSplit on the web")} tone="secondary" busy={busy} onPress={() => void showWebCode()} testID="web-link" />
            {webCode ? <Notice tone="good">{tr("Enter {0} at monisplit.com/link within 5 minutes.", [formatLinkCode(webCode)])}</Notice> : null}
            {webCodeError ? <Notice tone="warn">{webCodeError}</Notice> : null}
          </>
        ) : null}

        <Heading level={3}>{tr("Security")}</Heading>
        <Body muted>{tr("App lock asks for your fingerprint, face or phone screen lock when MoniSplit opens and when you come back after 30 seconds away.")}</Body>
        <Button
          title={lock.enabled ? tr("Turn off app lock") : tr("Turn on app lock")}
          tone="secondary" busy={busy} onPress={() => void toggleLock()} testID="toggle-lock"
        />
        {lock.enabled ? <Notice tone="good">{tr("App lock is on.")}</Notice> : null}
        {lockMessage ? <Notice tone="warn">{lockMessage}</Notice> : null}

        <Heading level={3}>{tr("Language")}</Heading>
        <LanguagePicker />

        <Heading level={3}>{tr("Your data")}</Heading>
        <Body muted>{tr("Trips on this phone can be exported from each trip's share menu. Removing trip data clears every trip from this phone, but this phone stays signed in, so trips you belong to in the cloud can download again.")}</Body>
        <Button title={tr("Remove downloaded trip data")} tone="danger" onPress={() => setConfirmWipe('data')} testID="wipe-data" />
        <Body muted>{tr("Resetting also signs this phone out of MoniSplit for good. Cloud trips can't be reached again from this phone unless someone invites you back.")}</Body>
        <Button title={tr("Reset MoniSplit on this phone")} tone="danger" onPress={() => setConfirmWipe('reset')} testID="reset-app" />
      </Sheet>
      <ConfirmSheet
        visible={confirmWipe !== null}
        testID="confirm-wipe"
        title={confirmWipe === 'reset' ? tr("Reset MoniSplit on this phone?") : tr("Remove trip data from this phone?")}
        message={confirmWipe === 'reset'
          ? (pending.value
            ? tr("This deletes every trip and {0} not yet uploaded, and signs this phone out for good. You will lose access to your cloud trips from this phone. It can't be undone.", [plural(pending.value, 'change')])
            : tr("This deletes every trip stored on this phone and signs it out for good. You will lose access to your cloud trips from this phone. It can't be undone."))
          : (pending.value
            ? tr("This removes every trip and {0} not yet uploaded from this phone. Cloud trips can download again. It can't be undone.", [plural(pending.value, 'change')])
            : tr("This removes every trip stored on this phone. Cloud trips are not deleted and can download again."))}
        confirmLabel={confirmWipe === 'reset' ? tr("Reset MoniSplit") : tr("Remove trip data")}
        cancelLabel={tr("Keep my data")}
        busy={busy}
        onConfirm={() => confirmWipe && void wipe(confirmWipe)}
        onCancel={() => setConfirmWipe(null)}
      >
        {error ? <ErrorText>{error}</ErrorText> : null}
      </ConfirmSheet>
    </>
  );
}
