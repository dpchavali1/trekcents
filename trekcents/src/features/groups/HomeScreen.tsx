import { BrandMark } from '../../components/BrandMark';
import { tr } from '../../i18n/index';
import { MONISPLIT_COPY } from '../../brand';
// A sample trip from an older version still shows (reached from its card); new phones aren't offered one (sign-in first).
import { isSample, SAMPLE_UID } from '../../data/sample';
import { isCloudSample } from '../../data/sampleGroup';
import { cloudErrorMessage } from '../../data/session';
import { isEnabled } from '../../config/features';
import { useFeatures } from '../../config/useFeatures';
import { readDefaultCurrency } from '../settings/defaultCurrency';
import { readRecentGroup, writeRecentGroup } from '../../share/state';
// Home (spec 2.2, 2.3): the first of the two top-level screens. Everything
// else here opens as a sheet.
import { router } from 'expo-router';
import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Chip, ChipRow, Field, Heading, IconButton, LoadError, Notice, Skeleton } from '../../components/ui';
import type { HomeGroupCard } from '../../data/groups';
import { todayIn } from '../../domain/dates';
import { GUTTER, radius, space, useTheme } from '../../theme';
import { useAppData, useLive } from '../app/AppData';
import { useFeedFreshness } from '../app/useFeedFreshness';
import { plural } from '../format';
import { CreateGroupSheet } from './CreateGroupSheet';
import { GroupCard } from './GroupCard';
import { JoinSheet } from './JoinSheet';
import { SettingsSheet } from '../settings/SettingsSheet';
import { PersonalSpendingSheet } from '../dashboard/PersonalSpendingSheet';
import { RemoveFromPhone } from './RemoveFromPhone';
import { WhatsNewCard } from '../app/WhatsNewCard';
import { UpdateBanner } from '../app/UpdateBanner';
import { CoachHint } from '../app/CoachHint';
import { TipCard } from '../app/TipCard';

type Open = { kind: 'none' } | { kind: 'create' } | { kind: 'join'; text?: string } | { kind: 'options'; card: HomeGroupCard } | { kind: 'remove'; card: HomeGroupCard } | { kind: 'settings'; help?: string } | { kind: 'capture' } | { kind: 'spending' };

