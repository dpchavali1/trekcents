import React, { useState } from 'react';
import { View } from 'react-native';
import { Body, Button, Notice } from '../../components/ui';
import { space } from '../../theme';
import { tr } from '../../i18n';
import { buildPickerModel, type PickerCard } from '../../share/groupPickerModel';

// Groups a share can go to (spec 6): recent first, archived collapsed, view-only shown but disabled.
export function ShareGroupPicker({
  cards,
  recentGroupId,
  selectedId,
  onSelect,
}: {
  cards: readonly PickerCard[];
  recentGroupId: string | null;
  selectedId: string | null;
  onSelect: (groupId: string) => void;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const model = buildPickerModel(cards, recentGroupId);

  if (!model.writableCount) {
    return (
      <View style={{ gap: space.sm }}>
        <Notice tone="info">{tr("No group is available for adding expenses.")}</Notice>
        {model.viewOnly.map((c) => <ViewOnlyRow key={c.groupId} card={c} />)}
      </View>
    );
  }

  const row = (c: PickerCard) => (
    <Button
      key={c.groupId}
      title={c.name}
      tone={selectedId === c.groupId ? 'primary' : 'secondary'}
      accessibilityLabel={selectedId === c.groupId ? tr("{0}, selected", [c.name]) : c.name}
      onPress={() => onSelect(c.groupId)}
      testID={`share-group-${c.groupId}`}
    />
  );

  return (
    <View style={{ gap: space.sm }}>
      {model.active.map(row)}
      {model.archived.length ? (
        <>
          <Button
            title={showArchived ? tr("Hide archived groups ({0})", [String(model.archived.length)]) : tr("Archived groups ({0})", [String(model.archived.length)])}
            tone="quiet"
            onPress={() => setShowArchived((v) => !v)}
            testID="share-archived-toggle"
          />
          {showArchived ? model.archived.map(row) : null}
        </>
      ) : null}
      {model.viewOnly.map((c) => <ViewOnlyRow key={c.groupId} card={c} />)}
      {model.viewOnly.length ? <Body muted small>{tr("You can view this group, but you can't add expenses.")}</Body> : null}
    </View>
  );
}

function ViewOnlyRow({ card }: { card: PickerCard }) {
  return (
    <Button
      title={tr("{0} (View only)", [card.name])}
      tone="secondary"
      disabled
      accessibilityHint={tr("You can view this group, but you can't add expenses.")}
      onPress={() => undefined}
      testID={`share-group-${card.groupId}`}
    />
  );
}
