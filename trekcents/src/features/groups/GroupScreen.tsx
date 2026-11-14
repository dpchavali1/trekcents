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
import { announce, Body, Button, Chip, ChipRow, Heading, IconButton, ListGroup, ListRow, LoadError, Notice, Skeleton } from '../../components/ui';
import { useHideAmounts } from './hideAmounts';
import type { ExpenseView, RecurringView } from '../../data/repo';
import { todayIn } from '../../domain/dates';
import { GUTTER, TOUCH, type as fontSize, leading, space, useTheme, weight } from '../../theme';
import { useAppData, useLive } from '../app/AppData';
import { useFeedFreshness } from '../app/useFeedFreshness';
import { buildDashboard, paymentRole, reminderMessage, reminderPayLines, reminderToneLabel, REMINDER_TONES, type ReminderTone, type TransferRow } from '../dashboard/dashboardModel';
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
import { methodsFor, settlingMethods, type PayHandles } from '../../domain/payLinks';
import { PayHandlesForm } from '../settings/PayHandlesForm';
import { readPayHandles } from '../settings/payHandles';
import { readDefaultCurrency } from '../settings/defaultCurrency';
import { AddExpenseFab, FAB_CLEARANCE } from './AddExpenseFab';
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
import { EditDescriptionSheet } from './EditDescriptionSheet';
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
import { NeedsAttention, type AttentionItem } from './NeedsAttention';

export function goHome() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

// "Back" at the top of the group screen, also while it loads or can't be opened, so there is always a way out.
function BackRow({ children }: { children?: React.ReactNode }) {
  const t = useTheme();
  return (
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
      {children}
    </View>
  );
}

