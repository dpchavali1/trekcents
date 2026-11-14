import { errorMessage, tr } from '../../i18n/index';
// "New group" sheet (spec 3.1). Online only; the result is shown only after
// the server created it. The draft ids live as long as the sheet, so a
// retry after a timeout replays the same request (no duplicate group).
import React, { useEffect, useRef, useState } from 'react';
import { Text, View, type TextInputInstance } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Button, Chip, ChipRow, ErrorText, Field, Notice } from '../../components/ui';
import { createGroupRequest, newCreateGroupDraft, type CreateGroupDraft } from '../../data/groupActions';
import { cloudErrorMessage } from '../../data/session';
import { PINNED_CURRENCIES } from '../../domain/currencies';
import { LIMITS } from '../../domain/groupCommands';
import { GROUP_PURPOSES, nameForPurpose, purposeExample, type GroupPurpose } from '../../domain/groupPurposes';
import { type as fontSize, useTheme, space } from '../../theme';
import { useAppData } from '../app/AppData';
import { CurrencySheet } from '../expenses/CurrencySheet';
import { validateGroupForm, type GroupFormErrors } from './validateGroupForm';
import { readDefaultCurrency } from '../settings/defaultCurrency';

const START_SLOTS = 3;
const isPinned = (c: string) => (PINNED_CURRENCIES as readonly string[]).includes(c);