export function HomeScreen({ joinToken }: { joinToken?: string }) {
  const app = useAppData();
  const feed = useFeedFreshness(app.feedHealth, null);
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
      currencyCode, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, youName: tr("You"), groupName: tr("Sample group"),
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
  const hasGroup = all.some((c) => !c.revoked && !isSample(c.groupId));
  const scanTargets = [...activeAll].sort((a, b) => Number(b.pinned) - Number(a.pinned)).filter((c) => !c.revoked && c.role !== 'viewer' && !isSample(c.groupId));
  // One destination for Scan bill and Enter manually, never a silent default: the only group, else the one picked here,
  // else the group last added to (preselected and named on the Scan button), else nothing until the person picks one.
  const [destId, setDestId] = useState<string | null>(null);
  const recent = useLive(async (a) => (a.uid ? readRecentGroup(a.uid) : null), []);
  const dest = scanTargets.length === 1 ? scanTargets[0] : scanTargets.find((c) => c.groupId === (destId ?? recent.value));
  const addIn = (groupId: string, mode: 'scan' | 'add') => {
    close();
    if (app.uid) void writeRecentGroup(app.uid, groupId);
    router.push({ pathname: '/group/[id]', params: mode === 'scan' ? { id: groupId, scan: '1' } : { id: groupId, add: '1' } });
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
        contentContainerStyle={{ padding: GUTTER, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32, gap: space.lg }}
        testID="home"
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <BrandMark size={36} />
          <View style={{ flex: 1 }}>
            <Heading level={1}>MoniSplit</Heading>
          </View>
          <IconButton icon="settings" accessibilityLabel={tr("Settings")} onPress={() => setOpen({ kind: 'settings' })} testID="settings" />
        </View>

        <UpdateBanner />
        <WhatsNewCard />
        <TipCard today={today} when={hasGroup && !cards.error} onShowHelp={(help) => setOpen({ kind: 'settings', help })} />

        {/* One primary action. With no group yet, "Create your first group" below is the primary one instead. */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
          <Button title={tr("Add expense")} icon="plus" tone={hasGroup ? 'primary' : 'secondary'} onPress={() => setOpen({ kind: 'capture' })} style={{ flexGrow: 1, flexBasis: 140 }} testID="capture" />
          {pending > 0 ? <Button title={tr("Inbox ({0})", [pending])} tone="secondary" onPress={openInbox} style={{ flexGrow: 1, flexBasis: 140 }} testID="home-inbox" /> : null}
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
          <Button title={tr("New group")} icon="plus" tone="secondary" size="sm" onPress={() => setOpen({ kind: 'create' })} style={{ flexGrow: 1, flexBasis: 120 }} testID="new-group" />
          <Button title={tr("Join with code")} tone="secondary" size="sm" onPress={() => setOpen({ kind: 'join' })} style={{ flexGrow: 1, flexBasis: 120 }} testID="join-group" />
          {hasGroup ? (
            <Button title={tr("My spending")} tone="quiet" size="sm" onPress={() => setOpen({ kind: 'spending' })} style={{ flexGrow: 1, flexBasis: 120 }} testID="my-spending" />
          ) : null}
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', paddingTop: space.sm }}>
          <Heading level={2}>{tr("Your groups")}</Heading>
          {list.length ? <Body muted small>{plural(list.length, 'group')}</Body> : null}
        </View>

        {app.uid && app.cloudConfigured && (
          <Body muted small testID="home-feed-freshness">
            {feed.failed ? tr("Could not refresh · showing saved groups")
              : feed.at !== null ? tr("Group list updated {0}", [new Date(feed.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })])
                : tr("Checking for group updates…")}
          </Body>
        )}
        {searchable ? (
          <Field label={tr("Search groups")} value={query} onChangeText={setQuery} placeholder={tr("Group name")} autoCapitalize="none" autoCorrect={false} returnKeyType="search" testID="group-search" />
        ) : null}
        {searchable && needle && !list.length && !archivedList.length ? <Body muted>{tr("No groups match “{0}”.", [query.trim()])}</Body> : null}
        <CoachHint id="firstGroup" text="Tap your group to add expenses and invite friends." when={!cards.error && list.some((c) => !c.revoked && !isSample(c.groupId))} />
        {cards.error ? <LoadError message={tr("Couldn't read your groups: {0}", [cards.error.message])} onRetry={cards.retry} testID="groups-error" /> : null}
        {cards.value === undefined && !cards.error ? <Skeleton testID="groups-loading" /> : null}
        {cards.value && !all.length ? (
          <View style={{ gap: 6, padding: space.lg, borderRadius: radius.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: t.line }}>
            <Body>{tr("No groups on this phone yet.")}</Body>
            <Body muted small>{tr(MONISPLIT_COPY.promise)}</Body>
            <Body muted small>{tr("Start one for a trip, a shared home or any cost you share, or join with the invite link a friend sent you.")}</Body>
            <Button title={tr("Create your first group")} icon="plus" onPress={() => setOpen({ kind: 'create' })} testID="empty-new-group" />
          </View>
        ) : null}
        {offerSample && !list.length ? <Button title={tr("Try with a sample group")} tone="secondary" onPress={trySample} busy={sampleBusy} testID="try-sample" /> : null}
        {sampleBusy && list.length ? <View testID="sample-making"><Notice tone="info">{tr("Making your sample group…")}</Notice></View> : null}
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

      {open.kind === 'settings' ? <SettingsSheet onClose={close} helpEntry={open.help} onTrySample={offerSample && !sampleBusy ? () => { close(); void trySample(); } : undefined} /> : null}
      {open.kind === 'spending' ? <PersonalSpendingSheet onClose={close} /> : null}

      {open.kind === 'capture' ? (
        <Sheet visible title={tr("Add expense")} onClose={close} testID="capture-menu">
          <Body muted>{tr("Nothing is added to a group until you review it and tap Add expense.")}</Body>
          {!scanTargets.length ? (
            <>
              <Notice tone="info">{activeAll.some((c) => !c.revoked && !isSample(c.groupId))
                ? tr("You can only view your groups, so there is none to add an expense to.")
                : tr("Create or join a group first, then you can add an expense to it.")}</Notice>
              {/* Not a dead end: the way to a group is right here. */}
              <Button title={tr("New group")} icon="plus" onPress={() => setOpen({ kind: 'create' })} testID="capture-new-group" />
              <Button title={tr("Join with code")} tone="secondary" onPress={() => setOpen({ kind: 'join' })} testID="capture-join" />
            </>
          ) : (
            <>
              {scanTargets.length === 1 ? (
                <Body testID="capture-dest">{tr("Adds to {0}", [scanTargets[0].name])}</Body>
              ) : (
                <View style={{ gap: space.sm }}>
                  <Body>{tr("Add to which group?")}</Body>
                  <ChipRow>
                    {scanTargets.map((c) => (
                      <Chip key={c.groupId} label={c.name} selected={c.groupId === dest?.groupId} onPress={() => setDestId(c.groupId)} testID={`capture-dest-${c.groupId}`} />
                    ))}
                  </ChipRow>
                </View>
              )}
              {/* With several groups the button names where the bill goes, so it never lands somewhere unseen. */}
              <Button title={dest && scanTargets.length > 1 ? tr("Scan bill into {0}", [dest.name]) : tr("Scan bill")} disabled={!dest} onPress={() => dest && addIn(dest.groupId, 'scan')} testID="capture-scan" />
              <Button title={tr("Enter manually")} tone="secondary" disabled={!dest} onPress={() => dest && addIn(dest.groupId, 'add')} testID="capture-manual" />
            </>
          )}
          <Button title={tr("Paste transaction")} tone="secondary" onPress={openPaste} testID="capture-paste" />
          <Button title={tr("Review Inbox")} tone="quiet" onPress={openInbox} testID="capture-inbox" />
        </Sheet>
      ) : null}
    </View>
  );
}
