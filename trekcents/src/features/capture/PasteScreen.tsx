// Paste transaction (Capture Engine V2, PR 03). One deliberate tap reads the clipboard into a box the person can edit;
// from there the text goes through the same parser and the same review as a shared text, or is saved to the Inbox.
// The clipboard is read only when Paste is tapped: never on open, never in the background, never watched.
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';
import type * as Sharing from 'expo-sharing';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackRow, Body, Button, Field, Heading, Notice } from '../../components/ui';
import { tr, useLanguage } from '../../i18n';
import { MAX_SHARED_TEXT, parseSharedText } from '../../share/parser';
import { useAppLock } from '../../security/AppLockGate';
import { GUTTER, space, useTheme } from '../../theme';
import { useAppData } from '../app/AppData';
import type { CreateFailure } from '../../data/captureDrafts';
import { candidatesFromText, isSensitiveText } from '../inbox/draftCandidate';
import { saveFailureCopy, ShareSession } from '../sharing/ShareImportScreen';

type Stage = 'input' | 'review' | 'saved' | 'duplicate';

export function PasteScreen() {
  useLanguage();
  const app = useAppData();
  const lock = useAppLock();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  const [stage, setStage] = useState<Stage>('input');
  const [note, setNote] = useState<{ tone: 'info' | 'warn'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const blank = text.trim().length === 0;
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const paste = async () => {
    setNote(null);
    setProblem(null);
    try {
      const clip = await Clipboard.getStringAsync();
      if (!clip || clip.trim().length === 0) {
        setNote({ tone: 'info', text: tr("The clipboard is empty. Copy the transaction message first, or type it below.") });
        return;
      }
      setText(clip.slice(0, MAX_SHARED_TEXT));
      if (clip.length > MAX_SHARED_TEXT) setNote({ tone: 'info', text: tr("The pasted text was shortened to fit.") });
    } catch {
      // Denied, cancelled or unavailable: what is in the box stays as it was.
      setNote({ tone: 'warn', text: tr("Couldn't read the clipboard. You can type or paste into the box instead.") });
    }
  };

  const saveToInbox = async () => {
    if (!app.uid || saving || blank) return;
    setSaving(true);
    setNote(null);
    setProblem(null);
    try {
      const now = app.deps.now();
      if (isSensitiveText(text) || parseSharedText(text, app.deps.uuid(), now).rejectedReason) {
        // OTPs, refunds, money received and card-bill payments are not kept: the review can still enter one by hand.
        setProblem(tr("This doesn't look like a new expense, so it wasn't saved. Use Review expense if you still want to add it by hand."));
        return;
      }
      // One draft per transaction when the text holds several; the raw text itself is never kept.
      const candidates = candidatesFromText(text, app.deps.uuid(), now);
      const digest = await app.deps.sha256Hex(text);
      let created = 0;
      let failure: CreateFailure | null = null;
      for (let i = 0; i < candidates.length; i++) {
        const r = await app.captures.create({
          ownerUid: app.uid, source: 'PASTE', candidate: candidates[i],
          dedupeKey: candidates.length === 1 ? digest : `${digest}#${i}`,
        });
        if (!r.ok) { failure = r.reason; break; }
        if (!r.duplicate) created += 1;
      }
      if (created > 0) app.changed();
      if (failure && created === 0) setProblem(saveFailureCopy(failure));
      else if (failure) setProblem(tr("Only some of the transactions were saved. Free some space in your Inbox, then paste the text again to save the rest."));
      else if (created === 0) {
        setStage('duplicate');
      } else {
        app.changed();
        setStage('saved');
      }
    } catch {
      setProblem(saveFailureCopy('ERROR'));
    } finally {
      setSaving(false);
    }
  };

  if (lock.locked) return <View style={{ flex: 1, backgroundColor: t.bg }} testID="paste-locked" />;

  if (stage === 'review') {
    const payload = { shareType: 'text', mimeType: 'text/plain', value: text } as Sharing.SharePayload;
    return <ShareSession pasted payloads={[payload]} initialGroupId={null} groupUnavailable={false} remaining={0} />;
  }

  const shell = { flex: 1, backgroundColor: t.bg, padding: GUTTER, paddingTop: insets.top + 24, gap: space.lg } as const;
  if (stage === 'saved' || stage === 'duplicate') {
    return (
      <View style={shell} testID="paste-saved">
        <Heading level={2}>{stage === 'duplicate' ? tr("Already in your Inbox") : tr("Saved to your Inbox")}</Heading>
        <Body muted>{tr("Nothing was added to a group. Open your Inbox whenever you're ready to review it.")}</Body>
        <Button title={tr("Open Inbox")} onPress={() => router.replace('/inbox')} testID="paste-open-inbox" />
        <Button title={tr("Paste another")} tone="secondary" onPress={() => { setText(''); setStage('input'); }} testID="paste-another" />
        <Button title={tr("Done")} tone="quiet" onPress={() => router.replace('/')} testID="paste-done" />
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: t.bg }}
      contentContainerStyle={{ padding: GUTTER, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 32, gap: space.md }}
      keyboardShouldPersistTaps="handled"
      testID="paste"
    >
      <BackRow onPress={leave} testID="paste-cancel" />
      <Heading level={1}>{tr("Paste transaction")}</Heading>
      <Body muted>{tr("Paste a bank or card message. MoniSplit reads it on this phone and adds nothing until you review it and tap Add expense.")}</Body>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Button title={tr("Paste")} accessibilityLabel={tr("Paste from clipboard")} tone="secondary" size="sm" onPress={paste} testID="paste-button" />
        {!blank ? <Button title={tr("Clear")} tone="quiet" size="sm" onPress={() => { setText(''); setNote(null); setProblem(null); }} testID="paste-clear" /> : null}
      </View>
      {note ? <Notice tone={note.tone}>{note.text}</Notice> : null}
      <Field
        label={tr("Transaction text")}
        value={text}
        onChangeText={(v) => { setText(v.slice(0, MAX_SHARED_TEXT)); setNote(null); setProblem(null); }}
        multiline
        maxLength={MAX_SHARED_TEXT}
        textAlignVertical="top"
        autoCorrect={false}
        placeholder={tr("Paste or type the transaction here")}
        style={{ minHeight: 140 }}
        testID="paste-input"
      />
      {problem ? <Notice tone="warn">{problem}</Notice> : null}
      <Button title={tr("Review expense")} disabled={blank || !app.uid} onPress={() => setStage('review')} testID="paste-review" />
      <Button title={tr("Save to Inbox")} tone="secondary" disabled={blank || !app.uid} busy={saving} onPress={saveToInbox} testID="paste-save" />
    </ScrollView>
  );
}
