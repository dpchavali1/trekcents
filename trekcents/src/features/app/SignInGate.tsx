import { BrandMark } from '../../components/BrandMark';
import { tr, useLanguage } from '../../i18n/index';
import { MONISPLIT_COPY } from '../../brand';
import { LanguagePicker } from '../../i18n/LanguagePicker';
// Sign-in first (identity isolation, decided 2026-10-16): nobody uses the app without an email account. A phone
// with no account signs in (or creates one) with an email code; a device-only account adds email to the account it
// already has, so every group stays. The gate can't be dismissed. Builds with no cloud have nothing to sign in to
// and pass straight through (development only).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLinkingURL } from 'expo-linking';
import React, { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Keyboard, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Body, Button, Heading, Notice } from '../../components/ui';
import { apiBaseUrl, cloudCall } from '../../data/cloud';
import { getSignInMethods, type SignInMethods } from '../../data/emailAuth';
import { fetchInviteGroupName, inviteTokenFromUrl } from '../../data/inviteName';
import { GUTTER, useTheme, space } from '../../theme';
import { EmailSignIn } from '../settings/EmailSignIn';
import { useAppData, useLive } from './AppData';

// The account last confirmed to have email sign-in. Kept per account, so a reset or a switch asks again. Once
// confirmed the gate opens offline too; the server never takes an address away from an account.
const KEY = 'monisplit.signInGate.emailAccount.v1';

export async function readEmailConfirmed(uid: string): Promise<boolean> {
  try { return (await AsyncStorage.getItem(KEY)) === uid; } catch { return false; }
}

export async function markEmailConfirmed(uid: string): Promise<void> {
  try { await AsyncStorage.setItem(KEY, uid); } catch { /* checked with the server again next launch */ }
}

type Check = { kind: 'checking' } | { kind: 'open' } | { kind: 'offline' } | { kind: 'needs'; methods: SignInMethods | null };

