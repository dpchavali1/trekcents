import { tr, useLanguage } from '../../i18n/index';
// "Split: everyone / some people" (spec 4.1 #7, 4.2). Choosing people who
// had not joined by the expense date needs an explicit "Include anyway"
// (spec 3.3); the payer-date rule is separate and can't be overridden.
import React, { useState } from 'react';
import { View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Chip, ChipRow, Field, Notice } from '../../components/ui';
import { isEnabled } from '../../config/features';
import { effectiveFrom, type ShareMode } from '../../domain/allocate';
import { compareDates } from '../../domain/dates';
import { parseAmountToMinor } from '../../domain/money';
import type { ParticipantDoc } from '../../domain/schema';
import { dateLabel } from '../format';
import { entryErrorMessage, lateInSplit, paidCurrencyOf, preJoinKey, shareRemainderText, type EntryContext, type EntryState } from './entryForm';
import { summarizeShares } from './shareSplit';

type Patch = Pick<EntryState, 'splitIds' | 'shareMode' | 'shareTexts' | 'preJoinOk'>;

export function SplitSheet({
  visible,
  state,
  ctx,
  people,
  onDone,
  onClose,
}: {
  visible: boolean;
  state: EntryState;
  ctx: EntryContext;
  people: readonly ParticipantDoc[];
  onDone: (patch: Patch) => void;
  onClose: () => void;
}) {
  useLanguage();
  // Edits stay in the sheet until Done; Close keeps the old split.
  const [ids, setIds] = useState<string[] | null>(state.splitIds);
  const [mode, setMode] = useState<ShareMode | null>(state.shareMode);
  const [texts, setTexts] = useState<Record<string, string>>(state.shareTexts);
  const [opened, setOpened] = useState(visible);
  if (visible !== opened) {
    setOpened(visible);
    if (visible) {
      setIds(state.splitIds);
      setMode(state.shareMode);
      setTexts(state.shareTexts);
    }
  }

  // Splitting by amounts, percentages or shares is behind advancedSplits; an expense already saved that way stays editable.
  const advanced = isEnabled('advancedSplits') || state.shareMode !== null;
  const draft = { splitIds: ids, shareMode: mode, shareTexts: texts, expenseDate: state.expenseDate };
  const late = lateInSplit(draft, ctx);
  const empty = !mode && ids !== null && ids.length === 0;
  const code = paidCurrencyOf(state, ctx);
  const amount = parseAmountToMinor(state.amountText, code);
  const summary = mode ? summarizeShares(mode, texts, amount.ok ? amount.value : null, code) : null;
  const toggle = (id: string) => {
    const cur = ids ?? [];
    setIds(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  };
  const pickEqual = (some: boolean) => {
    setMode(null);
    setIds(some ? (ids ?? []) : null);
  };
  // Shares start at 1 each for whoever the split had; amounts and percentages start blank.
  const pickShares = (m: ShareMode) => {
    if (m === mode) return;
    const named = ids ?? people.map((p) => p.participantId);
    setTexts(m === 'WEIGHTED' ? Object.fromEntries(named.map((id) => [id, '1'])) : {});
    setMode(m);
  };
  const done = () => {
    onDone({ splitIds: mode ? null : ids, shareMode: mode, shareTexts: mode ? texts : {}, preJoinOk: preJoinKey(draft, ctx) });
    onClose();
  };
  const joinLabel = (p: ParticipantDoc) => {
    const from = effectiveFrom(p, ctx.accountingStartDate);
    return compareDates(from, state.expenseDate) > 0 ? tr("{0} (joins {1})", [p.displayName, dateLabel(from)]) : p.displayName;
  };

  return (
    <Sheet
      visible={visible}
      title={tr("Split between")}
      onClose={onClose}
      testID="split-sheet"
      footer={
        <Button
          title={late.length ? tr("Include them and save split") : tr("Done")}
          onPress={done}
          disabled={empty}
          testID="split-done"
        />
      }
    >
      <ChipRow>
        <Chip label={tr("Everyone sharing on this date")} selected={!mode && ids === null} onPress={() => pickEqual(false)} testID="split-everyone" />
        <Chip label={tr("Only some people")} selected={!mode && ids !== null} onPress={() => pickEqual(true)} testID="split-some" />
        {advanced ? (
          <>
            <Chip label={tr("By amount")} selected={mode === 'EXACT'} onPress={() => pickShares('EXACT')} testID="split-exact" />
            <Chip label={tr("By percentage")} selected={mode === 'PERCENT'} onPress={() => pickShares('PERCENT')} testID="split-percent" />
            <Chip label={tr("By shares")} selected={mode === 'WEIGHTED'} onPress={() => pickShares('WEIGHTED')} testID="split-weighted" />
          </>
        ) : null}
      </ChipRow>
      {mode ? (
        <View style={{ gap: 10 }}>
          <Body small muted>
            {mode === 'EXACT'
              ? tr("Type what each person owes, in {0}. Leave anyone out with 0.", [code])
              : mode === 'PERCENT'
                ? tr("Type each person's percentage; they must add up to 100. Leave anyone out with 0.")
                : tr("Someone with 2 shares pays twice as much as someone with 1. Leave anyone out with 0.")}
          </Body>
          {people.map((p) => (
            <Field
              key={p.participantId}
              label={mode === 'PERCENT' ? tr("{0} (%)", [joinLabel(p)]) : joinLabel(p)}
              prefix={mode === 'EXACT' ? code : undefined}
              value={texts[p.participantId] ?? ''}
              onChangeText={(v) => setTexts({ ...texts, [p.participantId]: v })}
              placeholder="0"
              keyboardType={mode === 'WEIGHTED' ? 'number-pad' : 'decimal-pad'}
              testID={`split-share-${p.participantId}`}
            />
          ))}
          {summary && mode !== 'WEIGHTED' && summary.remaining !== null ? (
            <Notice tone={summary.remaining === 0n ? 'good' : 'warn'}>{shareRemainderText(mode, summary.remaining, code)}</Notice>
          ) : null}
          {summary?.bad.length ? (
            <Notice tone="warn">{entryErrorMessage({ field: 'split', code: 'BAD_SHARES', mode, participantIds: summary.bad }, ctx)}</Notice>
          ) : null}
          {late.length ? (
            <Notice tone="warn">
              {entryErrorMessage({ field: 'split', code: 'BEFORE_JOIN', participantIds: late, key: '' }, ctx)}
            </Notice>
          ) : null}
        </View>
      ) : ids === null ? (
        <Body small muted>{tr("Everyone who has joined by the expense date shares it equally. People added later are included automatically.")}</Body>
      ) : (
        <View style={{ gap: 10 }}>
          <Body small muted>{tr("Split equally between the people you pick. This stays the same when people join later.")}</Body>
          <ChipRow>
            {people.map((p) => (
              <Chip
                key={p.participantId}
                label={joinLabel(p)}
                selected={ids.includes(p.participantId)}
                onPress={() => toggle(p.participantId)}
                testID={`split-person-${p.participantId}`}
              />
            ))}
          </ChipRow>
          {empty ? <Notice tone="warn">{tr("Pick at least one person.")}</Notice> : null}
          {late.length ? (
            <Notice tone="warn">
              {entryErrorMessage({ field: 'split', code: 'BEFORE_JOIN', participantIds: late, key: '' }, ctx)}
            </Notice>
          ) : null}
        </View>
      )}
    </Sheet>
  );
}
