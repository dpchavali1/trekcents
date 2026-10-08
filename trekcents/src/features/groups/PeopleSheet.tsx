// "View people" (spec 2.4). Adding people and changing join dates is the
// T10 Add-person sheet.
import React from 'react';
import { View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body } from '../../components/ui';
import type { LocalDate } from '../../domain/dates';
import type { ParticipantDoc } from '../../domain/schema';
import { useTheme } from '../../theme';
import { dayLabel } from '../format';

export function PeopleSheet({
  visible,
  participants,
  accountingStartDate,
  today,
  onClose,
}: {
  visible: boolean;
  participants: readonly ParticipantDoc[];
  accountingStartDate: LocalDate;
  today: string;
  onClose: () => void;
}) {
  const t = useTheme();
  return (
    <Sheet visible={visible} title="People" onClose={onClose} testID="people-sheet">
      {participants.map((p) => {
        const from = p.joiningPolicy === 'RETROACTIVE' ? accountingStartDate : p.effectiveFromDate;
        return (
          <View key={p.participantId} style={{ gap: 2, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: t.line }}>
            <Body style={{ fontWeight: '700' }}>{p.displayName + (p.isActive ? '' : ' (no longer sharing)')}</Body>
            <Body small muted>
              {from === accountingStartDate ? 'Shares from the start of the group' : `Shares from ${dayLabel(from, today)}`}
            </Body>
          </View>
        );
      })}
    </Sheet>
  );
}
