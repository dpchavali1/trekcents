import { tr, useLanguage } from '../../i18n/index';
// Owner says what the group is for. No notification: others see it in the group and in its history.
import React, { useState } from 'react';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Field, Notice } from '../../components/ui';
import { cloudErrorMessage } from '../../data/session';
import { LIMITS, normalizeDescription } from '../../domain/groupCommands';
import { useAppData } from '../app/AppData';
import { descriptionError } from './validateGroupForm';

export function EditDescriptionSheet({ groupId, current, shared, onClose, onDone }: {
  groupId: string; current: string | null; shared: boolean; onClose: () => void; onDone: (message: string) => void;
}) {
  useLanguage();
  const app = useAppData();
  const [text, setText] = useState(current ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const next = normalizeDescription(text);
  const unchanged = next === (current ?? null);
  const error = descriptionError(text);

  async function save() {
    if (unchanged || error || busy) return;
    setBusy(true); setProblem(null);
    const r = await app.actions.setGroupDescription(groupId, text);
    setBusy(false);
    if (!r.ok) return setProblem(cloudErrorMessage(r.code, r.reason));
    app.changed();
    if (shared) app.sync();
    onDone(next === null ? tr("Description removed.") : shared ? tr("Description saved. Everyone in the group sees it.") : tr("Description saved."));
  }

  return (
    <Sheet
      visible title={tr("What is this group for?")} onClose={onClose} testID="edit-description-sheet"
      footer={(
        <>
          {problem ? <Notice tone="bad">{tr(problem)}</Notice> : null}
          <Button title={tr("Save")} disabled={unchanged || !!error} busy={busy} onPress={() => void save()} testID="edit-description-save" />
        </>
      )}
    >
      <Body muted>{shared
        ? tr("A short note shown under the group name, like dates or what it covers. Everyone in the group sees it; nobody is notified.")
        : tr("A short note shown under the group name, like dates or what it covers.")}</Body>
      <Field
        label={tr("Description")} value={text} onChangeText={(v) => { setText(v); setProblem(null); }}
        multiline autoFocus maxLength={LIMITS.description + 20} error={text ? error : null}
        hint={tr("Leave it empty to remove it.")}
        accessibilityLabel={tr("Description")} testID="edit-description-text"
      />
    </Sheet>
  );
}
