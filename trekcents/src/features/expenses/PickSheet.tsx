// A simple single-choice list in a sheet: category "change", and the
// quick-pick "More (n)" list. CategoryPicker adds opt-in trip memory.
import React from 'react';
import { Sheet } from '../../components/Sheet';
import { Chip, ChipRow } from '../../components/ui';

export interface PickOption {
  key: string;
  label: string;
}

export function PickSheet({
  visible,
  title,
  options,
  selectedKey,
  onPick,
  onClose,
  testID,
}: {
  visible: boolean;
  title: string;
  options: readonly PickOption[];
  selectedKey?: string | null;
  onPick: (key: string) => void;
  onClose: () => void;
  testID?: string;
}) {
  return (
    <Sheet visible={visible} title={title} onClose={onClose} testID={testID}>
      <ChipRow>
        {options.map((o) => (
          <Chip
            key={o.key}
            label={o.label}
            selected={o.key === selectedKey}
            onPress={() => {
              onPick(o.key);
              onClose();
            }}
            testID={testID ? `${testID}-${o.key}` : undefined}
          />
        ))}
      </ChipRow>
    </Sheet>
  );
}
