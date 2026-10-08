// "Remove from this phone" (spec 2.3, 6.4; AT-025 UI half, AT-036): two
// explicit steps when unsent changes exist, and nothing happens on cancel.
import React, { useState } from 'react';
import { ConfirmSheet } from '../../components/Sheet';
import { ErrorText } from '../../components/ui';
import { useAppData } from '../app/AppData';
import { plural } from '../format';

export function RemoveFromPhone({
  group,
  onRemoved,
  onCancel,
}: {
  group: { groupId: string; name: string; revoked: boolean } | null;
  onRemoved: () => void;
  onCancel: () => void;
}) {
  const app = useAppData();
  const [pending, setPending] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setPending(null);
    setError(null);
    onCancel();
  };

  async function remove(discardPending: boolean) {
    if (!group || !app.uid) return;
    setBusy(true);
    setError(null);
    try {
      const r = await app.groups.removeFromPhone(app.uid, group.groupId, { discardPending });
      if (!r.ok) {
        setPending(r.pendingCount);
        return;
      }
      setPending(null);
      app.changed();
      onRemoved();
    } catch (e) {
      setError(`Couldn't remove it: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  if (!group) return null;
  if (pending !== null) {
    return (
      <ConfirmSheet
        visible
        testID="confirm-discard"
        title="Changes haven't uploaded"
        message={`${plural(pending, 'change')} in "${group.name}" ${pending === 1 ? "hasn't" : "haven't"} reached the server yet. Removing the group now deletes ${pending === 1 ? 'it' : 'them'} for good. Wait for “Synced” to keep ${pending === 1 ? 'it' : 'them'}.`}
        confirmLabel={`Delete ${plural(pending, 'change')} and remove`}
        cancelLabel="Keep the group"
        busy={busy}
        onConfirm={() => remove(true)}
        onCancel={close}
      >
        {error ? <ErrorText>{error}</ErrorText> : null}
      </ConfirmSheet>
    );
  }
  return (
    <ConfirmSheet
      visible
      testID="confirm-remove"
      title={`Remove "${group.name}" from this phone?`}
      message={
        group.revoked
          ? 'Your access was removed, so this phone can no longer update it. Removing deletes the copy kept on this phone. Anything you already exported or shared stays where it is.'
          : "The group and its expenses stay saved for everyone else. You'll need a new invite to see it here again."
      }
      confirmLabel="Remove from this phone"
      busy={busy}
      onConfirm={() => remove(false)}
      onCancel={close}
    >
      {error ? <ErrorText>{error}</ErrorText> : null}
    </ConfirmSheet>
  );
}
