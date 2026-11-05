import { useMemo, useState } from 'react';
import type { ParticipantDoc } from '../../../src/domain/schema';
import { buildSplitwiseExpense, parseSplitwiseCsv, summarizeSplitwise, type ImportMapping, type SplitwisePreview } from '../../../src/import/splitwise';
import { createExpense } from '../groups/mutations';
import { newId } from '../groups/api';
import { t } from '../i18n';

const normalized = (s: string) => s.trim().toLocaleLowerCase().replace(/\s+/g, ' ');

export function SplitwiseImportPanel({
  groupId,
  currencyCode,
  participants,
  onImported,
}: {
  groupId: string;
  currencyCode: string;
  participants: readonly ParticipantDoc[];
  onImported: () => void;
}) {
  const [preview, setPreview] = useState<SplitwisePreview | null>(null);
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const participantByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of participants) {
      const key = normalized(p.displayName);
      if (!map.has(key)) map.set(key, p.participantId);
      else map.set(key, ''); // duplicate names require explicit mapping
    }
    return map;
  }, [participants]);

  const summary = useMemo(() => (preview ? summarizeSplitwise(preview, mapping, currencyCode) : null), [preview, mapping, currencyCode]);

  async function choose(file: File | undefined) {
    setMessage(null);
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setPreview(null);
      setMessage(t('That CSV is too large to import.'));
      return;
    }
    const parsed = parseSplitwiseCsv(await file.text());
    if (!parsed.participantNames.length || !parsed.rows.length) {
      setPreview(null);
      setMessage(t("This doesn't look like a Splitwise group CSV export."));
      return;
    }
    const initial: ImportMapping = {};
    for (const name of parsed.participantNames) {
      const id = participantByName.get(normalized(name));
      if (id) initial[name] = id;
    }
    setMapping(initial);
    setPreview(parsed);
  }

  async function runImport() {
    if (!preview || busy) return;
    setBusy(true);
    setMessage(null);
    let added = 0, duplicate = 0, unsupported = 0, failed = 0;
    try {
      for (const row of preview.rows) {
        const built = buildSplitwiseExpense(row, mapping, currencyCode, Date.now());
        if (!built.ok) { unsupported++; continue; }
        try {
          await createExpense(newId(), groupId, { groupId, ...built.expense } as never);
          added++;
        } catch (e) {
          const code = (e as { code?: string } | null)?.code;
          if (code === 'CONFLICT') duplicate++;
          else failed++;
        }
      }
      setMessage(
        t('Import finished: {0} added, {1} duplicates, {2} skipped, {3} failed.', [added, duplicate, unsupported + preview.skipped.length, failed]),
      );
      if (added) onImported();
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="stack">
      <summary>{t('Import from Splitwise')}</summary>
      <p>{t('Choose a Splitwise group CSV export. The file is parsed in this browser; MoniSplit uploads only the expenses you confirm importing.')}</p>
      <label className="field">
        {t('Splitwise CSV')}
        <input
          type="file"
          accept=".csv,text/csv"
          disabled={busy}
          onChange={(e) => { void choose(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }}
        />
      </label>
      {preview && <>
        <p>{t('{0} expenses found; {1} rows will be skipped before import.', [preview.rows.length, preview.skipped.length])}</p>
        {summary && <div data-testid="import-summary">
          <h3>{t('Import summary')}</h3>
          <ul>
            <li>{t('{0} people ({1} not matched yet)', [summary.people, summary.unmappedPeople.length])}</li>
            <li>{t('Currencies: {0}', [summary.currencies.map((c) => `${c.code} ×${c.count}`).join(', ')])}</li>
            <li>{t('{0} will be imported', [summary.willImport])}</li>
            {summary.repeatedRows > 0 && <li>{t('{0} repeat an earlier identical row and are imported as separate purchases', [summary.repeatedRows])}</li>}
            {summary.notImported.CURRENCY > 0 && <li>{t('{0} skipped: not in {1}. They are never converted.', [summary.notImported.CURRENCY, currencyCode])}</li>}
            {summary.notImported.MAPPING > 0 && <li>{t('{0} skipped: they involve someone who is not matched', [summary.notImported.MAPPING])}</li>}
            {summary.notImported.MULTI_PAYER + summary.notImported.ALLOCATION > 0 && <li>{t('{0} skipped: split MoniSplit cannot represent exactly', [summary.notImported.MULTI_PAYER + summary.notImported.ALLOCATION])}</li>}
            {summary.skippedRows.PAYMENT > 0 && <li>{t('{0} payments between people are skipped', [summary.skippedRows.PAYMENT])}</li>}
            {summary.skippedRows.REFUND > 0 && <li>{t('{0} refunds are skipped; add them by hand if needed', [summary.skippedRows.REFUND])}</li>}
            {preview.skipped.length - summary.skippedRows.PAYMENT - summary.skippedRows.REFUND > 0 && <li>{t('{0} unreadable rows are skipped', [preview.skipped.length - summary.skippedRows.PAYMENT - summary.skippedRows.REFUND])}</li>}
          </ul>
        </div>}
        <h3>{t('Match people')}</h3>
        {preview.participantNames.map((name) => (
          <label className="field" key={name}>{name}
            <select value={mapping[name] ?? ''} onChange={(e) => setMapping({ ...mapping, [name]: e.target.value })}>
              <option value="">{t('Not mapped')}</option>
              {participants.map((p) => <option key={p.participantId} value={p.participantId}>{p.displayName}</option>)}
            </select>
          </label>
        ))}
        <p>{t('Only expenses in this group currency ({0}) are imported. Payments and rows that cannot be represented exactly are skipped.', [currencyCode])}</p>
        <button type="button" className="btn" disabled={busy} onClick={() => void runImport()}>
          {busy ? t('Importing…') : t('Import expenses')}
        </button>
      </>}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
