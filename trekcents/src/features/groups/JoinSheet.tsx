import { rememberMessage, errorMessage, locale, tr, useLanguage } from '../../i18n/index';
// "Join with code" (spec 3.4). Accepts an invite link or token, or an old
// group code; the old code needs an explicit confirmation (AT-043).
import * as Clipboard from 'expo-clipboard';
import React, { useEffect, useState } from 'react';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Chip, ChipRow, Field, Notice } from '../../components/ui';
import type { InvitePreview } from '../../data/groupActions';
import { cloudErrorMessage, type CloudResult } from '../../data/session';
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
  const [preview, setPreview] = useState<{ token: string; info: InvitePreview } | null>(null);
  // Token the server couldn't preview; joining it still needs a tap.
  const [blind, setBlind] = useState<string | null>(null);
  // Opened from a link (the sheet is mounted per link): look it up straight away.
  const [linkToken] = useState(() => {
    const input = parseJoinInput(initialText ?? '');
    return input.kind === 'invite' ? input.token : null;
  });
  const [busy, setBusy] = useState(linkToken != null);

  function close() {
    setPreview(null);
    setBlind(null);
    setLegacy(null);
    setError(null);
    setFailure(null);
    onClose();
  }

  async function run(input: Exclude<JoinInput, { kind: 'invalid' }>) {
    setBusy(true);
    setFailure(null);
    let r;
    try {
      r = input.kind === 'invite' ? await app.actions.redeemInvite(input.token) : await app.actions.redeemLegacyCode(input.code);
    } catch {
      return unexpected();
    }
    setBusy(false);
    if (!r.ok) {
      setFailure(cloudErrorMessage(r.code, r.reason));
      return;
    }
    app.adoptUid(r.value.uid);
    setText('');
    setLegacy(null);
    setPreview(null);
    setBlind(null);
    onJoined(r.value.groupId);
  }

  // A failure with no command code (e.g. a worker crash): don't leave the button spinning.
  function unexpected() {
    setBusy(false);
    setFailure(rememberMessage("Something went wrong. Please try again."));
  }

  // Look the link up before joining, so two invites can be told apart.
  async function check(token: string) {
    setBusy(true);
    setFailure(null);
    try {
      previewed(token, await app.actions.previewInvite(token));
    } catch {
      unexpected();
    }
  }

  function previewed(token: string, r: CloudResult<InvitePreview>) {
    setBusy(false);
    if (r.ok) setPreview({ token, info: r.value });
    // A server without previews answers INVALID_ARGUMENT; joining still works there,
    // but only once the user confirms.
    else if (r.code === 'INVALID_ARGUMENT') setBlind(token);
    else setFailure(cloudErrorMessage(r.code, r.reason));
  }

  useEffect(() => {
    if (!linkToken) return;
    let live = true;
    app.actions.previewInvite(linkToken).then(
      (r) => { if (live) previewed(linkToken, r); },
      () => { if (live) unexpected(); },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkToken]);

  // The clipboard is read only on this tap. A whole copied message is fine: the parser finds the link inside it.
  async function paste() {
    setError(null);
    setFailure(null);
    let clip = '';
    try {
      clip = (await Clipboard.getStringAsync()).trim();
    } catch {
      return setError(rememberMessage("Couldn't read the clipboard. Type or paste into the box instead."));
    }
    if (!clip) return setError(rememberMessage("The clipboard is empty. Copy the invite message first."));
    setText(clip.slice(0, 1000));
    submit(clip);
  }

  function submit(raw: string = text) {
    setError(null);
    const input = parseJoinInput(raw);
    if (input.kind === 'invalid') {
      setError(rememberMessage("Paste the invite link you were sent, or type the 8-character group code."));
      return;
    }
    if (input.kind === 'legacy') {
      setLegacy(input);
      return;
    }
    void check(input.token);
  }

  if (preview) {
    const { info } = preview;
    const until = new Date(info.expiresAt).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
    return (
      <Sheet
        visible={visible}
        title={tr("Join “{0}”?", [info.groupName])}
        onClose={close}
        testID="join-preview"
        footer={
          <>
            {failure ? <Notice tone="bad">{errorMessage(failure)}</Notice> : null}
            <Button
              title={info.alreadyMember ? tr("Open group") : tr("Join")}
              onPress={() => run({ kind: 'invite', token: preview.token })}
              busy={busy}
              testID="join-confirm"
            />
            <Button title={tr("Back")} tone="secondary" onPress={() => setPreview(null)} testID="join-preview-back" />
          </>
        }
      >
        {info.description ? <Body muted testID="join-description">{info.description}</Body> : null}
        <Body>{tr("People in the group: {0}", [info.peopleCount])}</Body>
        {info.invitedBy ? <Body>{tr("Invited by {0}.", [info.invitedBy])}</Body> : null}
        {info.participantName && !info.alreadyMember ? <Body testID="join-as">{tr("You are joining as {0}.", [info.participantName])}</Body> : null}
        {info.alreadyMember ? (
          <Body muted>{tr("You’re already in this group.")}</Body>
        ) : (
          <>
            <Body muted>
              {info.role === 'viewer'
                ? tr("You’ll join as a viewer: you can see expenses but not change them.")
                : tr("You’ll join as an editor: you can add and change expenses.")}
            </Body>
            <Body muted small>{tr("Works until {0}.", [until])}</Body>
          </>
        )}
      </Sheet>
    );
  }

  if (blind) {
    return (
      <Sheet
        visible={visible}
        title={tr("Join this group?")}
        onClose={close}
        testID="join-blind"
        footer={
          <>
            {failure ? <Notice tone="bad">{errorMessage(failure)}</Notice> : null}
            <Button title={tr("Join")} onPress={() => run({ kind: 'invite', token: blind })} busy={busy} testID="join-confirm" />
            <Button title={tr("Back")} tone="secondary" onPress={() => setBlind(null)} testID="join-preview-back" />
          </>
        }
      >
        <Body>{tr("We couldn’t look up this invite’s group before joining. Join only if you trust the link.")}</Body>
      </Sheet>
    );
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
        <Body>{tr("This code is from the earlier version of MoniSplit. It lets you add and edit expenses, but it never makes you the group’s organizer. Ask the organizer for an invite link if you need more.")}</Body>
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
          <Button title={tr("Join")} onPress={() => submit()} busy={busy} testID="join-submit" />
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
        placeholder="monisplit://join/… or ABCD-1234"
        autoCapitalize="none"
        autoCorrect={false}
        error={error}
        testID="join-input"
        onSubmitEditing={() => submit()}
      />
      <ChipRow>
        <Chip label={tr("Paste")} accessibilityLabel={tr("Paste from clipboard")} onPress={() => void paste()} testID="join-paste" />
      </ChipRow>
      <Body muted small>{tr("Joining needs internet. Once you’re in, adding expenses works offline.")}</Body>
    </Sheet>
  );
}
