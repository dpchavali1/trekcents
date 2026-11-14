import { tr, useLanguage } from '../../i18n/index';
// Owner renames the group. Everyone else gets a notification and sees the new name after their next sync.
import React, { useState } from 'react';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Field, Notice } from '../../components/ui';
import { cloudErrorMessage } from '../../data/session';
import { LIMITS } from '../../domain/groupCommands';
import { useAppData } from '../app/AppData';

export function RenameGroupSheet({ groupId, currentName, onClose, onDone }: {
  groupId: string; currentName: string; onClose: () => void; onDone: (message: string) => void;
}) {
  useLanguage();
  const app = useAppData();
  const [name, setName] = useState(currentName);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const trimmed = name.trim();
  const unchanged = trimmed === currentName.trim();

  async function save() {
    if (!trimmed || unchanged || busy) return;
    setBusy(true); setProblem(null);
    const r = await app.actions.renameGroup(groupId, trimmed);
    setBusy(false);
    if (!r.ok) return setProblem(cloudErrorMessage(r.code, r.reason));
    app.changed();
    onDone(tr("Group renamed. Everyone else is notified."));
  }

  return (
    <Sheet
      visible title={tr("Rename group")} onClose={onClose} testID="rename-group-sheet"
      footer={(
        <>
          {problem ? <Notice tone="bad">{tr(problem)}</Notice> : null}
          <Button title={tr("Save")} disabled={!trimmed || unchanged} busy={busy} onPress={() => void save()} testID="rename-group-save" />
        </>
      )}
    >
      <Body muted>{tr("Everyone in the group sees the new name and gets a notification.")}</Body>
      <Field
        label={tr("Group name")} value={name} onChangeText={(v) => { setName(v); setProblem(null); }}
        maxLength={LIMITS.groupName} autoFocus returnKeyType="done" onSubmitEditing={() => void save()}
        accessibilityLabel={tr("Group name")} testID="rename-group-name"
      />
    </Sheet>
  );
}
