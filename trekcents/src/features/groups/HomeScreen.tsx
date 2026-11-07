import { BrandMark } from '../../components/BrandMark';
import { tr } from '../../i18n/index';
// A sample trip from an older version still shows (reached from its card); new phones aren't offered one (sign-in first).
import { isSample, SAMPLE_UID } from '../../data/sample';
import { isCloudSample } from '../../data/sampleGroup';
import { cloudErrorMessage } from '../../data/session';
import { isEnabled } from '../../config/features';
import { useFeatures } from '../../config/useFeatures';
import { readDefaultCurrency } from '../settings/defaultCurrency';
// Home (spec 2.2, 2.3): the first of the two top-level screens. Everything
// else here opens as a sheet.
import { router } from 'expo-router';
import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Field, Heading, IconButton, Notice } from '../../components/ui';
import type { HomeGroupCard } from '../../data/groups';
import { todayIn } from '../../domain/dates';
import { GUTTER, radius, space, useTheme } from '../../theme';
import { useAppData, useLive } from '../app/AppData';
import { plural } from '../format';
import { CreateGroupSheet } from './CreateGroupSheet';
import { GroupCard } from './GroupCard';
import { JoinSheet } from './JoinSheet';
import { SettingsSheet } from '../settings/SettingsSheet';
import { PersonalSpendingSheet } from '../dashboard/PersonalSpendingSheet';
import { RemoveFromPhone } from './RemoveFromPhone';
import { WhatsNewCard } from '../app/WhatsNewCard';
import { CoachHint } from '../app/CoachHint';

type Open = { kind: 'none' } | { kind: 'create' } | { kind: 'join'; text?: string } | { kind: 'options'; card: HomeGroupCard } | { kind: 'remove'; card: HomeGroupCard } | { kind: 'settings' } | { kind: 'capture' } | { kind: 'spending' };

