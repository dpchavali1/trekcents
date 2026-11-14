import { useState, type FormEvent } from 'react';
import { LIMITS, descriptionFits, normalizeDescription } from '../../../src/domain/groupCommands';
import { setGroupDescription } from '../groups/membership';
import { t } from '../i18n';
import { serverMessage } from './ExpenseDialog';

/** Same rule as the server: up to 3 lines and 200 characters after trimming. */
export function descriptionProblem(text: string): string | null {
  return descriptionFits(normalizeDescription(text)) ? null
    : t('Keep it to {0} short lines, at most {1} characters.', [LIMITS.descriptionLines, LIMITS.description]);
}

/** Owner only: say what the group is for. No notification; everyone sees it under the group name. */
export function EditDescription({ groupId, current, onSaved }: { groupId: string; current: string | null; onSaved: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(current ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = normalizeDescription(value);
  const unchanged = next === (current ?? null);
  const problem = descriptionProblem(value);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy || unchanged || problem) return;
    setBusy(true); setError(null);
    try {
      await setGroupDescription(groupId, value);
      setOpen(false);
      onSaved(next === null ? t('Description removed.') : t('Description saved. Everyone in the group sees it.'));
    } catch (err) { setError(serverMessage(err)); } finally { setBusy(false); }
  }

  if (!open) {
    return (
      <button type="button" className="link description-edit" onClick={() => { setValue(current ?? ''); setError(null); setOpen(true); }}>
        {current ? t('Edit description') : t('Add a description')}
      </button>
    );
  }
  return (
    <form className="stack description-form" onSubmit={(e) => void save(e)} aria-label={t('What is this group for?')}>
      <label className="field">{t('Description')}
        <textarea value={value} rows={3} maxLength={LIMITS.description + 20} disabled={busy} autoFocus aria-describedby="description-hint"
          aria-invalid={problem ? true : undefined} onChange={(e) => { setValue(e.target.value); setError(null); }} />
      </label>
      <small id="description-hint">{t('A short note shown under the group name, like dates or what it covers. Everyone in the group sees it; nobody is notified.')} {t('Leave it empty to remove it.')}</small>
      {problem && <p role="alert" className="error">{problem}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="row">
        <button type="submit" className="btn" disabled={busy || unchanged || !!problem}>{t('Save')}</button>
        <button type="button" className="btn secondary" disabled={busy} onClick={() => setOpen(false)}>{t('Cancel')}</button>
      </div>
    </form>
  );
}
