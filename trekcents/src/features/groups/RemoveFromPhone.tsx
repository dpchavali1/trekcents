import { rememberMessage, errorMessage, tr, useLanguage } from '../../i18n/index';
// "Remove from this phone" (spec 2.3, 6.4; AT-025 UI half, AT-036): two
// explicit steps when unsent changes exist, and nothing happens on cancel.
import React, { useState } from 'react';
import { ConfirmSheet } from '../../components/Sheet';
import { ErrorText } from '../../components/ui';
import { SAMPLE_UID, isSample } from '../../data/sample';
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
  useLanguage();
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
    // Sample and test groups belong to the reserved sample account, not to whoever is signed in (or nobody yet).
    const uid = group && isSample(group.groupId) ? SAMPLE_UID : app.uid;
    if (!group || !uid) return;
    setBusy(true);
    setError(null);
    try {
      const r = await app.groups.removeFromPhone(uid, group.groupId, { discardPending });
      if (!r.ok) {
        setPending(r.pendingCount);
        return;
      }
      setPending(null);
      app.changed();
      onRemoved();
    } catch (e) {
      setError(rememberMessage("Couldn't remove it: {0}", [errorMessage((e as Error).message)]));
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
        title={tr("Changes haven't uploaded")}
        message={tr('{0} in "{1}": upload pending. Removing now permanently deletes these changes. Wait for “Synced” before removing to keep them.', [plural(pending, 'change'), group.name])}
        confirmLabel={tr("Delete {0} and remove", [plural(pending, 'change')])}
        cancelLabel={tr("Keep the group")}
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
      title={tr("Remove \"{0}\" from this phone?", [group.name])}
      message={
        group.revoked
          ? tr("Your access was removed, so this phone can no longer update it. Removing deletes the copy kept on this phone. Anything you already exported or shared stays where it is.")
          : tr("The group and its expenses stay saved for everyone else. You'll need a new invite to see it here again.")
      }
      confirmLabel={tr("Remove from this phone")}
      busy={busy}
      onConfirm={() => remove(false)}
      onCancel={close}
    >
      {error ? <ErrorText>{error}</ErrorText> : null}
    </ConfirmSheet>
  );
}
