// Group (spec 2.2, 2.4): the second and last top-level screen. Entry card
// first, then the overview; everything else is a sheet. No tabs.
import { ManageCategoriesSheet } from '../categories/ManageCategoriesSheet';
import { router } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { groupStatus, StatusBadge } from '../../components/StatusBadge';
import { Body, Button, Heading, Notice } from '../../components/ui';
import type { ExpenseView } from '../../data/repo';
import { todayIn } from '../../domain/dates';
import { GUTTER, TOUCH, type as fontSize, useTheme } from '../../theme';
import { useLive } from '../app/AppData';
import { buildDashboard } from '../dashboard/dashboardModel';
import { Dashboard } from '../dashboard/Dashboard';
import { EntryCard } from '../expenses/EntryCard';
import { ExpenseList } from '../expenses/ExpenseList';
import { ExpenseSheet } from '../expenses/ExpenseSheet';
import type { EntryContext } from '../expenses/entryForm';
import { plural } from '../format';
import type { ParticipantDoc } from '../../domain/schema';
import { AddPersonSheet } from './AddPersonSheet';
import { InviteSheet } from './InviteSheet';
import { PeopleSheet } from './PeopleSheet';
import { RemoveFromPhone } from './RemoveFromPhone';
import { ShareEarlierSheet } from './ShareEarlierSheet';

export function goHome() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

