import * as Sharing from 'expo-sharing';
import { router } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { File } from 'expo-file-system';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Body, Button, Heading, Notice } from '../../components/ui';
import { nativeReceiptFiles, prepareReceipt } from '../../data/receiptFiles';
import type { ExpenseView, LocalReceipt } from '../../data/repo';
import { todayIn, isLocalDate } from '../../domain/dates';
import { parseAmountToMinor } from '../../domain/money';
import { GUTTER, space, useTheme } from '../../theme';
import { tr, useLanguage } from '../../i18n';
import { useAppData, useLive } from '../app/AppData';
import { EntryCard } from '../expenses/EntryCard';
import type { EntryContext, EntryState } from '../expenses/entryForm';
import { hasLeftGroup } from '../groups/membershipModel';
import { candidateFromImage, likelyDuplicate, parseSharedText, type SharedExpenseCandidate } from '../../share/parser';

const MAX_SHARED_IMAGE_INPUT_BYTES = 25 * 1024 * 1024;

type SharedInput =
  | { kind: 'text'; candidate: SharedExpenseCandidate }
  | { kind: 'image'; candidate: SharedExpenseCandidate; uri: string }
  | { kind: 'unsupported'; reason: string };

function readSharedInput(candidateId: string): SharedInput {
  const payloads = Sharing.getSharedPayloads();
  if (payloads.length !== 1) {
    return { kind: 'unsupported', reason: payloads.length ? 'Share one item at a time.' : 'No shared item was found.' };
  }
  const p = payloads[0];
  const value = typeof p.value === 'string' ? p.value : '';
  const mime = p.mimeType ?? '';
  if ((p.shareType === 'text' || p.shareType === 'url') && value) {
    return { kind: 'text', candidate: parseSharedText(value, candidateId) };
  }
  if ((p.shareType === 'image' || mime === 'image/jpeg' || mime === 'image/png') && value) {
    return { kind: 'image', candidate: candidateFromImage(candidateId), uri: value };
  }
  return { kind: 'unsupported', reason: 'This type of shared item is not supported yet.' };
}