export function CreateGroupSheet({ visible, onClose, onCreated }: { visible: boolean; onClose: () => void; onCreated: (groupId: string) => void }) {
  const app = useAppData();
  const t = useTheme();
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  // Only suggests a name; the purpose is not saved anywhere.
  const [purpose, setPurpose] = useState<GroupPurpose | null>(null);
  const choosePurpose = (next: GroupPurpose) => {
    const to = purpose === next ? null : next;
    setName((n) => nameForPurpose(n, purpose ? tr(purposeExample(purpose)) : null, to ? tr(purposeExample(to)) : null));
    setPurpose(to);
  };
  const [currency, setCurrency] = useState<string>('INR');
  const [currencyReady, setCurrencyReady] = useState(false);
  const currencyPicked = useRef(false);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    void readDefaultCurrency().then((code) => { if (active) { if (!currencyPicked.current) setCurrency(code); setCurrencyReady(true); } }).catch(() => { if (active) setCurrencyReady(true); });
    return () => { active = false; };
  }, [visible]);
  const chooseCurrency = (code: string) => { currencyPicked.current = true; setCurrency(code); setCurrencyReady(true); };
  const [names, setNames] = useState<string[]>(Array(START_SLOTS).fill(''));
  const [me, setMe] = useState<number | null>(null);
  const namesRef = useRef(names);
  useEffect(() => { namesRef.current = names; }, [names]);
  // The account's name is offered as the first person ("this is me") unless the form was already filled in.
  useEffect(() => {
    if (!visible || !app.uid) return;
    let active = true;
    void app.actions.getProfileName().then((r) => {
      if (!active || !r.ok || !r.value) return;
      if (!namesRef.current.every((n) => !n)) return;
      setNames((ns) => [r.value!, ...ns.slice(1)]);
      setMe(0);
    });
    return () => { active = false; };
  }, [visible, app.uid, app.actions]);
  const [errors, setErrors] = useState<GroupFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const draft = useRef<CreateGroupDraft | null>(null);
  const nameRef = useRef<TextInputInstance>(null);
  const aboutRef = useRef<TextInputInstance>(null);
  const firstPersonRef = useRef<TextInputInstance>(null);

  function reset() {
    setName('');
    setAbout('');
    setPurpose(null);
    currencyPicked.current = false;
    setCurrencyReady(false);
    void readDefaultCurrency().then((code) => { if (!currencyPicked.current) setCurrency(code); setCurrencyReady(true); }).catch(() => { if (!currencyPicked.current) setCurrency('INR'); setCurrencyReady(true); });
    setNames(Array(START_SLOTS).fill(''));
    setMe(null);
    setErrors({});
    setFailure(null);
    draft.current = null;
  }

  async function submit() {
    const e = validateGroupForm(name, names, about);
    setErrors(e);
    setFailure(null);
    if (e.name) return nameRef.current?.focus();
    if (e.description) return aboutRef.current?.focus();
    if (e.people) return firstPersonRef.current?.focus();
    // Slots map to stable participant ids; empty slots are dropped.
    const slots = names.map((n, i) => ({ n: n.trim(), i })).filter((s) => s.n);
    // Same operation and group id for every attempt from this sheet; only
    // new name slots get new ids.
    if (!draft.current) draft.current = newCreateGroupDraft(app.deps, names.length);
    while (draft.current.participantIds.length < names.length) draft.current.participantIds.push(app.deps.uuid());
    const d = draft.current;
    const picked: CreateGroupDraft = { ...d, participantIds: slots.map((s) => d.participantIds[s.i]) };
    const meIndex = me === null ? undefined : slots.findIndex((s) => s.i === me);
    const req = createGroupRequest(
      picked,
      {
        name: name.trim(),
        currencyCode: currency,
        names: slots.map((s) => s.n),
        meIndex: meIndex === -1 ? undefined : meIndex,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        description: about,
      },
      new Date(app.deps.now()),
    );
    setBusy(true);
    const r = await app.actions.createGroup(req);
    setBusy(false);
    if (!r.ok) {
      setFailure(cloudErrorMessage(r.code, r.reason));
      return;
    }
    app.adoptUid(r.value.uid);
    reset();
    onCreated(r.value.groupId);
  }

  return (
    <>
    <Sheet
      visible={visible && !picking}
      title={tr("New group")}
      onClose={onClose}
      testID="create-group"
      footer={
        <>
          {failure ? <Notice tone="bad">{errorMessage(failure)}</Notice> : null}
          <Button title={tr("Create group")} onPress={submit} busy={busy} disabled={!currencyReady} testID="create-group-submit" />
        </>
      }
    >
      <View style={{ gap: 8 }}>
        <Text style={{ color: t.ink2, fontSize: fontSize.small, fontWeight: '700' }}>{tr("What's it for?")}</Text>
        <ChipRow>
          {GROUP_PURPOSES.map((p) => (
            <Chip key={p.id} label={tr(p.label)} selected={purpose === p.id} onPress={() => choosePurpose(p.id)} testID={`purpose-${p.id}`} />
          ))}
        </ChipRow>
      </View>
      <Field
        ref={nameRef}
        label={tr("Group name")}
        value={name}
        onChangeText={setName}
        placeholder={tr(purposeExample(purpose))}
        maxLength={LIMITS.groupName + 10}
        error={errors.name}
        testID="group-name"
        returnKeyType="next"
      />
      <Field
        ref={aboutRef}
        label={tr("What is this group for? (optional)")}
        value={about}
        onChangeText={setAbout}
        placeholder={tr("For example: dates, place, or what it covers")}
        multiline
        maxLength={LIMITS.description + 20}
        error={errors.description}
        testID="group-description"
      />
      <View style={{ gap: space.sm }}>
        <Text style={{ color: t.ink2, fontSize: fontSize.small, fontWeight: '700' }}>{tr("Currency for totals")}</Text>
        <ChipRow>
          {[...PINNED_CURRENCIES, ...(isPinned(currency) ? [] : [currency])].map((c) => (
            <Chip key={c} label={c} selected={currency === c} onPress={() => chooseCurrency(c)} testID={`currency-${c}`} />
          ))}
          <Chip label={tr("Other currencies…")} onPress={() => setPicking(true)} testID="currency-more" />
        </ChipRow>
        <Text style={{ color: t.ink2, fontSize: fontSize.small }}>{tr("Every total is in this currency. You can’t change it later.")}</Text>
      </View>
      <View style={{ gap: 10 }}>
        <Text style={{ color: t.ink2, fontSize: fontSize.small, fontWeight: '700' }}>{tr("Who shares costs?")}</Text>
        {names.map((n, i) => (
          <View key={i} style={{ gap: 6 }}>
            <Field
              ref={i === 0 ? firstPersonRef : undefined}
              label={tr("Person {0}", [i + 1])}
              value={n}
              onChangeText={(v) => setNames((all) => all.map((x, j) => (j === i ? v : x)))}
              placeholder={i === 0 ? tr("Your name") : tr("Name")}
              maxLength={LIMITS.participantName + 10}
              testID={`person-${i}`}
            />
            {n.trim() ? (
              <ChipRow>
                <Chip label={tr("This is me")} selected={me === i} onPress={() => setMe(me === i ? null : i)} testID={`me-${i}`} />
              </ChipRow>
            ) : null}
          </View>
        ))}
        {errors.people ? <ErrorText>{errors.people}</ErrorText> : null}
        {names.length < LIMITS.participants ? (
          <Button title={tr("Add another name")} icon="plus" tone="secondary" onPress={() => setNames((all) => [...all, ''])} testID="add-name" />
        ) : null}
        <Text style={{ color: t.ink2, fontSize: fontSize.small }}>{tr("You can add people who join later from the group.")}</Text>
      </View>
    </Sheet>
    <CurrencySheet
      visible={visible && picking}
      title={tr("Currency for totals")}
      selected={currency}
      onPick={chooseCurrency}
      onClose={() => setPicking(false)}
    />
    </>
  );
}
