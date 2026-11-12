import { useState, type FormEvent } from 'react';
import { renameGroup } from '../groups/membership';
import { Icon } from '../components/Icon';
import { t } from '../i18n';
import { serverMessage } from './ExpenseDialog';

/** Owner-only: rename the group. Members get a notification and see the new name on their next refresh. */
export function RenameGroup({ groupId, name, onRenamed }: { groupId: string; name: string; onRenamed: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = value.trim();

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy || !trimmed || trimmed === name.trim()) return;
    setBusy(true); setError(null);
    try {
      await renameGroup(groupId, trimmed);
      setOpen(false);
      onRenamed(t('Group renamed. Everyone else is notified.'));
    } catch (err) { setError(serverMessage(err)); } finally { setBusy(false); }
  }

  if (!open) return <button type="button" className="icon-btn" aria-label={t('Rename group')} title={t('Rename group')} onClick={() => { setValue(name); setError(null); setOpen(true); }}><Icon name="pencil" size={18} /></button>;
  return (
    <form className="stack rename-form" onSubmit={(e) => void save(e)} aria-label={t('Rename group')}>
      <label className="field">{t('Group name')}
        <input value={value} maxLength={60} disabled={busy} autoFocus onChange={(e) => { setValue(e.target.value); setError(null); }} />
      </label>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="row">
        <button type="submit" className="btn" disabled={busy || !trimmed || trimmed === name.trim()}>{t('Save')}</button>
        <button type="button" className="btn secondary" disabled={busy} onClick={() => setOpen(false)}>{t('Cancel')}</button>
      </div>
    </form>
  );
}
