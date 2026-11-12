// Opens one Inbox item in the normal review (ShareSession with an Inbox draft). Before showing it: the owner check,
// "already added?" (a mapping, or an expense that exists under this capture's id), and group revalidation.
import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Body, Button, Heading, Notice } from '../../components/ui';
import { captureCommitted, type CaptureDraft } from '../../data/captureDrafts';
import { tr, useLanguage } from '../../i18n';
import { useAppLock } from '../../security/AppLockGate';
import { reportDiagnostic } from '../../data/diagnostics';
import { GUTTER, useTheme, space } from '../../theme';
import { useAppData } from '../app/AppData';
import { ShareSession, type InboxDraftReview } from '../sharing/ShareImportScreen';

type State =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'added' }
  | { kind: 'failed' }
  | { kind: 'ready'; draft: CaptureDraft; imageUri: string | null; groupId: string | null; groupUnavailable: boolean };

export function InboxReviewScreen({ captureId }: { captureId: string }) {
  useLanguage();
  const app = useAppData();
  const lock = useAppLock();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const { uid, captures, groups, repo, db } = app;

  useEffect(() => {
    if (!uid || lock.locked) return;
    let live = true;
    (async () => {
      const draft = await captures.get(uid, captureId); // another account's id is simply not found
      if (!draft) return { kind: 'missing' } as State;
      const cards = await groups.homeCards(uid);
      let committed = captureCommitted(draft);
      if (!committed) {
        // The app may have died after the expense was saved but before the Inbox was told: look for it by id.
        for (const c of cards.filter((x) => !x.revoked)) {
          if ((await repo.listExpenses(uid, c.groupId)).some((e) => e.expense.expenseId === captureId)) { // a deleted match counts: the id is taken and cannot be saved again
            committed = true;
            break;
          }
        }
      }
      if (committed) {
        await captures.markCommitted(uid, captureId, draft.committedExpenseId ?? captureId); // finish the interrupted step
        return { kind: 'added' } as State;
      }
      await captures.markReviewing(uid, captureId);
      const suggested = draft.suggestedGroupId;
      const valid = !!suggested && cards.some((c) => c.groupId === suggested && !c.revoked && c.role !== 'viewer');
      return { kind: 'ready', draft, imageUri: await captures.imageUri(draft), groupId: valid ? suggested! : null, groupUnavailable: !!suggested && !valid } as State;
    })().then(
      (s) => live && setState(s),
      () => live && setState({ kind: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [uid, captureId, lock.locked, captures, groups, repo, db]);

  const leave = () => (router.canGoBack() ? router.back() : router.replace('/inbox'));
  const shell = { flex: 1, backgroundColor: t.bg, padding: GUTTER, paddingTop: insets.top + 24, gap: space.lg } as const;

  if (lock.locked) return <View style={{ flex: 1, backgroundColor: t.bg }} testID="inbox-review-locked" />;
  if (state.kind === 'loading') {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center' }}>
        <ActivityIndicator color={t.accent} accessibilityLabel={tr("Loading")} />
      </View>
    );
  }
  if (state.kind === 'missing' || state.kind === 'added' || state.kind === 'failed') {
    return (
      <View style={shell} testID={`inbox-review-${state.kind}`}>
        <Heading level={2}>{state.kind === 'added' ? tr("Already added") : state.kind === 'failed' ? tr("Couldn't open this item") : tr("This item is no longer in your Inbox")}</Heading>
        {state.kind === 'added' ? <Notice tone="good">{tr("This was already added as an expense, so it can't be added again.")}</Notice> : null}
        {state.kind === 'failed' ? <Body muted>{tr("Nothing was changed. Go back and try again.")}</Body> : null}
        <Button title={tr("Back to Inbox")} onPress={() => router.replace('/inbox')} testID="inbox-review-back" />
      </View>
    );
  }
  const { draft, imageUri } = state;
  const review: InboxDraftReview = {
    captureId: draft.captureId,
    imageUri,
    imageMime: draft.imageRef?.endsWith('.png') ? 'image/png' : 'image/jpeg',
    source: draft.source,
    candidate: draft.candidate,
    onCommitted: async (expenseId) => {
      if (!uid) return;
      // mapping first, then COMMITTED; one retry, and the startup reconciler finishes it if this still fails
      await captures.markCommitted(uid, draft.captureId, expenseId)
        .catch(() => captures.markCommitted(uid, draft.captureId, expenseId))
        .catch((e: unknown) => reportDiagnostic('capture_reconcile_failed', e));
      app.changed();
    },
    onLeave: leave,
  };
  return (
    <>
      <ShareSession key={draft.captureId} payloads={[]} initialGroupId={state.groupId} groupUnavailable={state.groupUnavailable} remaining={0} draft={review} />
    </>
  );
}
