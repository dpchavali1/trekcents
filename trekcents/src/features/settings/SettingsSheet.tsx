import { currentLanguage, errorMessage, rememberMessage, tr, useLanguage } from '../../i18n/index';
import React, { useEffect, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import { LIMITS } from '../../domain/groupCommands';
import { ConfirmSheet, Sheet } from '../../components/Sheet';
import { announce, Body, Button, Chip, ChipRow, ErrorText, Field, Heading, ListGroup, ListRow, Notice, SectionLabel } from '../../components/ui';
import { LanguagePicker } from '../../i18n/LanguagePicker';
import { clearAllItems } from '../expenses/itemStore';
import { clearAllDrafts } from '../expenses/entryDraft';
import { clearShareState } from '../../share/state';
import { clearGuestLinks } from '../../data/guestLinkStore';
import { apiBaseUrl, cloudCall, cloudRevokeSession, recoverCloudAccount } from '../../data/cloud';
import { requestDeletion } from '../../data/accountDeletion';
import { cloudErrorMessage } from '../../data/session';
import { eraseDeletedAccount } from '../app/DeletionPendingGate';
import { formatLinkCode, requestWebLinkCode } from '../../data/webLink';
import { getSignInMethods, type SignInMethods } from '../../data/emailAuth';
import { EmailSignIn } from './EmailSignIn';
import { beginSwitch, finishSwitch, SwitchCleanupError, wipeAllData } from '../../data/wipe';
import { nativeSwitchDeps, resetPhoneIdentity } from '../app/switchDeps';
import { nativeReceiptFiles } from '../../data/receiptFiles';
import { sweepReceiptFiles } from '../../data/receipts';
import { useAppLock } from '../../security/AppLockGate';
import { RELOCK_CHOICES } from '../../security/appLock';
import { useHideAmounts } from '../groups/hideAmounts';
import { UpdateCheck } from './UpdateCheck';
import { useAppData, useLive } from '../app/AppData';
import { plural } from '../format';
import { GET_APP_URL, SUPPORT_EMAIL } from '../../brand';
import { shareApp } from './shareApp';
import { AppQr } from './AppQr';
import { DEFAULT_FONT_SCALE, FONT_SCALES, useFontScale, useThemeChoice, type ThemeChoice, radius, space, useTheme } from '../../theme';
import { HelpList } from './HelpList';
import { useTipsRow } from './TipsToggle';
import { visibleHighlights } from '../../help/highlights';
import { nativePush } from '../../data/pushNative';
import { CurrencySheet } from '../expenses/CurrencySheet';
import { readDefaultCurrency, writeDefaultCurrency } from './defaultCurrency';
import { readPayHandles } from './payHandles';
import { PayHandlesForm } from './PayHandlesForm';
import { NotificationChoices } from './NotificationChoices';
import { allGroupsCsv } from '../sharing/exportAll';
import { shareAllCsv } from '../sharing/shareFile';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { environmentOf } from '../../data/environment';
import { lastSync } from '../../data/syncStatus';
import { armedFault, armFault, faultSwitchAvailable } from '../../data/faultSwitch';
import { FEATURE_DEFAULTS, isEnabled, type Feature } from '../../config/features';
import { buildSupportInfo, featureConfigHash } from './supportInfo';

// Published from PRIVACY_POLICY.md by the web build; the same page the store listings link to.
const PRIVACY_URL = 'https://monisplit.com/privacy';
const CONTACT_URL = `mailto:${SUPPORT_EMAIL}?subject=MoniSplit%20support`;

type Section = 'home' | 'account' | 'appearance' | 'language' | 'payment' | 'notifications' | 'data' | 'help' | 'about' | 'qr' | 'lock';

const LANGUAGE_NAMES = { en: 'English', hi: 'हिन्दी', te: 'తెలుగు' } as const;

// Recovery never merges: if this phone's current account already has trips the server refuses, and the code is not used
// up, so the same code works after resetting the phone.
function recoverErrorText(e: unknown): string {
  if (e instanceof SwitchCleanupError) return tr("Couldn't finish clearing the previous account's data from this phone, so you weren't switched. Try again, or close and reopen the app.");
  const code = (e as { details?: { code?: unknown } } | null)?.details?.code;
  if (code === 'IDENTITY_IN_USE') return tr("This phone's current account already has groups, so it can't switch accounts. Use \"Reset MoniSplit on this phone\" first, then enter the same code again.");
  if (code === 'USE_EMAIL_SIGN_IN') return tr("This account signs in with email. Use \"Sign in with email\" above instead of a code; your other phone stays signed in.");
  return code === 'RECOVERY_CODE_INVALID' || code === 'RATE_LIMITED' ?errorMessage(cloudErrorMessage(code)) : tr("Couldn't recover. Check your connection and try again.");
}

// Settings hub over Home, with focused sections for account and device controls.
export function SettingsSheet({ onClose, helpEntry, onTrySample }: { onClose: () => void; helpEntry?: string; onTrySample?: () => void }) {
  const language = useLanguage();
  const app = useAppData();
  const tipsRow = useTipsRow();
  const lock = useAppLock();
  const [hideAmounts, setHideAmounts] = useHideAmounts();
  const delayLabel = (ms: number) => (ms === 0 ? tr("Immediately") : ms === 300_000 ? tr("After 5 minutes") : tr("After 30 seconds"));
  const appearance = useThemeChoice();
  const t = useTheme();
  const font = useFontScale();
  const [fontError, setFontError] = useState(false);
  const [eraseFaults, setEraseFaults] = useState(() => armedFault('erase'));
  const pickFont = (next: number) => {
    setFontError(false);
    void font.setScale(next).catch(() => setFontError(true));
  };
  const fontLabel = (s: number) => {
    const name = s === 0.85 ? tr("Small") : s === 1 ? tr("Medium") : s === 1.15 ? tr("Large") : s === 1.3 ? tr("Larger") : tr("Largest");
    return s === DEFAULT_FONT_SCALE ? tr("{0} (default)", [name]) : name;
  };
  const pending = useLive((a) => (a.uid ? a.repo.pendingOperationCount(a.uid) : Promise.resolve(0)), []);
  const [busy, setBusy] = useState(false);
  const [supportCopy, setSupportCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [shareFailed, setShareFailed] = useState(false);
  const [lockMessage, setLockMessage] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState<'data' | 'reset' | 'signout' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [webCode, setWebCode] = useState<string | null>(null);
  const [webCodeError, setWebCodeError] = useState<string | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [recoverCode, setRecoverCode] = useState('');
  const [recoverError, setRecoverError] = useState<string | null>(null);
  const [recoverConfirm, setRecoverConfirm] = useState(false);
  // The server accepted the code and staged the account, but erasing this phone's data failed (SwitchCleanupError): the
  // code is used up, so a retry only finishes the journaled switch instead of sending the code again.
  const [recoverFinishPending, setRecoverFinishPending] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [ownerless, setOwnerless] = useState<{ groupId: string; name: string }[] | null>(null);
  const [appearanceError, setAppearanceError] = useState(false);
  const [section, setSection] = useState<Section>(helpEntry ? 'help' : 'home');
  // Payment details state for the hub row; re-read whenever the hub is shown again (saving happens in the sub-screen).
  const [payHandles, setPayHandles] = useState<Awaited<ReturnType<typeof readPayHandles>> | null>(null);
  useEffect(() => {
    if (section !== 'home') return;
    let live = true;
    void readPayHandles().then((h) => { if (live) setPayHandles(h); });
    return () => { live = false; };
  }, [section]);
  // Email sign-in (identity isolation 2.4): how this account signs in elsewhere, shown and used for the leave warning.
  const [emailMode, setEmailMode] = useState<'signin' | 'enroll' | null>(null);
  const [methods, setMethods] = useState<SignInMethods | null>(null);
  const [methodsError, setMethodsError] = useState(false);
  const [enrolled, setEnrolled] = useState<string | null>(null);
  const hasGroups = useLive(async (a) => !!(await a.db.getFirstAsync('SELECT 1 FROM groups LIMIT 1', [])), []);
  // Export all my data: every group on this phone (archived too), in one read-only CSV.
  const exportable = useLive(async (a) => (a.uid ? (await a.groups.shareGroups(a.uid)).length : 0), []);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSkipped, setExportSkipped] = useState<string[]>([]);
  useEffect(() => { if (exportError) announce(errorMessage(exportError)); }, [exportError]);
  async function exportAll() {
    if (!app.uid) return;
    setExportBusy(true); setExportError(null); setExportSkipped([]);
    try {
      const r = await allGroupsCsv(app, app.uid);
      setExportSkipped(r.skipped);
      if (!r.exported.length) { setExportError(rememberMessage("Couldn't read any group on this phone. Try again.")); return; }
      // A cancelled share sheet resolves like a finished one; nothing to report then.
      await shareAllCsv(r.csv);
    } catch {
      setExportError(rememberMessage("Could not share. Your data is unchanged. Try again."));
    } finally { setExportBusy(false); }
  }
  // The hub's account card shows the name and sign-in email too, so both load on the hub and stay loaded into Account.
  const accountShown = section === 'home' || section === 'account';
  useEffect(() => {
    const call = cloudCall();
    if (!accountShown || !app.uid || !call) return;
    let live = true;
    void getSignInMethods(call).then((m) => { if (live) { setMethods(m); setMethodsError(false); } }).catch(() => { if (live) setMethodsError(true); });
    return () => { live = false; };
  }, [accountShown, app.uid]);
  // Account-wide name: a default for "your name" fields, never a rename inside a group.
  const [profileName, setProfileName] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [nameState, setNameState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  useEffect(() => {
    if (!accountShown || !app.uid) return;
    let live = true;
    void app.actions.getProfileName().then((r) => { if (live && r.ok) { setProfileName(r.value); setNameDraft(r.value ?? ''); } });
    return () => { live = false; };
  }, [accountShown, app.uid, app.actions]);
  async function copySupportInfo() {
    try {
      const count = await app.db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM groups', []);
      const version = await app.db.getFirstAsync<{ user_version: number }>('PRAGMA user_version', []);
      const raw = (await app.db.getFirstAsync<{ value: string }>('SELECT value FROM profile WHERE key = ?', ['push']))?.value;
      let pushRegistered = false;
      try { pushRegistered = !!raw && (JSON.parse(raw) as { uid?: unknown }).uid === app.uid; } catch { /* unreadable binding counts as not registered */ }
      const sync = lastSync();
      const flags = Object.fromEntries((Object.keys(FEATURE_DEFAULTS) as Feature[]).map((f) => [f, isEnabled(f)]));
      const text = buildSupportInfo({
        appVersion: Constants.expoConfig?.version ?? '',
        buildNumber: String(Platform.OS === 'ios' ? Constants.expoConfig?.ios?.buildNumber ?? '' : Constants.expoConfig?.android?.versionCode ?? ''),
        platform: Platform.OS,
        apiEnv: environmentOf(apiBaseUrl()),
        schemaVersion: version?.user_version ?? -1,
        groupCount: count?.n ?? -1,
        pendingOps: pending.value ?? -1,
        lastSyncAt: sync?.at ?? null,
        lastSyncResult: sync?.result ?? null,
        pushRegistered,
        featureHash: featureConfigHash(flags),
        uid: app.uid,
      });
      if (!await Clipboard.setStringAsync(text)) throw new Error('clipboard');
      setSupportCopy('copied');
      announce(tr("Copied. It has no names, amounts, email or receipts."));
    } catch {
      setSupportCopy('failed');
      announce(tr("Couldn't copy. Try again."));
    }
  }
  async function saveName() {
    setNameState('saving');
    const r = await app.actions.setProfileName(nameDraft.trim());
    if (r.ok) { setProfileName(r.value); setNameDraft(r.value ?? ''); }
    setNameState(r.ok ? 'saved' : 'failed');
  }
  const [defaultCurrency, setDefaultCurrency] = useState('INR');
  const [currencyPicker, setCurrencyPicker] = useState(false);
  const [currencyError, setCurrencyError] = useState(false);
  useEffect(() => {
    let live = true;
    void readDefaultCurrency().then((code) => { if (live) setDefaultCurrency(code); }).catch(() => { if (live) setCurrencyError(true); });
    return () => { live = false; };
  }, []);
  const chooseDefaultCurrency = (code: string) => {
    setCurrencyError(false);
    void writeDefaultCurrency(code).then(() => setDefaultCurrency(code)).catch(() => setCurrencyError(true));
  };
  const [notificationPermission, setNotificationPermission] = useState<'checking' | 'allowed' | 'blocked' | 'unavailable'>('checking');
  // Android (FCM) and iOS (APNs, PR #88) both get group activity alerts.
  const notificationUnavailable = (Platform.OS !== 'android' && Platform.OS !== 'ios') || !app.cloudConfigured;
  useEffect(() => {
    if ((section !== 'home' && section !== 'notifications') || notificationUnavailable) return;
    let live = true;
    // Runs on every hub open now, so a module that throws synchronously reads as unavailable instead of crashing Settings.
    void Promise.resolve().then(() => nativePush.permitted(false)).then((allowed) => { if (live) setNotificationPermission(allowed ? 'allowed' : 'blocked'); }).catch(() => { if (live) setNotificationPermission('unavailable'); });
    return () => { live = false; };
  }, [section, notificationUnavailable]);
  const notificationStatus = notificationUnavailable ? 'unavailable' : notificationPermission;

  const selectTheme = (choice: ThemeChoice) => {
    setAppearanceError(false);
    void appearance.setChoice(choice).catch(() => setAppearanceError(true));
  };

  async function showWebCode() {
    const call = cloudCall();
    if (!call) return;
    setBusy(true); setWebCode(null); setWebCodeError(null);
    try { setWebCode((await requestWebLinkCode(call)).code); }
    catch (e) {
      // 2.7: an account with email sign-in, or any account once sign-in is required, uses email on the web instead of a code.
      const code = (e as { details?: { code?: unknown } } | null)?.details?.code;
      setWebCodeError(code === 'USE_EMAIL_SIGN_IN' ? tr("Add email sign-in above, then sign in at monisplit.com with that address.") : tr("Couldn't get a code. Check your connection and try again."));
    }
    finally { setBusy(false); }
  }

  // Account recovery: sign in as the web-linked account, then replace what this phone holds with that account's trips.
  async function recoverTrips() {
    const digits = recoverCode.replace(/\D/g, '');
    if (!recoverFinishPending && digits.length !== 8) { setRecoverError(tr("Enter the 8-digit code.")); return; }
    setBusy(true); setRecoverError(null);
    let recovered: string | null = null;
    try {
      await app.withSyncPaused(async () => {
        if (recoverFinishPending) {
          const done = await finishSwitch(nativeSwitchDeps(app.db, app.deps.now));
          if (!done.switched) throw new Error('Recovery did not complete.');
          recovered = done.uid;
          return;
        }
        const signingIn = recoverCloudAccount(digits);
        if (!signingIn) return;
        // Journaled: if the app dies after the server answers, the next launch finishes the wipe before showing anything.
        await beginSwitch(app.db, 'recover', app.uid);
        let failure: unknown = null;
        try { await signingIn; } catch (e) { failure = e; }
        // Wipes and commits the new credential if it arrived (even if the call failed after that); otherwise keeps everything.
        const done = await finishSwitch(nativeSwitchDeps(app.db, app.deps.now));
        if (!done.switched) throw failure ?? new Error('Recovery did not complete.');
        recovered = done.uid;
      });
      setRecoverFinishPending(false);
    } catch (e) {
      setRecoverFinishPending(e instanceof SwitchCleanupError);
      setRecoverError(recoverErrorText(e));
    }
    setBusy(false);
    if (recovered) {
      app.adoptUid(recovered);
      app.changed();
      onClose();
    }
  }

  function confirmRecovery() {
    if (recoverCode.replace(/\D/g, '').length !== 8) {
      setRecoverError(tr("Enter the 8-digit code."));
      return;
    }
    if (pending.error || pending.value === undefined) {
      setRecoverError(tr("Couldn't check changes waiting to upload. Close and reopen Settings to try again."));
      return;
    }
    setRecoverError(null);
    setRecoverConfirm(true);
  }

  async function pickDelay(ms: number) {
    setLockMessage(null);
    if ((await lock.setRelockAfter(ms)) === 'failed') setLockMessage(tr("The lock setting wasn't changed because the phone didn't confirm it was you."));
  }

  async function toggleLock() {
    setBusy(true); setLockMessage(null);
    try {
      const r = await lock.setEnabled(!lock.enabled);
      if (r === 'unavailable') setLockMessage(tr("Set a screen lock, fingerprint or face on this phone first, then try again."));
      else if (r === 'failed') setLockMessage(tr("The lock setting wasn't changed because the phone didn't confirm it was you."));
    } finally { setBusy(false); }
  }

  // Data, credential and owner record go together; a crash part-way is finished on the next launch.
  async function resetSwitch() {
    await resetPhoneIdentity(app.db, app.deps.now, app.uid);
  }

  // 'data' keeps the cloud identity, so groups can sync back down. 'reset' also deletes the identity.
  async function wipe(mode: 'data' | 'reset' | 'signout') {
    setBusy(true); setError(null);
    let revokeFailed = false;
    try {
      await app.withSyncPaused(async () => {
        if (mode !== 'data') {
          // End the session on the server before discarding it here, so a copied credential stops working. Sign out
          // waits for that (offline, it fails and keeps you signed in, like the web); Reset must work offline, so it tries
          // and goes on regardless, leaving the session to expire.
          const revoke = cloudRevokeSession();
          if (revoke) {
            try { await revoke(); } catch (e) {
              if (mode === 'signout') { revokeFailed = true; throw e; }
            }
          }
          await resetSwitch();
          await lock.clear(); // view-only link URLs went with resetSwitch's cleanup (fail closed, retried on next launch)
          app.dropUid();
          return;
        }
        await wipeAllData(app.db);
        await sweepReceiptFiles(app.db, nativeReceiptFiles, app.deps.now(), 0); // explicit removal: no grace period for recent photos
        await app.captures.purgeOrphans(0).catch(() => undefined); // the wipe removed the draft rows; their images go too
        await clearAllItems().catch(() => undefined);
        await clearAllDrafts().catch(() => undefined);
        // Both are tried; either failing fails the delete so it can be retried (a pending shared item must not outlive its data).
        const erased = await Promise.allSettled([clearShareState(), clearGuestLinks()]);
        const failed = erased.find((r) => r.status === 'rejected');
        if (failed) throw failed.reason;
      });
      app.changed();
      setConfirmWipe(null);
      onClose();
    } catch (e) {
      setError(revokeFailed
        ? rememberMessage("Couldn't sign out. Check your connection and try again.")
        : rememberMessage("Couldn't delete: {0}", [errorMessage((e as Error).message)]));
    } finally { setBusy(false); }
  }

  // Deletes the cloud account for good (store policy), then clears this phone and returns to the signed-out state.
  async function deleteAccount() {
    if (deleteText.trim().toUpperCase() !== 'DELETE') { setDeleteError(tr("Type DELETE to confirm.")); return; }
    setBusy(true); setDeleteError(null);
    // Journaled before the call, so a kill or a lost answer is finished or dropped at the next launch (accountDeletion).
    // Throws only if the journal can't be written before the call, so the server was never asked. Once it confirms,
    // requestDeletion reports 'deleted' even if storage fails afterwards.
    let step: Awaited<ReturnType<typeof requestDeletion>>;
    try {
      step = await requestDeletion(app.db, app.uid, app.actions.deleteAccount, ownerless?.map((g) => g.groupId));
    } catch (e) {
      setBusy(false);
      setDeleteError(tr("Couldn't delete: {0}", [errorMessage((e as Error).message)]));
      return;
    }
    if (step.kind === 'refused') {
      setBusy(false);
      setDeleteError(step.code === 'BALANCE_NOT_ZERO' || step.code === 'OWNER_MUST_TRANSFER'
        ? `${cloudErrorMessage(step.code)} ${tr("Leave or settle up in your groups first, then try again.")}`
        : cloudErrorMessage(step.code));
      return;
    }
    // The last owner of groups other people are in: nobody takes over automatically, so ask before going on.
    if (step.kind === 'ownerless') { setBusy(false); setOwnerless(step.groups); return; }
    // No answer: the server may have deleted it. DeletionPendingGate asks again, or lets the person keep the account.
    if (step.kind === 'unsure') app.setDeletionPending(true);
    // The account is gone on the server whatever happens next: never run as it again. If this phone's copy can't be fully
    // erased, the app shows only the erase-retry screen (ErasePendingGate) until it is; the journal also retries at launch.
    else await eraseDeletedAccount(app);
    setBusy(false);
    setDeleteOpen(false);
    onClose();
  }

  // Hub row values: each says the current state so most people never need to open the screen behind it.
  const accountTitle = !app.cloudConfigured ? tr("This phone only") : !app.uid ? tr("Not signed in") : profileName || tr("Your account");
  const accountSub = !app.cloudConfigured ? tr("No cloud account")
    : !app.uid ? tr("Sign in to get your groups")
    : methods?.email ?? (methods ? (methods.providers.length ? tr("Signs in on the web") : tr("No email sign-in yet")) : tr("Account and sign-in"));
  const needsEmail = app.cloudConfigured && !!app.uid && !!methods && !methods.email && !methods.providers.length;
  const themeLabel = { system: tr("System"), light: tr("Light"), dark: tr("Dark") }[appearance.choice];
  const notificationValue = { checking: undefined, allowed: tr("On"), blocked: tr("Off"), unavailable: tr("Unavailable") }[notificationStatus];
  // "Up to date" only after a sync pass confirmed it: an empty queue alone could mean nothing has been tried yet.
  // A failed or offline pass leaves its changes queued, so the reason wins over the bare count ("N waiting").
  const sync = lastSync();
  const syncValue = !app.cloudConfigured ? tr("This phone only")
    : pending.error ? tr("Couldn't check")
    : pending.value === undefined ? undefined
    : sync?.result === 'failed' ? tr("Upload failed")
    : sync?.result === 'offline' ? tr("Offline")
    : pending.value > 0 ? tr("{0} waiting", [pending.value])
    : sync?.result === 'ok' ? tr("Up to date")
    : tr("Not synced yet");
  const payValue = payHandles === null ? undefined : payHandles.upi ? tr("UPI set") : Object.keys(payHandles).length ? tr("Set") : tr("Not set");
  const versionText = tr("Version {0} ({1})", [Constants.expoConfig?.version ?? '', String(Platform.OS === 'ios' ? Constants.expoConfig?.ios?.buildNumber ?? '' : Constants.expoConfig?.android?.versionCode ?? '')]);

  return (
    <>
      <Sheet
        visible={!confirmWipe && !deleteOpen && !recoverConfirm && !currencyPicker}
        title={section === 'home' ? tr("Settings") : tr(({ account: 'Account and sign-in', appearance: 'Appearance', language: 'Language', payment: 'Payment details', notifications: 'Notifications', data: 'Data and sync', help: 'Help and tips', about: 'About MoniSplit', qr: 'Scan to get MoniSplit', lock: 'App lock' } as const)[section])}
        onClose={onClose}
        onBack={section === 'home' ? undefined : () => setSection(section === 'qr' ? 'about' : 'home')}
        full
        testID="settings-sheet"
      >
        {section === 'home' ? (
          <>
            <ListGroup>
              <ListRow icon="user" label={accountTitle} description={accountSub} onPress={() => setSection('account')} testID="settings-account" />
              {needsEmail ? <ListRow icon="alert" label={tr("Add email to recover your groups")} onPress={() => { setEmailMode('enroll'); setSection('account'); }} testID="settings-add-email" /> : null}
            </ListGroup>
            <ListGroup title={tr("Everyday")}>
              <ListRow icon="balance" label={tr("Default currency")} value={defaultCurrency} description={tr("For new groups")} onPress={() => setCurrencyPicker(true)} testID="default-currency" />
              <ListRow icon="receipt" label={tr("Payment details")} value={payValue} description={tr("Where friends can pay you back")} onPress={() => setSection('payment')} testID="settings-payment" />
              {tipsRow}
            </ListGroup>
            {currencyError ? <ErrorText>{tr("Default currency could not be saved. Try again.")}</ErrorText> : null}
            <ListGroup title={tr("Look and language")}>
              <ListRow icon="sun" label={tr("Appearance")} value={themeLabel} description={tr("Theme and text size")} onPress={() => setSection('appearance')} testID="settings-appearance" />
              <ListRow icon="globe" label={tr("Language")} value={LANGUAGE_NAMES[language]} onPress={() => setSection('language')} testID="settings-language" />
            </ListGroup>
            <ListGroup title={tr("Privacy and device")}>
              <ListRow icon="lock" label={tr("App lock")} description={tr("Fingerprint, face or screen lock to open MoniSplit")} checked={lock.enabled} busy={busy} onPress={() => void toggleLock()} testID="toggle-lock" />
              {lock.enabled ? <ListRow icon="clock" label={tr("Lock again after")} value={delayLabel(lock.relockAfter)} onPress={() => setSection('lock')} testID="settings-lock-delay" /> : null}
              <ListRow icon="eyeOff" label={tr("Hide amounts")} description={tr("On Home and in every group, on this phone")} checked={hideAmounts} onPress={() => setHideAmounts(!hideAmounts)} testID="toggle-hide-amounts" />
              <ListRow icon="bell" label={tr("Notifications")} value={notificationValue} onPress={() => setSection('notifications')} testID="settings-notifications" />
              <ListRow icon="sync" label={tr("Data and sync")} value={syncValue} onPress={() => setSection('data')} testID="settings-data" />
            </ListGroup>
            {lockMessage ? <Notice tone="warn">{lockMessage}</Notice> : null}
            <ListGroup title={tr("Help and information")}>
              <ListRow icon="help" label={tr("Help and tips")} onPress={() => setSection('help')} testID="settings-help" />
              <ListRow icon="share" label={tr("Share MoniSplit")} onPress={() => { void shareApp().then((ok) => setShareFailed(!ok)); }} testID="settings-share" />
              <ListRow icon="info" label={tr("About MoniSplit")} onPress={() => setSection('about')} testID="settings-about" />
            </ListGroup>
            {shareFailed ? <Body muted small>{tr("Couldn't open sharing. Send this link instead: {0}", [GET_APP_URL])}</Body> : null}
            <Body muted small style={{ textAlign: 'center' }}>{versionText}</Body>
          </>
        ) : null}
        {section === 'account' ? <>
        {app.cloudConfigured && app.uid ? (
          <>
            <Field label={tr("Your name")} value={nameDraft} maxLength={LIMITS.participantName + 10} autoComplete="name" onChangeText={(v) => { setNameDraft(v); setNameState('idle'); }} testID="profile-name" />
            <Body muted small>{tr("Used as your name when you create or join a group. Changing it doesn't rename you in groups you're already in.")}</Body>
            <Button title={tr("Save name")} tone="secondary" size="sm" busy={nameState === 'saving'} disabled={nameDraft.trim() === (profileName ?? '')} onPress={saveName} testID="profile-name-save" />
            {nameState === 'saved' ? <Body small muted>{tr("Saved.")}</Body> : nameState === 'failed' ? <ErrorText>{tr("Couldn't save. Check your connection.")}</ErrorText> : null}
          </>
        ) : null}
        <Body muted>
          {!app.cloudConfigured
            ? tr("No cloud account. Your groups are stored on this phone only; uninstalling the app deletes them. Export a CSV from a group to keep a copy.")
            : !app.uid
            ? tr("You're not signed in. Sign in with email to get the groups you use on the web or another phone. Creating or joining a group also signs this phone in.")
            : methods?.email
            ? tr("Signed in as {0}. Sign in with this email on another phone or on the web to reach your groups.", [methods.email])
            : methods?.providers.length
            ? tr("This account signs in on the web. Add email sign-in to use it on another phone too.")
            : tr("This phone is signed in without an email. To get your groups back after uninstalling or changing phones, add email sign-in.")}
        </Body>
        {methodsError ? <Body muted small>{tr("Couldn't check how this account signs in. Check your connection.")}</Body> : null}
        {enrolled ? <Notice tone="good">{tr("{0} now signs in to this account on any phone and on the web.", [enrolled])}</Notice> : null}
        {pending.value && app.cloudConfigured ? (
          <Notice tone="warn">{tr("{0} on this phone still waiting to upload.", [plural(pending.value, 'change')])}</Notice>
        ) : null}

        {/* The one filled button here: an account without any email or web sign-in can't be recovered. */}
        {needsEmail ? (
          <Button title={tr("Add email sign-in")} onPress={() => setEmailMode((m) => (m === 'enroll' ? null : 'enroll'))} testID="email-enroll-open" />
        ) : null}
        <ListGroup title={tr("Sign-in")}>
          {app.cloudConfigured && app.uid && methods && !methods.email && !needsEmail ? (
            <ListRow icon="mail" label={tr("Add email sign-in")} onPress={() => setEmailMode((m) => (m === 'enroll' ? null : 'enroll'))} testID="email-enroll-open" />
          ) : null}
          {app.cloudConfigured && !methods?.email ? (
            <ListRow icon="mail" label={tr("Sign in with email")} onPress={() => setEmailMode((m) => (m === 'signin' ? null : 'signin'))} testID="email-signin-open" />
          ) : null}
          {app.cloudConfigured && app.uid && !methods?.email ? (
            <ListRow icon="globe" label={tr("Use MoniSplit on the web")} busy={busy} onPress={() => void showWebCode()} testID="web-link" />
          ) : null}
          {/* Code-based recovery is the fallback for accounts without email; it stays closed until asked for. */}
          {app.cloudConfigured && !methods?.email ? (
            <ListRow icon="sync" label={tr("Recover my groups with a code")} onPress={() => { setRecovering((r) => !r); setRecoverError(null); }} testID="recover-open" />
          ) : null}
        </ListGroup>
        {emailMode ? (
          <EmailSignIn
            key={emailMode} mode={emailMode} methods={methods} hasGroups={!!hasGroups.value} pending={pending.value ?? 0}
            onEnrolled={(email) => { setEmailMode(null); setEnrolled(email); setMethods((m) => ({ email, providers: [...(m?.providers ?? []), 'email'] })); }}
            onSignedIn={(uid) => { app.adoptUid(uid); app.changed(); onClose(); }}
          />
        ) : null}
        {app.cloudConfigured && app.uid && methods?.email ? <Body muted testID="web-email-hint">{tr("To use MoniSplit on the web, sign in at monisplit.com with {0}.", [methods.email])}</Body> : null}
        {webCode ? <Notice tone="good">{tr("Enter {0} at monisplit.com/link within 5 minutes.", [formatLinkCode(webCode)])}</Notice> : null}
        {webCodeError ? <Notice tone="warn">{webCodeError}</Notice> : null}
        {app.cloudConfigured && !methods?.email ? (
          <>
    {recovering ? (
      <>
        <Body muted>{tr("If your account has email sign-in, use \"Sign in with email\" above instead: no code is needed and your other phones stay signed in.")}</Body>
        <Body muted>{tr("Otherwise, on the web, sign in and open monisplit.com/recover to get a code. Recovering replaces the groups now on this phone with your account's groups.")}</Body>
        {pending.value ? <Notice tone="warn">{tr("Changes still waiting to upload will be lost.")}</Notice> : null}
        <Field
          label={tr("8-digit recovery code")} testID="recover-code" value={recoverCode} keyboardType="number-pad"
          maxLength={9} autoComplete="one-time-code" error={recoverError}
          onChangeText={(v) => setRecoverCode(v.replace(/[^\d ]/g, ''))}
        />
        {recoverFinishPending ? (
          <Button title={tr("Try again")} busy={busy} onPress={() => void recoverTrips()} testID="recover-finish" />
        ) : (
          <Button title={tr("Recover")} busy={busy} onPress={confirmRecovery} testID="recover-submit" />
        )}
      </>
    ) : null}
          </>
        ) : null}
        {app.cloudConfigured && app.uid ? (
          <ListGroup>
            <ListRow icon="removed" tone="danger" label={tr("Sign out")} onPress={() => setConfirmWipe('signout')} testID="sign-out" />
            <ListRow icon="removed" tone="danger" label={tr("Delete my account")} description={tr("Removes you from every group for good. Settle your balances first.")} onPress={() => { setDeleteText(''); setDeleteError(null); setOwnerless(null); setDeleteOpen(true); }} testID="delete-account" />
          </ListGroup>
        ) : null}
        </> : null}

        {section === 'payment' ? <PayHandlesForm /> : null}

        {section === 'notifications' ? <>
          <ListGroup>
            <ListRow icon="bell" label={tr("Phone permission")} value={notificationValue} testID="notification-permission" />
            {notificationStatus === 'blocked' || notificationStatus === 'allowed' ? <ListRow icon="settings" label={tr("Open device notification settings")} onPress={() => { void Linking.openSettings().catch(() => undefined); }} testID="open-notification-settings" /> : null}
          </ListGroup>
          {notificationStatus === 'blocked' ? <Notice tone="warn">{tr("Phone notification permission is off. Change it in device settings to receive alerts.")}</Notice> : null}
          {notificationStatus === 'unavailable' ? <Notice tone="info">{tr("Unavailable on this device.")}</Notice> : null}
          <Body muted small>{tr("Group activity alerts depend on this phone's notification permission and a cloud connection.")}</Body>
          <NotificationChoices />
        </> : null}

        {section === 'appearance' ? <>
        <SectionLabel>{tr("Theme")}</SectionLabel>
        <ChipRow>
          <Chip label={tr("System")} selected={appearance.choice === 'system'} onPress={() => selectTheme('system')} testID="theme-system" />
          <Chip label={tr("Light")} selected={appearance.choice === 'light'} onPress={() => selectTheme('light')} testID="theme-light" />
          <Chip label={tr("Dark")} selected={appearance.choice === 'dark'} onPress={() => selectTheme('dark')} testID="theme-dark" />
        </ChipRow>
        {appearanceError ? <ErrorText>{tr("Theme could not be saved. Try again.")}</ErrorText> : null}
        <SectionLabel>{tr("Text size")}</SectionLabel>
        <View style={{ backgroundColor: t.surface2, borderRadius: radius.md, padding: space.md }}>
          <Body>{tr("Sample text: this is how MoniSplit will look.")}</Body>
        </View>
        {/* One choice per size, the current one selected (the old Smaller/Larger steppers never showed a selection). */}
        <ChipRow>
          {FONT_SCALES.map((s) => (
            <Chip
              key={s}
              label={fontLabel(s)}
              accessibilityLabel={`${fontLabel(s)}, ${tr("Text size {0}%", [Math.round(s * 100)])}`}
              selected={font.scale === s}
              onPress={() => pickFont(s)}
              testID={`font-${Math.round(s * 100)}`}
            />
          ))}
        </ChipRow>
        {font.effective !== font.scale ? <Body muted small testID="font-os-larger">{tr("Your phone's text size is already larger, so MoniSplit does not make text smaller.")}</Body> : null}
        {fontError ? <ErrorText>{tr("Text size could not be saved. Try again.")}</ErrorText> : null}
        </> : null}

        {section === 'language' ? <LanguagePicker /> : null}

        {section === 'lock' ? <>
          <Body>{tr("How long MoniSplit can stay in the background before it asks you to unlock again.")}</Body>
          <ChipRow>
            {RELOCK_CHOICES.map((ms) => (
              <Chip key={ms} label={delayLabel(ms)} selected={lock.relockAfter === ms} onPress={() => void pickDelay(ms)} testID={`lock-delay-${ms}`} />
            ))}
          </ChipRow>
          <Body muted small>{tr("A longer time needs your fingerprint, face or screen lock first.")}</Body>
          {lockMessage ? <Notice tone="warn">{lockMessage}</Notice> : null}
        </> : null}

        {section === 'data' ? <>
        {pending.error ? <Notice tone="warn" announce={tr("Couldn't read changes waiting to upload. Close and reopen Settings to try again.")}>{tr("Couldn't read changes waiting to upload. Close and reopen Settings to try again.")}</Notice> : pending.value === undefined ? <Body muted>{tr("Checking changes waiting to upload…")}</Body> : pending.value > 0 ? <Notice tone="warn">{tr("{0} on this phone still waiting to upload.", [plural(pending.value, 'change')])}</Notice> : <Notice tone="good">{tr("No changes waiting to upload from this phone.")}</Notice>}
        {app.cloudConfigured ? null : <Body muted>{tr("This build saves groups on this phone only.")}</Body>}
        <ListGroup>
          {app.cloudConfigured ? <ListRow icon="upload" label={tr("Try uploading now")} value={syncValue} onPress={() => app.sync()} testID="settings-sync" /> : null}
          <ListRow
            icon="receipt" label={tr("Copy support diagnostics")} onPress={() => void copySupportInfo()} testID="copy-support-info"
            description={supportCopy === 'copied' ? tr("Copied. It has no names, amounts, email or receipts.") : supportCopy === 'failed' ? tr("Couldn't copy. Try again.") : tr("Copies app version, sync state and counts to paste into a bug report. No names, amounts, email or receipts.")}
          />
        </ListGroup>
        <ListGroup title={tr("Your data")}>
          {/* Without onPress the row is a status line: nothing to export yet, and the description says why. */}
          <ListRow
            icon="share" label={tr("Export all my data")} busy={exportBusy} testID="export-all"
            onPress={exportable.value ? () => void exportAll() : undefined}
            description={exportable.value === 0 ? tr("No groups on this phone yet, so there is nothing to export.") : tr("One CSV file with every group on this phone, archived ones too. It has what this phone has stored, so expenses from other phones may be missing. It is a copy to read and can't be loaded back in.")}
          />
        </ListGroup>
        {exportSkipped.length ? <Notice tone="info">{tr("Left out because they couldn't be read: {0}", [exportSkipped.join(', ')])}</Notice> : null}
        {exportError ? <ErrorText>{exportError}</ErrorText> : null}
        {/* Debug builds only (never in a store build), so not translated: device checks for storage failures. */}
        {faultSwitchAvailable ? <ListGroup title="Developer: fault switch">
          <ListRow
            icon="settings" label={eraseFaults ? `Fail next ${eraseFaults} erase${eraseFaults > 1 ? 's' : ''}` : 'Erase works normally'}
            description="Tap to cycle 0, 1, 2. Makes erasing this phone's account data fail (delete, sign out, reset, switch), also at the next launch. Kept across restarts."
            onPress={() => { const next = (eraseFaults + 1) % 3; armFault('erase', next); setEraseFaults(next); }} testID="dev-fault-erase"
          />
        </ListGroup> : null}
        {/* Destructive actions last and red; what each one removes is spelled out in its confirmation. */}
        <ListGroup title={tr("Remove from this phone")}>
          <ListRow icon="removed" tone="danger" label={tr("Remove downloaded group data")} description={tr("Cloud groups can download again.")} onPress={() => setConfirmWipe('data')} testID="wipe-data" />
          <ListRow icon="removed" tone="danger" label={tr("Reset MoniSplit on this phone")} description={tr("Signs this phone out and deletes its groups.")} onPress={() => setConfirmWipe('reset')} testID="reset-app" />
        </ListGroup>
        </> : null}
        {section === 'help' ? <>
          <HelpList initialEntry={helpEntry} />
          <ListGroup title={tr("More help")}>
            {onTrySample ? <ListRow icon="play" label={tr("Try with a sample group")} description={tr("A made-up group with every kind of split. Delete it any time.")} onPress={onTrySample} testID="settings-try-sample" /> : null}
            <ListRow icon="mail" label={tr("Contact support")} description={tr("Tell us what you tapped and what you expected.")} onPress={() => { void Linking.openURL(CONTACT_URL).catch(() => undefined); }} testID="help-contact" />
          </ListGroup>
        </> : null}
        {section === 'about' ? <>
          <Body>{tr("MoniSplit helps friends and family share costs and see who owes whom.")}</Body>
          <Body>{tr("Suggested payments are records for your group. MoniSplit never moves money.")}</Body>
          <Heading level={3}>{tr("What makes it different")}</Heading>
          {visibleHighlights().map((x) => (
            <React.Fragment key={x.id}>
              <Body style={{ fontWeight: '600' }}>{x.headline[currentLanguage()]}</Body>
              <Body muted small>{x.proof[currentLanguage()]}</Body>
            </React.Fragment>
          ))}
          <ListGroup title={tr("QR code and privacy")}>
            <ListRow icon="phone" label={tr("Show QR code")} onPress={() => setSection('qr')} testID="about-show-qr" />
            <ListRow icon="lock" label={tr("Privacy policy")} onPress={() => { void Linking.openURL(PRIVACY_URL).catch(() => undefined); }} testID="about-privacy-policy" />
          </ListGroup>
          <UpdateCheck />
          <Body muted small style={{ textAlign: 'center' }} testID="about-version">{versionText}</Body>
        </> : null}
        {section === 'qr' ? <AppQr /> : null}
      </Sheet>
      <CurrencySheet visible={currencyPicker} title={tr("Default currency for new groups")} selected={defaultCurrency} onPick={chooseDefaultCurrency} onClose={() => setCurrencyPicker(false)} testID="default-currency-sheet" />
      <ConfirmSheet
        visible={recoverConfirm}
        title={tr("Replace groups on this phone?")}
        message={pending.value ? tr("Recovery removes groups stored on this phone and {0} waiting to upload, then downloads groups from the recovered account. Changes that have not uploaded will be lost.", [plural(pending.value, 'change')]) : tr("Recovery removes groups stored on this phone, then downloads groups from the recovered account. This phone's local-only groups cannot be recovered after replacement.")}
        confirmLabel={recoverFinishPending ? tr("Try again") : tr("Replace and recover")}
        cancelLabel={tr("Keep groups on this phone")}
        busy={busy}
        onConfirm={() => void recoverTrips()}
        onCancel={() => setRecoverConfirm(false)}
        testID="confirm-recovery"
      >
        {recoverError ? <ErrorText>{recoverError}</ErrorText> : null}
      </ConfirmSheet>
      <ConfirmSheet
        visible={deleteOpen}
        testID="confirm-delete-account"
        title={tr("Delete your account?")}
        message={pending.value ? tr("Your account and access to every group will be deleted for good, and {0} not yet uploaded will be lost. This can't be undone.", [plural(pending.value, 'change')]) : tr("Your account and access to every group will be deleted for good. What you added stays in those groups' history under a generic name. This can't be undone.")}
        confirmLabel={ownerless ? tr("Delete anyway") : tr("Delete account")}
        cancelLabel={tr("Keep my account")}
        busy={busy}
        onConfirm={() => void deleteAccount()}
        onCancel={() => setDeleteOpen(false)}
      >
        {ownerless ? (
          <Notice tone="warn">
            {tr("You're the only owner of {0}. Nobody takes over automatically. To keep an owner, cancel and use \"Make someone else owner\" in that group first. If you delete anyway, the members keep the group and can still view, export and record repayments, but nobody can change its settings or approve new people.", [ownerless.map((g) => g.name).join(', ')])}
          </Notice>
        ) : null}
        <Field label={tr("Type DELETE to confirm")} value={deleteText} onChangeText={(v) => { setDeleteText(v); setDeleteError(null); }} autoCapitalize="characters" autoCorrect={false} error={deleteError} testID="delete-account-text" />
      </ConfirmSheet>
      <ConfirmSheet
        visible={confirmWipe !== null}
        testID="confirm-wipe"
        title={confirmWipe === 'signout' ? tr("Sign out of MoniSplit?") : confirmWipe === 'reset' ? tr("Reset MoniSplit on this phone?") : tr("Remove group data from this phone?")}
        message={confirmWipe === 'signout'
          ? (methods && !methods.email && !methods.providers.length
            ? tr("This account has no email sign-in, so its groups can't come back after you sign out. Add email sign-in first, then sign out.")
            : pending.value
            ? tr("This signs this phone out and removes its groups, including {0} not yet uploaded. Sign in again with email to get your cloud groups back.", [plural(pending.value, 'change')])
            : tr("This signs this phone out and removes its groups from this phone. Sign in again with email to get your cloud groups back."))
          : confirmWipe === 'reset'
          ? (pending.value
            ? tr("This deletes every group and {0} not yet uploaded, and signs this phone out. Your cloud groups come back only if you sign in again with email. It can't be undone.", [plural(pending.value, 'change')])
            : tr("This deletes every group stored on this phone and signs it out. Your cloud groups come back only if you sign in again with email. It can't be undone."))
          : (pending.value
            ? tr("This removes every group and {0} not yet uploaded from this phone. Cloud groups can download again. It can't be undone.", [plural(pending.value, 'change')])
            : tr("This removes every group stored on this phone. Cloud groups are not deleted and can download again."))}
        confirmLabel={confirmWipe === 'signout' ? tr("Sign out") : confirmWipe === 'reset' ? tr("Reset MoniSplit") : tr("Remove group data")}
        cancelLabel={tr("Keep my data")}
        busy={busy}
        onConfirm={() => confirmWipe && void wipe(confirmWipe)}
        onCancel={() => setConfirmWipe(null)}
      >
        {confirmWipe && confirmWipe !== 'data' && lock.enabled ? <Body muted small>{tr("App lock will be turned off too.")}</Body> : null}
        {error ? <ErrorText>{error}</ErrorText> : null}
      </ConfirmSheet>
    </>
  );
}