// A read that failed for lack of a connection, as opposed to anything else; neither shows the raw error text.
const looksOffline = (e: Error) => /network|offline|fetch|timed? ?out|connection/i.test(e.message);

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
  // The phone's default currency (Settings): the header names the group's currency only when it differs.
  const [defaultCurrency, setDefaultCurrency] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void readDefaultCurrency().then((c) => { if (live) setDefaultCurrency(c); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  // The suggested payment a reminder is being written for. ux H6: the sheet previews the message in the chosen tone
  // (Friendly first) and can open Payment details in place when I am owed and have none saved.
  const [remindFor, setRemindFor] = useState<TransferRow | null>(null);
  const [remindTone, setRemindTone] = useState<ReminderTone>('friendly');
  const [remindSetup, setRemindSetup] = useState(false);
  // The pay handles saved on this phone, read when the reminder sheet opens so its preview shows the pay lines it sends;
  // null until read, so the "Add your UPI ID" nudge does not flash for someone who has one.
  const [remindHandles, setRemindHandles] = useState<PayHandles | null>(null);
  useEffect(() => {
    if (!remindFor) return;
    let live = true;
    void readPayHandles().then((h) => { if (live) setRemindHandles(h); }).catch(() => { if (live) setRemindHandles({}); });
    return () => { live = false; };
  }, [remindFor]);
  // "Take over as owner" asks once more before it sends the request.
  const [claimArmed, setClaimArmed] = useState(false);
  const [sheet, setSheet] = useState<'none' | 'more' | 'invite' | 'people' | 'remove' | 'add-person' | 'categories' | 'export' | 'activity' | 'requests' | 'transfer-owner' | 'rename' | 'description' | 'recurring' | 'guest-links' | 'report'>('none');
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
  // Home's "Hide amounts" covers this screen too (owner decision 11-12); toggling here changes it for Home as well.
  const [hideAmounts, setHideAmounts] = useHideAmounts();
  const toggleHide = () => {
    const next = !hideAmounts;
    setHideAmounts(next);
    announce(next ? tr("Amounts hidden") : tr("Amounts shown"));
  };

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
      <View style={{ flex: 1, backgroundColor: t.bg, padding: GUTTER, paddingTop: insets.top + 8, gap: space.md }}>
        <BackRow />
        <Skeleton testID="group-loading" />
      </View>
    );
  }
  // A read that failed is not a missing group: it says so, offers Try again, and never shows the raw error. Only a group
  // this phone doesn't have is "not on this phone".
  if (!d || !ctx) {
    const failed = !d && data.error;
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, padding: GUTTER, paddingTop: insets.top + 8, gap: 16 }}>
        <BackRow />
        {failed ? (
          <>
            <Heading level={2}>{tr("Couldn't open this group")}</Heading>
            <LoadError
              message={looksOffline(failed) ? tr("Check your connection, then try again.") : tr("Something went wrong reading this group on this phone. Try again.")}
              onRetry={data.retry}
              testID="group-error"
            />
          </>
        ) : (
          <>
            <Heading level={2}>{tr("This group isn’t on this phone")}</Heading>
            <Body muted>{tr("It may have been removed from this phone.")}</Body>
          </>
        )}
        <Button title={tr("Back to your groups")} tone={failed ? 'secondary' : 'primary'} onPress={goHome} />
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
    onInvite: readOnly || active.length > 1 ? undefined : () => setSheet('invite'),
    hideAmounts,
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
      onRemind={sample ? undefined : (x) => { setRemindTone('friendly'); setRemindSetup(false); setRemindHandles(null); setRemindFor(x); }}
      myParticipantId={myParticipantId}
      hideAmounts={hideAmounts}
      onToggleHide={toggleHide}
      isLinked={isLinked}
      confirmations={readOnly ? [] : paymentConfirmations(requests.list, app.uid)}
      onRespond={readOnly ? undefined : (c, approve) => void respond(c, approve)}
      respondBusy={respondBusy}
      onShareEarlier={
        readOnly
          ? undefined
          : (id) => setShareEarlier(detail.participants.find((p) => p.participantId === id) ?? null)
      }
      attention={attention}
      empty={!d.expenses.some((v) => !v.deleted)}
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
  // Owner of a shared group, or anyone on a phone-only group (always its owner). Not the samples.
  const canDescribe = !sample && !isCloudSample(groupId) && !detail.revoked && detail.role === 'owner' && (shared || g.createdByUid === LOCAL_UID);
  const dueCount = d.recurring.reduce((n, v) => n + v.due.length, 0);
  // Viewers can't claim a person, so they aren't asked; anyone is asked about an owner's proposal, which they can decline.
  // A viewer is never asked, but still sees an owner's proposal and the claim a person's invite filed for them.
  const askWho = shared && !detail.revoked && !!app.uid && (!!claims.myProposal || !!claims.myPending || (detail.role !== 'viewer' && !d.whoDismissed
    && !detail.participants.some((p) => p.claimedByUid === app.uid)));
  const isOwner = detail.role === 'owner' && !detail.revoked;
  // Coach hints wait for anything that needs action or confirms something just done.
  const coachClear = !notice && !dueCount && !askWho && !(isOwner && claims.waiting.length) && !incoming.length;

  // The reminder text. When the sender is the one owed and has saved payment handles that fit the group's currency, it
  // also carries a pay line per method, UPI first for rupees, with the UPI ID in plain text (reminderPayLines).
  const reminderText = (x: TransferRow, tone: ReminderTone, handles: PayHandles) => {
    const payLines = myParticipantId && x.toId === myParticipantId ? reminderPayLines(handles, x, g.groupCurrencyCode, g.name) : [];
    return reminderMessage(x, formatMoney(x.amountMinor, g.groupCurrencyCode), g.name, payLines, tone);
  };
  // Opens the share sheet with a reminder; the handles are read again so a change made meanwhile is sent.
  async function remind(x: TransferRow, tone: ReminderTone) {
    const handles = await readPayHandles().catch(() => ({}));
    await Share.share({ message: reminderText(x, tone, handles) }).catch(() => setNotice(tr("Couldn't open sharing on this phone. Try again."), 'bad'));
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
      : rememberMessage("Couldn't send the request to {0}. {1}", [x.from, cloudErrorMessage(r.code, r.reason)]), r.ok ? 'info' : 'bad');
  }

  async function dismissRequest(id: string) {
    const r = await app.actions.dismissSettlementRequest(groupId, id);
    if (r.ok) setIncoming((list) => list.filter((x) => x.requestId !== id));
    else setNotice(rememberMessage("Couldn't dismiss it. {0}", [errorMessage(cloudErrorMessage(r.code, r.reason))]), 'bad');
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
      // approvals.ts), so neither the notice nor the requests claim it is done. ux M3: the sheet already explained who
      // confirms and the waiting row keeps the full sentence, so the notice is one line next to Undo.
      const amount = formatMoney(repay.amountMinor, g.groupCurrencyCode);
      const who = confirmer(repay);
      setNotice(who === 'receiver'
        ? rememberMessage("Waiting for {0} to confirm", [repay.to])
        : who === 'owner'
        ? rememberMessage("Waiting for a group owner to confirm")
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
    if (!r.ok) setNotice(rememberMessage("Couldn't answer {0}'s payment: {1}", [c.from, errorMessage(cloudErrorMessage(r.code, r.reason))]), 'bad');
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
    if (!r.ok) setNotice(rememberMessage("Couldn't confirm {0}'s payment: {1}", [c.from, errorMessage(cloudErrorMessage(r.code, r.reason))]), 'bad');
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
    if (!r.ok) return setOptionError(rememberMessage("Couldn't change that: {0}", [errorMessage(cloudErrorMessage(r.code, r.reason))]));
    await requests.reload();
  }

  async function claimOwner() {
    setOptionBusy(true);
    const r = await app.actions.claimOwnership(groupId);
    setOptionBusy(false);
    setClaimArmed(false);
    setSheet('none');
    if (!r.ok) return setNotice(rememberMessage("Couldn't change that: {0}", [errorMessage(cloudErrorMessage(r.code, r.reason))]), 'bad');
    setNotice(tr("Sent. The group can approve you as the new owner under Requests."), 'info');
    await requests.reload();
    app.changed();
  }

  // Everything that waits on this account, as one card under the balance and "Your next payment" (design review H2),
  // most urgent first: who you are (it unlocks your balance), payments only an owner can still confirm, money someone asked
  // you for, people waiting to be confirmed, then recurring costs due. Each keeps its own buttons.
  const attentionItems: AttentionItem[] = [];
  if (askWho) attentionItems.push({ key: 'who', node: <WhoAreYou groupId={groupId} people={detail.participants} canAddPerson={!readOnly} claims={claims} isOwner={isOwner} bare /> });
  if (isOwner && !readOnly) {
    for (const c of ownerConfirmables(requests.list, app.uid, myParticipantId, app.deps.now())) {
      const amount = formatMoney(c.amountMinor, c.currencyCode ?? g.groupCurrencyCode);
      const armed = ownerArmed === c.requestId;
      attentionItems.push({ key: `owner-${c.requestId}`, node: (
        <>
          <Body small>{armed
            ? tr("Confirm that {1} received {2} from {0}? It counts in balances, and {1} is told you confirmed it.", [c.from, c.to, amount])
            : tr("{0} says they paid {1} {2}. {1} hasn't answered in 2 days. As the owner you can confirm it for them.", [c.from, c.to, amount])}</Body>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button title={armed ? tr("Yes, confirm") : tr("Confirm for {0}", [c.to])} tone="secondary" size="sm"
              busy={respondBusy === c.requestId} disabled={!!respondBusy}
              onPress={() => (armed ? void confirmAsOwner(c) : setOwnerArmed(c.requestId))} testID={`owner-confirm-${c.requestId}`} />
            {armed ? <Button title={tr("Cancel")} tone="quiet" size="sm" disabled={!!respondBusy} onPress={() => setOwnerArmed(null)} /> : null}
          </View>
        </>
      ) });
    }
  }
  if (!detail.revoked) {
    for (const rq of incoming) {
      const toName = detail.participants.find((p) => p.participantId === rq.toParticipantId)?.displayName ?? '';
      const fromName = detail.participants.find((p) => p.participantId === rq.fromParticipantId)?.displayName ?? '';
      const amount = formatMoney(rq.amountMinor, rq.currencyCode);
      const waiting = covered.has(rq.requestId);
      attentionItems.push({ key: `request-${rq.requestId}`, node: (
        <>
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
        </>
      ) });
    }
  }
  if (isOwner && claims.waiting.length) {
    attentionItems.push({ key: 'claims', node: (
      <>
        <Body small>{plural(claims.waiting.length, 'person is waiting for you to confirm who they are', 'people are waiting for you to confirm who they are')}</Body>
        <View style={{ flexDirection: 'row' }}>
          <Button title={tr("Review")} tone="secondary" size="sm" onPress={() => setSheet('people')} testID="claims-review" />
        </View>
      </>
    ) });
  }
  if (dueCount && !readOnly) {
    attentionItems.push({ key: 'recurring', node: (
      <>
        <Body small>{plural(dueCount, 'recurring expense due', 'recurring expenses due')}</Body>
        <View style={{ flexDirection: 'row' }}>
          <Button title={tr("Review")} tone="secondary" size="sm" onPress={() => setSheet('recurring')} testID="recurring-due" />
        </View>
      </>
    ) });
  }
  const attention = (
    <>
      <NeedsAttention items={attentionItems} />
      {/* No "first expense" coach: the empty list already offers Add the first expense (ux M5). */}
      <CoachHint
        id="afterManual"
        text="Tip: share a payment screenshot to MoniSplit to add the next one faster."
        when={coachClear && !readOnly && !entryOpen && addedManually}
      />
    </>
  );

  // A payment to confirm is already asked in "Your next payment", so it alone doesn't make Requests the loud button too.
  const votesBeyondPayments = requests.needsVote > (readOnly ? 0 : paymentConfirmations(requests.list, app.uid).length);

  // Balance and your next payment first; these shortcuts follow as Home's dense chips (ui #7). Requests is a selected
  // chip while it needs your vote, like Home's Inbox chip: the floating Add expense stays the only filled button (ui #4).
  const actionStrip = (
  <View testID="group-shortcuts">
    <ChipRow>
      <Chip dense label={tr("People ({0})", [active.length])} icon="users" onPress={() => setSheet('people')} testID="view-people" />
      {!readOnly ? (
        <Chip dense label={tr("Invite")} icon="userPlus" onPress={() => setSheet('invite')} testID="invite" />
      ) : null}
      {shared ? (
        <Chip dense label={tr('Activity')} icon="clock" onPress={() => setSheet('activity')} testID="group-activity" />
      ) : null}
      {shared && !detail.revoked && requests.pending > 0 ? (
        <Chip dense label={tr("Requests ({0})", [requests.pending])} icon="flag" keepIcon selected={votesBeyondPayments} onPress={() => setSheet('requests')} testID="group-requests" />
      ) : null}
    </ChipRow>
  </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ExpenseFeed
        {...feed}
        // Until the people arrive there is no overview and no expense section, as before.
        views={dashboard || d.needsUpdate ? expenses : null}
        listProps={{
          contentContainerStyle: { padding: GUTTER, paddingTop: insets.top + 8, paddingBottom: insets.bottom + (readOnly ? 40 : FAB_CLEARANCE) + keyboard },
          keyboardShouldPersistTaps: 'handled',
          testID: 'group',
        }}
        footer={dashboard ? dashboardPart('bottom') : null}
        header={<>
        <View style={{ gap: space.sm }}>
          <BackRow>
            <IconButton icon="more" accessibilityLabel={tr("More options for this group")} onPress={() => setSheet('more')} testID="group-more" />
          </BackRow>
          <Heading level={1}>{g.name}</Heading>
          {g.description ? <Body muted testID="group-description">{g.description}</Body> : null}
          {sample ? <Notice tone="info">{tr("Local sample group. Read-only example; nothing is sent to the cloud.")}</Notice> : null}
          {isCloudSample(groupId) ? <CloudSampleNotice groupId={groupId} onDeleted={goHome} /> : null}
          {/* Like Home: freshness is said only when a refresh failed (ui #8, ux M1b). */}
          {!sample && app.uid && app.cloudConfigured && !detail.revoked && freshness.failed ? (
            <Notice tone="warn"><Body small testID="group-feed-freshness">{tr("Could not refresh · showing saved balances")}</Body></Notice>
          ) : null}
          {/* The people count is in the balance and the People chip; the currency only when it isn't the usual one (ux M1c). */}
          {(defaultCurrency !== null && g.groupCurrencyCode !== defaultCurrency) || (status && status.status !== 'SYNCED') ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md }}>
              {defaultCurrency !== null && g.groupCurrencyCode !== defaultCurrency ? <Body muted testID="group-currency">{g.groupCurrencyCode}</Body> : null}
              {status && status.status !== 'SYNCED' ? <StatusBadge status={status.status} count={status.count} testID="group-status" /> : null}
            </View>
          ) : null}
          {detail.role === 'viewer' && !detail.revoked ? <Body muted small>{tr("You can view this group. Ask the organizer for an editor invite to add expenses.")}</Body> : null}
        </View>

        {notice ? (
          <Notice tone={notice.tone}>
            <Body small>{tr(notice.text)}</Body>
            {/* ui #5: one row of quiet small buttons, Undo first (ux M3). */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm }}>
              {undoable ? <Button title={tr("Undo")} tone="quiet" size="sm" onPress={() => void undoRepayment()} testID="notice-undo" /> : null}
              <Button title={tr("OK")} tone="quiet" size="sm" onPress={() => { setNotice(null); setUndoable(null); }} testID="notice-ok" />
            </View>
          </Notice>
        ) : null}

        {detail.revoked ? (
          <Notice tone="bad">
            <Body small>{tr("Your access to this group was removed. You can still read what this phone kept, but nothing can be changed.")}</Body>
            <Button title={tr("Remove from this phone")} tone="dangerQuiet" onPress={() => setSheet('remove')} />
          </Notice>
        ) : null}

        {dashboard ? (
          dashboardPart('top')
        ) : (
          <View style={{ gap: space.md }}>
            {attention}
            {actionStrip}
            {d.needsUpdate
              ? <Notice tone="warn">{tr("This group has an expense from a newer version of MoniSplit. Update MoniSplit to see this group's balances.")}</Notice>
              : <Notice tone="info">{tr("Getting the latest people for this group… The overview appears once they arrive.")}</Notice>}
          </View>
        )}
        </>}
      />
      {/* Home's floating button, not a bottom bar (owner decision 11-12, ui #4). */}
      {!readOnly && !entryOpen ? <AddExpenseFab bottom={insets.bottom + space.lg} onPress={() => setEntryOpen(true)} testID="open-entry" /> : null}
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
          onDone={(message) => setNotice(message, 'good')}
          onRepeat={recurringOn && !sample ? (seed) => { setOpenExpense(null); setTemplate({ view: null, seed }); } : undefined}
        />
      ) : null}
      <Sheet visible={!!remindFor} title={tr("Send a reminder")} onClose={() => setRemindFor(null)} testID="remind-sheet">
        {remindFor && remindSetup ? <>
          <PayHandlesForm onSaved={(h) => { setRemindHandles(h); setRemindSetup(false); }} />
          <Button title={tr("Back to reminder")} tone="quiet" onPress={() => setRemindSetup(false)} testID="remind-back" />
        </> : remindFor ? <>
          <ChipRow>
            {REMINDER_TONES.map((tone) => (
              <Chip key={tone} label={reminderToneLabel(tone)} selected={remindTone === tone} onPress={() => setRemindTone(tone)} testID={`remind-tone-${tone}`} />
            ))}
          </ChipRow>
          <Body muted selectable testID="remind-preview">{reminderText(remindFor, remindTone, remindHandles ?? {})}</Body>
          {/* Pay details stay on this phone (owner decision); this only says the reminder would be more useful with them. */}
          {remindHandles && myParticipantId && remindFor.toId === myParticipantId
            && !methodsFor(remindHandles, g.groupCurrencyCode).length && settlingMethods(g.groupCurrencyCode).length ? (
            <View testID="remind-pay-nudge">
              <Notice tone="info">
                <Body small>{g.groupCurrencyCode === 'INR' ? tr("Add your UPI ID so friends can pay in one tap.") : tr("Add your payment details so friends can pay in one tap.")}</Body>
                <Button title={tr("Add payment details")} tone="secondary" size="sm" onPress={() => setRemindSetup(true)} testID="remind-add-pay" />
              </Notice>
            </View>
          ) : null}
          <Button title={tr("Send reminder")} onPress={() => { const x = remindFor; const tone = remindTone; setRemindFor(null); void remind(x, tone); }} testID="remind-send" />
        </> : null}
      </Sheet>
      <Sheet visible={sheet === 'more'} title={g.name} onClose={() => { setSheet('none'); setOptionError(null); setClaimArmed(false); }} testID="group-more-sheet">
        {optionError ? <Notice tone="bad"><Body small>{tr(optionError)}</Body></Notice> : null}
        {/* Grouped by what each option is about (design review M6); ownership and leaving come last, apart from the rest. */}
        <ListGroup title={tr("Money and reports")}>
          {dashboardModel && dashboardModel.totalMinor > 0 ? (
            <ListRow label={tr("Open group report")} icon="receipt" onPress={() => setSheet('report')} testID="open-report" />
          ) : null}
          <ListRow label={tr("Share and export")} icon="share" testID="export-open" onPress={() => setSheet('export')} />
          {guestLinksOn && !readOnly ? (
            <ListRow label={tr("View-only report links")} icon="share" testID="guest-links-open" onPress={() => setSheet('guest-links')} />
          ) : null}
          {recurringOn && !sample ? (
            <ListRow label={tr("Recurring expenses")} icon="sync" testID="recurring-open" onPress={() => setSheet('recurring')} />
          ) : null}
        </ListGroup>
        <ListGroup title={tr("People")}>
          {!readOnly ? (
            <ListRow label={tr("Add person")} icon="userPlus" onPress={() => setSheet('add-person')} testID="add-person-open" />
          ) : null}
          {/* While requests are open the group screen has its own Requests button; this one stays for the history. */}
          {shared && !detail.revoked && !requests.pending ? (
            <ListRow label={tr("Requests")} icon="clock" testID="requests-open" onPress={() => setSheet('requests')} />
          ) : null}
        </ListGroup>
        <ListGroup title={tr("Group settings")}>
          <ListRow label={tr("Manage categories")} icon="tag" testID="manage-categories-open" onPress={() => setSheet('categories')} />
          {shared && !detail.revoked && detail.role === 'owner' ? (
            <ListRow
              label={requests.list?.approvalRequired ? tr("Approval for edits and deletes: on") : tr("Approval for edits and deletes: off")}
              description={tr("When on, deleting or changing an expense asks everyone else to approve first.")}
              busy={optionBusy} testID="approval-toggle" onPress={() => void toggleApproval()}
            />
          ) : null}
          {shared && !detail.revoked && detail.role === 'owner' ? (
            <ListRow label={tr("Rename group")} testID="rename-group-open" onPress={() => setSheet('rename')} />
          ) : null}
          {canDescribe ? (
            <ListRow label={g.description ? tr("Edit description") : tr("Add a description")} testID="edit-description-open" onPress={() => setSheet('description')} />
          ) : null}
        </ListGroup>
        {shared && !detail.revoked ? (
          <ListGroup title={tr("Ownership and leaving")}>
            {detail.role === 'owner' ? (
              <ListRow label={tr("Make someone else owner")} testID="transfer-owner-open" onPress={() => setSheet('transfer-owner')} />
            ) : (
              <ListRow label={tr("Take over as owner")} busy={optionBusy} testID="claim-owner" onPress={() => setClaimArmed(true)} />
            )}
            <ListRow label={tr("Leave group")} tone="danger" testID="leave-group" onPress={() => { setSheet('none'); setClaimArmed(false); setMembership({ uid: null, name: tr("You") }); }} />
          </ListGroup>
        ) : null}
        {claimArmed && shared && !detail.revoked && detail.role !== 'owner' ? (
          <Notice tone="info">
            <Body small>{tr("Ask the group to make you an owner? The others approve it under Requests; nothing changes until they do.")}</Body>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Button title={tr("Send request")} size="sm" busy={optionBusy} onPress={() => void claimOwner()} testID="claim-owner-confirm" />
              <Button title={tr("Cancel")} tone="quiet" size="sm" disabled={optionBusy} onPress={() => setClaimArmed(false)} testID="claim-owner-cancel" />
            </View>
          </Notice>
        ) : null}
      </Sheet>
      {sheet === 'requests' ? <RequestsSheet requests={requests} currencyCode={g.groupCurrencyCode} onClose={() => setSheet('none')} onChanged={() => void requests.reload()} /> : null}
      {sheet === 'description' ? <EditDescriptionSheet groupId={groupId} current={g.description ?? null} shared={shared} onClose={() => setSheet('none')} onDone={(m) => { setSheet('none'); setNotice(m); }} /> : null}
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
      {sheet === 'export' ? <ExportSheet snapshot={{ detail: { ...detail, participants: d.rawParticipants }, expenses, operations: d.operations, categories: new Map(d.categoryContext.categories.map(c => [c.categoryId, c.label])), asOf: app.deps.now(), sample, balances: balanceList }} guestGroupId={guestLinksOn && !readOnly && isOwner ? groupId : undefined} isOwner={isOwner} onClose={() => setSheet('none')} /> : null}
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
      <InviteSheet
        visible={sheet === 'invite'} groupId={groupId} groupName={g.name}
        people={isOwner && !readOnly && shared && !detail.revoked
          ? withParticipantLabels(d.people.map((v) => v.participant)).filter((p) => p.isActive && !p.claimedByUid && !hasLeftGroup(p) && d.people.find((v) => v.participant.participantId === p.participantId)?.status === 'SYNCED')
          : []}
        onClose={() => setSheet('none')} />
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
