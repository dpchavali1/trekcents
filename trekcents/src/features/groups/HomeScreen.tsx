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
import React, { useEffect, useState } from 'react';
import { Animated, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { Icon } from '../../components/Icon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Sheet } from '../../components/Sheet';
import { announce, Body, Button, Chip, ChipRow, Field, Heading, IconButton, LoadError, Notice, Skeleton, usePressScale } from '../../components/ui';
import type { HomeGroupCard } from '../../data/groups';
import { todayIn } from '../../domain/dates';
import { type as fontSize, GUTTER, leading, radius, space, useFontScale, useTheme, weight } from '../../theme';
import { useAppData, useLive } from '../app/AppData';
import { useFeedFreshness } from '../app/useFeedFreshness';
import { CreateGroupSheet } from './CreateGroupSheet';
import { GroupCard } from './GroupCard';
import { HomeSummary } from './HomeSummary';
import { readHideAmounts, writeHideAmounts } from './hideAmounts';
import { summarizePositions } from './homePosition';
import { JoinSheet } from './JoinSheet';
import { SettingsSheet } from '../settings/SettingsSheet';
import { PersonalSpendingSheet } from '../dashboard/PersonalSpendingSheet';
import { RemoveFromPhone } from './RemoveFromPhone';
import { WhatsNewCard } from '../app/WhatsNewCard';
import { UpdateBanner } from '../app/UpdateBanner';
import { CoachHint } from '../app/CoachHint';
import { TipCard } from '../app/TipCard';

// Add expense in thumb reach: bottom-right, above the system bar, visible at any scroll depth. At very large text the
// label is dropped (not truncated) and the button is a 56dp circle; its accessibility label always says Add expense.
function AddExpenseFab({ bottom, onPress }: { bottom: number; onPress: () => void }) {
  const t = useTheme();
  const { fontScale } = useWindowDimensions();
  const { effective } = useFontScale();
  const press = usePressScale();
  // The text people see is the phone's size times the app's (Settings > Text size).
  const iconOnly = fontScale * effective >= 1.6;
  return (
    <Animated.View style={{ position: 'absolute', right: GUTTER, bottom, transform: [{ scale: press.scale }] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr("Add expense")}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        testID="capture"
        style={({ pressed }) => ({
          minHeight: 56, minWidth: 56, borderRadius: 28, paddingHorizontal: iconOnly ? 0 : space.xl,
          flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm,
          backgroundColor: t.accent, opacity: pressed ? 0.9 : 1, borderWidth: 1, borderColor: t.line,
          elevation: 6, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 3 },
        })}
      >
        <Icon name="plus" size={24} color={t.accentInk} strokeWidth={2.4} />
        {iconOnly ? null : (
          <Text style={{ color: t.accentInk, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: weight.semibold }}>{tr("Add expense")}</Text>
        )}
      </Pressable>
    </Animated.View>
  );
}

type Open ={ kind: 'none' } | { kind: 'create' } | { kind: 'join'; text?: string } | { kind: 'options'; card: HomeGroupCard } | { kind: 'remove'; card: HomeGroupCard } | { kind: 'settings'; help?: string } | { kind: 'capture' } | { kind: 'spending' };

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
  // Pinned first, groups you were removed from last (they can't be opened); otherwise the data order.
  const rank = (c: HomeGroupCard) => (c.pinned ? 0 : c.revoked ? 2 : 1);
  const list = activeAll.filter(matches).sort((a, b) => rank(a) - rank(b));
  const archivedList = all.filter((c) => c.archived && matches(c));
  const searchable = activeAll.length > 4;
  const summary = summarizePositions(all);
  const [hide, setHide] = useState(false);
  useEffect(() => { void readHideAmounts().then(setHide); }, []);
  const toggleHide = () => {
    const next = !hide;
    setHide(next);
    void writeHideAmounts(next);
    announce(next ? tr("Amounts hidden") : tr("Amounts shown"));
  };
  const [confirmDeleteSample, setConfirmDeleteSample] = useState(false);
  const close = () => { setConfirmDeleteSample(false); setOpen({ kind: 'none' }); };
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
  const hasGroup = all.some((c) => !c.revoked && !isSample(c.groupId) && !isCloudSample(c.groupId));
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

  // Order of Home (redesign 2026-11-12): what you're owed or owe across groups, then your groups with the less frequent
  // actions (New group, Join, My spending, Inbox) as quiet chips, and Add expense as a floating button in thumb reach
  // that stays put while the list scrolls.
  const showFab = cards.value !== undefined && !cards.error && all.length > 0;
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView
        contentContainerStyle={{ padding: GUTTER, paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + (showFab ? 104 : 32), gap: space.lg }}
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

        {hasGroup && cards.value && !cards.error ? <HomeSummary summary={summary} hide={hide} onToggleHide={toggleHide} /> : null}

        <TipCard today={today} when={hasGroup && !cards.error} onShowHelp={(help) => setOpen({ kind: 'settings', help })} />

        {/* Inbox stays reachable with no groups: the FAB's capture menu is hidden then too. */}
        {all.length || pending > 0 ? (
          <View style={{ gap: space.sm }}>
            {all.length ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Heading level={2}>{tr("Your groups")}</Heading>
                {/* Without a summary (only sample or removed groups), the cards still show amounts, so keep the toggle. */}
                {!hasGroup && cards.value && !cards.error ? (
                  <IconButton
                    icon={hide ? 'eyeOff' : 'eye'}
                    accessibilityLabel={hide ? tr("Show amounts") : tr("Hide amounts")}
                    onPress={toggleHide}
                    testID="home-hide-amounts"
                  />
                ) : null}
              </View>
            ) : null}
            <ChipRow>
              {/* Dense, and only New group keeps its icon, so the three fit one line on a ~360dp Android phone
                  (Hindi/Telugu and an Inbox chip may still wrap, by design). */}
              {all.length ? <Chip dense label={tr("New group")} icon="plus" onPress={() => setOpen({ kind: 'create' })} testID="new-group" /> : null}
              {all.length ? <Chip dense label={tr("Join")} accessibilityLabel={tr("Join with link or code")} onPress={() => setOpen({ kind: 'join' })} testID="join-group" /> : null}
              {hasGroup ? <Chip dense label={tr("My spending")} onPress={() => setOpen({ kind: 'spending' })} testID="my-spending" /> : null}
              {pending > 0 ? <Chip dense label={tr("Inbox ({0})", [pending])} selected onPress={openInbox} testID="home-inbox" /> : null}
            </ChipRow>
          </View>
        ) : null}

        {/* Only when something is wrong: a timestamp on every visit is noise. */}
        {app.uid && app.cloudConfigured && feed.failed ? (
          <View testID="home-feed-freshness"><Notice tone="warn">{tr("Could not refresh · showing saved groups")}</Notice></View>
        ) : null}
        {searchable ? (
          <Field label={tr("Search groups")} value={query} onChangeText={setQuery} placeholder={tr("Group name")} autoCapitalize="none" autoCorrect={false} returnKeyType="search" testID="group-search" />
        ) : null}
        {searchable && needle && !list.length && !archivedList.length ? <Body muted>{tr("No groups match “{0}”.", [query.trim()])}</Body> : null}
        <CoachHint id="firstGroup" text="Tap your group to add expenses and invite friends." when={!cards.error && list.some((c) => !c.revoked && !isSample(c.groupId))} />
        {cards.error ? <LoadError message={tr("Couldn't read your groups: {0}", [cards.error.message])} onRetry={cards.retry} testID="groups-error" /> : null}
        {cards.value === undefined && !cards.error ? <Skeleton testID="groups-loading" /> : null}
        {cards.value && !all.length ? (
          <View style={{ gap: space.md, padding: space.lg, borderRadius: radius.lg, backgroundColor: t.surface2 }} testID="home-empty">
            <Heading level={2}>{tr("No groups on this phone yet.")}</Heading>
            <Body muted>{tr(MONISPLIT_COPY.promise)}</Body>
            <Body muted small>{tr("Start one for a trip, a shared home or any cost you share, or join with the invite link a friend sent you.")}</Body>
            <Button title={tr("Create your first group")} icon="plus" onPress={() => setOpen({ kind: 'create' })} testID="empty-new-group" />
            <Button title={tr("Join with link or code")} icon="userPlus" tone="secondary" onPress={() => setOpen({ kind: 'join' })} testID="join-group" />
          </View>
        ) : null}
        {offerSample && !list.length ? <Button title={tr("Try with a sample group")} tone="quiet" onPress={trySample} busy={sampleBusy} testID="try-sample" /> : null}
        {sampleBusy && list.length ? <View testID="sample-making"><Notice tone="info">{tr("Making your sample group…")}</Notice></View> : null}
        {sampleError && open.kind !== 'options' ? <Notice tone="bad">{sampleError}</Notice> : null}
        {list.map((card) => (
          <GroupCard
            key={card.groupId}
            card={card}
            today={today}
            hideAmounts={hide}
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
                  <GroupCard key={card.groupId} card={card} today={today} hideAmounts={hide} onOpen={() => openCard(card)} onOptions={() => setOpen({ kind: 'options', card })} />
                ))
              : null}
          </>
        ) : null}

        {!app.cloudConfigured ? <Notice tone="info">{tr("Groups are saved on this phone only. Sharing and joining groups needs a cloud account, which this build doesn’t have yet.")}</Notice> : null}
      </ScrollView>

      {showFab ? <AddExpenseFab bottom={insets.bottom + space.lg} onPress={() => setOpen({ kind: 'capture' })} /> : null}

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
          <Button title={tr("Remove from this phone")} tone="danger" onPress={() => setOpen({ kind: 'remove', card: open.card })} testID="options-remove" />
          {isCloudSample(open.card.groupId) ? (
            <>
              {/* Deleting reaches the server, so it takes a second, explicit tap. */}
              {confirmDeleteSample ? (
                <Button title={tr("Yes, delete sample group")} tone="danger" onPress={() => deleteSample(open.card)} busy={sampleBusy} testID="options-delete-sample-confirm" />
              ) : (
                <Button title={tr("Delete sample group")} tone="danger" onPress={() => setConfirmDeleteSample(true)} testID="options-delete-sample" />
              )}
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