export function SignInGate({ children }: { children: ReactNode }) {
  useLanguage();
  const app = useAppData();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const uid = app.uid;
  const gated = app.cloudConfigured;
  const [attempt, setAttempt] = useState(0);
  // Each answer belongs to one account and attempt, so a switch or a retry starts from "checking" again.
  const keyOf = useCallback((u: string) => `${u}#${attempt}`, [attempt]);
  const [result, setResult] = useState<{ key: string; check: Check } | null>(null);
  const check: Check = !uid ? { kind: 'needs', methods: null } : result?.key === keyOf(uid) ? result.check : { kind: 'checking' };
  // A device-only account can instead sign in to the email account it already uses elsewhere (replaces local trips).
  const [signInFor, setSignInFor] = useState<string | null>(null);
  const mode = uid && signInFor === uid ? 'signin' : 'enroll';
  // Edge-to-edge Android doesn't resize the window for the keyboard, so pad the scroll content by its height and
  // scroll down, or the email field sits behind the keyboard.
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [keyboard, setKeyboard] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      setKeyboard(e.endCoordinates.height);
      setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 50);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  // An invite link that opened the app waits behind this gate (join/[token] opens after sign-in), so say which
  // group it is for before asking for an email (design review DR-5). The name is the only thing the server shares
  // with a signed-out phone; without it the gate still says there is an invite.
  const inviteToken = inviteTokenFromUrl(useLinkingURL());
  const showsSignIn = gated && check.kind === 'needs';
  const [invite, setInvite] = useState<{ token: string; name: string | null } | null>(null);
  useEffect(() => {
    if (!inviteToken || !showsSignIn) return;
    let live = true;
    void fetchInviteGroupName(apiBaseUrl(), inviteToken).then((name) => { if (live) setInvite({ token: inviteToken, name }); });
    return () => { live = false; };
  }, [inviteToken, showsSignIn]);
  const inviteName = invite?.token === inviteToken ? invite.name : null;
  const hasGroups = useLive(async (a) => !!(await a.db.getFirstAsync('SELECT 1 FROM groups LIMIT 1', [])), []);
  const pending = useLive((a) => (a.uid ? a.repo.pendingOperationCount(a.uid) : Promise.resolve(0)), []);

  useEffect(() => {
    if (!gated || !uid) return;
    let live = true;
    const key = keyOf(uid);
    const settle = (c: Check) => { if (live) setResult({ key, check: c }); };
    (async () => {
      if (await readEmailConfirmed(uid)) return settle({ kind: 'open' });
      const call = cloudCall();
      if (!call) return settle({ kind: 'offline' });
      try {
        const methods = await getSignInMethods(call);
        if (methods.email) { await markEmailConfirmed(uid); settle({ kind: 'open' }); }
        else settle({ kind: 'needs', methods });
      } catch { settle({ kind: 'offline' }); }
    })();
    return () => { live = false; };
  }, [gated, uid, keyOf]);

  // Signing in with email proves the account has it, whichever account that turns out to be.
  const signedIn = useCallback((u: string) => {
    void markEmailConfirmed(u).then(() => { setResult({ key: keyOf(u), check: { kind: 'open' } }); app.adoptUid(u); app.changed(); });
  }, [app, keyOf]);
  const enrolled = useCallback(() => {
    if (!uid) return;
    void markEmailConfirmed(uid).then(() => setResult({ key: keyOf(uid), check: { kind: 'open' } }));
  }, [uid, keyOf]);

  if (!gated || check.kind === 'open') return <>{children}</>;

  const frame = (body: ReactNode) => (
    <ScrollView
      ref={scroller}
      testID="sign-in-gate"
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: t.bg }}
      contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: GUTTER, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32 + keyboard, gap: space.md }}
    >
      <BrandMark size={64} />
      <Heading level={1}>MoniSplit</Heading>
      <Body muted small>{tr(MONISPLIT_COPY.promise)}</Body>
      {body}
      {/* The language can be chosen before signing in; each choice is written in its own script. */}
      <View style={{ paddingTop: 12 }} testID="sign-in-gate-language"><LanguagePicker compact /></View>
    </ScrollView>
  );

  if (check.kind === 'checking') {
    return frame(<View style={{ paddingVertical: space.xl }}><ActivityIndicator color={t.accent} accessibilityLabel={tr("Checking your account")} /></View>);
  }
  if (check.kind === 'offline') {
    return frame(<>
      <Notice tone="warn">{tr("Couldn't check your account. Connect to the internet and try again.")}</Notice>
      <Button title={tr("Try again")} onPress={() => setAttempt((n) => n + 1)} testID="sign-in-gate-retry" />
    </>);
  }
  const enrolling = !!uid && mode === 'enroll';
  return frame(<>
    {inviteToken ? (
      <View testID="sign-in-gate-invite" style={{ gap: 4, paddingTop: 8 }}>
        <Heading level={2}>{inviteName ? tr("You're joining {0}", [inviteName]) : tr("You've been invited to a group")}</Heading>
        <Body muted>{tr("Sign in first, then you can join.")}</Body>
      </View>
    ) : null}
    <Heading level={2}>{enrolling ? tr("Add email sign-in") : tr("Sign in with email")}</Heading>
    <Body muted>
      {enrolling
        ? tr("MoniSplit now uses your email to sign in. Add an email to this phone's account: your groups stay as they are, and the same email signs in on another phone or on the web.")
        : uid
        ? tr("Sign in with the email you already use with MoniSplit.")
        : tr("Enter your email and we'll send you a code. New to MoniSplit? This creates your account. Already use it on the web or another phone? This signs you in.")}
    </Body>
    <EmailSignIn
      key={`${uid ?? 'none'}:${mode}`} mode={enrolling ? 'enroll' : 'signin'} methods={check.methods}
      hasGroups={!!hasGroups.value} pending={pending.value ?? 0} onSignedIn={signedIn} onEnrolled={enrolled}
    />
    {uid ? (
      <Button
        title={enrolling ? tr("I already use MoniSplit with an email") : tr("Add an email to this phone's account instead")}
        tone="quiet" onPress={() => setSignInFor(enrolling ? uid : null)} testID="sign-in-gate-switch"
      />
    ) : null}
  </>);
}
