import { rememberMessage, errorMessage, tr, useLanguage } from '../../i18n/index';
// "Join with code" (spec 3.4). Accepts an invite link or token, or an old
// group code; the old code needs an explicit confirmation (AT-043).
import React, { useState } from 'react';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Field, Notice } from '../../components/ui';
import { cloudErrorMessage } from '../../data/session';
import { parseJoinInput, type JoinInput } from '../../domain/joinInput';
import { useAppData } from '../app/AppData';

export function JoinSheet({
  visible,
  initialText,
  onClose,
  onJoined,
}: {
  visible: boolean;
  initialText?: string;
  onClose: () => void;
  onJoined: (groupId: string) => void;
}) {
  useLanguage();
  const app = useAppData();
  const [text, setText] = useState(initialText ?? '');
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [legacy, setLegacy] = useState<Extract<JoinInput, { kind: 'legacy' }> | null>(null);
  const [busy, setBusy] = useState(false);

  function close() {
    setLegacy(null);
    setError(null);
    setFailure(null);
    onClose();
  }

  async function run(input: Exclude<JoinInput, { kind: 'invalid' }>) {
    setBusy(true);
    setFailure(null);
    const r = input.kind === 'invite' ? await app.actions.redeemInvite(input.token) : await app.actions.redeemLegacyCode(input.code);
    setBusy(false);
    if (!r.ok) {
      setFailure(cloudErrorMessage(r.code));
      return;
    }
    app.adoptUid(r.value.uid);
    setText('');
    setLegacy(null);
    onJoined(r.value.groupId);
  }

  function submit() {
    setError(null);
    const input = parseJoinInput(text);
    if (input.kind === 'invalid') {
      setError(rememberMessage("Paste the invite link you were sent, or type the 8-character group code."));
      return;
    }
    if (input.kind === 'legacy') {
      setLegacy(input);
      return;
    }
    run(input);
  }

  if (legacy) {
    return (
      <Sheet
        visible={visible}
        title={tr("Join with an older code?")}
        onClose={close}
        testID="join-legacy"
        footer={
          <>
            {failure ? <Notice tone="bad">{errorMessage(failure)}</Notice> : null}
            <Button title={tr("Join as editor")} onPress={() => run(legacy)} busy={busy} testID="join-legacy-yes" />
            <Button title={tr("Back")} tone="secondary" onPress={() => setLegacy(null)} testID="join-legacy-back" />
          </>
        }
      >
        <Body>{tr("This code is from the earlier version of TrekCents. It lets you add and edit expenses, but it never makes you the group’s organizer. Ask the organizer for an invite link if you need more.")}</Body>
      </Sheet>
    );
  }

  return (
    <Sheet
      visible={visible}
      title={tr("Join a group")}
      onClose={close}
      testID="join"
      footer={
        <>
          {failure ? <Notice tone="bad">{errorMessage(failure)}</Notice> : null}
          <Button title={tr("Join")} onPress={submit} busy={busy} testID="join-submit" />
        </>
      }
    >
      <Field
        label={tr("Invite link or code")}
        value={text}
        onChangeText={(v) => {
          setText(v);
          setError(null);
        }}
        placeholder="trekcents://join/… or ABCD-1234"
        autoCapitalize="none"
        autoCorrect={false}
        error={error}
        testID="join-input"
        onSubmitEditing={submit}
      />
      <Body muted small>{tr("Joining needs internet. Once you’re in, adding expenses works offline.")}</Body>
    </Sheet>
  );
}
