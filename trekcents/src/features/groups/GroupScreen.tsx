import { errorMessage, rememberMessage, tr } from '../../i18n/index';
import { LOCAL_UID, SAMPLE_UID, confirmsOnServer, isSample } from '../../data/sample';
import { HistorySheet } from '../history/HistorySheet';
import { WhoAreYou } from './WhoAreYou';
import { ExportSheet } from '../sharing/ExportSheet';
// Group (spec 2.2, 2.4): overview and expenses are visible; adding an expense
// opens the composer from a persistent action. No tabs.
import { ManageCategoriesSheet } from '../categories/ManageCategoriesSheet';
import { router } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, Share, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { groupStatus, StatusBadge } from '../../components/StatusBadge';
import { Icon } from '../../components/Icon';
import { cloudErrorMessage } from '../../data/session';
import { ConfirmSheet, Sheet } from '../../components/Sheet';
import { useKeyboardHeight } from '../../components/keyboard';
import { Body, Button, Heading, IconButton, Notice, Skeleton } from '../../components/ui';
import type { ExpenseView, RecurringView } from '../../data/repo';
import { todayIn } from '../../domain/dates';
import { GUTTER, TOUCH, type as fontSize, leading, space, useTheme, weight } from '../../theme';
import { useAppData, useLive } from '../app/AppData';
import { useFeedFreshness } from '../app/useFeedFreshness';
import { buildDashboard, paymentRole, reminderMessage, reminderToneLabel, REMINDER_TONES, type ReminderTone, type TransferRow } from '../dashboard/dashboardModel';
import { AllocationFailure, editorParticipants } from '../../domain/allocate';
import { Dashboard } from '../dashboard/Dashboard';
import { EntryCard } from '../expenses/EntryCard';
import { CoachHint } from '../app/CoachHint';
import { ExpenseFeed } from '../expenses/ExpenseList';
import { ExpenseSheet } from '../expenses/ExpenseSheet';
import { RepaymentSheet } from '../expenses/RepaymentSheet';
import { newExpenseDraftIds } from '../../data/repo';
import { repaymentFields } from '../../domain/repayment';
import { isSettlement } from '../../domain/settle';
import { balanceExpenses } from '../../domain/pendingPayments';
import { formatMoney } from '../../i18n/money';
import { methodsFor, payLink, payMethodLabel } from '../../domain/payLinks';
import { readPayHandles } from '../settings/payHandles';
import type { EntryContext, EntryState } from '../expenses/entryForm';
import { dateLabel, plural } from '../format';
import type { ParticipantDoc } from '../../domain/schema';
import { AddPersonSheet } from './AddPersonSheet';
import { InviteSheet } from './InviteSheet';
import { GuestLinkSheet } from './GuestLinkSheet';
import { PeopleSheet } from './PeopleSheet';
import { MembershipSheet, type MembershipTarget } from './MembershipSheet';
import { hasLeftGroup, ownerConfirmables, paymentConfirmations, type OwnerConfirmable, type PaymentConfirmation } from './membershipModel';
import { RemoveFromPhone } from './RemoveFromPhone';
import { RequestsSheet, useRequests } from './RequestsSheet';
import { useClaims } from './useClaims';
import { RenameGroupSheet } from './RenameGroupSheet';
import { TransferOwnerSheet } from './TransferOwnerSheet';
import { ShareEarlierSheet } from './ShareEarlierSheet';
import { isEnabled } from '../../config/features';
import { useFeatures } from '../../config/useFeatures';
import { occurrenceExpenseId } from '../../domain/recurrence';
import type { SettlementRequestView } from '../../domain/settlementRequestCommands';
import { withParticipantLabels } from '../../domain/participantLabels';
import { RecurringSheet } from '../recurring/RecurringSheet';
import { TemplateSheet } from '../recurring/TemplateSheet';
import { entryFromTemplate } from '../recurring/recurringModel';
import { ReportSheet } from '../report/ReportSheet';
import { isCloudSample } from '../../data/sampleGroup';
import { CloudSampleNotice } from './CloudSampleNotice';

export function goHome() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