export function HomeScreen({ joinToken }: { joinToken?: string }) {
  const app = useAppData();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState<Open>(joinToken ? { kind: 'join', text: joinToken } : { kind: 'none' });
  const cards = useLive(async (a) => {
    const [local, account] = await Promise.all([
      a.groups.homeCards(SAMPLE_UID),
      a.uid && a.uid !== SAMPLE_UID ? a.groups.homeCards(a.uid) : Promise.resolve([]),
    ]);
    return [...local, ...account.filter((card) => !local.some((sample) => sample.groupId === card.groupId))];
  }, []);
  // Items saved for later; shown only when there are some.
  const inboxCount = useLive(async (a) => (a.uid ? a.captures.count(a.uid) : 0), []);
  const pending = inboxCount.value ?? 0;
  const [showArchived, setShowArchived] = useState(false);
  const [query, setQuery] = useState('');
  useFeatures();
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const today = todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone);

  // A new invite link while Home is open: the route remounts this screen
  // (key = token in src/app/index.tsx), so `open` starts from it again.

  const all = cards.value ?? [];
  // Search by name once the list is long enough to need it; Array.sort is stable, so pinned-first keeps the data order.
  const needle = query.trim().toLowerCase();
  const matches = (c: HomeGroupCard) => !needle || c.name.toLowerCase().includes(needle);
  const activeAll = all.filter((c) => !c.archived);
  const list = activeAll.filter(matches).sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const archivedList = all.filter((c) => c.archived && matches(c));
  const searchable = activeAll.length > 4;
  const close = () => setOpen({ kind: 'none' });
  async function trySample() {
    setSampleBusy(true);
    setSampleError(null);
    const currencyCode = await readDefaultCurrency().catch(() => 'INR');
    const r = await app.actions.createSampleGroup({
      currencyCode, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, youName: tr("You"), groupName: tr("Sample trip"),
    });
    setSampleBusy(false);
    if (!r.ok) { setSampleError(cloudErrorMessage(r.code)); return; }
    app.adoptUid(r.value.uid);
    app.changed();
    openGroup(r.value.groupId);
  }
  async function deleteSample(card: HomeGroupCard) {
    setSampleBusy(true);
    setSampleError(null);
    const r = await app.actions.deleteSampleGroup(card.groupId);
    setSampleBusy(false);
    if (!r.ok) { setSampleError(cloudErrorMessage(r.code)); return; }
    app.changed();
    close();
  }
  const offerSample = isEnabled('sampleGroup') && app.cloudConfigured && !all.some((c) => isCloudSample(c.groupId));

  // Scan bill needs a group to add to: the existing scan sheet lives in that group's Add expense.
  // From every active group, not the searched list: typing in Home search must not change where a bill can go.
  const scanTargets = [...activeAll].sort((a, b) => Number(b.pinned) - Number(a.pinned)).filter((c) => !c.revoked && c.role !== 'viewer' && !isSample(c.groupId));
  const scanIn = (groupId: string) => {
    close();
    router.push({ pathname: '/group/[id]', params: { id: groupId, scan: '1' } });
  };
  const openPaste = () => {
    close();
    router.push('/paste');
  };
  const openInbox = () => {
    close();
    router.push('/inbox');
  };

  const openGroup = (groupId: string) => {
    close();
    router.push({ pathname: '/group/[id]', params: { id: groupId } });
  };
  // A revoked group can't be opened, archived or not; its options sheet explains why.
  const openCard = (card: HomeGroupCard) => (card.revoked ? setOpen({ kind: 'options', card }) : openGroup(card.groupId));

  const setArchived =async (card: HomeGroupCard, archived: boolean) => {
    const uid = isSample(card.groupId) ? SAMPLE_UID : app.uid;
    if (!uid) return;
    await app.groups.setArchived(uid, card.groupId, archived);
    app.changed();
    close();
  };

  const setPinned = async (card: HomeGroupCard, pinned: boolean) => {
    const uid = isSample(card.groupId) ? SAMPLE_UID : app.uid;
    if (!uid) return;
    await app.groups.setPinned(uid, card.groupId, pinned);
    app.changed();
    close();
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView
        contentContainerStyle={{ padding: GUTTER, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32, gap: 16 }}
        testID="home"
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <BrandMark size={36} />
          <View style={{ flex: 1 }}>
            <Heading level={1}>MoniSplit</Heading>
          </View>
          <IconButton icon="settings" accessibilityLabel={tr("Settings")} onPress={() => setOpen({ kind: 'settings' })} testID="settings" />
        </View>

        <WhatsNewCard />

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Button title={tr("Capture")} icon="plus" onPress={() => setOpen({ kind: 'capture' })} style={{ flexGrow: 1, flexBasis: 140 }} testID="capture" />
          {pending > 0 ? <Button title={tr("Inbox ({0})", [pending])} tone="secondary" onPress={openInbox} style={{ flexGrow: 1, flexBasis: 140 }} testID="home-inbox" /> : null}
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Button title={tr("New group")} icon="plus" size="sm" onPress={() => setOpen({ kind: 'create' })} style={{ flexGrow: 1, flexBasis: 140 }} testID="new-group" />
          <Button title={tr("Join with code")} tone="secondary" size="sm" onPress={() => setOpen({ kind: 'join' })} style={{ flexGrow: 1, flexBasis: 140 }} testID="join-group" />
        </View>

        {all.some((c) => !c.revoked && !isSample(c.groupId)) ? (
          <Button title={tr("My spending")} tone="secondary" size="sm" onPress={() => setOpen({ kind: 'spending' })} testID="my-spending" />
        ) : null}

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', paddingTop: space.sm }}>
          <Heading level={2}>{tr("Your groups")}</Heading>
          {list.length ? <Body muted small>{plural(list.length, 'group')}</Body> : null}
        </View>

        {searchable ? (
          <Field label={tr("Search groups")} value={query} onChangeText={setQuery} placeholder={tr("Group name")} autoCapitalize="none" autoCorrect={false} returnKeyType="search" testID="group-search" />
        ) : null}
        {searchable && needle && !list.length && !archivedList.length ? <Body muted>{tr("No groups match “{0}”.", [query.trim()])}</Body> : null}
        <CoachHint id="firstGroup" text="Tap your group to add expenses and invite friends." when={!cards.error && list.some((c) => !c.revoked && !isSample(c.groupId))} />
        {cards.error ? <Notice tone="bad">{tr("Couldn't read your groups: {0}", [cards.error.message])}</Notice> : null}
        {cards.value && !all.length ? (
          <View style={{ gap: 6, padding: space.lg, borderRadius: radius.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: t.line }}>
            <Body>{tr("No groups on this phone yet.")}</Body>
            <Body muted small>{tr("Shared expenses, without the work.")}</Body>
            <Body muted small>{tr("Start one for your next trip, or join with the invite link a friend sent you.")}</Body>
            <Button title={tr("Create your first group")} icon="plus" onPress={() => setOpen({ kind: 'create' })} testID="empty-new-group" />
          </View>
        ) : null}
        {offerSample && !list.length ? <Button title={tr("Try with a sample group")} tone="secondary" onPress={trySample} busy={sampleBusy} testID="try-sample" /> : null}
        {sampleError && open.kind !== 'options' ? <Notice tone="bad">{sampleError}</Notice> : null}
        {list.map((card) => (
          <GroupCard
            key={card.groupId}
            card={card}
            today={today}
            onOpen={() => openCard(card)}
            onOptions={() => setOpen({ kind: 'options', card })}
          />
        ))}

        {archivedList.length ? (
          <>
            <Button
              title={showArchived ? tr("Hide archived ({0})", [String(archivedList.length)]) : tr("Show archived ({0})", [String(archivedList.length)])}
              tone="quiet"
              onPress={() => setShowArchived((v) => !v)}
              testID="toggle-archived"
            />
            {showArchived
              ? archivedList.map((card) => (
                  <GroupCard key={card.groupId} card={card} today={today} onOpen={() => openCard(card)} onOptions={() => setOpen({ kind: 'options', card })} />
                ))
              : null}
          </>
        ) : null}

        {!app.cloudConfigured ? <Notice tone="info">{tr("Groups are saved on this phone only. Sharing and joining groups needs a cloud account, which this build doesn’t have yet.")}</Notice> : null}
      </ScrollView>

      <CreateGroupSheet visible={open.kind === 'create'} onClose={close} onCreated={openGroup} />
      <JoinSheet key={open.kind === 'join' ? `join:${open.text ?? ''}` : 'join'} visible={open.kind === 'join'} initialText={open.kind === 'join' ? open.text : undefined} onClose={close} onJoined={openGroup} />

      {open.kind === 'options' ? (
        <Sheet visible title={open.card.name} onClose={close} testID="group-options">
          {open.card.revoked ? (
            <Notice tone="bad">{tr("Your access to this group was removed, so it can’t be opened or changed from this phone. Remove the copy kept here when you’re ready.")}</Notice>
          ) : (
            <Button title={tr("Open group")} onPress={() => openGroup(open.card.groupId)} testID="options-open" />
          )}
          {open.card.revoked || open.card.archived ? null : (
            <Button title={open.card.pinned ? tr("Unpin from top") : tr("Pin to top")} tone="secondary" onPress={() => setPinned(open.card, !open.card.pinned)} testID="options-pin" />
          )}
          <Button
            title={open.card.archived ? tr("Unarchive group") : tr("Archive group")}
            tone="secondary"
            onPress={() => setArchived(open.card, !open.card.archived)}
            testID="options-archive"
          />
          <Button title={tr("Remove from this phone")} tone="secondary" onPress={() => setOpen({ kind: 'remove', card: open.card })} testID="options-remove" />
          {isCloudSample(open.card.groupId) ? (
            <>
              <Button title={tr("Delete sample group")} tone="secondary" onPress={() => deleteSample(open.card)} busy={sampleBusy} testID="options-delete-sample" />
              <Body muted small>{tr("This sample is only yours. Deleting it removes it from the server and this phone.")}</Body>
              {sampleError ? <Notice tone="bad">{sampleError}</Notice> : null}
            </>
          ) : null}
          <Body muted small>{tr("Archiving hides the group from your main list on this phone. Nothing is deleted.")}</Body>
          <Body muted small>{tr("Removing only affects this phone. It doesn’t delete the group or leave it for anyone else.")}</Body>
        </Sheet>
      ) : null}

      <RemoveFromPhone group={open.kind === 'remove' ? open.card : null} onRemoved={close} onCancel={close} />

      {open.kind === 'settings' ? <SettingsSheet onClose={close} /> : null}
      {open.kind === 'spending' ? <PersonalSpendingSheet onClose={close} /> : null}

      {open.kind === 'capture' ? (
        <Sheet visible title={tr("Capture")} onClose={close} testID="capture-menu">
          <Body muted>{tr("Nothing is added to a group until you review it and tap Add expense.")}</Body>
          {scanTargets.length === 0 ? (
            <Notice tone="info">{activeAll.some((c) => !c.revoked && !isSample(c.groupId))
              ? tr("You can only view your groups, so there is none to scan a bill into.")
              : tr("Create or join a group first, then you can scan a bill into it.")}</Notice>
          ) : scanTargets.length === 1 ? (
            <Button title={tr("Scan bill")} onPress={() => scanIn(scanTargets[0].groupId)} testID="capture-scan" />
          ) : (
            <>
              <Body>{tr("Scan a bill into which group?")}</Body>
              {scanTargets.map((c) => <Button key={c.groupId} title={c.name} tone="secondary" onPress={() => scanIn(c.groupId)} testID={`capture-scan-${c.groupId}`} />)}
            </>
          )}
          <Button title={tr("Paste transaction")} tone="secondary" onPress={openPaste} testID="capture-paste" />
          <Button title={tr("Review Inbox")} tone="secondary" onPress={openInbox} testID="capture-inbox" />
        </Sheet>
      ) : null}
    </View>
  );
}
