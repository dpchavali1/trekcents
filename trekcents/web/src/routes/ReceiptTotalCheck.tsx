import { looksTransposed } from '../../../src/domain/receiptTotal';
import { formatMoney, minorToDecimalString } from '../../../src/domain/money';
import { t } from '../i18n';

/** Non-blocking note under the Amount field when the bill's total differs from what was typed. */
export function ReceiptTotalCheck({ checking, billMinor, typedMinor, code, canUse, onUse, onKeep }: {
  checking: boolean; billMinor: number | null; typedMinor: number | null; code: string; canUse: boolean; onUse: (amountText: string) => void; onKeep: () => void;
}) {
  if (checking) return <small role="status">{t('Checking the bill…')}</small>;
  if (billMinor === null || typedMinor === null || billMinor === typedMinor) return null;
  const bill = formatMoney(billMinor, code), typed = formatMoney(typedMinor, code);
  return (
    <div className="stack" role="status">
      <small>{t('The bill looks like {0}; you entered {1}.', [bill, typed])}{looksTransposed(typedMinor, billMinor) ? ` ${t('The digits look swapped.')}` : ''}</small>
      <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {canUse && <button type="button" className="btn secondary" onClick={() => onUse(minorToDecimalString(billMinor, code))}>{t('Use {0}', [bill])}</button>}
        <button type="button" className="btn secondary" onClick={onKeep}>{t('Keep mine')}</button>
      </span>
    </div>
  );
}