// Opened from Home's Add expense menu: startScan opens the Add expense card on the existing scan sheet (Scan bill),
// startAdd opens it ready to type (Enter manually).
export function GroupScreen({ groupId, startScan = false, startAdd = false }: { groupId: string; startScan?: boolean; startAdd?: boolean }) {
  const t = useTheme();
  const app = useAppData();
  const freshness = useFeedFreshness(app.feedHealth, groupId);
  const { focusGroup } = app;
  useEffect(() => {
    focusGroup(groupId);
    return () => focusGroup(null);
  }, [focusGroup, groupId]);
  const sample = isSample(groupId);
  useFeatures();
  const recurringOn = isEnabled('recurringExpenses');
  const guestLinksOn = isEnabled('guestLinks') && !isSample(groupId);
  const settlementOn = isEnabled('settlementRequests') && !isSample(groupId);
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  // The suggested payment a reminder is being written for; the sheet offers a few tones.
  const [remindFor, setRemindFor] = useState<TransferRow | null>(null);
  const [sheet, setSheet] = useState<'none' | 'more' | 'invite' | 'people' | 'remove' | 'add-person' | 'categories' | 'export' | 'activity' | 'requests' | 'transfer-owner' | 'rename' | 'recurring' | 'guest-links' | 'report'>('none');
  // Recurring expenses (roadmap G4): the template being edited (doc null = new) and the occurrence being added.
  const [template, setTemplate] = useState<{ view: RecurringView | null; seed?: EntryState } | null>(null);
  const [occurrence, setOccurrence] = useState<{ view: RecurringView; date: string } | null>(null);
  const [membership, setMembership] = useState<MembershipTarget | null>(null);
  const [optionBusy, setOptionBusy] = useState(false);
  // An error from a More-sheet option, shown inside the sheet rather than under it.
  const [optionError, setOptionError] = useState<string | null>(null);
  // The payment confirmation being answered from "Your next payment".
  const [respondBusy, setRespondBusy] = useState<string | null>(null);
  // The owner-confirm notice whose button was tapped once and now asks "Yes, confirm".
  const [ownerArmed, setOwnerArmed] = useState<string | null>(null);
  const [openExpense, setOpenExpense] = useState<string | null>(null);
  const [entryOpen, setEntryOpen] = useState(startScan || startAdd);
  const [addedManually, setAddedManually] = useState(false);
  const [shareEarlier, setShareEarlier] = useState<ParticipantDoc | null>(null);
  // "Changed membership" (spec 10.3): what changed, above the updated overview.
  // Its tone says what happened: done (good), waiting on someone (info), or failed (bad), so a failure never looks green.
  const [notice, setNoticeState] = useState<{ text: string; tone: 'good' | 'info' | 'bad' } | null>(null);
  const setNotice = (text: string | null, tone: 'good' | 'info' | 'bad' = 'good') => setNoticeState(text == null ? null : { text, tone });
  // Settlement requests a payment recorded here covers: they stay listed, marked as waiting, until the server closes them.
  const [covered, setCovered] = useState<ReadonlySet<string>>(new Set());
  // "Mark as paid": the suggested payment awaiting confirmation, and the repayment that can still be undone.
  const [repay, setRepay] = useState<TransferRow | null>(null);
  const [repayBusy, setRepayBusy] = useState(false);
  const [repayError, setRepayError] = useState<string | null>(null);
  // Incoming settlement requests for this group (settlementRequests). Informational: acting only opens the repayment confirmation.
  const [incoming, setIncoming] = useState<SettlementRequestView[]>([]);
  const requestOps = React.useRef(new Map<string, string>());
  const [undoable, setUndoable] = useState<{ expenseId: string } | null>(null);

  const { actions: cloudActions, uid: myUid } = app;
  const reloadRequests = React.useCallback(async () => {
    if (!settlementOn || !myUid) return;
    const r = await cloudActions.listSettlementRequests();
    if (r.ok) setIncoming(r.value.incoming.filter((x) => x.groupId === groupId));
  }, [settlementOn, myUid, cloudActions, groupId]);
  useEffect(() => {
    if (!settlementOn || !myUid) return;
    let live = true;
    void cloudActions.listSettlementRequests().then((r) => { if (live && r.ok) setIncoming(r.value.incoming.filter((x) => x.groupId === groupId)); });
    return () => { live = false; };
  }, [settlementOn, myUid, cloudActions, groupId]);
  // Coming back to the app (or tapping a request push) shows what arrived while it was in the background.
  useEffect(() => {
    if (!settlementOn) return;
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') void reloadRequests(); });
    return () => sub.remove();
  }, [settlementOn, reloadRequests]);

  const data = useLive(
    async (a) => {
      const uid = sample ? SAMPLE_UID : a.uid;
      if (!uid) return null;
      const raw = await a.groups.groupDetail(uid, groupId);
      if (!raw) return null;
      // Group-scoped labels, so two people with the same name can be told apart wherever money is assigned or shown. The
      // export gets the raw participants: its Name column is the raw name and it adds the labels in a column of its own.
      const detail = { ...raw, participants: withParticipantLabels(raw.participants) };
      const expenses = await a.repo.listExpenses(uid, groupId);
      const lastPayer = await a.groups.lastPayer(uid, groupId);
      const categoryContext = await a.repo.categoryContext(uid, groupId);
      const pendingChanges = await a.repo.pendingGroupChanges(uid, groupId);
      const categorySettings = await a.repo.listCategorySettings(uid, groupId);
      const people = await a.repo.listParticipants(uid, groupId);
      const operations = await a.repo.listOperations(uid);
      const whoDismissed = await a.groups.whoAskDismissed(uid, groupId);
      const recurring = recurringOn && !sample ? await a.repo.listRecurring(uid, groupId) : [];
      let dashboard = null;
      let needsUpdate = false;
      try {
        dashboard = await a.repo.groupDashboard(uid, groupId);
      } catch (e) {
        // An expense names a person whose record hasn't arrived yet: the
        // overview waits rather than showing wrong balances. An expense from a
        // newer app is never guessed at either.
        needsUpdate = e instanceof AllocationFailure && e.detail.code === 'UNSUPPORTED_SHAPE';
      }
      return { detail, rawParticipants: raw.participants, expenses, lastPayer, dashboard, needsUpdate, people, categoryContext, categorySettings, pendingChanges, operations, whoDismissed, recurring };
    },
    [groupId],
  );

  const d = data.value;
  const sharedGroup = !sample && app.cloudConfigured && !!d && d.detail.group.createdByUid !== LOCAL_UID && !d.detail.revoked;
  const requests = useRequests(groupId, sharedGroup);
  const claims = useClaims(groupId, sharedGroup);
  const today = d ? todayIn(d.detail.group.accountingTimeZone) : '';
  const ctx = useMemo<EntryContext | null>(
    () =>
      d
        ? {
            groupId,
            currencyCode: d.detail.group.groupCurrencyCode,
            accountingStartDate: d.detail.group.accountingStartDate,
            timeZone: d.detail.group.accountingTimeZone,
            participants: d.detail.participants,
            ...d.categoryContext,
          }
        : null,
    [d, groupId],
  );

  if (data.value === undefined && !data.error) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, padding: GUTTER, paddingTop: insets.top + 24 }}>
        <Skeleton testID="group-loading" />
      </View>
    );
  }
  if (!d || !ctx) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, padding: GUTTER, paddingTop: insets.top + 24, gap: 16 }}>
        <Heading level={2}>{tr("This group isn’t on this phone")}</Heading>
        <Body muted>{data.error ? data.error.message : tr("It may have been removed from this phone.")}</Body>
        <Button title={tr("Back to your groups")} onPress={goHome} />
        {data.error ? <Button title={tr("Try again")} tone="secondary" onPress={data.retry} testID="group-retry" /> : null}
      </View>
    );
  }

  const { detail, expenses, dashboard } = d;
  const g = detail.group;
  const active = detail.participants.filter((p) => p.isActive && !hasLeftGroup(p));
  const readOnly = detail.revoked || detail.role === 'viewer' || sample;
  const myParticipantId = detail.participants.find((p) => p.claimedByUid === app.uid)?.participantId ?? null;
  // Phone-only groups and samples never sync: a payment there counts straight away, nobody is asked to confirm it.
  const onServer = confirmsOnServer(groupId, g);
  // Someone the server can ask to confirm a payment: a person with an account, in a group shared in the cloud.
  const isLinked = (participantId: string) =>
    !sample && app.cloudConfigured && g.createdByUid !== LOCAL_UID && !!detail.participants.find((p) => p.participantId === participantId)?.claimedByUid;
  const feed = {
    participants: detail.participants,
    currencyCode: g.groupCurrencyCode,
    accountingStartDate: g.accountingStartDate,
    timeZone: g.accountingTimeZone,
    today,
    me: sample ? SAMPLE_UID : app.uid,
    categories: d.categoryContext.categories,
    onOpen: (v: ExpenseView) => setOpenExpense(v.expense.expenseId),
    onAdd: readOnly ? undefined : () => setEntryOpen(true),
  };
  // The overview above the expense rows ('top') and below them ('bottom'); only called once `dashboard` is set.
  const dashboardModel = dashboard
    ? buildDashboard(dashboard.summary, detail.participants, g.accountingStartDate, new Map(d.categoryContext.categories.map((c) => [c.categoryId, c.label])), d.expenses.filter((v) => !v.deleted).map((v) => v.expense), dashboard.waitingPayments)
    : null;
  const dashboardPart = (part: 'top' | 'bottom') => (
    <Dashboard
      part={part}
      groupName={g.name}
      model={dashboardModel!}
      currencyCode={g.groupCurrencyCode}
      today={today}
      pendingCount={dashboard!.pendingCount}
      onMarkPaid={readOnly || sample ? undefined : setRepay}
      onRequest={settlementOn && !readOnly ? sendRequest : undefined}
      onRemind={sample ? undefined : (x) => setRemindFor(x)}
      myParticipantId={myParticipantId}
      isLinked={isLinked}
      confirmations={readOnly ? [] : paymentConfirmations(requests.list, app.uid)}
      onRespond={readOnly ? undefined : (c, approve) => void respond(c, approve)}
      respondBusy={respondBusy}
      onShareEarlier={
        readOnly
          ? undefined
          : (id) => setShareEarlier(detail.participants.find((p) => p.participantId === id) ?? null)
      }
      actions={actionStrip}
    />
  );
  const status = dashboard ? groupStatus(d.pendingChanges.pendingCount, d.pendingChanges.attentionCount) : null;
  const selected: ExpenseView | undefined = expenses.find((v) => v.expense.expenseId === openExpense);
  const initialPayer = d.lastPayer && active.some((p) => p.participantId === d.lastPayer) ? d.lastPayer : null;
  const liveExpenses = expenses.filter((v) => !v.deleted).map((v) => v.expense);
  // What the report and export count as balances: the Overview's rule (payments awaiting confirmation held back).
  const balanceList = balanceExpenses(expenses, feed.me, detail.participants, onServer, detail.role === 'owner').expenses;
  // Shared in the cloud (not the sample, not a phone-only trip): it has members to account to.
  const shared = !sample && app.cloudConfigured && g.createdByUid !== LOCAL_UID;
  const dueCount = d.recurring.reduce((n, v) => n + v.due.length, 0);
  // Viewers can't claim a person, so they aren't asked; anyone is asked about an owner's proposal, which they can decline.
  // A viewer is never asked, but still sees an owner's proposal and the claim a person's invite filed for them.
  const askWho = shared && !detail.revoked && !!app.uid && (!!claims.myProposal || !!claims.myPending || (detail.role !== 'viewer' && !d.whoDismissed
    && !detail.participants.some((p) => p.claimedByUid === app.uid)));
  const isOwner = detail.role === 'owner' && !detail.revoked;
  // Coach hints wait for anything that needs action or confirms something just done.
  const coachClear = !notice && !dueCount && !askWho && !(isOwner && claims.waiting.length) && !incoming.length;

  // Opens the share sheet with a reminder. When the sender is the one owed and has saved payment handles that fit the
  // group's currency, the message also carries a pay link per method.
  async function remind(x: TransferRow, tone: ReminderTone) {
    const me = detail.participants.find((p) => p.claimedByUid === app.uid)?.participantId;
    const handles = me && x.toId === me ? await readPayHandles() : {};
    const note = g.name;
    const payLines = methodsFor(handles, g.groupCurrencyCode).map((m) =>
      tr("Pay via {0}: {1}", [payMethodLabel(m), payLink(m, handles[m]!, x.amountMinor, g.groupCurrencyCode, note, x.to)]));
    await Share.share({ message: reminderMessage(x, formatMoney(x.amountMinor, g.groupCurrencyCode), g.name, payLines, tone) }).catch(() => undefined);
  }

  // Sends the request through the server; a retry of the same suggestion reuses its operation id, so it is one request.
  async function sendRequest(x: TransferRow) {
    const key = `${x.fromId}|${x.toId}|${x.amountMinor}`;
    const operationId = requestOps.current.get(key) ?? app.deps.uuid();
    requestOps.current.set(key, operationId);
    const r = await app.actions.sendSettlementRequest(
      { groupId, fromParticipantId: x.fromId, toParticipantId: x.toId, amountMinor: x.amountMinor, currencyCode: g.groupCurrencyCode }, operationId);
    setNotice(r.ok
      ? rememberMessage("Request sent to {0}. It is only a reminder: balances change when a payment is recorded.", [x.from])
      : rememberMessage("Couldn't send the request to {0}. {1}", [x.from, cloudErrorMessage(r.code)]), r.ok ? 'info' : 'bad');
  }

  async function dismissRequest(id: string) {
    const r = await app.actions.dismissSettlementRequest(groupId, id);
    if (r.ok) setIncoming((list) => list.filter((x) => x.requestId !== id));
  }

  // Who has to confirm a payment before it counts (worker policy.ts): nobody when you record money you received; the receiver
  // when they have joined; a group owner in place of a receiver who hasn't (nobody when an owner records it).
  const confirmer = (x: TransferRow): 'none' | 'receiver' | 'owner' => {
    if (!onServer) return 'none';
    const claimed = detail.participants.find((p) => p.participantId === x.toId)?.claimedByUid;
    if (claimed) return claimed === app.uid ? 'none' : 'receiver';
    return detail.role === 'owner' ? 'none' : 'owner';
  };
  const repayRole = repay ? paymentRole(repay, myParticipantId, isLinked(repay.toId)) : null;

  async function recordRepayment() {
    if (!repay || !app.uid) return;
    setRepayBusy(true); setRepayError(null);
    try {
      const ids = newExpenseDraftIds(app.deps);
      const expense = {
        groupId, expenseId: ids.expenseId,
        ...repaymentFields({ from: repay.fromId, to: repay.toId, amountMinor: repay.amountMinor, currencyCode: g.groupCurrencyCode, date: today, note: tr("Repayment"), now: app.deps.now() }),
      };
      await app.repo.addExpense(app.uid, expense, ids.clientOperationId);
      setUndoable({ expenseId: ids.expenseId });
      // Only saved on this phone so far, and a payment someone else receives counts only once they confirm it (worker
      // approvals.ts), so neither the notice nor the requests claim it is done.
      const amount = formatMoney(repay.amountMinor, g.groupCurrencyCode);
      const who = confirmer(repay);
      setNotice(who === 'receiver'
        ? rememberMessage("Saved on this phone: {0} paid {1} {2}. {1} has to confirm it before it counts.", [repay.from, repay.to, amount])
        : who === 'owner'
        ? rememberMessage("Saved on this phone: {0} paid {1} {2}. {1} hasn't joined, so a group owner has to confirm it before it counts.", [repay.from, repay.to, amount])
        : rememberMessage("Saved on this phone: {0} paid {1} {2}.", [repay.from, repay.to, amount]), who === 'none' ? 'good' : 'info');
      // The server closes a request this payment covers once the payment is confirmed; until then it is shown as waiting.
      const coveredIds = incoming.filter((x) => x.fromParticipantId === repay.fromId && x.toParticipantId === repay.toId && x.amountMinor <= repay.amountMinor).map((x) => x.requestId);
      setCovered((s) => new Set([...s, ...coveredIds]));
      setRepay(null);
      app.changed(); app.sync();
    } catch (e) {
      setRepayError(errorMessage((e as Error).message));
    } finally { setRepayBusy(false); }
  }

  async function undoRepayment() {
    if (!undoable || !app.uid) return;
    const { expenseId } = undoable;
    setUndoable(null); setNotice(null); setCovered(new Set());
    try {
      await app.repo.deleteExpense(app.uid, groupId, expenseId, app.deps.uuid());
      app.changed(); app.sync();
    } catch (e) {
      setNotice(rememberMessage("Couldn't undo: {0}", [errorMessage((e as Error).message)]), 'bad');
    }
  }

  // Confirm received (approve) or Not received (reject) for a payment someone says they made to me.
  async function respond(c: PaymentConfirmation, approve: boolean) {
    if (respondBusy) return;
    setRespondBusy(c.requestId);
    const r = await app.actions.respondToRequest(c.requestId, approve);
    setRespondBusy(null);
    const amount = formatMoney(c.amountMinor, c.currencyCode ?? g.groupCurrencyCode);
    if (!r.ok) setNotice(rememberMessage("Couldn't answer {0}'s payment: {1}", [c.from, errorMessage(cloudErrorMessage(r.code))]), 'bad');
    // A successful answer is not a recorded payment: only 'approved' means the server applied it.
    else if (approve && r.value?.status === 'approved') setNotice(rememberMessage("Confirmed: {0} paid you {1}. Balances update once it syncs.", [c.from, amount]), 'good');
    else if (approve && r.value?.status === 'pending') setNotice(rememberMessage("Your answer is saved. {0}'s payment of {1} counts once everyone needed has answered.", [c.from, amount]), 'info');
    else if (approve) setNotice(rememberMessage("{0}'s payment of {1} wasn't recorded: the group changed since it was sent, or the request had closed. Balances are unchanged; ask them to record it again.", [c.from, amount]), 'bad');
    else setNotice(rememberMessage("Marked as not received. {0}'s payment of {1} won't count.", [c.from, amount]), 'info');
    await requests.reload();
    if (r.ok) { app.changed(); app.sync(); }
  }

  // An owner confirms a payment between two others whose receiver hasn't answered (ownerConfirmables).
  async function confirmAsOwner(c: OwnerConfirmable) {
    if (respondBusy) return;
    setRespondBusy(c.requestId);
    const r = await app.actions.confirmPaymentAsOwner(c.requestId);
    setRespondBusy(null); setOwnerArmed(null);
    const amount = formatMoney(c.amountMinor, c.currencyCode ?? g.groupCurrencyCode);
    if (!r.ok) setNotice(rememberMessage("Couldn't confirm {0}'s payment: {1}", [c.from, errorMessage(cloudErrorMessage(r.code))]), 'bad');
    else if (r.value?.status === 'approved') setNotice(rememberMessage("Confirmed for {0}: {1} paid them {2}. Balances update once it syncs.", [c.to, c.from, amount]), 'good');
    else setNotice(rememberMessage("{0}'s payment of {1} wasn't recorded: the group changed since it was sent, or the request had closed. Balances are unchanged.", [c.from, amount]), 'bad');
    await requests.reload();
    if (r.ok) { app.changed(); app.sync(); }
  }

  async function toggleApproval() {
    const next = !requests.list?.approvalRequired;
    setOptionBusy(true); setOptionError(null);
    const r = await app.actions.setApprovalRequired(groupId, next);
    setOptionBusy(false);
    // Shown in the More sheet, which is still open: a notice on the screen would sit behind it.
    if (!r.ok) return setOptionError(rememberMessage("Couldn't change that: {0}", [errorMessage(r.code)]));
    await requests.reload();
  }

  async function claimOwner() {
    setOptionBusy(true);
    const r = await app.actions.claimOwnership(groupId);
    setOptionBusy(false);
    setSheet('none');
    if (!r.ok) return setNotice(rememberMessage("Couldn't change that: {0}", [errorMessage(r.code)]), 'bad');
    setNotice(tr("Sent. The group can approve you as the new owner under Requests."), 'info');
    await requests.reload();
    app.changed();
  }

  // Balance and your next payment first; these shortcuts follow, quieter than either (UX_REFRESH_PLAN phase 1). Requests
  // stays filled while it needs your vote.
  const actionStrip = (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }} testID="group-shortcuts">
    <Button title={tr("People ({0})", [active.length])} icon="users" tone="quiet" size="sm" onPress={() => setSheet('people')} testID="view-people" />
    {!readOnly ? (
      <Button title={tr("Invite")} icon="userPlus" tone="quiet" size="sm" onPress={() => setSheet('invite')} testID="invite" />
    ) : null}
    {shared ? (
      <Button title={tr('Activity')} icon="clock" tone="quiet" size="sm" onPress={() => setSheet('activity')} testID="group-activity" />
    ) : null}
    {shared && !detail.revoked && requests.pending > 0 ? (
      <Button title={tr("Requests ({0})", [requests.pending])} tone={requests.needsVote ? 'primary' : 'quiet'} size="sm" onPress={() => setSheet('requests')} testID="group-requests" />
    ) : null}
  </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ExpenseFeed
        {...feed}
        // Until the people arrive there is no overview and no expense section, as before.
        views={dashboard || d.needsUpdate ? expenses : null}
        listProps={{
          contentContainerStyle: { padding: GUTTER, paddingTop: insets.top + 8, paddingBottom: insets.bottom + (readOnly ? 40 : 112) + keyboard },
          keyboardShouldPersistTaps: 'handled',
          testID: 'group',
        }}
        footer={dashboard ? dashboardPart('bottom') : null}
        header={<>
        <View style={{ gap: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, marginLeft: -space.sm }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr("Back to your groups")}
              onPress={goHome}
              testID="back"
              style={({ pressed }) => ({ minWidth: TOUCH, minHeight: TOUCH, paddingRight: space.sm, flexDirection: 'row', alignItems: 'center', opacity: pressed ? 0.7 : 1 })}
            >
              <Icon name="chevronLeft" color={t.accent} />
              <Text style={{ color: t.accent, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: weight.semibold }}>{tr("Back")}</Text>
            </Pressable>
            <View style={{ flex: 1 }} />
            <IconButton icon="more" accessibilityLabel={tr("More options for this group")} onPress={() => setSheet('more')} testID="group-more" />
          </View>
          <Heading level={1}>{g.name}</Heading>
          {sample ? <Notice tone="info">{tr("Local sample group. Read-only example; nothing is sent to the cloud.")}</Notice> : null}
          {isCloudSample(groupId) ? <CloudSampleNotice groupId={groupId} onDeleted={goHome} /> : null}
          {!sample && app.uid && app.cloudConfigured && !detail.revoked ? (
            <Body muted small testID="group-feed-freshness">
              {freshness.failed ? tr("Could not refresh · showing saved balances")
                : freshness.at !== null ? tr("Balances updated {0}", [new Date(freshness.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })])
                  : tr("Checking for balance updates…")}
            </Body>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <Body muted>{`${plural(active.length, 'person', 'people')} · ${g.groupCurrencyCode}`}</Body>
            {status && status.status !== 'SYNCED' ? <StatusBadge status={status.status} count={status.count} testID="group-status" /> : null}
          </View>
        </View>

        {notice ? (
          <Notice tone={notice.tone}>
            <Body small>{tr(notice.text)}</Body>
            {undoable ? <Button title={tr("Undo")} tone="quiet" onPress={() => void undoRepayment()} testID="notice-undo" /> : null}
            <Button title={tr("OK")} tone="quiet" onPress={() => { setNotice(null); setUndoable(null); }} testID="notice-ok" />
          </Notice>
        ) : null}

        {dueCount && !readOnly ? (
          <Notice tone="info">
            <Body small>{plural(dueCount, 'recurring expense due', 'recurring expenses due')}</Body>
            <Button title={tr("Review")} tone="secondary" size="sm" onPress={() => setSheet('recurring')} testID="recurring-due" />
          </Notice>
        ) : null}

        {askWho ? <WhoAreYou groupId={groupId} people={detail.participants} canAddPerson={!readOnly} claims={claims} /> : null}

        {isOwner && claims.waiting.length ? (
          <Notice tone="info">
            <Body small>{plural(claims.waiting.length, 'person is waiting for you to confirm who they are', 'people are waiting for you to confirm who they are')}</Body>
            <Button title={tr("Review")} tone="secondary" size="sm" onPress={() => setSheet('people')} testID="claims-review" />
          </Notice>
        ) : null}

        {isOwner && !readOnly ? ownerConfirmables(requests.list, app.uid, myParticipantId, app.deps.now()).map((c) => {
          const amount = formatMoney(c.amountMinor, c.currencyCode ?? g.groupCurrencyCode);
          const armed = ownerArmed === c.requestId;
          return (
            <Notice key={c.requestId} tone="info">
              <Body small>{armed
                ? tr("Confirm that {1} received {2} from {0}? It counts in balances, and {1} is told you confirmed it.", [c.from, c.to, amount])
                : tr("{0} says they paid {1} {2}. {1} hasn't answered in 2 days. As the owner you can confirm it for them.", [c.from, c.to, amount])}</Body>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Button title={armed ? tr("Yes, confirm") : tr("Confirm for {0}", [c.to])} tone="secondary" size="sm"
                  busy={respondBusy === c.requestId} disabled={!!respondBusy}
                  onPress={() => (armed ? void confirmAsOwner(c) : setOwnerArmed(c.requestId))} testID={`owner-confirm-${c.requestId}`} />
                {armed ? <Button title={tr("Cancel")} tone="quiet" size="sm" disabled={!!respondBusy} onPress={() => setOwnerArmed(null)} /> : null}
              </View>
            </Notice>
          );
        }) : null}

        {detail.revoked ? (
          <Notice tone="bad">
            <Body small>{tr("Your access to this group was removed. You can still read what this phone kept, but nothing can be changed.")}</Body>
            <Button title={tr("Remove from this phone")} tone="secondary" onPress={() => setSheet('remove')} />
          </Notice>
        ) : null}
        {detail.role === 'viewer' && !detail.revoked ? <Notice tone="info">{tr("You can view this group. Ask the organizer for an editor invite to add expenses.")}</Notice> : null}

        {incoming.length > 0 && !detail.revoked ? incoming.map((rq) => {
          const toName = detail.participants.find((p) => p.participantId === rq.toParticipantId)?.displayName ?? '';
          const fromName = detail.participants.find((p) => p.participantId === rq.fromParticipantId)?.displayName ?? '';
          const amount = formatMoney(rq.amountMinor, rq.currencyCode);
          const waiting = covered.has(rq.requestId);
          return (
            <Notice key={rq.requestId} tone="info">
              <Body small>{waiting
                ? tr("{0} asked for {1}. You recorded a payment for it; {0} has to confirm it before the request closes.", [toName, amount])
                : tr("{0} asked for {1}. This is only a request: nothing changes until a payment is recorded.", [toName, amount])}</Body>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {!readOnly && !waiting && rq.currencyCode === g.groupCurrencyCode ? (
                  <Button
                    title={tr("Record payment")} tone="secondary" size="sm"
                    onPress={() => setRepay({ fromId: rq.fromParticipantId, toId: rq.toParticipantId, from: fromName, to: toName, amountMinor: rq.amountMinor })}
                    testID={`request-act-${rq.requestId}`}
                  />
                ) : null}
                <Button title={tr("Dismiss")} tone="quiet" size="sm" onPress={() => void dismissRequest(rq.requestId)} testID={`request-dismiss-${rq.requestId}`} />
              </View>
            </Notice>
          );
        }) : null}

        <CoachHint
          id="firstExpense"
          text="Add what you paid for and MoniSplit works out who owes whom."
          when={coachClear && !readOnly && !entryOpen && !liveExpenses.length}
        />
        <CoachHint
          id="afterManual"
          text="Tip: share a payment screenshot to MoniSplit to add the next one faster."
          when={coachClear && !readOnly && !entryOpen && addedManually}
        />

        {dashboard ? (
          dashboardPart('top')
        ) : d.needsUpdate ? (
          <View style={{ gap: 12 }}>
            {actionStrip}
            <Notice tone="warn">{tr("This group has an expense from a newer version of MoniSplit. Update MoniSplit to see this group's balances.")}</Notice>
          </View>
        ) : (
          <>
            {actionStrip}
            <Notice tone="info">{tr("Getting the latest people for this group… The overview appears once they arrive.")}</Notice>
          </>
        )}
        </>}
      />
      {!readOnly && !entryOpen ? (
        <View style={{ paddingHorizontal: GUTTER, paddingTop: space.sm, paddingBottom: insets.bottom + space.sm, backgroundColor: t.bg, borderTopWidth: 1, borderTopColor: t.line }}>
          <Button title={tr("Add expense")} icon="plus" onPress={() => setEntryOpen(true)} testID="open-entry" />
        </View>
      ) : null}
      {!readOnly ? <EntryCard
        key={groupId}
        ctx={ctx}
        payers={active}
        expenses={expenses}
        today={today}
        initialPayerId={initialPayer}
        visible={entryOpen}
        startScan={startScan}
        draftKey={groupId}
        onClose={() => setEntryOpen(false)}
        onSaved={() => setAddedManually(true)}
      /> : null}

      <ConfirmSheet
        visible={repay !== null}
        testID="confirm-repayment"
        title={repayRole === 'ask' ? tr("Ask {0} to confirm?", [repay!.to]) : repayRole === 'receiver' ? tr("Confirm you received it?") : tr("Record this payment?")}
        tone="primary"
        message={!repay ? '' : repayRole === 'ask'
          ? tr("This sends {0} a request to confirm that {1} paid them {2}. Balances change once {0} confirms. You can undo it right after.", [repay.to, repay.from, formatMoney(repay.amountMinor, g.groupCurrencyCode)])
          : confirmer(repay) === 'receiver'
          ? tr("{0} paid {1} {2}. {1} has to confirm it before balances change. You can undo it right after.", [repay.from, repay.to, formatMoney(repay.amountMinor, g.groupCurrencyCode)])
          : confirmer(repay) === 'owner'
          ? tr("{0} paid {1} {2}. {1} hasn't joined, so a group owner has to confirm it before balances change. You can undo it right after.", [repay.from, repay.to, formatMoney(repay.amountMinor, g.groupCurrencyCode)])
          : tr("{0} paid {1} {2}. This updates everyone's balances. You can undo it right after, or delete it later.", [repay.from, repay.to, formatMoney(repay.amountMinor, g.groupCurrencyCode)])}
        confirmLabel={repayRole === 'ask' ? tr("Send request") : repayRole === 'receiver' ? tr("Confirm received") : tr("Record payment")}
        busy={repayBusy}
        onConfirm={() => void recordRepayment()}
        onCancel={() => { setRepay(null); setRepayError(null); }}
      >
        {repayError ? <Notice tone="bad">{repayError}</Notice> : null}
      </ConfirmSheet>
      {selected && isSettlement(selected.expense) ? (
        <RepaymentSheet
          key={selected.expense.expenseId}
          view={selected}
          participants={detail.participants}
          currencyCode={g.groupCurrencyCode}
          today={today}
          readOnly={readOnly}
          onClose={() => setOpenExpense(null)}
        />
      ) : selected ? (
        <ExpenseSheet
          key={selected.expense.expenseId}
          view={selected}
          ctx={ctx}
          payers={editorParticipants(detail.participants, selected.expense.expenseDate, g.accountingStartDate, selected.expense)}
          today={today}
          readOnly={readOnly}
          onClose={() => setOpenExpense(null)}
          onRepeat={recurringOn && !sample ? (seed) => { setOpenExpense(null); setTemplate({ view: null, seed }); } : undefined}
        />
      ) : null}
      <Sheet visible={!!remindFor} title={tr("Send a reminder")} onClose={() => setRemindFor(null)} testID="remind-sheet">
        {remindFor ? REMINDER_TONES.map((tone) => (
          <Button key={tone} title={reminderToneLabel(tone)} tone={tone === 'friendly' ? 'primary' : 'secondary'} testID={`remind-${tone}`}
            onPress={() => { const x = remindFor; setRemindFor(null); void remind(x, tone); }} />
        )) : null}
        {remindFor ? <Body muted selectable>{reminderMessage(remindFor, formatMoney(remindFor.amountMinor, g.groupCurrencyCode), g.name)}</Body> : null}
      </Sheet>
      <Sheet visible={sheet === 'more'} title={g.name} onClose={() => { setSheet('none'); setOptionError(null); }} testID="group-more-sheet">
        {optionError ? <Notice tone="bad"><Body small>{tr(optionError)}</Body></Notice> : null}
        {dashboardModel && dashboardModel.totalMinor > 0 ? (
          <Button title={tr("Open group report")} icon="receipt" tone="secondary" onPress={() => setSheet('report')} testID="open-report" />
        ) : null}
        {!readOnly ? (
          <Button title={tr("Add person")} icon="userPlus" tone="secondary" onPress={() => setSheet('add-person')} testID="add-person-open" />
        ) : null}
        <Button title={tr("Share and export")} icon="share" tone="secondary" testID="export-open" onPress={() => setSheet('export')} />
        {guestLinksOn && !readOnly ? (
          <Button title={tr("View-only report links")} icon="share" tone="secondary" testID="guest-links-open" onPress={() => setSheet('guest-links')} />
        ) : null}
        <Button title={tr("Manage categories")} icon="tag" tone="secondary" testID="manage-categories-open" onPress={() => setSheet('categories')} />
        {recurringOn && !sample ? (
          <Button title={tr("Recurring expenses")} icon="sync" tone="secondary" testID="recurring-open" onPress={() => setSheet('recurring')} />
        ) : null}
        {shared && !detail.revoked ? (
          <>
            <Button title={requests.pending ? tr("Requests ({0})", [requests.pending]) : tr("Requests")} icon="clock" tone="secondary" testID="requests-open" onPress={() => setSheet('requests')} />
            {detail.role === 'owner' ? (
              <>
                <Button
                  title={requests.list?.approvalRequired ? tr("Approval for edits and deletes: on") : tr("Approval for edits and deletes: off")}
                  tone="secondary" busy={optionBusy} testID="approval-toggle" onPress={() => void toggleApproval()}
                />
                <Body small muted>{tr("When on, deleting or changing an expense asks everyone else to approve first.")}</Body>
                <Button title={tr("Rename group")} tone="secondary" testID="rename-group-open" onPress={() => setSheet('rename')} />
                <Button title={tr("Make someone else owner")} tone="secondary" testID="transfer-owner-open" onPress={() => setSheet('transfer-owner')} />
              </>
            ) : (
              <Button title={tr("Take over as owner")} tone="secondary" busy={optionBusy} testID="claim-owner" onPress={() => void claimOwner()} />
            )}
            <Button title={tr("Leave group")} tone="danger" testID="leave-group" onPress={() => { setSheet('none'); setMembership({ uid: null, name: tr("You") }); }} />
          </>
        ) : null}
      </Sheet>
      {sheet === 'requests' ? <RequestsSheet requests={requests} currencyCode={g.groupCurrencyCode} onClose={() => setSheet('none')} onChanged={() => void requests.reload()} /> : null}
      {sheet === 'rename' ? <RenameGroupSheet groupId={groupId} currentName={g.name} onClose={() => setSheet('none')} onDone={(m) => { setSheet('none'); setNotice(m); }} /> : null}
      {sheet === 'transfer-owner' ? <TransferOwnerSheet groupId={groupId} people={detail.participants} onClose={() => setSheet('none')} onDone={(m) => { setSheet('none'); setNotice(m); app.changed(); }} /> : null}
      {membership ? (
        <MembershipSheet
          key={membership.uid ?? 'self'}
          groupId={groupId}
          role={detail.role}
          target={membership}
          onClose={() => { setMembership(null); void requests.reload(); }}
          onLeft={() => { setMembership(null); goHome(); }}
          onChanged={() => void requests.reload()}
          onOpenRequests={() => { setMembership(null); setSheet('requests'); }}
          onTransferOwnership={() => { setMembership(null); setSheet('transfer-owner'); }}
        />
      ) : null}
      {sheet === 'export' ? <ExportSheet snapshot={{ detail: { ...detail, participants: d.rawParticipants }, expenses, operations: d.operations, categories: new Map(d.categoryContext.categories.map(c => [c.categoryId, c.label])), asOf: app.deps.now(), sample, balances: balanceList }} guestGroupId={guestLinksOn && !readOnly ? groupId : undefined} isOwner={isOwner} onClose={() => setSheet('none')} /> : null}
      {dashboard ? (
        <ReportSheet
          visible={sheet === 'report'}
          onClose={() => setSheet('none')}
          currencyCode={g.groupCurrencyCode}
          accountingStartDate={g.accountingStartDate}
          today={today}
          participants={detail.participants}
          expenses={balanceList}
          customCategories={new Map(d.categoryContext.categories.map((c) => [c.categoryId, c.label]))}
        />
      ) : null}
      <ManageCategoriesSheet visible={sheet === 'categories'} groupId={groupId} settings={d.categorySettings} expenses={expenses} readOnly={readOnly} onClose={() => setSheet('none')} />
      {shared ? (
        <HistorySheet
          visible={sheet === 'activity'}
          groupId={groupId}
          title={tr('Activity')}
          ctx={{ me: app.uid, people: detail.participants, currencyCode: g.groupCurrencyCode, categories: d.categoryContext.categories }}
          expenses={expenses}
          canRestore={!readOnly}
          onClose={() => setSheet('none')}
        />
      ) : null}
      {recurringOn && !sample ? (
        <RecurringSheet
          visible={sheet === 'recurring'}
          groupId={groupId}
          views={d.recurring}
          today={today}
          readOnly={readOnly}
          onAdd={(view, date) => { setSheet('none'); setOccurrence({ view, date }); }}
          onEdit={(view) => { setSheet('none'); setTemplate({ view }); }}
          onClose={() => setSheet('none')}
        />
      ) : null}
      {template && !readOnly ? (
        <TemplateSheet
          ctx={ctx}
          payers={active}
          today={today}
          initialPayerId={initialPayer}
          template={template.view?.doc ?? null}
          seed={template.seed}
          onClose={() => { setTemplate(null); setSheet('recurring'); }}
          onSaved={(message) => { setTemplate(null); setSheet('recurring'); setNotice(message); }}
        />
      ) : null}
      {occurrence && !readOnly ? (
        <EntryCard
          key={`${occurrence.view.doc.recurringId}-${occurrence.date}`}
          ctx={ctx}
          payers={active}
          expenses={expenses}
          today={today}
          initialPayerId={occurrence.view.doc.payerParticipantId}
          initialState={entryFromTemplate(occurrence.view.doc, occurrence.date, g.groupCurrencyCode)}
          expenseId={occurrenceExpenseId(occurrence.view.doc.recurringId, occurrence.date)}
          title={tr("Add {0} for {1}", [occurrence.view.doc.description, dateLabel(occurrence.date)])}
          onClose={() => setOccurrence(null)}
          onSaved={() => { setNotice(rememberMessage("Added “{0}” for {1}.", [occurrence.view.doc.description, dateLabel(occurrence.date)])); setOccurrence(null); }}
        />
      ) : null}
      {guestLinksOn && !readOnly ? <GuestLinkSheet visible={sheet === 'guest-links'} groupId={groupId} groupName={g.name} isOwner={isOwner} onClose={() => setSheet('none')} /> : null}
      <InviteSheet visible={sheet === 'invite'} groupId={groupId} groupName={g.name} onClose={() => setSheet('none')} />
      <PeopleSheet
        visible={sheet === 'people' && !shareEarlier}
        groupId={groupId}
        groupName={g.name}
        people={d.people}
        accountingStartDate={g.accountingStartDate}
        today={today}
        timeZone={g.accountingTimeZone}
        readOnly={readOnly}
        isOwner={isOwner}
        claims={claims}
        onRemove={(uid, name) => { setSheet('none'); setMembership({ uid, name }); }}
        canLink={shared && !detail.revoked}
        onShareEarlier={setShareEarlier}
        onAddPerson={() => setSheet('add-person')}
        onClose={() => setSheet('none')}
      />
      <AddPersonSheet
        visible={sheet === 'add-person'}
        groupId={groupId}
        people={d.rawParticipants}
        expenses={liveExpenses}
        accountingStartDate={g.accountingStartDate}
        currencyCode={g.groupCurrencyCode}
        today={today}
        onSaved={setNotice}
        onClose={() => setSheet('none')}
      />
      <ShareEarlierSheet
        groupId={groupId}
        person={shareEarlier}
        people={detail.participants}
        expenses={liveExpenses}
        accountingStartDate={g.accountingStartDate}
        currencyCode={g.groupCurrencyCode}
        onDone={(message) => {
          setShareEarlier(null);
          setSheet('none');
          setNotice(message);
        }}
        onCancel={() => setShareEarlier(null)}
      />
      <RemoveFromPhone
        group={sheet === 'remove' ? { groupId, name: g.name, revoked: detail.revoked } : null}
        onRemoved={() => {
          setSheet('none');
          goHome();
        }}
        onCancel={() => setSheet('none')}
      />
    </View>
  );
}
