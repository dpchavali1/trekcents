import { useState, type FormEvent } from 'react';
import { normalizeHandle, PAY_METHODS, payMethodLabel, type PayHandles, type PayMethod } from '../../../src/domain/payLinks';
import { readPayHandles, writePayHandles } from '../groups/localPrefs';
import { t } from '../i18n';

const PLACEHOLDER: Record<PayMethod, string> = { venmo: '@username', paypal: 'paypal.me/username', upi: 'name@bank' };

/** Where the person owed money says how to be paid. Blank clears a handle; a bad one is not saved. Kept in this browser only. */
export function PayHandlesForm({ uid }: { uid: string }) {
  const [text, setText] = useState<Record<PayMethod, string>>(() => { const h = readPayHandles(uid); return { venmo: h.venmo ?? '', paypal: h.paypal ?? '', upi: h.upi ?? '' }; });
  const [bad, setBad] = useState<PayMethod[]>([]);
  const [state, setState] = useState<'idle' | 'saved' | 'failed'>('idle');
  const save = (ev: FormEvent) => {
    ev.preventDefault();
    const handles: PayHandles = {};
    const invalid: PayMethod[] = [];
    for (const m of PAY_METHODS) {
      if (!text[m].trim()) continue;
      const v = normalizeHandle(m, text[m]);
      if (v) handles[m] = v; else invalid.push(m);
    }
    setBad(invalid);
    if (invalid.length) { setState('idle'); return; }
    setText({ venmo: handles.venmo ?? '', paypal: handles.paypal ?? '', upi: handles.upi ?? '' });
    setState(writePayHandles(uid, handles) ? 'saved' : 'failed');
  };
  return (
    <form className="stack full" onSubmit={save}>
      <small>{t('Add where friends can pay you. Your reminders will include a link that opens their payment app with the amount filled in. These stay in this browser.')}</small>
      {PAY_METHODS.map((m) => (
        <label className="field" key={m}>{payMethodLabel(m)}
          <input value={text[m]} placeholder={PLACEHOLDER[m]} autoCapitalize="none" autoCorrect="off" spellCheck={false}
            aria-invalid={bad.includes(m) || undefined} aria-describedby={bad.includes(m) ? `pay-bad-${m}` : undefined}
            onChange={(e) => { setText((s) => ({ ...s, [m]: e.target.value })); setState('idle'); }} />
          {bad.includes(m) && <span id={`pay-bad-${m}`} role="alert" className="error">{t("That doesn't look right.")}</span>}
        </label>
      ))}
      <button type="submit" className="btn secondary">{t('Save')}</button>
      {state === 'saved' && <p role="status" className="saved-note">{t('Saved')}</p>}
      {state === 'failed' && <p role="alert" className="error">{t("Couldn't save in this browser.")}</p>}
    </form>
  );
}
