import React from 'react';
import { View } from 'react-native';
import { Body, Button, Heading } from '../../components/ui';
import { tr } from '../../i18n';
import { space, useTheme, radius } from '../../theme';

// Compact review of one transaction from a multi-transaction share: what will be added, one tap to add it and move
// on, or open the full form. Nothing is added until "Add & next" is tapped.
export function BatchItemCard({
  title,
  summary,
  detail,
  last,
  onAdd,
  onEdit,
  onSkip,
}: {
  title: string;
  summary: string;
  detail: string;
  last: boolean;
  onAdd: () => void;
  onEdit: () => void;
  onSkip: () => void;
}) {
  const t = useTheme();
  return (
    <View style={{ gap: space.md, padding: space.lg, borderRadius: radius.md, borderWidth: 1, borderColor: t.accent }} testID="share-batch-card">
      <Body small muted>{title}</Body>
      <Heading level={2}>{summary}</Heading>
      <Body muted>{detail}</Body>
      <Button title={last ? tr("Add & finish") : tr("Add & next")} onPress={onAdd} testID="share-batch-add" />
      <Button title={tr("Edit")} tone="secondary" onPress={onEdit} testID="share-batch-edit" />
      <Button title={last ? tr("Skip and finish") : tr("Skip this one")} tone="quiet" onPress={onSkip} testID="share-batch-skip" />
    </View>
  );
}
