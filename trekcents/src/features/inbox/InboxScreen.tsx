// The Capture Inbox (PR 02a): things saved for later, newest first. Nothing here is an expense; Review opens the normal
// review and only an explicit Add there saves one.
import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Image, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ConfirmSheet } from '../../components/Sheet';
import { Amount, BackRow, Body, Button, Card, Heading, LoadError, Notice, Skeleton } from '../../components/ui';
import { captureDaysLeft, captureExpiresSoon, type CaptureDraft } from '../../data/captureDrafts';
import { GUTTER, radius, space, useTheme } from '../../theme';
import { tr, useLanguage } from '../../i18n';
import { useAppData, useLive } from '../app/AppData';
import { draftTitle } from './draftCandidate';

const DAY = 24 * 60 * 60 * 1000;

function Thumb({ draft }: { draft: CaptureDraft }) {
  const app = useAppData();
  const t = useTheme();
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void app.captures.imageUri(draft).then((u) => live && setUri(u), () => undefined);
    return () => {
      live = false;
    };
  }, [app.captures, draft]);
  if (!uri) return null;
  return <Image source={{ uri }} accessibilityIgnoresInvertColors accessibilityLabel={tr("Saved image")} style={{ width: 56, height: 56, borderRadius: radius.md, backgroundColor: t.line }} />;
}

export function InboxScreen() {
  useLanguage();
  const app = useAppData();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [confirm, setConfirm] = useState<CaptureDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const drafts = useLive(async (a) => (a.uid ? a.captures.list(a.uid) : []), []);
  const cards = useLive(async (a) => (a.uid ? a.groups.homeCards(a.uid) : []), []);
  const now = app.deps.now();

  const discard = async (draft: CaptureDraft) => {
    if (!app.uid) return;
    setBusy(true);
    setProblem(null);
    try {
      await app.captures.discard(app.uid, draft.captureId);
      setConfirm(null);
      app.changed();
    } catch {
      setProblem(tr("Couldn't discard that. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const ageLabel = (d: CaptureDraft) => {
    const days = Math.floor((now - d.createdAt) / DAY);
    return days <= 0 ? tr("Saved today") : days === 1 ? tr("Saved 1 day ago") : tr("Saved {0} days ago", [days]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: GUTTER, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32, gap: space.md }} testID="inbox">
        <BackRow onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} testID="inbox-back" />
        <Heading level={1}>{tr("Inbox")}</Heading>
        <Body muted>{tr("Things you saved for later. Nothing is added to a group until you review it and tap Add expense. Items are kept on this phone for 30 days.")}</Body>
        {drafts.error ? <LoadError message={tr("Couldn't read your Inbox: {0}", [drafts.error.message])} onRetry={drafts.retry} testID="inbox-error" /> : null}
        {problem ? <Notice tone="bad">{problem}</Notice> : null}
        {drafts.value === undefined && !drafts.error ? <Skeleton rows={2} testID="inbox-loading" /> : null}
        {drafts.value && drafts.value.length === 0 ? (
          <View style={{ gap: space.xs, padding: space.lg, borderRadius: radius.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: t.line }} testID="inbox-empty">
            <Body>{tr("Your Inbox is empty.")}</Body>
            <Body muted small>{tr("Share a screenshot or message to MoniSplit and choose Save for later.")}</Body>
            <Button title={tr("Paste transaction")} tone="secondary" size="sm" onPress={() => router.push('/paste')} style={{ alignSelf: 'flex-start', marginTop: space.xs }} testID="inbox-empty-paste" />
          </View>
        ) : null}
        {(drafts.value ?? []).map((d) => {
          const { primary, amount } = draftTitle(d.candidate);
          const needs = !amount && !primary;
          const suggested = d.suggestedGroupId ? cards.value?.find((c) => c.groupId === d.suggestedGroupId && !c.revoked)?.name : undefined;
          return (
            <Card key={d.captureId} style={{ gap: space.sm }}>
              <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }} testID={`inbox-item-${d.captureId}`}>
                <Thumb draft={d} />
                <View style={{ flex: 1, gap: 2 }}>
                  {/* ui.md #16: the amount on its own line (never wraps mid-number), the merchant under it. */}
                  {needs ? <Heading level={3}>{tr("Needs details")}</Heading> : (
                    <>
                      {amount ? <Amount size="body" testID={`inbox-amount-${d.captureId}`}>{amount}</Amount> : null}
                      {primary ? (amount ? <Body muted small>{primary}</Body> : <Heading level={3}>{primary}</Heading>) : null}
                    </>
                  )}
                  <Body muted small>{[d.source === 'SHARE_TEXT' ? tr("Shared text") : tr("Shared image"), ageLabel(d)].join(' · ')}</Body>
                  {suggested ? <Body muted small>{tr("Suggested group: {0}", [suggested])}</Body> : null}
                </View>
              </View>
              {captureExpiresSoon(d, now) ? <Notice tone="warn">{tr("Removed from your Inbox in {0} days. Review it before then.", [captureDaysLeft(d, now)])}</Notice> : null}
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Button title={tr("Review")} size="sm" tone="secondary" onPress={() => router.push({ pathname: '/inbox/[id]', params: { id: d.captureId } })} style={{ flexGrow: 1 }} testID={`inbox-review-${d.captureId}`} />
                <Button title={tr("Discard")} size="sm" tone="quiet" onPress={() => setConfirm(d)} testID={`inbox-discard-${d.captureId}`} />
              </View>
            </Card>
          );
        })}
      </ScrollView>
      <ConfirmSheet
        visible={confirm !== null}
        testID="confirm-discard-capture"
        title={tr("Discard this item?")}
        message={tr("It is deleted from this phone right away. This can't be undone.")}
        confirmLabel={tr("Discard")}
        busy={busy}
        onConfirm={() => confirm && void discard(confirm)}
        onCancel={() => setConfirm(null)}
      />
    </View>
  );
}