export function ShareImportScreen() {
  useLanguage();
  const app = useAppData();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [input] = useState<SharedInput>(() => readSharedInput(app.deps.uuid()));
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [review, setReview] = useState(false);
  const [receipt, setReceipt] = useState<LocalReceipt | null>(null);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receiptProblem, setReceiptProblem] = useState<string | null>(null);

  const cards = useLive(async (a) => (a.uid ? a.groups.homeCards(a.uid) : Promise.resolve([])), []);
  const writable = useMemo(
    () => (cards.value ?? []).filter((c) => !c.revoked && c.role !== 'viewer'),
    [cards.value],
  );

  useEffect(() => {
    if (!selectedGroupId && writable.length === 1) setSelectedGroupId(writable[0].groupId);
  }, [selectedGroupId, writable]);

  const selected = useLive(
    async (a) => {
      if (!a.uid || !selectedGroupId) return null;
      const detail = await a.groups.groupDetail(a.uid, selectedGroupId);
      if (!detail || detail.revoked || detail.role === 'viewer') return null;
      const [expenses, lastPayer, categoryContext] = await Promise.all([
        a.repo.listExpenses(a.uid, selectedGroupId),
        a.groups.lastPayer(a.uid, selectedGroupId),
        a.repo.categoryContext(a.uid, selectedGroupId),
      ]);
      return { detail, expenses, lastPayer, categoryContext };
    },
    [selectedGroupId],
  );

  useEffect(() => {
    if (input.kind !== 'image' || receipt || receiptBusy || receiptProblem) return;
    let live = true;
    setReceiptBusy(true);
    try {
      const shared = new File(input.uri);
      if (shared.size > MAX_SHARED_IMAGE_INPUT_BYTES) {
        setReceiptProblem(tr("This image is too large to use. Try a smaller screenshot or photo."));
        setReceiptBusy(false);
        return;
      }
    } catch {
      setReceiptProblem(tr("Couldn't read that photo. Try another."));
      setReceiptBusy(false);
      return;
    }
    prepareReceipt(input.uri, app.deps.uuid())
      .then(async (r) => {
        if (live) setReceipt(r);
        else await nativeReceiptFiles.remove(r.localUri).catch(() => undefined);
      })
      .catch(() => live && setReceiptProblem(tr("Couldn't read that photo. Try another.")))
      .finally(() => live && setReceiptBusy(false));
    return () => {
      live = false;
    };
  }, [app.deps, input, receipt, receiptBusy, receiptProblem]);

  const clearAndGoHome = async () => {
    if (receipt) await nativeReceiptFiles.remove(receipt.localUri).catch(() => undefined);
    Sharing.clearSharedPayloads();
    router.replace('/');
  };

  if (input.kind === 'unsupported') {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, padding: GUTTER, paddingTop: insets.top + 24, gap: 16 }}>
        <Heading level={2}>{tr("Can't use this shared item")}</Heading>
        <Body muted>{tr(input.reason)}</Body>
        <Button title={tr("Back to your groups")} onPress={() => void clearAndGoHome()} />
      </View>
    );
  }

  const candidate = input.candidate;
  const d = selected.value;
  const detail = d?.detail;
  const group = detail?.group;
  const active = detail?.participants.filter((p) => p.isActive && !hasLeftGroup(p)) ?? [];
  const today = group ? todayIn(group.accountingTimeZone) : '';
  const linked = app.uid ? active.find((p) => p.claimedByUid === app.uid)?.participantId ?? null : null;
  const initialPayer = linked ?? (d?.lastPayer && active.some((p) => p.participantId === d.lastPayer) ? d.lastPayer : null);

  const ctx: EntryContext | null =
    d && group
      ? {
          groupId: selectedGroupId!,
          currencyCode: group.groupCurrencyCode,
          accountingStartDate: group.accountingStartDate,
          participants: detail!.participants,
          ...d.categoryContext,
        }
      : null;

  const initialState: Partial<EntryState> | undefined = ctx
    ? {
        ...(candidate.amountText && { amountText: candidate.amountText }),
        ...(candidate.currencyCode && candidate.currencyCode !== ctx.currencyCode ? { paidCurrency: candidate.currencyCode } : {}),
        ...(candidate.descriptionSuggestion ? { description: candidate.descriptionSuggestion } : {}),
        ...(candidate.transactionDate && isLocalDate(candidate.transactionDate) ? { expenseDate: candidate.transactionDate } : {}),
      }
    : undefined;

  const duplicate = useMemo(() => {
    if (!d) return false;
    const toMinor = (amountText: string, currencyCode: string) => {
      const parsed = parseAmountToMinor(amountText, currencyCode);
      return parsed.ok ? parsed.value : null;
    };
    return d.expenses
      .filter((v: ExpenseView) => !v.deleted)
      .some((v: ExpenseView) => likelyDuplicate(candidate, v.expense, toMinor));
  }, [candidate, d]);

  const finishSaved = () => {
    Sharing.clearSharedPayloads();
    if (selectedGroupId) router.replace({ pathname: '/group/[id]', params: { id: selectedGroupId } });
    else router.replace('/');
  };

  if (review && d && ctx) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <EntryCard
          key={selectedGroupId ?? 'share'}
          ctx={ctx}
          payers={active}
          expenses={d.expenses}
          today={today}
          initialPayerId={initialPayer}
          initialState={initialState}
          initialReceipt={receipt}
          title={tr("Review shared expense")}
          notice={duplicate ? tr("This may already be in this group. Check before adding it again.") : undefined}
          onSaved={finishSaved}
          onReceiptDiscarded={(r) => void nativeReceiptFiles.remove(r.localUri).catch(() => undefined)}
          onClose={() => void clearAndGoHome()}
        />
      </View>
    );
  }

  const rejectedCopy =
    candidate.rejectedReason === 'OTP'
      ? tr("This looks like a verification message, not a completed expense. You can still enter the details manually.")
      : candidate.rejectedReason === 'REVERSAL'
        ? tr("This looks like a reversed or refunded transaction. Review it before adding anything.")
        : candidate.rejectedReason === 'FAILED'
          ? tr("This looks like a failed transaction. Review it before adding anything.")
          : candidate.rejectedReason === 'NON_EXPENSE'
            ? tr("This looks like money received rather than an expense. Review it before adding anything.")
            : null;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: t.bg }}
      contentContainerStyle={{ padding: GUTTER, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 32, gap: space.md }}
      testID="share-import"
    >
      <Heading level={1}>{tr("Add to MoniSplit")}</Heading>
      <Body muted>{tr("MoniSplit uses only the item you shared. Nothing is added to a group until you confirm it.")}</Body>

      {candidate.amountText || candidate.descriptionSuggestion ? (
        <View style={{ gap: 4 }}>
          {candidate.amountText ? <Heading level={2}>{candidate.currencyCode ? `${candidate.currencyCode} ${candidate.amountText}` : candidate.amountText}</Heading> : null}
          {candidate.descriptionSuggestion ? <Body>{candidate.descriptionSuggestion}</Body> : null}
        </View>
      ) : null}

      {rejectedCopy ? <Notice tone="warn">{rejectedCopy}</Notice> : null}
      {receiptBusy ? <Notice tone="info">{tr("Preparing the shared image…")}</Notice> : null}
      {receiptProblem ? <Notice tone="warn">{receiptProblem}</Notice> : null}
      {input.kind === 'image' && !receiptBusy && !receiptProblem ? (
        <Body muted small>{tr("The shared image will be attached as a bill photo after you approve the expense.")}</Body>
      ) : null}

      <Heading level={2}>{tr("Choose group")}</Heading>
      {cards.error ? <Notice tone="bad">{tr("Couldn't read your groups: {0}", [cards.error.message])}</Notice> : null}
      {cards.value === undefined ? <ActivityIndicator color={t.accent} /> : null}
      {cards.value && !writable.length ? (
        <Notice tone="info">{tr("No group is available for adding expenses.")}</Notice>
      ) : null}
      {writable.map((card) => (
        <Button
          key={card.groupId}
          title={card.archived ? tr("{0} (archived)", [card.name]) : card.name}
          tone={selectedGroupId === card.groupId ? 'primary' : 'secondary'}
          onPress={() => {
            setSelectedGroupId(card.groupId);
            setReview(false);
          }}
          testID={`share-group-${card.groupId}`}
        />
      ))}

      {selectedGroupId && selected.value === undefined && !selected.error ? <ActivityIndicator color={t.accent} /> : null}
      {selected.error ? <Notice tone="bad">{tr("Couldn't open that group. Try another.")}</Notice> : null}
      {selectedGroupId && selected.value === null ? <Notice tone="warn">{tr("This group can no longer accept changes from this account.")}</Notice> : null}

      <Button
        title={tr("Review expense")}
        disabled={!d || receiptBusy}
        onPress={() => setReview(true)}
        testID="share-review"
      />
      <Button title={tr("Cancel")} tone="quiet" onPress={() => void clearAndGoHome()} />
    </ScrollView>
  );
}
