import { tr, useLanguage } from '../../i18n/index';
// "Split: everyone / some people" (spec 4.1 #7, 4.2). Choosing people who
// had not joined by the expense date needs an explicit "Include anyway"
// (spec 3.3); the payer-date rule is separate and can't be overridden.
import React, { useState } from 'react';
import { View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Chip, ChipRow, Notice } from '../../components/ui';
import { effectiveFrom } from '../../domain/allocate';
import { compareDates } from '../../domain/dates';
import type { ParticipantDoc } from '../../domain/schema';
import { dateLabel } from '../format';
import { entryErrorMessage, lateInSplit, preJoinKey, type EntryContext, type EntryState } from './entryForm';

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
  onDone: (patch: Pick<EntryState, 'splitIds' | 'preJoinOk'>) => void;
  onClose: () => void;
}) {
  useLanguage();
  // Edits stay in the sheet until Done; Close keeps the old split.
  const [ids, setIds] = useState<string[] | null>(state.splitIds);
  const [opened, setOpened] = useState(visible);
  if (visible !== opened) {
    setOpened(visible);
    if (visible) setIds(state.splitIds);
  }

  const draft = { splitIds: ids, expenseDate: state.expenseDate };
  const late = lateInSplit(draft, ctx);
  const empty = ids !== null && ids.length === 0;
  const toggle = (id: string) => {
    const cur = ids ?? [];
    setIds(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  };
  const done = () => {
    onDone({ splitIds: ids, preJoinOk: preJoinKey(draft, ctx) });
    onClose();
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
        <Chip label={tr("Everyone sharing on this date")} selected={ids === null} onPress={() => setIds(null)} testID="split-everyone" />
        <Chip label={tr("Only some people")} selected={ids !== null} onPress={() => setIds(ids ?? [])} testID="split-some" />
      </ChipRow>
      {ids === null ? (
        <Body small muted>{tr("Everyone who has joined by the expense date shares it equally. People added later are included automatically.")}</Body>
      ) : (
        <View style={{ gap: 10 }}>
          <Body small muted>{tr("Split equally between the people you pick. This stays the same when people join later.")}</Body>
          <ChipRow>
            {people.map((p) => {
              const from = effectiveFrom(p, ctx.accountingStartDate);
              const after = compareDates(from, state.expenseDate) > 0;
              return (
                <Chip
                  key={p.participantId}
                  label={after ? tr("{0} (joins {1})", [p.displayName, dateLabel(from)]) : p.displayName}
                  selected={ids.includes(p.participantId)}
                  onPress={() => toggle(p.participantId)}
                  testID={`split-person-${p.participantId}`}
                />
              );
            })}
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