export function GroupScreen({ groupId }: { groupId: string }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<'none' | 'invite' | 'people' | 'remove' | 'add-person' | 'categories'>('none');
  const [openExpense, setOpenExpense] = useState<string | null>(null);
  const [shareEarlier, setShareEarlier] = useState<ParticipantDoc | null>(null);
  // "Changed membership" (spec 10.3): what changed, above the updated overview.
  const [notice, setNotice] = useState<string | null>(null);

  const data = useLive(
    async (a) => {
      if (!a.uid) return null;
      const detail = await a.groups.groupDetail(a.uid, groupId);
      if (!detail) return null;
      const expenses = await a.repo.listExpenses(a.uid, groupId);
      const lastPayer = await a.groups.lastPayer(a.uid, groupId);
      const categoryContext = await a.repo.categoryContext(a.uid, groupId);
      const pendingChanges = await a.repo.pendingGroupChanges(a.uid, groupId);
      const categorySettings = await a.repo.listCategorySettings(a.uid, groupId);
      const people = await a.repo.listParticipants(a.uid, groupId);
      let dashboard = null;
      try {
        dashboard = await a.repo.groupDashboard(a.uid, groupId);
      } catch {
        // An expense names a person whose record hasn't arrived yet: the
        // overview waits rather than showing wrong balances.
      }
      return { detail, expenses, lastPayer, dashboard, people, categoryContext, categorySettings, pendingChanges };
    },
    [groupId],
  );

  const d = data.value;
  const today = d ? todayIn(d.detail.group.accountingTimeZone) : '';
  const ctx = useMemo<EntryContext | null>(
    () =>
      d
        ? {
            groupId,
            currencyCode: d.detail.group.groupCurrencyCode,
            accountingStartDate: d.detail.group.accountingStartDate,
            participants: d.detail.participants,
            ...d.categoryContext,
          }
        : null,
    [d, groupId],
  );

  if (data.value === undefined && !data.error) {
    return <View style={{ flex: 1, backgroundColor: t.bg }} />;
  }
  if (!d || !ctx) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, padding: GUTTER, paddingTop: insets.top + 24, gap: 16 }}>
        <Heading level={2}>This group isn’t on this phone</Heading>
        <Body muted>{data.error ? data.error.message : 'It may have been removed from this phone.'}</Body>
        <Button title="Back to your groups" onPress={goHome} />
      </View>
    );
  }

  const { detail, expenses, dashboard } = d;
  const g = detail.group;
  const active = detail.participants.filter((p) => p.isActive);
  const status = dashboard ? groupStatus(d.pendingChanges.pendingCount, d.pendingChanges.attentionCount) : null;
  const readOnly = detail.revoked || detail.role === 'viewer';
  const selected: ExpenseView | undefined = expenses.find((v) => v.expense.expenseId === openExpense);
  const initialPayer = d.lastPayer && active.some((p) => p.participantId === d.lastPayer) ? d.lastPayer : null;
  const liveExpenses = expenses.filter((v) => !v.deleted).map((v) => v.expense);

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView
        contentContainerStyle={{ padding: GUTTER, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 40, gap: 16 }}
        keyboardShouldPersistTaps="handled"
        testID="group"
      >
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to your groups"
              onPress={goHome}
              testID="back"
              style={{ minWidth: TOUCH, minHeight: TOUCH, justifyContent: 'center' }}
            >
              <Text style={{ color: t.accent, fontSize: fontSize.body, fontWeight: '700' }}>‹ Back</Text>
            </Pressable>
            <View style={{ flex: 1 }} />
            {!readOnly ? (
              <Button title="Invite" tone="secondary" onPress={() => setSheet('invite')} testID="invite" />
            ) : null}
          </View>
          <Heading level={1}>{g.name}</Heading>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <Body muted>{`${plural(active.length, 'person', 'people')} · ${g.groupCurrencyCode}`}</Body>
            {status ? <StatusBadge status={status.status} count={status.count} testID="group-status" /> : null}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {!readOnly ? (
              <Button title="+ Add person" tone="secondary" onPress={() => setSheet('add-person')} style={{ flexGrow: 1 }} testID="add-person-open" />
            ) : null}
            <Button title={`View people (${active.length})`} tone="secondary" onPress={() => setSheet('people')} style={{ flexGrow: 1 }} testID="view-people" />
          </View>
          <Button title="Manage categories" tone="quiet" testID="manage-categories-open" onPress={() => setSheet('categories')} />
        </View>

        {notice ? (
          <Notice tone="good">
            <Body small>{notice}</Body>
            <Button title="OK" tone="quiet" onPress={() => setNotice(null)} testID="notice-ok" />
          </Notice>
        ) : null}

        {detail.revoked ? (
          <Notice tone="bad">
            <Body small>Your access to this group was removed. You can still read what this phone kept, but nothing can be changed.</Body>
            <Button title="Remove from this phone" tone="secondary" onPress={() => setSheet('remove')} />
          </Notice>
        ) : null}

        <EntryCard
          key={groupId}
          ctx={ctx}
          payers={active}
          expenses={expenses}
          today={today}
          initialPayerId={initialPayer}
          readOnly={readOnly}
        />

        {dashboard ? (
          <Dashboard
            model={buildDashboard(dashboard.summary, detail.participants, g.accountingStartDate, new Map(d.categoryContext.categories.map((c) => [c.categoryId, c.label])))}
            currencyCode={g.groupCurrencyCode}
            today={today}
            pendingCount={dashboard.pendingCount}
            onShareEarlier={
              readOnly
                ? undefined
                : (id) => setShareEarlier(detail.participants.find((p) => p.participantId === id) ?? null)
            }
            expenses={
              <ExpenseList
                views={expenses}
                participants={detail.participants}
                currencyCode={g.groupCurrencyCode}
                today={today}
                onOpen={(v) => setOpenExpense(v.expense.expenseId)}
              />
            }
          />
        ) : (
          <Notice tone="info">Getting the latest people for this group… The overview appears once they arrive.</Notice>
        )}
      </ScrollView>

      {selected ? (
        <ExpenseSheet
          key={selected.expense.expenseId}
          view={selected}
          ctx={ctx}
          payers={active}
          today={today}
          readOnly={readOnly}
          onClose={() => setOpenExpense(null)}
        />
      ) : null}
      <ManageCategoriesSheet visible={sheet === 'categories'} groupId={groupId} settings={d.categorySettings} expenses={expenses} readOnly={readOnly} onClose={() => setSheet('none')} />
      <InviteSheet visible={sheet === 'invite'} groupId={groupId} groupName={g.name} onClose={() => setSheet('none')} />
      <PeopleSheet
        visible={sheet === 'people' && !shareEarlier}
        groupId={groupId}
        people={d.people}
        accountingStartDate={g.accountingStartDate}
        today={today}
        readOnly={readOnly}
        onShareEarlier={setShareEarlier}
        onAddPerson={() => setSheet('add-person')}
        onClose={() => setSheet('none')}
      />
      <AddPersonSheet
        visible={sheet === 'add-person'}
        groupId={groupId}
        people={detail.participants}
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
