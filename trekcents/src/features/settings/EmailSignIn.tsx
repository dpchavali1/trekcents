import { errorMessage, tr, useLanguage } from '../../i18n/index';
import React, { useState } from 'react';
import { Body, Button, Field, Notice } from '../../components/ui';
import { getHumanCheckToken } from '../../data/humanCheck';
import { cloudCall, cloudEmailSignIn } from '../../data/cloud';
import {
  leavesAccountUnreachable, looksLikeEmail, normalizeEmail, signInWithEmail, startEmailEnroll, verifyEmailEnroll, type SignInMethods,
} from '../../data/emailAuth';
import { cloudErrorMessage, toCommandErrorCode, toErrorReason } from '../../data/session';
import type { CommandErrorCode } from '../../domain/commandErrors';
import { nativeSwitchDeps } from '../app/switchDeps';
import { finishSwitch, SwitchCleanupError } from '../../data/wipe';
import { useAppData } from '../app/AppData';

function codeOf(e: unknown): CommandErrorCode | null {
  try { return toCommandErrorCode(e); } catch { return null; }
}

function sendErrorText(e: unknown): string {
  const code = codeOf(e);
  const reason = toErrorReason(e);
  if (code === 'RATE_LIMITED' || code === 'EMAIL_ALREADY_ENROLLED') return errorMessage(cloudErrorMessage(code));
  if (reason === 'HUMAN_CHECK_NEEDED' || reason === 'HUMAN_CHECK_FAILED') return errorMessage(cloudErrorMessage('ACCESS_DENIED', reason));
  if (code === 'INVALID_ARGUMENT') return tr("Enter a valid email address.");
  if (code === 'NOT_CONFIGURED') return tr("Email sign-in isn't available right now. Try again later.");
  return tr("Couldn't send the code. Check your connection and try again.");
}

function verifyErrorText(e: unknown): string {
  if (e instanceof SwitchCleanupError) return tr("Couldn't finish clearing the previous account's data from this phone, so you weren't switched. Try again, or close and reopen the app.");
  const code = codeOf(e);
  if (code === 'EMAIL_CODE_INVALID' || code === 'AUTH_REQUIRED') return tr("That code isn't valid or has expired. Request a new one.");
  if (code === 'RATE_LIMITED' || code === 'EMAIL_IN_USE' || code === 'EMAIL_ALREADY_ENROLLED') return errorMessage(cloudErrorMessage(code));
  return tr("Couldn't check the code. Check your connection and try again.");
}

// Email code in two steps. 'signin' signs this phone in to the account behind the address (identity isolation 2.4),
// replacing local trips only if they belong to a different account; 'enroll' adds the address to this phone's account.
export function EmailSignIn({ mode, methods, hasGroups, pending, onSignedIn, onEnrolled }: {
  mode: 'signin' | 'enroll';
  methods: SignInMethods | null;
  hasGroups: boolean;
  pending: number;
  onSignedIn(uid: string): void;
  onEnrolled(email: string): void;
}) {
  useLanguage();
  const app = useAppData();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The code was accepted and the new session is staged, but erasing this phone's data failed (SwitchCleanupError). The
  // code is used up and verifying again would drop the staged session, so a retry only finishes the journaled switch.
  const [finishPending, setFinishPending] = useState(false);
  const sameAccount = !!methods?.email && methods.email === normalizeEmail(email);
  const replacing = mode === 'signin' && !!app.uid && !sameAccount;
  const unreachable = mode === 'signin' && leavesAccountUnreachable(app.uid, hasGroups, methods, email);

  async function send() {
    if (!looksLikeEmail(email)) { setError(tr("Enter a valid email address.")); return; }
    setBusy(true); setError(null);
    try {
      if (mode === 'enroll') {
        const call = cloudCall();
        if (call) await startEmailEnroll(call, email);
      } else {
        const client = cloudEmailSignIn();
        // Opens the human check page; a cancelled or failed check sends no token and the Worker decides.
        if (client) await client.start(normalizeEmail(email), await getHumanCheckToken());
      }
      setCode('');
      setStep('code');
    } catch (e) {
      setError(sendErrorText(e));
    } finally { setBusy(false); }
  }

  async function confirm() {
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 6) { setError(tr("Enter the 6-digit code.")); return; }
    setBusy(true); setError(null);
    if (mode === 'enroll') {
      let added: string | null = null;
      try {
        const call = cloudCall();
        if (call) added = await verifyEmailEnroll(call, email, digits);
      } catch (e) { setError(verifyErrorText(e)); }
      setBusy(false);
      if (added) onEnrolled(added);
      return;
    }
    let uid: string | null = null;
    try {
      await app.withSyncPaused(async () => {
        const client = cloudEmailSignIn();
        if (client) uid = await signInWithEmail(nativeSwitchDeps(app.db, app.deps.now), client, email, digits, app.uid);
      });
    } catch (e) { setFinishPending(e instanceof SwitchCleanupError); setError(verifyErrorText(e)); }
    setBusy(false);
    if (uid) onSignedIn(uid);
  }

  // Retries the cleanup and commit of the switch the accepted code started, without sending the code again.
  async function finishSignIn() {
    setBusy(true); setError(null);
    let uid: string | null = null;
    try {
      await app.withSyncPaused(async () => {
        const done = await finishSwitch(nativeSwitchDeps(app.db, app.deps.now));
        if (!done.switched || !done.uid) throw new Error('Sign-in did not complete.');
        uid = done.uid;
      });
      setFinishPending(false);
    } catch (e) { setFinishPending(e instanceof SwitchCleanupError); setError(verifyErrorText(e)); }
    setBusy(false);
    if (uid) onSignedIn(uid);
  }

  if (step === 'code') {
    return (
      <>
        <Body muted>{tr("Enter the 6-digit code we sent to {0}.", [normalizeEmail(email)])}</Body>
        <Field
          label={tr("6-digit code")} testID="email-code" value={code} keyboardType="number-pad" maxLength={6}
          autoComplete="one-time-code" error={error} onChangeText={(v) => { setCode(v.replace(/\D/g, '')); setError(null); }}
        />
        {finishPending ? (
          <Button title={tr("Try again")} busy={busy} onPress={() => void finishSignIn()} testID="email-finish" />
        ) : (
          <Button title={mode === 'enroll' ? tr("Add this email") : tr("Sign in")} busy={busy} onPress={() => void confirm()} testID="email-confirm" />
        )}
        <Button title={tr("Use a different email")} tone="quiet" onPress={() => { setStep('email'); setError(null); setFinishPending(false); }} testID="email-back" />
      </>
    );
  }
  return (
    <>
      <Field
        label={tr("Email address")} testID="email-address" value={email} keyboardType="email-address" autoCapitalize="none"
        autoCorrect={false} autoComplete="email" error={error} onChangeText={(v) => { setEmail(v); setError(null); }}
      />
      {unreachable ? (
        <Notice tone="warn">{tr("This phone's account has groups and no other way to sign in. If this email belongs to a different account, this phone can't reach those groups again, and they are replaced with that account's groups.")}</Notice>
      ) : replacing ? (
        <Notice tone="info">{tr("If this email belongs to a different account, the groups on this phone are replaced with that account's groups.")}</Notice>
      ) : null}
      {replacing && pending ? <Notice tone="warn">{tr("Changes still waiting to upload will be lost.")}</Notice> : null}
      <Button title={tr("Send code")} busy={busy} onPress={() => void send()} testID="email-send" />
    </>
  );
}
